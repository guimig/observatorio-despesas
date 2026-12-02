import {readFile,writeFile,rename,unlink} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {fetchTenderItems} from './pncp-tender-items.mjs';
import {readProcurement} from './procurement-store.mjs';
import {inScopePurchaseId} from './collection-scope.mjs';
import {validateResults,fetchItemResults,applyItemResults,planItemResults,resultKey} from './pncp-item-results.mjs';
import {readOperationalState,saveOperationalState} from './operational-state.mjs';
import {pncpRestricted,pncpAttemptKey,pncpAttemptCooling,recordPncpFailure} from './pncp-recovery-control.mjs';
import {assertPublicSafe} from './privacy.mjs';
import {validatePublishedData} from './store.mjs';
import {buildIntegratedIndex} from '../assets/integrated-trajectory.js';
import {buildItemRelationRecovery,tenderResultTarget} from './item-relation-recovery.mjs';
const path='data/procurement/tender-items.json';
const ID=/^(10635424000186|10635424000348)-1-\d{6}\/20\d{2}$/;
export function validateTenderCatalog(data,notices){
 assertPublicSafe(data);
 if(data?.schema_version!==1||!Array.isArray(data.procedures)||
  Object.keys(data).some(k=>!['schema_version','procedures'].includes(k)))throw Error('Catalogo de itens invalido');
 const allowed=new Set(notices.map(n=>n.pncpId)),seen=new Set();
 for(const p of data.procedures){
  if(!ID.test(p.pncpId)||!allowed.has(p.pncpId)||seen.has(p.pncpId)||
    !/^20\d{2}-\d{2}-\d{2}$/.test(p.checkedAt)||!Array.isArray(p.items)||
    Object.keys(p).some(k=>!['pncpId','checkedAt','items'].includes(k)))throw Error('Procedimento de itens invalido');
  seen.add(p.pncpId);const nums=new Set();
  for(const item of p.items){
   if(item.pncpId!==p.pncpId||item.scope!=='ifc_tendered'||
    !Number.isSafeInteger(item.number)||item.number<1||nums.has(item.number)||
    !Number.isFinite(item.quantity)||item.quantity<0||item.quantity>1e12||
    typeof item.description!=='string'||!item.description||item.description.length>240||
    Object.keys(item).some(k=>!['pncpId','number','description','quantity','scope','results'].includes(k)))
    throw Error('Item de licitacao invalido');
   if(Object.hasOwn(item,'results'))validateResults(item.results);
   nums.add(item.number);
  }
 }
 return data;
}
export function planTenderItems(notices,procedures,limit=5,slot=0,priorityPurchases=new Set(),relationPurchases=new Set(),{state={},now=new Date(),report=()=>{}}={}){
 if(!Number.isSafeInteger(limit)||limit<1||limit>10||!Number.isSafeInteger(slot)||slot<0)throw Error('Limite ou rodada invalida');
 const known=new Set(procedures.map(p=>p.pncpId));
 const all=notices.filter(n=>inScopePurchaseId(n.pncpId)&&!known.has(n.pncpId));
 const pending=all.filter(n=>!pncpAttemptCooling(state,pncpAttemptKey('catalog',n.pncpId),now))
  .sort((a,b)=>a.pncpId.localeCompare(b.pncpId));
 report({pending:all.length,eligible:pending.length,cooling:all.length-pending.length});
 if(!pending.length)return [];
 // Alternar o ponto inicial a cada dia impede que uma falha persistente bloqueie o acervo.
 const start=slot%pending.length;
 const rotated=pending.slice(start).concat(pending.slice(0,start));
 const quota=Math.max(1,Math.floor(limit/2));
 const directed=rotated.filter(n=>relationPurchases.has(n.pncpId)).slice(0,Math.min(2,Math.floor(quota/2)));
 const priority=[...directed,...rotated.filter(n=>priorityPurchases.has(n.pncpId)&&!directed.includes(n))].slice(0,quota);
 return [...priority,...rotated.filter(n=>!priority.includes(n))].slice(0,limit);
}
/** Executa as duas filas dentro dos limites já existentes. Uma restrição
 * da fonte interrompe AMBAS as filas; sucessos anteriores são preservados. */
export async function collectTenderEvidence(data,plan,{state={},planResults,fetchTender=fetchTenderItems,
 fetchResults=fetchItemResults,clock=()=>Date.now(),warn=message=>console.warn(message)}={}){
 let success=0,failed=0,stopReason=null,catalogFailedAttempts=0,resultFailedAttempts=0;
 const today=()=>new Date(clock()).toISOString().slice(0,10);
 for(const notice of plan){
  const key=pncpAttemptKey('catalog',notice.pncpId);
  try{
   const items=await fetchTender(notice.pncpId);
   data.procedures.push({pncpId:notice.pncpId,checkedAt:today(),items});
   delete state[key];success++;
  }catch(e){
   failed++;warn('Falha na consulta de itens; dados parciais descartados.');
   if(pncpRestricted(e)){stopReason='http_'+e.status;break;}
   if(recordPncpFailure(state,key,e,new Date(clock())))catalogFailedAttempts++;
  }
 }
 const resultsDeferred=stopReason!==null;
 const resultPlan=resultsDeferred?[]:planResults();
 const deadline=clock()+6*60*1000;
 let resultSuccess=0,resultFailed=0,resultChanged=0,resultRows=0;
 for(const item of resultPlan){
  if(clock()>=deadline){stopReason='time_budget';break;}
  const key=pncpAttemptKey('result',item.pncpId,item.number);
  try{
   const results=await fetchResults(item);
   const next=applyItemResults(item,results);
   const procedure=data.procedures.find(p=>p.pncpId===item.pncpId);
   const idx=procedure.items.findIndex(i=>i.number===item.number);
   if(next!==item){procedure.items[idx]=next;resultChanged++}
   delete state[key];delete state[resultKey(item)];state[resultKey(next)]=today();
   resultSuccess++;resultRows+=results.length;
  }catch(e){
   resultFailed++;warn('Consulta de resultados PNCP nao concluida.');
   if(pncpRestricted(e)){stopReason='http_'+e.status;break;}
   if(recordPncpFailure(state,key,e,new Date(clock())))resultFailedAttempts++;
  }
 }
 return {success,failed,resultPlan,resultSuccess,resultFailed,resultChanged,resultRows,stopReason,
  catalogFailedAttempts,resultFailedAttempts,resultsDeferred};
}
async function main(){
 const notices=JSON.parse(await readFile('data/procurement/notices.json','utf8')).notices;
 let data;try{data=JSON.parse(await readFile(path,'utf8'))}
 catch(e){if(e.code==='ENOENT')data={schema_version:1,procedures:[]};else throw e}
 validateTenderCatalog(data,notices);
 const slot=Math.floor(Date.now()/43200000);
 const contracts=(await readProcurement(process.cwd()))?.contracts||[];
 const priorityPurchases=new Set(contracts.filter(c=>c.unitCode==='158459'||c.process?.startsWith('23349.')||c.commitmentRefs?.length||c.commitmentContext?.length).map(c=>c.procurementId));
 const {months}=await validatePublishedData(process.cwd());
 const optional=async(path,key)=>{try{return JSON.parse(await readFile(path,'utf8'))[key]||[]}
  catch(e){if(e.code==='ENOENT')return [];throw e;}};
 const [atas,arpDetails]=await Promise.all([optional('data/procurement/atas.json','atas'),optional('data/procurement/ata-participants.json','details')]);
 const recovery=()=>buildItemRelationRecovery(buildIntegratedIndex({months,contracts,notices,atas,arpDetails,tender:data}));
 const before=recovery();
 const statePath=process.env.PNCP_RESULT_STATE_PATH;
 const state=await readOperationalState(statePath);
 let catalogPlanning,resultPlanning;
 const plan=planTenderItems(notices,data.procedures,Number(process.env.PNCP_TENDER_ITEMS_LIMIT||5),slot,priorityPurchases,before.priorityPurchases,{state,report:r=>catalogPlanning=r});
 const planResults=relation=>planItemResults(data.procedures,{state,limit:Number(process.env.PNCP_RESULT_LIMIT||15),slot,priorityTargets:relation.priorityResults,report:r=>resultPlanning=r});
 const preview=planResults(before);
 console.log('R13: controle de tentativas PNCP (somente contagens): '+JSON.stringify({catalogPlanning,resultPlanning}));
 console.log('R5: lacunas relacionais de itens (somente contagens): '+JSON.stringify({...before.report,
  selectedPurchases:plan.filter(n=>before.priorityPurchases.has(n.pncpId)).length,
  selectedResults:preview.filter(i=>before.priorityResults.has(tenderResultTarget(i.pncpId,i.number))).length,
  plannedResults:preview.length}));
 console.log('Itens licitados: '+JSON.stringify({totalNotices:notices.length,srpNotices:notices.filter(n=>n.srp===true).length,already:data.procedures.length,selected:plan.length,remaining:notices.filter(n=>inScopePurchaseId(n.pncpId)&&!data.procedures.some(p=>p.pncpId===n.pncpId)).length}));
 if(process.argv.includes('--dry-run'))return;
 let updated=before;
 const collected=await collectTenderEvidence(data,plan,{state,planResults:()=>{
   updated=recovery();return planResults(updated);
 }});
 const {success,failed,resultPlan,resultSuccess,resultFailed,resultChanged,resultRows,stopReason}=collected;
 console.log('R13: execução PNCP (somente contagens): '+JSON.stringify({stopReason,catalogFailedAttempts:collected.catalogFailedAttempts,resultFailedAttempts:collected.resultFailedAttempts,resultsDeferred:collected.resultsDeferred}));
 if(success||resultChanged){
  data.procedures.sort((a,b)=>a.pncpId.localeCompare(b.pncpId));
  validateTenderCatalog(data,notices);
  try{await writeFile(path+'.tmp',JSON.stringify(data)+'\n');await rename(path+'.tmp',path)}
  catch(e){await unlink(path+'.tmp').catch(()=>{});throw e}
 }
 await saveOperationalState(statePath,state);
 const after=recovery();
 console.log('R5: resultado relacional (somente contagens): '+JSON.stringify({before:before.report,after:after.report,
  selectedResults:resultPlan.filter(i=>updated.priorityResults.has(tenderResultTarget(i.pncpId,i.number))).length}));
 console.log('Resultados PNCP (contagens): '+JSON.stringify({planned:resultPlan.length,success:resultSuccess,failed:resultFailed,changed:resultChanged,rows:resultRows,checked:data.procedures.reduce((n,p)=>n+p.items.filter(i=>Object.hasOwn(i,'results')).length,0)}));
 console.log('Itens licitados: '+JSON.stringify({success,failed,procedures:data.procedures.length,
  items:data.procedures.reduce((n,p)=>n+p.items.length,0)}));
}
if(process.argv[1]===fileURLToPath(import.meta.url))
 main().catch(e=>{console.error(e.message);process.exitCode=1});
