/** Sondagem de agregados oficiais UO 26422, nunca saldo ou dotacao da UG.
 * Somente leitura, sem persistencia; validacao fail-closed antes dos logs.
 */
import {pathToFileURL} from 'node:url';
import {FIRST_YEAR,brazilMonth} from './collection-scope.mjs';
import {HISTORICAL_FIRST_YEAR} from '../assets/budget-history.js';
import {SIOP_URL} from './siop-dictionary.mjs';

export const METRICS=Object.freeze({
 initial:'valorDotacaoInicial',updated:'valorLeiMaisCredito',
 committed:'valorEmpenhado',liquidated:'valorLiquidado',paid:'valorPago'
});
const MAX_BYTES=64*1024;
function assertYear(year,now,{historical=false}={}){
 if(!Number.isInteger(year)||year<(historical?HISTORICAL_FIRST_YEAR:FIRST_YEAR)||year>Number(brazilMonth(now).slice(0,4)))
  throw Error('outside_scope');
}
export function budgetQuery(year,now=new Date(),options={}){
 assertYear(year,now,options);
 const fields=Object.entries(METRICS);
 return [
 'PREFIX loa: <http://vocab.e.gov.br/2013/09/loa#>',
 'SELECT ?data (COUNT(?i) AS ?rows) (COUNT(DISTINCT ?i) AS ?items)',
 ...fields.map(([k])=>' (COUNT(?'+k+') AS ?n_'+k+') (SUM(?'+k+') AS ?sum_'+k+')'),
 'WHERE { GRAPH <http://orcamento.dados.gov.br/'+year+'/> {',
 ' ?i a loa:ItemDespesa ; loa:temUnidadeOrcamentaria ?uo ; loa:temExercicio ?exercicio .',
 ' ?uo loa:codigo "26422" . ?exercicio loa:dataUltimaAtualizacao ?data .',
 ...fields.map(([k,p])=>' OPTIONAL { ?i loa:'+p+' ?'+k+' . }'),
 '} } GROUP BY ?data LIMIT 2'
 ].join('\n');
}
function count(v){
 if(typeof v!=='string'||!/^\d{1,12}$/.test(v))throw Error('invalid_count');
 const n=Number(v);if(!Number.isSafeInteger(n))throw Error('invalid_count');return n;
}
function cents(v){
 if(typeof v!=='string'||v.length>40||!/^-?\d+(?:\.\d+)?$/.test(v))throw Error('invalid_decimal');
 const neg=v.startsWith('-'), [whole,fraction='']=v.replace(/^-/,'').split('.');
 if(/[1-9]/.test(fraction.slice(2)))throw Error('invalid_decimal');
 const n=BigInt(whole)*100n+BigInt((fraction+'00').slice(0,2));
 if(n>BigInt(Number.MAX_SAFE_INTEGER))throw Error('invalid_decimal');
 return Number(neg?-n:n);
}
function dateBase(v,now){
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(v))throw Error('invalid_date');
 const date=v.slice(0,10),d=new Date(date+'T00:00:00Z');
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==date||date>today)throw Error('invalid_date');
 return date;
}
export function normalizeBudget(payload,year,now=new Date(),options={}){
 assertYear(year,now,options);
 const rows=payload?.results?.bindings;
 if(!Array.isArray(rows)||rows.length!==1)throw Error('empty_or_ambiguous');
 const b=rows[0],get=k=>b?.[k]?.value;
 const total=count(get('rows')),items=count(get('items'));
 if(!items||total!==items)throw Error('duplicate_or_empty_items');
 const values={};
 for(const k of Object.keys(METRICS)){
  const n=count(get('n_'+k));
  if(n>items)throw Error('duplicate_or_empty_items');
  if(n!==items){
   if(!options.historical||year>=FIRST_YEAR)throw Error('incomplete_metrics');
   values[k]=null;continue;
  }
  values[k]=cents(get('sum_'+k));
 }
 if(Object.values(values).every(v=>v===null))throw Error('incomplete_metrics');
 return {source:'SIOP',uo:'26422',year,sourceDate:dateBase(get('data'),now),items,
  cents:values,status:'observed_not_homologated'};
}
const ERRORS=new Set(['outside_scope','invalid_count','invalid_decimal','invalid_date','empty_or_ambiguous','duplicate_or_empty_items','incomplete_metrics','oversized_body','invalid_body','invalid_json']);
export async function probeBudget(year,{fetchFn=fetch,now=new Date(),historical=false}={}){
 const base={source:'SIOP',uo:'26422',year};
 try{
  const query=budgetQuery(year,now,{historical});
  const r=await fetchFn(SIOP_URL,{method:'POST',body:new URLSearchParams({query}),
   headers:{Accept:'application/sparql-results+json','Content-Type':'application/x-www-form-urlencoded'},
   redirect:'error',signal:AbortSignal.timeout(25000)});
  if(!r.ok)return {...base,status:'http_'+r.status};
  const reader=r.body?.getReader();if(!reader)throw Error('invalid_body');
  const chunks=[];let bytes=0;
  try{
   while(true){const {done,value}=await reader.read();if(done)break;
    bytes+=value.length;if(bytes>MAX_BYTES){await reader.cancel();throw Error('oversized_body');}chunks.push(value);}
  }finally{reader.releaseLock();}
  let payload;try{payload=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Error('invalid_json');}
  return normalizeBudget(payload,year,now,{historical});
 }catch(e){return {...base,status:ERRORS.has(e?.message)?e.message:'network_or_unavailable'};}
}
async function main(){
 const now=new Date(),current=Number(brazilMonth(now).slice(0,4));
 // Primeira campanha limitada: nao ampliar automaticamente a cada virada.
 for(let year=FIRST_YEAR;year<=Math.min(current,FIRST_YEAR+2);year++)
  console.log('SIOP orcamento - '+JSON.stringify(await probeBudget(year,{now})));
 console.log('Amostra UO institucional, nao homologada; nao representa saldo ou credito local.');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 await main();
