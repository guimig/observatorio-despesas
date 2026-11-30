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
