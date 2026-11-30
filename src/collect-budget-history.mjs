/** Campanha agregada de homologacao, sem novos documentos ou publicacao Pages. */
import {pathToFileURL} from 'node:url';
import {brazilMonth} from './collection-scope.mjs';
import {probeBudget} from './probe-siop-budget.mjs';
import {HISTORICAL_FIRST_YEAR,validPeriod,validIndex,commonReference} from '../assets/budget-history.js';
import {ANNUAL_PATH,INDEX_PATH,emptyAnnual,annualStatus,validateAnnual,validateIndices,validateIndexSeries,readCatalog,writeChanged} from './budget-history-store.mjs';

export const SIDRA=Object.freeze({
 IPCA:'https://apisidra.ibge.gov.br/values/t/1737/n1/all/v/2266/p/all',
 INPC:'https://apisidra.ibge.gov.br/values/t/1736/n1/all/v/2289/p/all'
});
export function parseIndices(payload,now=new Date()){
 if(!Array.isArray(payload)||payload.length<2||payload.length>2000)throw Error('invalid_sidra');
 const latest=brazilMonth(now).replace('-',''),values={};
 for(const row of payload.slice(1)){
  if(!row||typeof row!=='object'||Array.isArray(row))throw Error('invalid_sidra');
  const periods=Object.entries(row).filter(([k,v])=>/^D\d+C$/.test(k)&&validPeriod(v));
  if(periods.length!==1)continue;
  const p=periods[0][1];if(p<'200912'||p>latest)continue;
  const value=String(row.V??'').replace(',','.');
  if(!validIndex(value))throw Error('invalid_sidra');
  if(Object.hasOwn(values,p)&&values[p]!==value)throw Error('divergent_sidra');
  values[p]=value;
 }
 return validateIndexSeries(Object.fromEntries(Object.entries(values).sort(([a],[b])=>a.localeCompare(b))),now);
}
export async function fetchIndices(name,{fetchFn=fetch,now=new Date()}={}){
 if(!Object.hasOwn(SIDRA,name))throw Error('unknown_sidra');
 const r=await fetchFn(SIDRA[name],{headers:{Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(25000)});
 if(!r.ok)throw Error('sidra_http');
 const reader=r.body?.getReader();if(!reader)throw Error('sidra_body');
 const chunks=[];let bytes=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;
  bytes+=value.length;if(bytes>512*1024){await reader.cancel();throw Error('sidra_size');}chunks.push(value);}}
 finally{reader.releaseLock();}
 return parseIndices(JSON.parse(Buffer.concat(chunks).toString('utf8')),now);
}
export function plannedYears(annual,now=new Date(),{refresh=false}={}){
 const current=Number(brazilMonth(now).slice(0,4)),known=new Set(annual.years.map(r=>r.year));
 const years=Array.from({length:current-HISTORICAL_FIRST_YEAR+1},(_,i)=>current-i);
 // Recentes e lacunas primeiro. Reconsulta integral antiga sob comando explicito.
 return years.filter(y=>refresh||y>=current-2||!known.has(y)).slice(0,18);
}
export async function collectBudgetHistory({root=process.cwd(),now=new Date(),query=probeBudget,getIndices=fetchIndices,clock=Date.now,refresh=false,dryRun=false}={}){
 const previous=await readCatalog(root,ANNUAL_PATH,d=>validateAnnual(d,now))||emptyAnnual();
 const oldIndices=await readCatalog(root,INDEX_PATH,d=>validateIndices(d,now));
 const years=plannedYears(previous,now,{refresh});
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
 let indices=oldIndices;const indexStatus={},series={};
 for(const name of Object.keys(SIDRA)){
  try{
   const fresh=validateIndexSeries(await getIndices(name,{now}),now);
   const old=oldIndices?.series?.[name];
   if(old&&Object.keys(old).some(p=>!Object.hasOwn(fresh,p)))throw Error('sidra_regression');
   series[name]=fresh;indexStatus[name]='observed';
  }catch{if(oldIndices?.series?.[name])series[name]=oldIndices.series[name];indexStatus[name]=series[name]?'previous_preserved':'unavailable';}
 }
 if(series.IPCA&&series.INPC){const candidate={schemaVersion:1,source:'SIDRA_IBGE',series};validateIndices(candidate,now);indices=candidate;}
 const changedAnnual=annual.years.length>0&&await writeChanged(root,ANNUAL_PATH,previous,annual,d=>validateAnnual(d,now));
 const changedIndices=!!indices&&await writeChanged(root,INDEX_PATH,oldIndices,indices,d=>validateIndices(d,now));
 return {yearsAttempted:statuses.length,yearsStored:annual.years.length,statuses,indexStatus,
  reference:commonReference(indices?.series),changedAnnual,changedIndices,changed:changedAnnual||changedIndices};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const r=await collectBudgetHistory({dryRun:process.argv.includes('--dry-run'),refresh:process.argv.includes('--refresh')});
  console.log('Historico orcamentario (sem homologacao): '+JSON.stringify(r));
  if(!process.argv.includes('--dry-run')&&!r.yearsStored&&!r.reference)process.exitCode=1;
 }catch{console.error('Historico orcamentario: falha de validacao ou armazenamento.');process.exitCode=1;}
}
