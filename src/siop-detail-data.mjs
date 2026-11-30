/** Contrato único do detalhe SIOP, compartilhado por sondagem, coleta e validação. */
import {METRICS,DETAIL_DIMENSIONS,DETAIL_LIMIT} from './probe-siop-budget.mjs';
import {FIRST_YEAR} from './collection-scope.mjs';
import {observedCode} from '../assets/budget-classification.js';
import {assertPublicSafe} from './privacy.mjs';
export const DECIMAL_METHOD='sparql_decimal';
const METRIC_KEYS=Object.keys(METRICS);
function safeSum(values){
 if(!values.every(Number.isSafeInteger))throw Error('invalid_detail_totals');
 const n=values.reduce((a,b)=>a+BigInt(b),0n);
 if(n>BigInt(Number.MAX_SAFE_INTEGER)||n< -BigInt(Number.MAX_SAFE_INTEGER))throw Error('invalid_detail_totals');
 return Number(n);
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

export const emptyDetails=()=>({schemaVersion:1,source:'SIOP',uo:'26422',method:DECIMAL_METHOD,years:[]});
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const fail=()=>{throw Error('Catalogo de detalhe SIOP invalido ou divergente');};
const groupKey=r=>JSON.stringify(DETAIL_DIMENSIONS.map(d=>r[d]));
/** Sem totais duplicados: referência anual separada, comparação integral. */
export function validateDetailCatalog(catalog,annual){
 const d=catalog??emptyDetails();
 assertPublicSafe(d);
 if(!exact(d,['schemaVersion','source','uo','method','years'])||d.schemaVersion!==1||d.source!=='SIOP'||d.uo!=='26422'||d.method!==DECIMAL_METHOD||!Array.isArray(d.years))fail();
 const reference=annual?.years||[];
 let last=FIRST_YEAR-1;
 for(const y of d.years){
  if(!exact(y,['year','sourceDate','rows'])||!Number.isInteger(y.year)||y.year<=last||!Array.isArray(y.rows)||!y.rows.length||y.rows.length>DETAIL_LIMIT)fail();
  const baseline=reference.find(r=>r.year===y.year);
  if(!baseline||baseline.method!==DECIMAL_METHOD||y.sourceDate!==baseline.sourceDate)fail();
  let priorKey=null;
  for(const r of y.rows){
   if(!exact(r,[...DETAIL_DIMENSIONS,'items','cents'])||!Number.isSafeInteger(r.items)||r.items<=0||
    !exact(r.cents,METRIC_KEYS)||!METRIC_KEYS.every(k=>Number.isSafeInteger(r.cents[k]))||
    !DETAIL_DIMENSIONS.every(k=>r[k]===null||typeof r[k]==='string'&&observedCode(r[k],k)===r[k]))fail();
   const key=groupKey(r);
   if(priorKey!==null&&priorKey.localeCompare(key)>=0)fail();
   priorKey=key;
  }
  if(reconcileDetail(y,baseline).status!=='reconciled_same_source')fail();
  last=y.year;
 }
 for(const r of reference)if(r.year>=FIRST_YEAR&&r.method===DECIMAL_METHOD&&!d.years.some(y=>y.year===r.year))fail();
 return d;
}
