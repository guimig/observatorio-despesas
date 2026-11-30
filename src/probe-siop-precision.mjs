/** C3: diagnóstico decimal exato, sem persistir itens, payload ou totais novos. */
import {pathToFileURL} from 'node:url';
import {METRICS,DETAIL_DIMENSIONS,DETAIL_LIMIT,ITEM_PROBE_LIMIT,budgetQuery,normalizeBudget,fetchBudgetPayload,budgetProbeError,cents,dateBase} from './probe-siop-budget.mjs';
import {codeFor,normalizeDetail,reconcileDetail,plannedDetailYears} from './probe-siop-detail.mjs';
import {ANNUAL_PATH,readCatalog,validateAnnual} from './budget-history-store.mjs';
const keys=Object.keys(METRICS);
const XSD='http://www.w3.org/2001/XMLSchema#';
const numericTypes=new Set(['decimal','float','double','integer','int','long','short','byte','nonNegativeInteger','positiveInteger','nonPositiveInteger','negativeInteger','unsignedLong','unsignedInt','unsignedShort','unsignedByte']);
const errors=new Set(['invalid_numeric_type','invalid_item_id','duplicate_item','empty_or_truncated_items','mixed_source_date','incomplete_metrics','invalid_classification','duplicate_group','empty_or_truncated_detail','raw_group_limit','invalid_detail_totals']);
const reason=e=>errors.has(e?.message)?e.message:budgetProbeError(e);
const restricted=s=>/^http_(401|403|429)$/.test(s||'');
const unstable=s=>s==='network_or_unavailable'||/^http_5\d\d$/.test(s||'');
const blocking=s=>restricted(s)||unstable(s);
const groupKey=r=>JSON.stringify(DETAIL_DIMENSIONS.map(d=>r[d]));
function safeNumber(n){
 if(n>BigInt(Number.MAX_SAFE_INTEGER)||n< -BigInt(Number.MAX_SAFE_INTEGER))throw Error('invalid_detail_totals');
 return Number(n);
}
/** Preserva a representação decimal lexical publicada, inclusive notação científica.
 * Não confundir float/double lexical com precisão original do sistema contábil. */
export function rawMoney(binding){
 if(!binding)throw Error('incomplete_metrics');
 const type=typeof binding.datatype==='string'&&binding.datatype.startsWith(XSD)?binding.datatype.slice(XSD.length):'';
 if(!numericTypes.has(type)||!['literal','typed-literal'].includes(binding.type))throw Error('invalid_numeric_type');
 const raw=binding.value;
 if(typeof raw!=='string'||raw.length>40)throw Error('invalid_decimal');
 const m=/^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d{1,3}))?$/.exec(raw);
 if(!m)throw Error('invalid_decimal');
 const exponent=Number(m[4]||0);
 if(Math.abs(exponent)>30||(m[4]!==undefined&&!['float','double'].includes(type)))throw Error('invalid_decimal');
 const fraction=m[3]||'',digits=m[2]+fraction,position=m[2].length+exponent;
 const plain=position<=0?'0.'+'0'.repeat(-position)+digits:position>=digits.length?digits+'0'.repeat(position-digits.length):digits.slice(0,position)+'.'+digits.slice(position);
 // O mesmo parser monetário do agregado rejeita fração de centavo, overflow
 // e valores não finitos; não arredondar itens artificialmente.
 return {type,cents:cents((m[1]==='-'?'-':'')+plain)};
}
export function normalizeItemDetail(payload,year,now=new Date()){
 budgetQuery(year,now,{items:true});
 const bindings=payload?.results?.bindings;
 if(!Array.isArray(bindings)||!bindings.length||bindings.length>ITEM_PROBE_LIMIT)throw Error('empty_or_truncated_items');
 const ids=new Set(),dates=new Set(),groups=new Map(),types=Object.fromEntries(keys.map(k=>[k,{}]));
 for(const b of bindings){
  const id=b?.i?.value;
  if(b?.i?.type!=='uri'||typeof id!=='string'||id.length>512||!/^https?:\/\/[^\s]+$/.test(id))throw Error('invalid_item_id');
  if(ids.has(id))throw Error('duplicate_item');ids.add(id);
  dateBase(b?.data?.value,now);dates.add(b.data.value);
  if(dates.size!==1)throw Error('mixed_source_date');
  const codes=Object.fromEntries(DETAIL_DIMENSIONS.map(d=>[d,codeFor(b,d)]));
  const key=groupKey(codes);
  if(!groups.has(key)){
   if(groups.size>=DETAIL_LIMIT)throw Error('raw_group_limit');
   groups.set(key,{...codes,items:0,cents:Object.fromEntries(keys.map(k=>[k,0n]))});
  }
  const g=groups.get(key);g.items++;
  for(const k of keys){
   const money=rawMoney(b[k]);g.cents[k]+=BigInt(money.cents);
   types[k][money.type]=(types[k][money.type]||0)+1;
  }
 }
 const rows=[...groups.values()].sort((a,b)=>groupKey(a).localeCompare(groupKey(b))).map(r=>({...r,cents:Object.fromEntries(keys.map(k=>[k,safeNumber(r.cents[k])]))}));
 return {detail:{schemaVersion:1,source:'SIOP',uo:'26422',year,sourceDate:dateBase(bindings[0].data.value,now),rows},types};
}
function sameGroups(a,b){
 if(!a||!b||a.sourceDate!==b.sourceDate||a.rows.length!==b.rows.length)return false;
 const byKey=new Map(a.rows.map(r=>[groupKey(r),r]));
 return b.rows.every(r=>{const other=byKey.get(groupKey(r));return other&&other.items===r.items&&keys.every(k=>other.cents[k]===r.cents[k]);});
}
function compareAnnual(fresh,baseline){
 if(!fresh||fresh.sourceDate!==baseline.sourceDate)return 'different_source_date';
 return fresh.items===baseline.items&&keys.every(k=>fresh.cents[k]===baseline.cents[k])?'reconciled_same_source':'totals_mismatch';
}
export async function probePrecision(year,baseline,{now=new Date(),fetchFn=fetch}={}){
 const base={year,attempts:[]};
 if(!baseline||baseline.year!==year)return {...base,status:'missing_baseline'};
 let grouped=null,annual=null,groupAudit=null;
 // 1. Converter antes do SUM, e contar também os valores convertidos.
 try{
  grouped=normalizeDetail(await fetchBudgetPayload(budgetQuery(year,now,{detail:true,decimal:true}),{fetchFn,maxBytes:512*1024}),year,now);
  groupAudit=reconcileDetail(grouped,baseline);
  base.attempts.push({method:'decimal_grouped',...groupAudit});
 }catch(e){
  const status=reason(e);base.attempts.push({method:'decimal_grouped',status});
  if(blocking(status))return {...base,status:'source_unavailable',stop:status};
 }
 if(grouped){
  try{
   annual=normalizeBudget(await fetchBudgetPayload(budgetQuery(year,now,{decimal:true}),{fetchFn}),year,now);
   const compared=reconcileDetail(grouped,annual);
   base.attempts.push({method:'decimal_annual',referenceStatus:compareAnnual(annual,baseline),...compared});
   if(compared.status==='reconciled_same_source'&&groupAudit.status==='reconciled_same_source')
    return {...base,status:'reconciled_same_source',method:'sparql_decimal'};
  }catch(e){
   const status=reason(e);base.attempts.push({method:'decimal_annual',status});
   if(blocking(status))return {...base,status:'source_unavailable',stop:status};
  }
 }
 // 2. Consulta única efêmera se a conversão não conciliou com o catálogo.
 // O limite inclui sentinela de truncamento; não paginar uma resposta incerta.
 if(baseline.items>ITEM_PROBE_LIMIT)return {...base,status:'item_limit_exceeded'};
 try{
  const payload=await fetchBudgetPayload(budgetQuery(year,now,{items:true}),{fetchFn,maxBytes:4*1024*1024});
  const {detail,types}=normalizeItemDetail(payload,year,now);
  const audit=reconcileDetail(detail,baseline);
  const decimalAnnualStatus=annual?reconcileDetail(detail,annual).status:'unavailable';
  const decimalGroupsMatch=grouped?sameGroups(detail,grouped):null;
  base.attempts.push({method:'raw_lexical',...audit,types,decimalAnnualStatus,decimalGroupsMatch});
  if(audit.status==='reconciled_same_source')return {...base,status:'reconciled_same_source',method:'raw_lexical'};
  // Candidato, não autorização para alterar a série: duas agregações
  // concordam em todas as células, data e itens, mas divergem da referência.
  if(audit.status==='totals_mismatch'&&decimalAnnualStatus==='reconciled_same_source'&&decimalGroupsMatch)
   return {...base,status:'reference_revision_candidate',method:'raw_and_decimal'};
  return {...base,status:'precision_unresolved'};
 }catch(e){
  const status=reason(e);base.attempts.push({method:'raw_lexical',status});
  return {...base,status:blocking(status)?'source_unavailable':'precision_unresolved',...(blocking(status)?{stop:status}:{})};
 }
}
export async function runPrecisionProbe({root=process.cwd(),now=new Date(),fetchFn=fetch,dryRun=false}={}){
 const annual=await readCatalog(root,ANNUAL_PATH,d=>validateAnnual(d,now));
 const years=plannedDetailYears(now);
 if(dryRun)return {years,baselineYears:years.filter(y=>annual?.years.some(r=>r.year===y)),maxCalls:years.length*3,maxRawItems:ITEM_PROBE_LIMIT};
 const results=[];
 for(const year of years){
  const result=await probePrecision(year,annual?.years.find(r=>r.year===year),{now,fetchFn});
  results.push(result);
  if(restricted(result.stop)||results.slice(-2).length===2&&results.slice(-2).every(r=>unstable(r.stop)))break;
 }
 return {planned:years.length,results,confirmed:results.filter(r=>r.status==='reconciled_same_source').length,candidates:results.filter(r=>r.status==='reference_revision_candidate').length};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const dryRun=process.argv.includes('--dry-run');
 try{
  const result=await runPrecisionProbe({dryRun});
  console.log('SIOP precisao - '+JSON.stringify(result));
  if(!dryRun&&result.confirmed!==result.planned)process.exitCode=1;
 }catch{console.error('Diagnostico de precisao SIOP: falha de leitura ou validacao do catalogo anual.');process.exitCode=1;}
}
