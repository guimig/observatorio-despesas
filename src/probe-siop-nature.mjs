/** Sondagem de ND estrutural na UO 26422, sem gravar payload ou montantes.
 * Compara a nova granularidade com os dois catálogos canônicos existentes. */
import {pathToFileURL} from 'node:url';
import {METRICS,DETAIL_DIMENSIONS,NATURE_DETAIL_DIMENSIONS,NATURE_DETAIL_LIMIT,budgetQuery,fetchBudgetPayload,budgetProbeError} from './probe-siop-budget.mjs';
import {normalizeDetail,plannedDetailYears} from './probe-siop-detail.mjs';
import {ANNUAL_PATH,DETAIL_PATH,readCatalog,validateAnnual} from './budget-history-store.mjs';
import {validateDetailCatalog} from './siop-detail-data.mjs';
import {detailGroupKey,rollupDetailRows,SIOP_NATURE_GRANULARITY} from '../assets/budget-history.js';
const keys=Object.keys(METRICS);
const ndFields=['economicCategory','group','applicationMode','element'];
const measure=()=>({items:0n,cents:Object.fromEntries(keys.map(k=>[k,0n]))});
function add(target,r){
 target.items+=BigInt(r.items);
 for(const k of keys)target.cents[k]+=BigInt(r.cents[k]);
}
function exact(a,b){
 return !!b&&a.items===BigInt(b.items)&&keys.every(k=>a.cents[k]===BigInt(b.cents[k]));
}
export function compareNatureDetail(detail,annual,coarse){
 const base={year:detail.year,sourceDate:detail.sourceDate};
 if(annual?.year!==detail.year||coarse?.year!==detail.year)return {...base,status:'missing_baseline'};
 if(annual.sourceDate!==detail.sourceDate||coarse.sourceDate!==detail.sourceDate)
  return {...base,status:'different_source_date',baselineDate:annual.sourceDate};
 const totals=measure(),rolled=new Map(),codes=new Set(),missingCodes=Object.fromEntries(NATURE_DETAIL_DIMENSIONS.map(d=>[d,0]));
 let completeItems=0,completeGroups=0;
 for(const r of detail.rows){
  add(totals,r);
  const key=detailGroupKey(r),g=rolled.get(key)||measure();add(g,r);rolled.set(key,g);
  for(const d of NATURE_DETAIL_DIMENSIONS)if(r[d]===null)missingCodes[d]+=r.items;
  if(ndFields.every(d=>r[d]!==null)){
   completeItems+=r.items;completeGroups++;codes.add(ndFields.map(d=>r[d]).join(''));
  }
 }
 const baselineRows=coarse.granularity===SIOP_NATURE_GRANULARITY?rollupDetailRows(coarse.rows):coarse.rows;
 const annualConservation=exact(totals,annual);
 const coarseConservation=rolled.size===baselineRows.length&&baselineRows.every(r=>{
  const g=rolled.get(detailGroupKey(r));return !!g&&exact(g,r);
 });
 return {...base,status:annualConservation&&coarseConservation?'reconciled_same_source':'totals_or_groups_mismatch',
  items:Number(totals.items),groups:detail.rows.length,baselineGroups:baselineRows.length,
  completeItems,completeGroups,distinctNd:codes.size,missingCodes,annualConservation,coarseConservation,
  estimatedBytes:Buffer.byteLength(JSON.stringify(detail)+'\n'),
  institutionalOnly:true,nddValidated:false,publicationAuthorized:false};
}
const errors=new Set(['empty_or_truncated_detail','mixed_source_date','invalid_classification','duplicate_group']);
export async function probeNatureDetail(year,annual,coarse,{now=new Date(),fetchFn=fetch}={}){
 try{
  const query=budgetQuery(year,now,{natureDetail:true,decimal:true});
  if(annual?.year!==year||coarse?.year!==year)return {year,status:'missing_baseline'};
  const detail=normalizeDetail(await fetchBudgetPayload(query,{fetchFn,maxBytes:1024*1024}),year,now,{natureDetail:true});
  return compareNatureDetail(detail,annual,coarse);
 }catch(e){return {year,status:errors.has(e?.message)?e.message:budgetProbeError(e)};}
}
export async function runNatureDetailProbe({root=process.cwd(),now=new Date(),fetchFn=fetch,dryRun=false}={}){
 const annual=await readCatalog(root,ANNUAL_PATH,d=>validateAnnual(d,now));
 const coarse=await readCatalog(root,DETAIL_PATH,d=>validateDetailCatalog(d,annual));
 const years=plannedDetailYears(now);
 const baselineYears=years.filter(y=>annual?.years.some(r=>r.year===y)&&coarse?.years.some(r=>r.year===y));
 if(dryRun)return {years,baselineYears,maxCalls:years.length,maxGroups:NATURE_DETAIL_LIMIT,dimensions:NATURE_DETAIL_DIMENSIONS,uo:'26422',publicationAuthorized:false};
 const results=[];
 for(const year of years){
  const r=await probeNatureDetail(year,annual?.years.find(y=>y.year===year),coarse?.years.find(y=>y.year===year),{now,fetchFn});results.push(r);
  if(/^http_(401|403|429)$/.test(r.status)||results.slice(-2).length===2&&results.slice(-2).every(x=>x.status==='network_or_unavailable'||/^http_5\d\d$/.test(x.status)))break;
 }
 return {planned:years.length,confirmed:results.filter(r=>r.status==='reconciled_same_source').length,results,publicationAuthorized:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const dryRun=process.argv.includes('--dry-run');
 try{
  const r=await runNatureDetailProbe({dryRun});console.log('SIOP ND - '+JSON.stringify(r));
  if(!dryRun&&r.confirmed!==r.planned)process.exitCode=1;
 }catch{console.error('Sondagem ND SIOP: catalogo de referencia indisponivel ou invalido.');process.exitCode=1;}
}
