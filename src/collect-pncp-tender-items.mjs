import {readFile,writeFile,rename,unlink} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {requestPublicJSON} from './procurement.mjs';
import {fetchTenderItems,tenderCatalogFailureReason,validPublishedTenderDescription} from './pncp-tender-items.mjs';
import {readProcurement} from './procurement-store.mjs';
import {inScopePurchaseId} from './collection-scope.mjs';
import {validateResults,fetchItemResults,applyItemResults,planItemResults,resultKey} from './pncp-item-results.mjs';
import {readOperationalState,saveOperationalState,stateKey,effectiveDay,validDay} from './operational-state.mjs';
import {pncpRestricted,pncpAttemptKey,pncpAttemptCooling,recordPncpFailure} from './pncp-recovery-control.mjs';
import {assertPublicSafe} from './privacy.mjs';
import {validatePublishedData} from './store.mjs';
import {buildIntegratedIndex} from '../assets/integrated-trajectory.js';
import {buildContractRelationRecovery} from './contract-relation-recovery.mjs';
import {buildItemRelationRecovery,tenderResultTarget} from './item-relation-recovery.mjs';
import {focalPurchase,prioritizeFocalCatalog,prioritizeFocalResults,focalReport} from './r51-focal-tender.mjs';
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
    !validPublishedTenderDescription(item.description)||
    Object.keys(item).some(k=>!['pncpId','number','description','quantity','scope','results'].includes(k)))
    throw Error('Item de licitacao invalido');
   if(Object.hasOwn(item,'results'))validateResults(item.results);
   nums.add(item.number);
  }
 }
 return data;
}
export function planTenderItems(notices,procedures,limit=5,slot=0,priorityPurchases=new Set(),relationPurchases=new Set(),{state={},now=new Date(),report=()=>{},reviewTargets=new Map(),focalPurchases=new Set()}={}){
 if(!Number.isSafeInteger(limit)||limit<1||limit>10||!Number.isSafeInteger(slot)||slot<0)throw Error('Limite ou rodada invalida');
 const known=new Set(procedures.map(p=>p.pncpId));
 const all=notices.filter(n=>inScopePurchaseId(n.pncpId)&&!known.has(n.pncpId));
 const pending=all.filter(n=>!pncpAttemptCooling(state,pncpAttemptKey('catalog',n.pncpId),now))
  .sort((a,b)=>a.pncpId.localeCompare(b.pncpId));
 const byNotice=new Map(notices.map(n=>[n.pncpId,n])),today=now.toISOString().slice(0,10);
 const evidence=p=>{
  const row=reviewTargets.get(p.pncpId);
  // Compatibilidade com planejamentos numéricos anteriores.
  return typeof row==='number'?{distinct:row,byReason:{}}:row||{distinct:0,byReason:{}};
 };
 const reviewCandidates=procedures.filter(p=>byNotice.has(p.pncpId)&&inScopePurchaseId(p.pncpId)&&
  (!p.items.length||evidence(p).distinct>0));
 const stamp=p=>effectiveDay(p.checkedAt,state[catalogRevisionKey(p)],now);
 const sourceChanged=p=>{
  const date=byNotice.get(p.pncpId)?.sourceUpdatedAt,last=stamp(p);
  return validDay(date)&&date<=today&&validDay(last)&&date>last;
 };
 const due=reviewCandidates.filter(p=>{
  const last=stamp(p),interval=!p.items.length||sourceChanged(p)?7:30;
  return !validDay(last)||last>today||Date.parse(today)-Date.parse(last)>=interval*86400000;
 });
 const reviewEligible=due.filter(p=>!pncpAttemptCooling(state,pncpAttemptKey('catalog',p.pncpId),now));
 const rotate=xs=>xs.length?xs.slice(slot%xs.length).concat(xs.slice(0,slot%xs.length)):[];
 const within=p=>evidence(p).byReason?.within_catalog_range||0;
 // Uma atualização declarada do edital não prova mudança no catálogo,
 // mas justifica revisão antes dos 30 dias, respeitando piso de sete dias.
 // Buraco dentro do catálogo precede número acima do máximo; não presumir
 // que a numeração CGU seja a numeração da compra, nem repetir por volume.
 const ranked=rotate(reviewEligible.sort((a,b)=>a.pncpId.localeCompare(b.pncpId))).sort((a,b)=>
   Number(!b.items.length)-Number(!a.items.length)||Number(sourceChanged(b))-Number(sourceChanged(a))||
   Number(within(b)>0)-Number(within(a)>0)||evidence(b).distinct-evidence(a).distinct);
 // Até duas revisões, no máximo 1/4 do lote quando ainda há catálogos novos.
 // Nenhuma revisão desloca a reserva dirigida a novas compras.
 const reviewQuota=Math.min(ranked.length,2,pending.length?Math.floor(limit/4):limit);
 const newLimit=limit-reviewQuota;
 const reviewed=ranked.slice(0,reviewQuota).map(p=>byNotice.get(p.pncpId));
 const rotated=rotate(pending);
 const quota=Math.min(newLimit,Math.max(1,Math.floor(limit/2)));
 const directed=rotated.filter(n=>relationPurchases.has(n.pncpId)).slice(0,Math.min(2,Math.floor(quota/2)));
 const priority=[...directed,...rotated.filter(n=>priorityPurchases.has(n.pncpId)&&!directed.includes(n))].slice(0,quota);
 // Uma vaga ordinaria ainda livre, nunca desloca reserva relacional,
 // revisao, outro alvo prioritario ou cooldown. Identidade da compra apenas.
 const focalEligible=rotated.filter(n=>focalPurchases.has(n.pncpId));
 const focal=focalEligible.filter(n=>!priority.includes(n)).slice(0,Math.min(1,Math.max(0,newLimit-priority.length)));
 report({pending:all.length,eligible:pending.length,cooling:all.length-pending.length,
  reviewCandidates:reviewCandidates.length,reviewDue:due.length,reviewCooling:due.length-reviewEligible.length,reviewSelected:reviewed.length,
  emptyCatalogs:procedures.filter(p=>!p.items.length).length,
  reviewSourceChangedDue:due.filter(sourceChanged).length,reviewWithinRangeDue:due.filter(p=>within(p)>0).length,
  reviewSourceChangedSelected:reviewed.filter(n=>sourceChanged(procedures.find(p=>p.pncpId===n.pncpId))).length,
  focalPending:all.filter(n=>focalPurchases.has(n.pncpId)).length,focalEligible:focalEligible.length,focalSelected:priority.concat(focal).filter(n=>focalPurchases.has(n.pncpId)).length});
 return [...priority,...focal,...rotated.filter(n=>!priority.includes(n)&&!focal.includes(n))].slice(0,newLimit).concat(reviewed);
}
/** Checkpoint de revisão do catálogo não depende dos resultados dos itens. */
export const catalogRevisionKey=p=>stateKey(['pncp-catalog-review-v1',p.pncpId,p.checkedAt,
 p.items.map(i=>[i.number,i.description,i.quantity])]);
/** Retificação por identidade explícita e consulta integral. Não interpretar
 * omissão como cancelamento e não apagar resultados já observados. */
export function applyTenderCatalogRevision(previous,items,checkedAt,{cacheAvailable=true}={}){
 const incoming={pncpId:previous.pncpId,checkedAt,items};
 validateTenderCatalog({schema_version:1,procedures:[incoming]},[{pncpId:previous.pncpId}]);
 if(items.some(i=>Object.hasOwn(i,'results')))throw Error('Consulta de catálogo não fornece resultados');
 const prior=new Map(previous.items.map(i=>[i.number,i]));
 if(previous.items.some(i=>!items.some(x=>x.number===i.number)))throw Error('Item confirmado omitido na revisão');
 let material=false,itemsAdded=0,metadataChanged=0;
 const merged=items.map(item=>{
  const old=prior.get(item.number);
  if(!old){material=true;itemsAdded++;return item;}
  if(item.description===old.description&&item.quantity===old.quantity)return old;
  material=true;metadataChanged++;
  return Object.hasOwn(old,'results')?{...item,results:old.results}:item;
 }).sort((a,b)=>a.number-b.number);
 const changed=material||!cacheAvailable&&previous.checkedAt!==checkedAt;
 return {data:changed?{...previous,checkedAt,items:merged}:previous,changed,material,itemsAdded,metadataChanged};
}
/** A07: conta tentativas reais do transporte, inclusive retries do mesmo JSON.
 * Sem armazenar URL, corpo, identificador ou mensagem de erro. Nao muda
 * requestPublicJSON, retry, timeout, concorrencia ou politica de interrupcao. */
export function createTenderRequestTelemetry({transport=fetch,wait,clock=()=>performance.now()}={}){
 const blank=()=>({queries:0,attempts:0,responses:{},elapsedMs:0});
 const phases={catalog:blank(),result:blank()},start=clock();
 const request=kind=>{
  if(!Object.hasOwn(phases,kind))throw Error('Fase PNCP invalida');
  const p=phases[kind];
  return async url=>{
   p.queries++;const began=clock();
   const mark=key=>{p.responses[key]=(p.responses[key]||0)+1};
   try{return await requestPublicJSON(url,{...(wait?{wait}:{}),fetcher:async(...args)=>{
    p.attempts++;
    try{const response=await transport(...args);const code=response.status;
     mark(Number.isInteger(code)&&code>=100&&code<=599?String(code):'other');return response;
    }catch(error){mark('transport');throw error;}
   }});}finally{p.elapsedMs+=Math.max(0,clock()-began);}
  };
 };
 return {request,snapshot:()=>({elapsedMs:Math.round(Math.max(0,clock()-start)),phases:Object.fromEntries(Object.entries(phases).map(([k,p])=>[k,{...p,elapsedMs:Math.round(p.elapsedMs),responses:{...p.responses}}]))})};
}
/** Estoque exclusivamente observado; resultado vazio e consultado, nao pendente. */
export function summarizeTenderStock(data){
 const items=data.procedures.flatMap(p=>p.items);
 const checked=items.filter(i=>Object.hasOwn(i,'results'));
 return {catalogs:data.procedures.length,items:items.length,resultsChecked:checked.length,
  resultsPending:items.length-checked.length,resultsWithRows:checked.filter(i=>i.results.length>0).length};
}
/** Executa as duas filas dentro dos limites já existentes. Uma restrição
 * da fonte interrompe AMBAS as filas; sucessos anteriores são preservados. */
export async function collectTenderEvidence(data,plan,{state={},planResults,fetchTender=fetchTenderItems,
 fetchResults=fetchItemResults,clock=()=>Date.now(),warn=message=>console.warn(message),cacheAvailable=true,focalPurchaseId=null,getFocalResultTargets=()=>new Set()}={}){
 let success=0,failed=0,stopReason=null,catalogFailedAttempts=0,resultFailedAttempts=0;
 let catalogChanged=0,newCatalogs=0,revisedCatalogs=0,unchangedRevisions=0,itemsAdded=0,metadataChanged=0;
 const catalogFailureReasons={};let focalCatalogOutcome='not_attempted';
 const today=()=>new Date(clock()).toISOString().slice(0,10);
 for(const notice of plan){
  const key=pncpAttemptKey('catalog',notice.pncpId),focal=notice.pncpId===focalPurchaseId;
  let stage='query';
  try{
   const items=await fetchTender(notice.pncpId);
   stage='apply';
   const pos=data.procedures.findIndex(p=>p.pncpId===notice.pncpId);
   if(pos<0){
    data.procedures.push({pncpId:notice.pncpId,checkedAt:today(),items});
    newCatalogs++;catalogChanged++;
   }else{
    const old=data.procedures[pos],revision=applyTenderCatalogRevision(old,items,today(),{cacheAvailable});
    if(revision.changed){data.procedures[pos]=revision.data;catalogChanged++;}
    if(revision.material)revisedCatalogs++;else unchangedRevisions++;
    itemsAdded+=revision.itemsAdded;metadataChanged+=revision.metadataChanged;
    delete state[catalogRevisionKey(old)];state[catalogRevisionKey(revision.data)]=today();
   }
   delete state[key];success++;
   if(focal)focalCatalogOutcome='success';
  }catch(e){
   const reason=stage==='apply'?'catalog_apply_or_revision':tenderCatalogFailureReason(e);
   catalogFailureReasons[reason]=(catalogFailureReasons[reason]||0)+1;
   if(focal)focalCatalogOutcome=reason;
   failed++;warn('Falha na consulta de itens; dados parciais descartados.');
   if(pncpRestricted(e)){stopReason='http_'+e.status;break;}
   if(recordPncpFailure(state,key,e,new Date(clock())))catalogFailedAttempts++;
  }
 }
 const resultsDeferred=stopReason!==null;
 const resultPlan=resultsDeferred?[]:planResults();
 const focalTargets=getFocalResultTargets();
 const isFocal=item=>focalTargets.has(tenderResultTarget(item.pncpId,item.number));
 const focalResultOutcome={selected:resultPlan.filter(isFocal).length,successWithRows:0,successEmpty:0,failed:0,deferred:0};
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
   if(isFocal(item))focalResultOutcome[results.length?'successWithRows':'successEmpty']++;
  }catch(e){
   resultFailed++;if(isFocal(item))focalResultOutcome.failed++;warn('Consulta de resultados PNCP nao concluida.');
   if(pncpRestricted(e)){stopReason='http_'+e.status;break;}
   if(recordPncpFailure(state,key,e,new Date(clock())))resultFailedAttempts++;
  }
 }
 focalResultOutcome.deferred=focalResultOutcome.selected-focalResultOutcome.successWithRows-focalResultOutcome.successEmpty-focalResultOutcome.failed;
 if(focalResultOutcome.deferred<0)throw Error('A07 focal result conservation failure');
 return {success,failed,resultPlan,resultSuccess,resultFailed,resultChanged,resultRows,stopReason,
  catalogFailedAttempts,resultFailedAttempts,resultsDeferred,catalogChanged,newCatalogs,revisedCatalogs,unchangedRevisions,itemsAdded,metadataChanged,
  catalogFailureReasons,focalCatalogOutcome,focalResultOutcome};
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
 const focalRecovery=()=>buildContractRelationRecovery(buildIntegratedIndex({months,contracts,notices,atas,arpDetails,tender:data}),contracts,{notices,atas,arpDetails,tender:data});
 const focalPurchases=focalRecovery().focalCatalogPurchases;
 const statePath=process.env.PNCP_RESULT_STATE_PATH;
 const state=await readOperationalState(statePath);
 let catalogPlanning,resultPlanning,focalResultTargets=new Set();
 const focalMode=process.argv.includes('--r51-focal');
 const target=focalMode?focalPurchase({notices,atas,details:arpDetails,contracts}):null;
 const plan=prioritizeFocalCatalog(planTenderItems(notices,data.procedures,Number(process.env.PNCP_TENDER_ITEMS_LIMIT||5),slot,priorityPurchases,before.priorityPurchases,{state,reviewTargets:before.catalogReviews,focalPurchases,report:r=>catalogPlanning=r}),data.procedures,target,{state});
 const planResults=relation=>{focalResultTargets=focalRecovery().focalResultTargets;return prioritizeFocalResults(planItemResults(data.procedures,{state,limit:Number(process.env.PNCP_RESULT_LIMIT||15),slot,priorityTargets:relation.priorityResults,focalTargets:focalResultTargets,priorityLimit:8,report:r=>resultPlanning=r}),data.procedures,target,{state});};
 const preview=planResults(before);
 if(focalMode)console.log('R51: planejamento focal (somente contagens): '+JSON.stringify(focalReport(target,data.procedures,plan,preview)));
 console.log('R13: controle de tentativas PNCP (somente contagens): '+JSON.stringify({catalogPlanning,resultPlanning}));
 console.log('R5: lacunas relacionais de itens (somente contagens): '+JSON.stringify({...before.report,
  selectedPurchases:plan.filter(n=>before.priorityPurchases.has(n.pncpId)).length,
  selectedResults:preview.filter(i=>before.priorityResults.has(tenderResultTarget(i.pncpId,i.number))).length,
  plannedResults:preview.length}));
 console.log('Itens licitados: '+JSON.stringify({totalNotices:notices.length,srpNotices:notices.filter(n=>n.srp===true).length,already:data.procedures.length,selected:plan.length,remaining:notices.filter(n=>inScopePurchaseId(n.pncpId)&&!data.procedures.some(p=>p.pncpId===n.pncpId)).length}));
 if(process.argv.includes('--dry-run'))return;
 let updated=before;
 const stockBefore=summarizeTenderStock(data),telemetry=createTenderRequestTelemetry();
 const normalizeLayout=process.env.PNCP_NORMALIZE_LAYOUT==='true';
 let layoutAcceptedItems=0,layoutAcceptedCatalogs=0;
 const collected=await collectTenderEvidence(data,plan,{state,cacheAvailable:Boolean(statePath),focalPurchaseId:target?.pncpId??null,getFocalResultTargets:()=>focalResultTargets,
  fetchTender:id=>fetchTenderItems(id,{fetcher:telemetry.request('catalog'),normalizeLayout,onLayoutNormalized:count=>{layoutAcceptedItems+=count;layoutAcceptedCatalogs++;}}),
  fetchResults:item=>fetchItemResults(item,{fetcher:telemetry.request('result')}),planResults:()=>{
   updated=recovery();return planResults(updated);
 }});
 const {success,failed,resultPlan,resultSuccess,resultFailed,resultChanged,resultRows,stopReason}=collected;
 console.log('A05: layout em catalogos integralmente consultados (somente contagens): '+JSON.stringify({enabled:normalizeLayout,layoutAcceptedItems,layoutAcceptedCatalogs}));
 console.log('R13: execução PNCP (somente contagens): '+JSON.stringify({stopReason,catalogFailedAttempts:collected.catalogFailedAttempts,resultFailedAttempts:collected.resultFailedAttempts,resultsDeferred:collected.resultsDeferred}));
 console.log('R52: diagnostico de catalogos (categorias fechadas): '+JSON.stringify({catalogFailureReasons:collected.catalogFailureReasons,
  ...(focalMode?{focalCatalogOutcome:collected.focalCatalogOutcome,focalCooling:Boolean(target&&pncpAttemptCooling(state,pncpAttemptKey('catalog',target.pncpId),new Date()))}:{})}));
 console.log('R14: revisão de catálogos (somente contagens): '+JSON.stringify({newCatalogs:collected.newCatalogs,revisedCatalogs:collected.revisedCatalogs,unchangedRevisions:collected.unchangedRevisions,itemsAdded:collected.itemsAdded,metadataChanged:collected.metadataChanged}));
 if(collected.catalogChanged||resultChanged){
  data.procedures.sort((a,b)=>a.pncpId.localeCompare(b.pncpId));
  validateTenderCatalog(data,notices);
  try{await writeFile(path+'.tmp',JSON.stringify(data)+'\n');await rename(path+'.tmp',path)}
  catch(e){await unlink(path+'.tmp').catch(()=>{});throw e}
 }
 await saveOperationalState(statePath,state);
 const after=recovery();
 const stockAfter=summarizeTenderStock(data);
 console.log('A07: produtividade PNCP (somente contagens): '+JSON.stringify({before:stockBefore,after:stockAfter,
  delta:Object.fromEntries(Object.keys(stockBefore).map(k=>[k,stockAfter[k]-stockBefore[k]])),
  newCatalogs:collected.newCatalogs,revisedCatalogs:collected.revisedCatalogs,
  selectedRelationalResults:resultPlan.filter(i=>updated.priorityResults.has(tenderResultTarget(i.pncpId,i.number))).length,
  focalResultPlanning:resultPlanning,focalResultOutcome:collected.focalResultOutcome,
  stopReason,...telemetry.snapshot(),frequencyIncreaseAuthorized:false}));
 if(focalMode)console.log('R51: estado focal apos coleta (somente contagens): '+JSON.stringify(focalReport(target,data.procedures,plan,resultPlan)));
 console.log('R5: resultado relacional (somente contagens): '+JSON.stringify({before:before.report,after:after.report,
  selectedResults:resultPlan.filter(i=>updated.priorityResults.has(tenderResultTarget(i.pncpId,i.number))).length}));
 console.log('Resultados PNCP (contagens): '+JSON.stringify({planned:resultPlan.length,success:resultSuccess,failed:resultFailed,changed:resultChanged,rows:resultRows,checked:data.procedures.reduce((n,p)=>n+p.items.filter(i=>Object.hasOwn(i,'results')).length,0)}));
 console.log('Itens licitados: '+JSON.stringify({success,failed,procedures:data.procedures.length,
  items:data.procedures.reduce((n,p)=>n+p.items.length,0)}));
}
if(process.argv[1]===fileURLToPath(import.meta.url))
 main().catch(e=>{console.error(e.message);process.exitCode=1});
