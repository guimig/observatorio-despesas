/** Campanha agregada de homologacao, sem novos documentos ou publicacao Pages. */
import {pathToFileURL} from 'node:url';
import {brazilMonth} from './collection-scope.mjs';
import {probeBudget} from './probe-siop-budget.mjs';
import {HISTORICAL_FIRST_YEAR,validPeriod,canonicalIndex,commonReference} from '../assets/budget-history.js';
import {ANNUAL_PATH,INDEX_PATH,emptyAnnual,annualStatus,validateAnnual,validateIndices,validateIndexSeries,readCatalog,writeChanged} from './budget-history-store.mjs';

const INDEX_SPEC=Object.freeze({IPCA:{table:1737,variable:2266},INPC:{table:1736,variable:2289}});
export const SIDRA=Object.freeze(Object.fromEntries(Object.entries(INDEX_SPEC).map(([name,{table,variable}])=>
 [name,'https://apisidra.ibge.gov.br/values/t/'+table+'/n1/all/v/'+variable+'/p/all'])));
const AGGREGATES=Object.freeze(Object.fromEntries(Object.entries(INDEX_SPEC).map(([name,{table,variable}])=>
 [name,'https://servicodados.ibge.gov.br/api/v3/agregados/'+table+'/periodos/all/variaveis/'+variable+'?localidades=N1%5B1%5D'])));
const SAFE_ERRORS=new Set(['invalid_sidra','divergent_sidra','sidra_body','sidra_size','sidra_json',
 'sidra_network','sidra_timeout','sidra_identity','sidra_incomplete','sidra_regression','sidra_precision','sidra_value_format','sidra_missing_period']);
function safeReason(e){
 const m=e?.message||'';
 return SAFE_ERRORS.has(m)||/^sidra_http_[1-5]\d\d$/.test(m)?m:'sidra_incomplete';
}
function indexError(reason,p,scale){
 const e=Error(reason);e.period=p;if(Number.isInteger(scale))e.scale=scale;return e;
}
function complete(values,now){
 const entries=Object.entries(values).sort(([a],[b])=>a.localeCompare(b));
 // Sinal de indisponibilidade no final da serie nao e valor zero. Lacunas
 // internas continuam impeditivas, inclusive quando explicitadas pelo IBGE.
 const last=entries.filter(([,v])=>v!==null).at(-1)?.[0];
 if(!last)throw Error('sidra_incomplete');
 const internal=entries.find(([p,v])=>p<=last&&v===null);
 if(internal)throw indexError('sidra_missing_period',internal[0]);
 try{return validateIndexSeries(Object.fromEntries(entries.filter(([p])=>p<=last)),now);}
 catch{throw Error('sidra_incomplete');}
}
function addIndex(values,p,raw,now){
 if(!validPeriod(p)||p<'200912'||p>brazilMonth(now).replace('-',''))return;
 // SIDRA pode devolver marcadores de dado ausente; nunca converter em zero.
 const text=typeof raw==='string'?raw.trim().replace(',','.'):null;
 let value=null;
 if(!['...','..','-','X','x'].includes(text)){
  value=canonicalIndex(text);
  if(value===null){
   const decimal=typeof text==='string'&&/^\d{1,9}\.\d+$/.test(text);
   const scale=decimal?text.split('.')[1].length:null;
   throw indexError(decimal&&scale>18?'sidra_precision':'sidra_value_format',p,scale);
  }
 }
 if(Object.hasOwn(values,p)&&values[p]!==value)throw indexError('divergent_sidra',p);
 values[p]=value;
}
export function parseIndices(payload,now=new Date(),name){
 if(!Array.isArray(payload)||payload.length<2||payload.length>2000)throw Error('invalid_sidra');
 const values={};
 for(const row of payload.slice(1)){
  if(!row||typeof row!=='object'||Array.isArray(row))throw Error('invalid_sidra');
  const codes=Object.entries(row).filter(([k])=>/^D\d+C$/.test(k));
  const periods=codes.filter(([,v])=>validPeriod(v));
  if(periods.length!==1)continue;
  if(name){
   const spec=INDEX_SPEC[name];
   if(!spec||!codes.some(([,v])=>String(v)===String(spec.variable))||
    !codes.some(([k,v])=>String(v)==='1'&&String(row[k.slice(0,-1)+'N']).toLowerCase()==='brasil'))throw Error('sidra_identity');
  }
  addIndex(values,periods[0][1],row.V,now);
 }
 return complete(values,now);
}
/** Segunda interface oficial para a MESMA tabela/variavel nacional, nao outra serie. */
export function parseAggregateIndices(payload,name,now=new Date()){
 const spec=INDEX_SPEC[name],v=Array.isArray(payload)&&payload.length===1?payload[0]:null;
 const r=Array.isArray(v?.resultados)&&v.resultados.length===1?v.resultados[0]:null;
 const s=Array.isArray(r?.series)&&r.series.length===1?r.series[0]:null;
 if(!spec||String(v?.id)!==String(spec.variable)||!Array.isArray(r?.classificacoes)||r.classificacoes.length!==0||
  String(s?.localidade?.id)!=='1'||s?.localidade?.nivel?.id!=='N1'||!s.serie||typeof s.serie!=='object'||Array.isArray(s.serie))throw Error('sidra_identity');
 const values={};
 for(const [p,value] of Object.entries(s.serie))addIndex(values,p,value,now);
 return complete(values,now);
}
async function fetchIndexPayload(url,fetchFn){
 let r;
 try{r=await fetchFn(url,{headers:{Accept:'application/json','User-Agent':'Observatorio-Despesas/1.0'},redirect:'error',signal:AbortSignal.timeout(25000)});}
 catch(e){throw Error(e?.name==='TimeoutError'||e?.name==='AbortError'?'sidra_timeout':'sidra_network');}
 if(!r.ok)throw Error('sidra_http_'+r.status);
 const reader=r.body?.getReader();if(!reader)throw Error('sidra_body');
 const chunks=[];let bytes=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;
  bytes+=value.length;if(bytes>512*1024){await reader.cancel();throw Error('sidra_size');}chunks.push(value);}}
 catch(e){throw Error(e?.message==='sidra_size'?'sidra_size':e?.name==='TimeoutError'||e?.name==='AbortError'?'sidra_timeout':'sidra_network');}
 finally{reader.releaseLock();}
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Error('sidra_json');}
}
export async function fetchIndices(name,{fetchFn=fetch,now=new Date(),report=()=>{}}={}){
 if(!Object.hasOwn(SIDRA,name))throw Error('unknown_sidra');
 const routes=[['sidra',SIDRA[name],p=>parseIndices(p,now,name)],['agregados_v3',AGGREGATES[name],p=>parseAggregateIndices(p,name,now)]];
 let last='sidra_incomplete';
 for(const [api,url,parse] of routes){
  try{
   const values=parse(await fetchIndexPayload(url,fetchFn));
   report({name,api,status:'observed',months:Object.keys(values).length,last:Object.keys(values).at(-1)});
   return values;
  }catch(e){
   last=safeReason(e);report({name,api,status:'unavailable',reason:last,
    ...(validPeriod(e?.period)?{period:e.period}:{}),...(Number.isInteger(e?.scale)?{scale:e.scale}:{})});
   // Nao contornar limitacao explicita de acesso ou excesso de chamadas.
   if(['sidra_http_401','sidra_http_403','sidra_http_429'].includes(last))break;
  }
 }
 throw Error(last);
}
export function plannedYears(annual,now=new Date(),{refresh=false}={}){
 const current=Number(brazilMonth(now).slice(0,4)),known=new Set(annual.years.map(r=>r.year));
 const years=Array.from({length:current-HISTORICAL_FIRST_YEAR+1},(_,i)=>current-i);
 // Recentes e lacunas primeiro. Reconsulta integral antiga sob comando explicito.
 return years.filter(y=>refresh||y>=current-2||!known.has(y)).slice(0,18);
}
export async function collectBudgetHistory({root=process.cwd(),now=new Date(),query=probeBudget,getIndices=fetchIndices,clock=Date.now,refresh=false,dryRun=false,indicesOnly=false}={}){
 const previous=await readCatalog(root,ANNUAL_PATH,d=>validateAnnual(d,now))||emptyAnnual();
 const oldIndices=await readCatalog(root,INDEX_PATH,d=>validateIndices(d,now));
 const years=indicesOnly?[]:plannedYears(previous,now,{refresh});
 if(dryRun)return {years,indices:Object.keys(SIDRA),changed:false};
 const started=clock(),byYear=new Map(previous.years.map(r=>[r.year,r])),statuses=[];
 let unstable=0;
 for(const year of years){
  if(clock()-started>=4*60*1000||unstable>=2)break;
  let r;
  try{r=await query(year,{now,historical:true});}catch{r={status:'network_or_unavailable'};}
  if(r?.status!=='observed_not_homologated'||r.year!==year||r.uo!=='26422'||r.source!=='SIOP'){
   statuses.push({year,status:byYear.has(year)?'previous_preserved':'unavailable'});
   if(/^http_(401|403|429)$/.test(r?.status||''))break;
   if(r?.status==='network_or_unavailable'||/^http_5\d\d$/.test(r?.status||''))unstable++;else unstable=0;
   continue;
  }
  unstable=0;
  const next={year,sourceDate:r.sourceDate,items:r.items,cents:r.cents,status:annualStatus(year,r.cents)};
  try{validateAnnual({...emptyAnnual(),years:[next]},now);}catch{statuses.push({year,status:'invalid_observation'});continue;}
  const prior=byYear.get(year);
  if(prior&&(next.sourceDate<prior.sourceDate||Object.keys(prior.cents).some(k=>prior.cents[k]!==null&&next.cents[k]===null))){
   statuses.push({year,status:'previous_preserved'});continue;
  }
  byYear.set(year,next);statuses.push({year,status:next.status,items:next.items});
 }
 const annual={...emptyAnnual(),years:[...byYear.values()].sort((a,b)=>a.year-b.year)};
 let indices=oldIndices;const indexStatus={},series={},indexDiagnostics=[];
 for(const name of Object.keys(SIDRA)){
  try{
   const fresh=validateIndexSeries(await getIndices(name,{now,report:event=>indexDiagnostics.push(event)}),now);
   const old=oldIndices?.series?.[name];
   if(old&&Object.keys(old).some(p=>!Object.hasOwn(fresh,p)))throw Error('sidra_regression');
   series[name]=fresh;indexStatus[name]='observed';
  }catch(e){if(oldIndices?.series?.[name])series[name]=oldIndices.series[name];indexStatus[name]=series[name]?'previous_preserved':'unavailable';
   indexDiagnostics.push({name,status:indexStatus[name],reason:safeReason(e)});}
 }
 if(series.IPCA&&series.INPC){const candidate={schemaVersion:1,source:'SIDRA_IBGE',series};validateIndices(candidate,now);indices=candidate;}
 const changedAnnual=!indicesOnly&&annual.years.length>0&&await writeChanged(root,ANNUAL_PATH,previous,annual,d=>validateAnnual(d,now));
 const changedIndices=!!indices&&await writeChanged(root,INDEX_PATH,oldIndices,indices,d=>validateIndices(d,now));
 return {yearsAttempted:statuses.length,yearsStored:annual.years.length,statuses,indexStatus,indexDiagnostics,
  reference:commonReference(indices?.series),changedAnnual,changedIndices,changed:changedAnnual||changedIndices};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const indicesOnly=process.argv.includes('--indices-only');
  const r=await collectBudgetHistory({dryRun:process.argv.includes('--dry-run'),refresh:process.argv.includes('--refresh'),indicesOnly});
  console.log('Historico orcamentario (sem homologacao): '+JSON.stringify(r));
  if(!process.argv.includes('--dry-run')){
   if(!r.reference)console.log('::warning::Indices IBGE indisponiveis; nenhuma correcao monetaria autorizada.');
   if((indicesOnly&&!r.reference)||(!r.yearsStored&&!r.reference))process.exitCode=1;
  }
 }catch{console.error('Historico orcamentario: falha de validacao ou armazenamento.');process.exitCode=1;}
}
