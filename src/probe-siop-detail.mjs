/** C3: agregados por combinações observadas de ação, programa e GND.
 * Consulta apenas UO 26422, 2024+, sem persistir registros ou publicar valores.
 */
import {pathToFileURL} from 'node:url';
import {FIRST_YEAR,brazilMonth} from './collection-scope.mjs';
import {METRICS,DETAIL_DIMENSIONS,DETAIL_LIMIT,budgetQuery,normalizeBudget,fetchBudgetPayload,budgetProbeError,probeBudget} from './probe-siop-budget.mjs';
import {observedCode} from '../assets/budget-classification.js';
import {ANNUAL_PATH,readCatalog,validateAnnual} from './budget-history-store.mjs';
const METRIC_KEYS=Object.keys(METRICS);
const MAX_BYTES=512*1024;
const DETAIL_ERRORS=new Set(['empty_or_truncated_detail','mixed_source_date','invalid_classification','duplicate_group','missing_baseline','invalid_detail_totals']);

export function detailQuery(year,now=new Date()){
 return budgetQuery(year,now,{detail:true});
}
export function codeFor(b,d){
 const binding=b?.[d+'Code'];
 if(binding===undefined)return null;
 const raw=binding?.value;
 if(typeof raw!=='string'||observedCode(raw,d)!==raw)throw Error('invalid_classification');
 return raw;
}
function safeSum(values){
 if(!values.every(Number.isSafeInteger))throw Error('invalid_detail_totals');
 const n=values.reduce((a,b)=>a+BigInt(b),0n);
 if(n>BigInt(Number.MAX_SAFE_INTEGER)||n< -BigInt(Number.MAX_SAFE_INTEGER))throw Error('invalid_detail_totals');
 return Number(n);
}
export function normalizeDetail(payload,year,now=new Date()){
 // Independente da opção histórica do coletor anual.
 detailQuery(year,now);
 const bindings=payload?.results?.bindings;
 if(!Array.isArray(bindings)||!bindings.length||bindings.length>DETAIL_LIMIT)throw Error('empty_or_truncated_detail');
 const dates=new Set(),keys=new Set(),rows=[];
 for(const b of bindings){
  // Reaproveitar exatamente as verificações monetárias anuais.
  const normalized=normalizeBudget({results:{bindings:[b]}},year,now);
  dates.add(b.data.value);
  if(dates.size!==1)throw Error('mixed_source_date');
  const codes=Object.fromEntries(DETAIL_DIMENSIONS.map(d=>[d,codeFor(b,d)]));
  const key=JSON.stringify(DETAIL_DIMENSIONS.map(d=>codes[d]));
  if(keys.has(key))throw Error('duplicate_group');keys.add(key);
  rows.push({...codes,items:normalized.items,cents:normalized.cents});
 }
 rows.sort((a,b)=>JSON.stringify(DETAIL_DIMENSIONS.map(d=>a[d])).localeCompare(JSON.stringify(DETAIL_DIMENSIONS.map(d=>b[d]))));
 const first=normalizeBudget({results:{bindings:[bindings[0]]}},year,now);
 return {schemaVersion:1,source:'SIOP',uo:'26422',year,sourceDate:first.sourceDate,rows};
}
export function reconcileDetail(detail,baseline){
 const base={year:detail.year,sourceDate:detail.sourceDate};
 if(!baseline||baseline.year!==detail.year)return {...base,status:'missing_baseline'};
 if(baseline.sourceDate!==detail.sourceDate)return {...base,status:'different_source_date',baselineDate:baseline.sourceDate};
 const items=safeSum(detail.rows.map(r=>r.items));
 const totals=Object.fromEntries(METRIC_KEYS.map(k=>[k,safeSum(detail.rows.map(r=>r.cents[k]))]));
 const mismatchedMetrics=METRIC_KEYS.filter(k=>totals[k]!==baseline.cents?.[k]);
 const deltaCents=Object.fromEntries(mismatchedMetrics.map(k=>[k,safeSum([totals[k],-baseline.cents[k]])]));
 const missingCodes=Object.fromEntries(DETAIL_DIMENSIONS.map(d=>[d,safeSum(detail.rows.filter(r=>r[d]===null).map(r=>r.items))]));
 const dimensions=Object.fromEntries(DETAIL_DIMENSIONS.map(d=>[d,new Set(detail.rows.map(r=>r[d]).filter(v=>v!==null)).size]));
 return {...base,status:items===baseline.items&&!mismatchedMetrics.length?'reconciled_same_source':'totals_mismatch',
  items,baselineItems:baseline.items,groups:detail.rows.length,dimensions,missingCodes,mismatchedMetrics,deltaCents,
  estimatedBytes:Buffer.byteLength(JSON.stringify(detail)+'\n')};
}
export async function probeDetail(year,baseline,{fetchFn=fetch,now=new Date(),diagnose=false}={}){
 const base={year};
 try{
  const query=detailQuery(year,now);
  if(!baseline||baseline.year!==year)return {...base,status:'missing_baseline'};
  const payload=await fetchBudgetPayload(query,{fetchFn,maxBytes:MAX_BYTES});
  const detail=normalizeDetail(payload,year,now);
  const result=reconcileDetail(detail,baseline);
  if(!diagnose||!['totals_mismatch','different_source_date'].includes(result.status))return result;
  // Apenas em divergência: uma segunda consulta oficial sem GROUP BY de classificação.
  // Nenhuma atualização automática do catálogo de referência.
  const fresh=await probeBudget(year,{fetchFn,now});
  if(fresh.status!=='observed_not_homologated')return {...result,diagnostic:{status:'fresh_total_unavailable',reason:fresh.status}};
  const comparison=reconcileDetail(detail,fresh);
  const state=comparison.status==='reconciled_same_source'?'fresh_total_matches_groups':
   comparison.status==='totals_mismatch'?'fresh_total_confirms_grouping_mismatch':'fresh_total_changed_date';
  return {...result,diagnostic:{status:state,sourceDate:fresh.sourceDate,
   ...(comparison.deltaCents?{deltaCents:comparison.deltaCents,items:comparison.items,baselineItems:comparison.baselineItems}:{}),
   // Identifica diferenças na própria consulta anual, inclusive com data-base igual.
   annualChangedMetrics:METRIC_KEYS.filter(k=>fresh.cents[k]!==baseline.cents[k]),
   annualChangedItems:fresh.items!==baseline.items}};

 }catch(e){return {...base,status:DETAIL_ERRORS.has(e?.message)?e.message:budgetProbeError(e)};}
}
export function plannedDetailYears(now=new Date()){
 const current=Number(brazilMonth(now).slice(0,4));
 // Campanha inicial limitada aos três exercícios de 2024–2026.
 return Array.from({length:Math.max(0,Math.min(current-FIRST_YEAR+1,3))},(_,i)=>FIRST_YEAR+i);
}
export async function runDetailProbe({root=process.cwd(),now=new Date(),fetchFn=fetch,dryRun=false}={}){
 const annual=await readCatalog(root,ANNUAL_PATH,d=>validateAnnual(d,now));
 const years=plannedDetailYears(now);
 if(dryRun)return {years,baselineYears:years.filter(y=>annual?.years.some(r=>r.year===y)),maxCalls:years.length*2};
 const results=[];
 for(const year of years){
  const r=await probeDetail(year,annual?.years.find(y=>y.year===year),{fetchFn,now,diagnose:true});results.push(r);
  if(/^http_(401|403|429)$/.test(r.status)||/^http_(401|403|429)$/.test(r.diagnostic?.reason||''))break;
  if(results.slice(-2).length===2&&results.slice(-2).every(x=>x.status==='network_or_unavailable'||/^http_5\d\d$/.test(x.status)))break;
 }
 return {planned:years.length,results,confirmed:results.filter(r=>r.status==='reconciled_same_source').length};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const dryRun=process.argv.includes('--dry-run');
 try{
  const result=await runDetailProbe({dryRun});
  console.log('SIOP detalhe - '+JSON.stringify(result));
  if(!dryRun&&result.confirmed!==result.planned)process.exitCode=1;
 }catch{console.error('Sondagem de detalhe SIOP: falha de leitura ou validacao do catalogo anual.');process.exitCode=1;}
}
