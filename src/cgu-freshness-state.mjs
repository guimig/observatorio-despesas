/** Snapshot operacional minimo: uma observacao por dia ou mudanca material.
 * Nunca guarda HTML, credencial, resposta documental ou historico duplicado. */
import {readFile,stat,mkdir,writeFile,rename,unlink,appendFile} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {SOURCE_URL,SOURCE_DATASET,brazilDay,fetchCguFreshness,freshnessSummary} from './cgu-freshness.mjs';
import {validCivilDay,availabilityPolicy} from './cgu-availability.mjs';
export const CGU_STATUS_PATH='data/operational/cgu-status.json';
const MAX_BYTES=4096;
const reasons=new Set(['body_limit_or_shape','ambiguous_dataset','dataset_not_found','unexpected_columns','invalid_declared_date','invalid_optional_date','unexpected_content_type','transport_or_timeout','date_regression','stale_or_invalid_metadata']);
const validReason=x=>typeof x==='string'&&(reasons.has(x)||/^http_[1-5]\d{2}$/.test(x));
const exactKeys=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k));
const stamp=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
function validObserved(x){
 return exactKeys(x,['checkedAt','declaredThrough','nextPlannedDate','processingThrough'])&&stamp(x.checkedAt)&&
  validCivilDay(x.declaredThrough)&&x.declaredThrough<=brazilDay(new Date(x.checkedAt))&&
  ['nextPlannedDate','processingThrough'].every(k=>x[k]===undefined||validCivilDay(x[k]));
}
export function validateFreshnessState(x){
 if(!exactKeys(x,['schemaVersion','dataset','source','status','checkedAt','reason','lastObserved'])||
  x.schemaVersion!==1||x.dataset!==SOURCE_DATASET||x.source!==SOURCE_URL||!stamp(x.checkedAt)||
  !['observed','unknown'].includes(x.status)||
  (x.status==='unknown'?!validReason(x.reason):x.reason!==undefined||!x.lastObserved)||
  (x.lastObserved!==undefined&&(!validObserved(x.lastObserved)||x.lastObserved.checkedAt>x.checkedAt))||
  (x.status==='observed'&&x.lastObserved.checkedAt!==x.checkedAt))
  throw Error('Estado de atualidade CGU invalido');
 return x;
}
export async function readFreshnessState(root=process.cwd()){
 const path=join(root,CGU_STATUS_PATH);
 try{
  if((await stat(path)).size>MAX_BYTES)throw Error('Estado de atualidade excede limite');
  return validateFreshnessState(JSON.parse(await readFile(path,'utf8')));
 }catch(e){if(e.code==='ENOENT')return null;throw e;}
}
function observationForSummary(observed){
 return observed?{...observed,status:'observed',dataset:SOURCE_DATASET}:null;
}
export function currentFreshness(state,{now=new Date()}={}){
 if(!state)return {status:'unknown',reason:'not_recorded',declaredThrough:null,delayDays:null};
 validateFreshnessState(state);
 if(state.status==='unknown')return {status:'unknown',reason:state.reason,declaredThrough:null,delayDays:null};
 return freshnessSummary(observationForSummary(state.lastObserved),{now});
}
export function policyFromState(state,now=new Date()){
 return availabilityPolicy({today:brazilDay(now),declaredThrough:currentFreshness(state,{now}).declaredThrough});
}
export function nextFreshnessState(previous,observation,{now=new Date()}={}){
 if(previous)validateFreshnessState(previous);
 if(previous&&Date.parse(previous.checkedAt)>now.getTime())throw Error('Relogio anterior ao checkpoint de atualidade');
 const summary=freshnessSummary(observation,{now,previous:observationForSummary(previous?.lastObserved)});
 let next={schemaVersion:1,dataset:SOURCE_DATASET,source:SOURCE_URL,status:summary.status,checkedAt:now.toISOString()};
 if(summary.status==='observed'){
  next.lastObserved={checkedAt:next.checkedAt,declaredThrough:summary.declaredThrough};
  for(const k of ['nextPlannedDate','processingThrough'])if(observation[k]!==undefined)next.lastObserved[k]=observation[k];
 }else{
  next.reason=validReason(summary.reason)?summary.reason:'stale_or_invalid_metadata';
  if(previous?.lastObserved)next.lastObserved=previous.lastObserved;
 }
 validateFreshnessState(next);
 const withoutTime=x=>JSON.stringify({...x,checkedAt:null,...(x.lastObserved?{lastObserved:{...x.lastObserved,checkedAt:null}}:{})});
 if(previous&&brazilDay(new Date(previous.checkedAt))===brazilDay(now)&&withoutTime(previous)===withoutTime(next))return previous;
 return next;
}
export async function recordFreshness({root=process.cwd(),now=new Date(),observe=fetchCguFreshness}={}){
 const previous=await readFreshnessState(root),observation=await observe({now});
 const state=nextFreshnessState(previous,observation,{now}),changed=state!==previous;
 if(changed){
  const path=join(root,CGU_STATUS_PATH),content=JSON.stringify(state)+'\n';
  if(Buffer.byteLength(content)>MAX_BYTES)throw Error('Estado de atualidade excede limite');
  await mkdir(dirname(path),{recursive:true});
  try{await writeFile(path+'.tmp',content);await rename(path+'.tmp',path);}
  catch(e){await unlink(path+'.tmp').catch(()=>{});throw e;}
 }
 return {state,changed,summary:currentFreshness(state,{now})};
}
async function main(){
 const {state,changed,summary}=await recordFreshness();
 const report={status:summary.status,reason:summary.reason||null,declaredThrough:summary.declaredThrough,lastObserved:state.lastObserved?.declaredThrough||null,changed};
 console.log('CGU atualidade oficial (checkpoint): '+JSON.stringify(report));
 if(process.env.GITHUB_OUTPUT)await appendFile(process.env.GITHUB_OUTPUT,'declared_through='+(summary.declaredThrough||'')+'\n');
 if(process.env.GITHUB_STEP_SUMMARY)await appendFile(process.env.GITHUB_STEP_SUMMARY,'CGU atualidade declarada: '+JSON.stringify(report)+'\n');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 main().catch(()=>{console.error('Monitor de atualidade CGU: checkpoint invalido ou falha de gravacao.');process.exitCode=1;});
