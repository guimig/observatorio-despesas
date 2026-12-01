import {observedCode,referenceFor} from './budget-classification.js';
/** Calculos puros compartilhados, sem persistir totais derivados. */
export const HISTORICAL_FIRST_YEAR=2009;
export const LEGACY_FIRST_YEAR=2014;
export const LEGACY_LAST_YEAR=2023;
export function validPeriod(p){return typeof p==='string'&&/^20\d{2}(0[1-9]|1[0-2])$/.test(p);}
const INDEX_SCALE=18;
/** Decimal exato, sem Number e sem descartar a precisao publicada pelo IBGE. */
export function validIndex(v){return typeof v==='string'&&/^\d{1,9}(?:\.\d{1,18})?$/.test(v)&&/[1-9]/.test(v);}
export function canonicalIndex(v){
 if(!validIndex(v))return null;
 const [a,b='']=v.split('.');
 return BigInt(a).toString()+'.'+b.padEnd(INDEX_SCALE,'0');
}
function fixed(v){return BigInt(canonicalIndex(v).replace('.',''));}
export function correctedCents(cents,origin,reference){
 if(!Number.isSafeInteger(cents)||!validIndex(origin)||!validIndex(reference))return null;
 const denominator=fixed(origin),numerator=BigInt(cents)*fixed(reference);
 const negative=numerator<0n,abs=negative?-numerator:numerator;
 const rounded=(2n*abs+denominator)/(2n*denominator);
 return rounded>BigInt(Number.MAX_SAFE_INTEGER)?null:Number(negative?-rounded:rounded);
}
export function commonReference(series){
 const a=series?.IPCA||{},b=series?.INPC||{};
 return Object.keys(a).filter(p=>validPeriod(p)&&validIndex(a[p])&&validIndex(b[p])).sort().at(-1)||null;
}
export function historicalAnnual(months,year,series,reference=commonReference(series)){
 if(!Number.isInteger(year)||year<LEGACY_FIRST_YEAR||year>LEGACY_LAST_YEAR||!Array.isArray(months))return null;
 const rows=months.filter(m=>m?.month?.slice(0,4)===String(year));
 if(rows.length!==12||new Set(rows.map(m=>m.month)).size!==12||rows.some(m=>!validPeriod(m.month)||!Number.isSafeInteger(m.cents)))return null;
 const sum=values=>{
  if(!values.every(Number.isSafeInteger))return null;
  const n=values.reduce((a,b)=>a+BigInt(b),0n);
  return n>BigInt(Number.MAX_SAFE_INTEGER)||n< -BigInt(Number.MAX_SAFE_INTEGER)?null:Number(n);
 };
 const nominal=sum(rows.map(r=>r.cents));if(nominal===null)return null;
 const adjusted={};
 for(const name of ['IPCA','INPC']){
  const idx=series?.[name]||{};
  adjusted[name]=sum(rows.map(r=>correctedCents(r.cents,idx[r.month],idx[reference])));
 }
 return {year,nominal,adjusted,reference:reference||null,months:12};
}

/** UO institucional: aproximação anual de preços; não fluxo mensal. */
export const BUDGET_METRIC_LABELS=Object.freeze({
 initial:'Dotação inicial',updated:'Dotação atualizada',committed:'Empenhado',liquidated:'Liquidado',paid:'Pago'
});
export function institutionalAnnual(row,metric,series,reference=commonReference(series),currentYear=new Date().getFullYear()){
 if(!Number.isInteger(row?.year)||!Object.hasOwn(BUDGET_METRIC_LABELS,metric)||row.year>currentYear)return null;
 const nominal=row.status==='review_zero'?null:Number.isSafeInteger(row.cents?.[metric])?row.cents[metric]:null;
 const partial=row.year===currentYear;
 const sourceMonth=typeof row.sourceDate==='string'?row.sourceDate.slice(0,7).replace('-',''):'';
 const origin=partial?(validPeriod(reference)&&validPeriod(sourceMonth)&&sourceMonth.startsWith(String(row.year))&&reference.startsWith(String(row.year))?(reference<sourceMonth?reference:sourceMonth):null):String(row.year)+'12';
 const adjusted={};
 for(const name of ['IPCA','INPC']){
  const idx=series?.[name]||{};
  adjusted[name]=validPeriod(reference)&&validPeriod(origin)&&reference>=origin?correctedCents(nominal,idx[origin],idx[reference]):null;
 }
 return {year:row.year,nominal,adjusted,reference:reference||null,origin,partial,sourceDate:row.sourceDate,review:row.status==='review_zero'};
}
export function buildHistoricalRows({annual,legacy,series,scope='institution',metric='committed',reference=commonReference(series),currentYear=new Date().getFullYear()}={}){
 if(scope==='campus'){
  return Array.from({length:LEGACY_LAST_YEAR-LEGACY_FIRST_YEAR+1},(_,i)=>
   historicalAnnual(legacy?.months,LEGACY_FIRST_YEAR+i,series,reference)||
   {year:LEGACY_FIRST_YEAR+i,nominal:null,adjusted:{IPCA:null,INPC:null},reference,months:0});
 }
 if(!Object.hasOwn(BUDGET_METRIC_LABELS,metric))return [];
 const byYear=new Map((annual?.years||[]).map(r=>[r.year,r]));
 return Array.from({length:Math.max(0,currentYear-HISTORICAL_FIRST_YEAR+1)},(_,i)=>{
  const year=HISTORICAL_FIRST_YEAR+i;
  return institutionalAnnual(byYear.get(year),metric,series,reference,currentYear)||
   {year,nominal:null,adjusted:{IPCA:null,INPC:null},reference,partial:year===currentYear,missing:true};
 });
}

/** Uma única agregação monetária, usada no navegador e na validação da coleta. */
export const SIOP_DETAIL_DIMENSIONS=Object.freeze(['action','program','group']);
export const SIOP_NATURE_DETAIL_DIMENSIONS=Object.freeze([...SIOP_DETAIL_DIMENSIONS,'economicCategory','applicationMode','element']);
export const SIOP_NATURE_GRANULARITY='nd6';
/** Legado e granularidade nova coexistem no mesmo catálogo, nunca no mesmo ano. */
export function detailYearDimensions(detail){
 if(detail?.granularity===SIOP_NATURE_GRANULARITY)return SIOP_NATURE_DETAIL_DIMENSIONS;
 return detail?.granularity===undefined?SIOP_DETAIL_DIMENSIONS:null;
}
export function safeBudgetSum(values){
 if(!values.every(Number.isSafeInteger))throw Error('invalid_detail_totals');
 const n=values.reduce((a,b)=>a+BigInt(b),0n);
 if(n>BigInt(Number.MAX_SAFE_INTEGER)||n< -BigInt(Number.MAX_SAFE_INTEGER))throw Error('invalid_detail_totals');
 return Number(n);
}
export function summarizeDetailRows(rows){
 return {items:safeBudgetSum(rows.map(r=>r.items)),cents:Object.fromEntries(Object.keys(BUDGET_METRIC_LABELS).map(k=>[k,safeBudgetSum(rows.map(r=>r.cents[k]))]))};
}
export function detailGroupKey(r){return JSON.stringify(SIOP_DETAIL_DIMENSIONS.map(d=>r[d]));}
export function detailRowKey(r,dimensions){return JSON.stringify(dimensions.map(d=>r[d]));}
export function rollupDetailRows(rows){
 const groups=new Map();
 for(const r of rows){const key=detailGroupKey(r),g=groups.get(key)||[];g.push(r);groups.set(key,g);}
 return [...groups.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([key,group])=>({...Object.fromEntries(SIOP_DETAIL_DIMENSIONS.map((d,i)=>[d,JSON.parse(key)[i]])),...summarizeDetailRows(group)}));
}
export function detailMatchesAnnual(detail,annual){
 if(!detail||!annual||detail.year!==annual.year||annual.year<2024||annual.method!=='sparql_decimal'||
  detail.sourceDate!==annual.sourceDate||!Array.isArray(detail.rows)||!detail.rows.length)return false;
 try{
  const dimensions=detailYearDimensions(detail);if(!dimensions)return false;
  const keys=new Set();
  for(const r of detail.rows){
   const key=detailRowKey(r,dimensions);
   if(keys.has(key)||!Number.isSafeInteger(r.items)||r.items<=0||
    !dimensions.every(d=>r[d]===null||typeof r[d]==='string'&&observedCode(r[d],d)===r[d]))return false;
   keys.add(key);
  }
  const total=summarizeDetailRows(detail.rows);
  return total.items===annual.items&&Object.keys(BUDGET_METRIC_LABELS).every(k=>total.cents[k]===annual.cents?.[k]);
 }catch{return false;}
}
const NATURE_VIEW_DIMENSIONS=Object.freeze(['nd4','nd6']);
const ALL_DETAIL_FILTERS=Object.freeze([...SIOP_DETAIL_DIMENSIONS,...NATURE_VIEW_DIMENSIONS]);
export function detailFilterDimensions(detail){
 return detail?.granularity===SIOP_NATURE_GRANULARITY?ALL_DETAIL_FILTERS:SIOP_DETAIL_DIMENSIONS;
}
export function detailNatureCode(r,dimension){
 const fields=['economicCategory','group','applicationMode',...(dimension==='nd6'?['element']:[])];
 if(!NATURE_VIEW_DIMENSIONS.includes(dimension)||fields.some(d=>typeof r[d]!=='string'||observedCode(r[d],d)!==r[d]))return null;
 return fields.map(d=>r[d]).join('');
}
const detailValue=(r,d)=>NATURE_VIEW_DIMENSIONS.includes(d)?detailNatureCode(r,d):r[d];
export function institutionalDotationComparable(dimension,filters={}){
 return dimension!=='nd6'&&!Object.hasOwn(filters,'nd6');
}
export function filterDetailRows(rows,filters={},except=null){
 return rows.filter(r=>ALL_DETAIL_FILTERS.every(d=>d===except||!Object.hasOwn(filters,d)||filters[d].includes(detailValue(r,d))));
}
export function detailLabel(dictionary,year,dimension,code){
 if(code===null)return 'Não informado';
 if(NATURE_VIEW_DIMENSIONS.includes(dimension)){
  if(dimension==='nd6'&&code.endsWith('00'))return code+' · Elemento 00 (sem detalhamento)';
  const kind=dimension==='nd6'?'element':'group',part=dimension==='nd6'?code.slice(4):code.slice(1,2);
  const label=referenceFor(dictionary,{kind:'observed',year:String(year),code:part},kind);
  return label?code+' · '+label:code;
 }
 const label=referenceFor(dictionary,{kind:'observed',year:String(year),code},dimension);
 return label?code+' · '+label:code+' · descrição indisponível';
}
export function detailFacets(rows,filters,dimension,dictionary,year){
 if(!ALL_DETAIL_FILTERS.includes(dimension))return [];
 const compatible=filterDetailRows(rows,filters,dimension);
 return [...new Set(rows.map(r=>detailValue(r,dimension)))].sort((a,b)=>String(a??'~').localeCompare(String(b??'~'))).map(code=>({
  code,label:detailLabel(dictionary,year,dimension,code),
  compatible:compatible.filter(r=>detailValue(r,dimension)===code).length
 }));
}
export function groupDetailRows(rows,dimension,dictionary,year,metric='committed'){
 if(![...ALL_DETAIL_FILTERS,'combination'].includes(dimension)||!Object.hasOwn(BUDGET_METRIC_LABELS,metric)||
  dimension==='nd6'&&['initial','updated'].includes(metric))return [];
 const groups=new Map();
 for(const r of rows){
  const value=detailValue(r,dimension);
  const key=dimension==='combination'?detailGroupKey(r):JSON.stringify(value);
  const label=dimension==='combination'?SIOP_DETAIL_DIMENSIONS.map(d=>detailLabel(dictionary,year,d,r[d])).join(' / '):detailLabel(dictionary,year,dimension,value);
  if(!groups.has(key))groups.set(key,{key,label,rows:[]});
  groups.get(key).rows.push(r);
 }
 return [...groups.values()].map(g=>{
  const total=summarizeDetailRows(g.rows);
  if(dimension==='nd6'){total.cents.initial=null;total.cents.updated=null;}
  return {key:g.key,label:g.label,...total};
 }).sort((a,b)=>b.cents[metric]-a.cents[metric]||a.label.localeCompare(b.label,'pt-BR'));
}
