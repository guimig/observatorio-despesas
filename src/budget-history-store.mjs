/** Catalogos agregados canonicos; validacao compartilhada por coleta, CI e Pages. */
import {readFile,mkdir,writeFile,rename,unlink} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {assertPublicSafe} from './privacy.mjs';
import {FIRST_YEAR,brazilMonth} from './collection-scope.mjs';
import {METRICS} from './probe-siop-budget.mjs';
import {DECIMAL_METHOD,validateDetailCatalog} from './siop-detail-data.mjs';
import {HISTORICAL_FIRST_YEAR,LEGACY_FIRST_YEAR,LEGACY_LAST_YEAR,validPeriod,validIndex,commonReference} from '../assets/budget-history.js';

export const ANNUAL_PATH='data/siop/annual.json';
export const DETAIL_PATH='data/siop/details.json';
export const INDEX_PATH='data/sidra/indices.json';
export const LEGACY_PATH='data/historical/araquari-monthly.json';
const metricKeys=Object.keys(METRICS);
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const fail=()=>{throw Error('Catalogo historico invalido');};
const dateOk=(s,now)=>{
 if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;
 const date=new Date(s+'T00:00:00Z'),today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===s&&s<=today;
};
export const emptyAnnual=()=>({schemaVersion:1,source:'SIOP',uo:'26422',years:[]});
export function annualStatus(year,cents){
 return year===HISTORICAL_FIRST_YEAR&&cents?.committed===0?'review_zero':'observed_not_homologated';
}
export function validateAnnual(d,now=new Date()){
 assertPublicSafe(d);
 if(!exact(d,['schemaVersion','source','uo','years'])||d.schemaVersion!==1||d.source!=='SIOP'||d.uo!=='26422'||!Array.isArray(d.years))fail();
 let last=HISTORICAL_FIRST_YEAR-1;const current=Number(brazilMonth(now).slice(0,4));
 for(const r of d.years){
  if(!(exact(r,['year','sourceDate','items','cents','status'])||
    exact(r,['year','sourceDate','items','cents','status','method'])&&r.method===DECIMAL_METHOD)||!Number.isInteger(r.year)||r.year<=last||r.year>current||!dateOk(r.sourceDate,now)||
   !Number.isSafeInteger(r.items)||r.items<=0||!exact(r.cents,metricKeys)||
   !metricKeys.every(k=>Number.isSafeInteger(r.cents[k])||(r.year<FIRST_YEAR&&r.cents[k]===null))||
   metricKeys.every(k=>r.cents[k]===null)||r.status!==annualStatus(r.year,r.cents))fail();
  last=r.year;
 }
 return d;
}
export function validateIndexSeries(s,now=new Date()){
 const latest=brazilMonth(now).replace('-','');
 if(!s||typeof s!=='object'||Array.isArray(s)||!Object.keys(s).length||
  Object.entries(s).some(([p,v])=>!validPeriod(p)||p<'200912'||p>latest||!validIndex(v))||
  Object.keys(s).length>1200||!Object.hasOwn(s,'200912'))fail();
 const last=Object.keys(s).sort().at(-1);
 for(let d=new Date('2009-12-01T00:00:00Z');;d.setUTCMonth(d.getUTCMonth()+1)){
  const p=d.toISOString().slice(0,7).replace('-','');if(p>last)break;
  if(!Object.hasOwn(s,p))fail();
 }
 return s;
}
export function validateIndices(d,now=new Date()){
 assertPublicSafe(d);
 if(!exact(d,['schemaVersion','source','series'])||d.schemaVersion!==1||d.source!=='SIDRA_IBGE'||!exact(d.series,['IPCA','INPC']))fail();
 for(const s of Object.values(d.series))validateIndexSeries(s,now);
 if(!commonReference(d.series))fail();
 return d;
}
export function validateLegacy(d){
 assertPublicSafe(d);
 if(!exact(d,['schemaVersion','source','unit','metric','snapshotAt','originCommit','originBlob','months'])||
  d.schemaVersion!==1||d.source!=='CGU_DOWNLOAD'||d.unit!=='158459'||d.metric!=='monthly_commitment_movements'||
  typeof d.snapshotAt!=='string'||!Number.isFinite(Date.parse(d.snapshotAt))||
  !/^[a-f0-9]{40}$/.test(d.originCommit)||!/^[a-f0-9]{40}$/.test(d.originBlob)||!Array.isArray(d.months)||
  d.months.length!==(LEGACY_LAST_YEAR-LEGACY_FIRST_YEAR+1)*12||LEGACY_LAST_YEAR>=FIRST_YEAR)fail();
 let cursor=0;
 for(let year=LEGACY_FIRST_YEAR;year<=LEGACY_LAST_YEAR;year++)for(let m=1;m<=12;m++){
  const r=d.months[cursor++];
  if(!exact(r,['month','cents','records'])||r.month!==String(year)+String(m).padStart(2,'0')||
   !Number.isSafeInteger(r.cents)||!Number.isSafeInteger(r.records)||r.records<0||(r.records===0&&r.cents!==0))fail();
 }
 return d;
}
export async function readCatalog(root,path,validate){
 try{return validate(JSON.parse(await readFile(join(root,path),'utf8')));}
 catch(e){if(e.code==='ENOENT')return null;throw e;}
}
export async function writeChanged(root,path,previous,next,validate){
 validate(next);if(JSON.stringify(previous)===JSON.stringify(next))return false;
 const file=join(root,path),tmp=file+'.tmp';await mkdir(dirname(file),{recursive:true});
 try{await writeFile(tmp,JSON.stringify(next)+'\n');await rename(tmp,file);}
 catch(e){await unlink(tmp).catch(()=>{});throw e;}
 return true;
}
export async function validateBudgetHistory(root=process.cwd(),now=new Date(),{load=(path,validate)=>readCatalog(root,path,validate)}={}){
 const [annual,indices,legacy,detail]=await Promise.all([
  load(ANNUAL_PATH,d=>validateAnnual(d,now)),
  load(INDEX_PATH,d=>validateIndices(d,now)),
  load(LEGACY_PATH,validateLegacy),load(DETAIL_PATH,d=>d)]);
 const details=validateDetailCatalog(detail,annual);
 return {annual,indices,legacy,details};
}
