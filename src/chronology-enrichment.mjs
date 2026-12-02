/** Planejamento de consultas CGU por NE, sem flexibilizar a conciliacao.
 * Usa somente o acervo validado e o cache operacional descartavel.
 * Nenhum ID ou retorno bruto aparece na telemetria. */
import {indexCommitmentChronology,commitmentChronologyEvidence,reconcileSiafiItem,commitmentValueEvidence} from '../assets/siafi-movement-reconciliation.js';
import {stateKey,validDay} from './operational-state.mjs';
import {natureMonetaryEligibility} from '../assets/nature-monetary-eligibility.js';
import {currentDateInBrazil} from './backfill.mjs';
import {collectReliableImpactOrigins} from './financial-relation-audit.mjs';
import {documentNature} from '../assets/budget-classification.js';

const DAY=86400000,STABLE_CATALOG_REVIEW_DAYS=30;
const MAX_GROUP=6,MAX_FOLLOWUP=4,MAX_REPAIRS=2,MAX_RAP_HISTORY_RESERVE=4,MAX_RAP_CATALOG_RESERVE=2,MAX_ND_HISTORY_RESERVE=4;
const isNeTask=t=>t.kind==='items'||t.kind==='itemHistory';
const key=t=>[t.kind,t.id,t.seq||0].join('/');
const rotate=(rows,slot)=>rows.length?rows.slice(slot%rows.length).concat(rows.slice(0,slot%rows.length)):[];
const todayOf=now=>now.toISOString().slice(0,10);
function latestReference(doc,observations){
 return [{date:doc.date,cents:doc.cents},...observations]
  .sort((a,b)=>a.date.localeCompare(b.date)).at(-1);
}
function safeSum(items){
 if(!Array.isArray(items)||items.some(i=>!Number.isSafeInteger(i.cents)))return null;
 const sum=items.reduce((n,i)=>n+BigInt(i.cents),0n);
 return sum<=BigInt(Number.MAX_SAFE_INTEGER)&&sum>=BigInt(Number.MIN_SAFE_INTEGER)?Number(sum):null;
}
/** Diagnostico exclusivamente agregado: igualdade com observacao anterior nao
 * autoriza alterar o valor documental mais recente nem confirmar movimentos. */
export function summarizeCatalogDivergences(months,cguContracts=[]){
 const contracts=new Set(cguContracts.flatMap(c=>c.refs||[]));
 const result={total:0,contractual:0,byYear:{},reasons:{},history:{complete:0,partial:0,none:0},direction:{above:0,below:0}};
 for(const record of indexCommitmentChronology(months).entries){
  if(record.owners.length!==1)continue;
  const {doc,items}=record.owners[0];
  if(commitmentChronologyEvidence(doc,items,record.observations).reason!=='catalog_amount_mismatch')continue;
  const latest=latestReference(doc,record.observations),sum=safeSum(items);
  const refs=[{date:doc.date,cents:doc.cents},...record.observations];
  const previousMatch=refs.some(r=>r.date<latest.date&&r.cents===sum);
  const reason=previousMatch?'matches_earlier_listing':refs.length>1?'different_from_all_observations':'single_listing_mismatch';
  result.total++;if(contracts.has(record.id))result.contractual++;
  const year=record.id.slice(11,15);result.byYear[year]=(result.byYear[year]||0)+1;
  result.reasons[reason]=(result.reasons[reason]||0)+1;
  const checked=items.filter(i=>i.historyChecked===true).length;
  result.history[checked===items.length?'complete':checked?'partial':'none']++;
  if(sum!==null)result.direction[sum>latest.cents?'above':'below']++;
 }
 return result;
}
/** Catalogo de primeira recuperacao ou de normalizacao legada; vazio v2
 * e uma consulta ja realizada, nao uma NE nova. */
export function needsInitialCatalog(record){
 if(record?.owners?.length!==1)return false;
 const {doc,items}=record.owners[0];
 return doc.itemsDetailVersion!==2||!Array.isArray(items);
}
/** So planejar historicos para sequenciais e valores validos. A coincidencia
 * com o valor documental nao e requisito da recuperacao independente. */
function hasValidHistoryCatalog(record){
 if(record?.owners?.length!==1||needsInitialCatalog(record))return false;
 const {items}=record.owners[0];
 return items.length>0&&items.every(i=>Number.isSafeInteger(i.seq)&&i.seq>0&&Number.isSafeInteger(i.cents)&&i.cents>=0)&&
  new Set(items.map(i=>i.seq)).size===items.length&&safeSum(items)!==null;
}
function historyRequirements(record){
 const {doc,items}=record.owners[0],year=doc.id.slice(11,15);
 return items.map(item=>({item,kind:item.historyChecked!==true?'unchecked':
  requiresCanonicalHistoryCheckpoint(record,item)?'stale':
  reconcileSiafiItem(item,{commitmentYear:year}).status!=='reconciled'?'repair':null}));
}
function needsIndependentHistory(record){
 const {doc,items}=record.owners[0],reference=latestReference(doc,record.observations);
 return !Number.isSafeInteger(reference.cents)||safeSum(items)!==reference.cents;
}
/** Contagens da fila real de historicos, sem valores ou IDs. Nao equivale
 * ao numero de NEs conciliadas: a regra financeira permanece independente. */
export function summarizeHistoryBacklog(months){
 const empty=()=>({validCatalogs:0,notesWithWork:0,independentNotesWithWork:0,uncheckedItems:0,staleItems:0,repairItems:0});
 const result={...empty(),byYear:{}};
 for(const record of indexCommitmentChronology(months).entries){
  if(!hasValidHistoryCatalog(record))continue;
  const y=result.byYear[record.id.slice(11,15)]||=empty();
  const work=historyRequirements(record).filter(row=>row.kind);
  for(const bucket of [result,y]){
   bucket.validCatalogs++;
   if(work.length){bucket.notesWithWork++;if(needsIndependentHistory(record))bucket.independentNotesWithWork++;}
   for(const {kind} of work)bucket[kind==='unchecked'?'uncheckedItems':kind==='stale'?'staleItems':'repairItems']++;
  }
 }
 return result;
}
export function summarizeCatalogBacklog(months){
 const rows=indexCommitmentChronology(months).entries,byYear={};
 const result={identities:rows.length,missing:0,empty:0,available:0,duplicate:0,byYear};
 for(const r of rows){
  const year=r.id.slice(11,15),y=byYear[year]||={missing:0,empty:0,available:0,duplicate:0};
  const key=r.owners.length!==1?'duplicate':needsInitialCatalog(r)?'missing':!r.owners[0].items.length?'empty':'available';
  result[key]++;y[key]++;
 }
 return result;
}
/** Uma vaga por exercicio ativo, seguida de alocacao proporcional ao passivo.
 * Tentativas antigas primeiro dentro do exercicio, com rodizio dos empates.
 * A reserva contratual usa as mesmas vagas, sem aumentar o teto. */
export function orderMissingCatalogs(rows,{limit,slot=0,contractual=()=>false,rapPriority=()=>false,relationPriority=()=>false}={}){
 if(!Number.isSafeInteger(limit)||limit<0||!Number.isSafeInteger(slot)||slot<0)throw Error('Cota de catalogos invalida');
 const years=rotate([...new Set(rows.map(x=>x.year))].sort(),slot);
 const groups=years.map(year=>{
  const same=rows.filter(x=>x.year===year),ordered=[];
  for(const stamp of [...new Set(same.map(x=>x.lastAttempt||''))].sort())
   ordered.push(...rotate(same.filter(x=>(x.lastAttempt||'')===stamp).sort((a,b)=>a.id.localeCompare(b.id)),slot));
  return {year,queue:ordered,weight:ordered.length,allocated:0};
 });
 const selected=[];
 const take=(g,index=0)=>{if(!g?.queue.length||selected.length>=limit)return;selected.push(g.queue.splice(index,1)[0]);g.allocated++};
 // Uma reserva pequena, sem tomar as vagas minimas de outros exercicios.
 const reserve=Math.min(2,Math.floor(limit/10));
 for(let i=0;i<reserve&&selected.length<Math.max(0,limit-years.length);i++){
  const g=groups.find(x=>x.queue.some(r=>contractual(r.id)));
  if(!g)break;take(g,g.queue.findIndex(r=>contractual(r.id)));
 }
 // Depois da reserva contratual, ate duas vagas de catalogo para RAP.
 // Preservar uma vaga para cada exercicio ainda nao representado.
 const rapReserve=Math.min(MAX_RAP_CATALOG_RESERVE,Math.floor(limit/6));
 for(let i=0;i<rapReserve;i++){
  const g=groups.find(x=>x.queue.some(r=>rapPriority(r.id)));
  if(!g)break;
  const unrepresented=groups.filter(x=>!x.allocated).length;
  if(selected.length+unrepresented+(g.allocated?1:0)>limit)break;
  if(selected.length>=limit)break;
  take(g,g.queue.findIndex(r=>rapPriority(r.id)));
 }
 for(const g of groups)if(!g.allocated)take(g);
 // No máximo duas vagas gerais após contratos, RAP e piso anual.
 // Respeitar a tentativa mais antiga dentro do grupo de cada ano.
 const relationReserve=Math.min(2,Math.floor(limit/8));
 for(let i=0;i<relationReserve&&selected.length<limit;i++){
  const g=groups.filter(x=>x.queue.some(r=>relationPriority(r.id)&&(r.lastAttempt||'')===(x.queue[0].lastAttempt||'')))
   .sort((a,b)=>b.weight/(b.allocated+1)-a.weight/(a.allocated+1))[0];
  if(!g)break;
  take(g,g.queue.findIndex(r=>relationPriority(r.id)&&(r.lastAttempt||'')===(g.queue[0].lastAttempt||'')));
 }
 while(selected.length<limit){
  const g=groups.filter(x=>x.queue.length).sort((a,b)=>b.weight/(b.allocated+1)-a.weight/(a.allocated+1))[0];
  if(!g)break;take(g);
 }
 return selected;
}
function currentTask(kind,record,item){
 const {doc,month,items}=record.owners[0];
 return kind==='items'?{kind,month,id:doc.id,recheck:Array.isArray(items)}:
   {kind,month,id:doc.id,seq:item.seq,recheck:item.historyChecked===true};
}
/** Hash depende da evidencia, nao da data de gravacao nem de IDs publicados no cache. */
export function catalogPaginationKey(record){
 if(!record||record.owners.length!==1||!needsInitialCatalog(record))return null;
 return stateKey(['cgu-catalog-pagination-v1',chronologyAttemptKey(record,currentTask('items',record))]);
}
export function catalogPageLimit(record,state={},now=new Date()){
 const k=catalogPaginationKey(record),stamp=k&&state[k];
 return validDay(stamp)&&stamp<=todayOf(now)&&Date.parse(todayOf(now))-Date.parse(stamp)<30*DAY?20:8;
}
/** Uma paginacao incompleta nunca e persistida como historico integral.
 * Somente a proxima tentativa da mesma evidencia ganha limite maior. */
export function historyPaginationKey(record,task){
 if(task?.kind!=='itemHistory'||!hasValidHistoryCatalog(record)||
    !record.owners[0].items.some(i=>i.seq===task.seq))return null;
 return stateKey(['cgu-history-pagination-v1',chronologyAttemptKey(record,task)]);
}
export function historyPageLimit(record,task,state={},now=new Date()){
 const k=historyPaginationKey(record,task),stamp=k&&state[k];
 return validDay(stamp)&&stamp<=todayOf(now)&&Date.parse(todayOf(now))-Date.parse(stamp)<30*DAY?20:8;
}
export function chronologyAttemptKey(record,task){
 if(!record||record.owners.length!==1||!isNeTask(task))return null;
 const {doc,items}=record.owners[0],reference=latestReference(doc,record.observations);
 const evidence=task.kind==='items'?(items||[]).map(i=>[i.seq,i.cents]):
   (items||[]).filter(i=>i.seq===task.seq).map(i=>[i.seq,i.cents,i.historyChecked===true,i.movements||[]]);
 return stateKey(['chronology-attempt-v1',task.kind,doc.id,doc.date,doc.cents,doc.itemsDetailVersion,
   reference.date,reference.cents,task.seq||0,evidence]);
}
function recentlyAttempted(record,task,state,now,days){
 const k=chronologyAttemptKey(record,task),last=k&&state[k];
 return validDay(last)&&last<=todayOf(now)&&Date.parse(todayOf(now)+'T00:00:00Z')-Date.parse(last+'T00:00:00Z')<days*DAY;
}
export function requiresCanonicalHistoryCheckpoint(record,item){
 if(!record||record.owners.length!==1||!record.observations.length)return false;
 const reference=latestReference(record.owners[0].doc,record.observations);
 return !validDay(item.historyCheckedAt)||item.historyCheckedAt<reference.date;
}
/** Coincidencia aritmetica com medida alternativa, nao uma explicacao
 * contabil homologada. Somente identidade unica e historicos completos,
 * validos, atuais e internamente conciliados. */
export function compatibleCatalogReviewKey(record,now=new Date()){
 if(!record||record.owners?.length!==1)return null;
 const {doc,items}=record.owners[0],observations=record.observations||[];
 const value=commitmentValueEvidence(doc,items,observations,{today:currentDateInBrazil(now)});
 if(value.chronologyReason!=='catalog_amount_mismatch'||
    value.itemsStatus!=='internally_reconciled'||value.comparison!=='different'||
    !['initial','issue_year_net','net_before_cancellations'].some(k=>value.meaning.split('+').includes(k)))
  return null;
 return stateKey(['cgu-compatible-catalog-review-v1',doc.id,doc.date,doc.cents,
  value.referenceDate,value.referenceCents,observations,
  items.map(i=>[i.seq,i.cents,i.historyChecked,i.historyCheckedAt||null,i.movements])]);
}
/** Marcar somente reconsulta de catalogo bem-sucedida e persistida cuja
 * evidencia permaneceu identica. Falha ou evidencia nova nao ganha prazo. */
export function rememberStableCatalogReview(before,after,state,now=new Date()){
 const key=compatibleCatalogReviewKey(before,now);
 if(!key||key!==compatibleCatalogReviewKey(after,now))return false;
 state[key]=todayOf(now);return true;
}
function recentCompatibleCatalogReview(record,state,now){
 const key=compatibleCatalogReviewKey(record,now),stamp=key&&state[key];
 return validDay(stamp)&&stamp<=todayOf(now)&&
  Date.parse(todayOf(now))-Date.parse(stamp)<STABLE_CATALOG_REVIEW_DAYS*DAY;
}
/** A recuperacao de historicos pode avancar mesmo sem valor documental
 * comparavel. Somente catalogo valido e identidade unica; nunca altera
 * commitmentChronologyEvidence nem confirma conciliacao documental. */
export function classifyChronologyWork(record,{state={},now=new Date()}={}){
 if(!record||record.owners.length!==1)return {kind:'blocked',reason:'duplicate_identity'};
 const {doc,items}=record.owners[0],observations=record.observations;
 const evidence=commitmentChronologyEvidence(doc,items,observations);
 if(evidence.status==='reconciled')return {kind:'done'};
 const missingCatalog=needsInitialCatalog(record);
 const catalogWork=()=>{
  const task=currentTask('items',record),days=missingCatalog?1:7;
  if(!missingCatalog&&recentCompatibleCatalogReview(record,state,now))
   return {kind:'cooldown',reason:'compatible_catalog_reviewed'};
  if(recentlyAttempted(record,task,state,now,days))return {kind:'cooldown'};
  return {kind:'catalog',task,observed:observations.length>0,recheck:task.recheck,missingCatalog,lastAttempt:state[chronologyAttemptKey(record,task)]||''};
 };
 if(!hasValidHistoryCatalog(record))return catalogWork();
 const independent=needsIndependentHistory(record),missing=[],repairs=[];
 let deferredMissing=false,deferredRepair=false;
 const work=historyRequirements(record);
 for(const {item,kind} of work){
  if(!kind)continue;
  const task=currentTask('itemHistory',record,item);
  if(kind==='repair'){
   if(recentlyAttempted(record,task,state,now,7))deferredRepair=true;
   else repairs.push(task);
  }else{
   if(recentlyAttempted(record,task,state,now,1))deferredMissing=true;
   else missing.push(task);
  }
 }
 if(missing.length)return {kind:'history',tasks:missing,observed:observations.length>0,independent,
  canFinish:!deferredMissing&&!deferredRepair&&!repairs.length};
 if(repairs.length)return {kind:'repair',tasks:repairs,observed:observations.length>0,independent};
 if(deferredMissing)return {kind:'cooldown'};
 // Se os historicos ja foram consultados, ainda permite revisar catalogo
 // divergente com o intervalo anterior. Nunca trata ausencia de valor como zero.
 const reference=latestReference(doc,observations);
 if(Number.isSafeInteger(reference.cents)&&safeSum(items)!==reference.cents)return catalogWork();
 if(deferredRepair)return {kind:'cooldown'};
 return {kind:'blocked',reason:evidence.reason};
}
/** Identifica oportunidade, não uma NE elegível. Não inventa movimentos
 * dos itens pendentes. Confere catálogo, referência e itens já consultados. */
export function ndPartialHistoryOpportunity(record,{today}={}){
 if(!hasValidHistoryCatalog(record)||!validDay(today))return {status:'not_partial'};
 const {doc,items}=record.owners[0],observations=record.observations||[];
 const pending=items.filter(i=>i.historyChecked!==true);
 if(!pending.length)return {status:'not_partial'};
 const gate=natureMonetaryEligibility(doc,items,{today,observations,uniqueIdentity:true});
 if(!gate.ndBlockers.includes('history_partial'))return {status:'not_partial'};
 const result={pendingItems:pending.length,checkedItems:items.length-pending.length};
 if(gate.nd.status!=='complete')return {...result,status:'classification_pending'};
 if(gate.ndBlockers.some(b=>!['history_partial','reference_not_confirmed','history_reference_date_unverified','movement_window_unverified'].includes(b))||
    doc.amountKnown===false||gate.evidence?.referenceCents===null||gate.evidence?.referenceCents!==safeSum(items))
  return {...result,status:'reference_or_catalog_unverified'};
 const ref=gate.evidence.referenceDate,year=doc.id.slice(11,15);
 if(!validDay(ref)||ref>=today||items.some(i=>i.historyChecked===true&&
    (!validDay(i.historyCheckedAt)||i.historyCheckedAt<ref||i.historyCheckedAt>today||
     reconcileSiafiItem(i,{commitmentYear:year}).status!=='reconciled'||
     i.movements.some(m=>m.date<'2024-01-01'||m.date>=today||m.date>i.historyCheckedAt))))
  return {...result,status:'checked_history_unverified'};
 return {...result,status:'candidate'};
}
const ndHistoryCounts=()=>({partialNotes:0,classificationPending:0,referenceOrCatalogUnverified:0,
 checkedHistoryUnverified:0,candidateNotes:0,candidateItems:0,smallGroups:0,smallGroupItems:0,deferredOrRepair:0,largeGroups:0});
function countNdOpportunity(bucket,opportunity,work){
 if(opportunity.status==='not_partial')return;
 bucket.partialNotes++;
 if(opportunity.status==='classification_pending')bucket.classificationPending++;
 else if(opportunity.status==='reference_or_catalog_unverified')bucket.referenceOrCatalogUnverified++;
 else if(opportunity.status==='checked_history_unverified')bucket.checkedHistoryUnverified++;
 else if(opportunity.status==='candidate'){
  bucket.candidateNotes++;bucket.candidateItems+=opportunity.pendingItems;
  if(work.kind!=='history'||!work.canFinish||work.tasks.length!==opportunity.pendingItems||work.tasks.some(t=>t.recheck))
   bucket.deferredOrRepair++;
  else if(work.tasks.length>MAX_GROUP)bucket.largeGroups++;
  else {bucket.smallGroups++;bucket.smallGroupItems+=work.tasks.length;}
 }
}
/** Compara as NEs reservadas com o acervo validado depois da rodada.
 * Todas as tarefas do grupo precisam ter terminado; o gate final é o mesmo
 * do piloto. Nenhum ID, valor ou movimento aparece no resultado. */
export function summarizeNdHistoryRecovery(tasks,outcomes,months,{today}={}){
 const groups=new Map();
 for(const t of tasks)if(t.kind==='itemHistory'&&t.chronologyPriority==='nd_finish_group'){
  const group=groups.get(t.id)||[];group.push(t);groups.set(t.id,group);
 }
 const records=new Map(indexCommitmentChronology(months).entries.map(r=>[r.id,r]));
 const counts=()=>({plannedNotes:0,plannedItems:0,completedItems:0,completedGroups:0,incompleteGroups:0,
  eligibleAfterComplete:0,blockedAfterComplete:0,identityUnavailableAfterComplete:0});
 const report={...counts(),byYear:{}};
 for(const [id,group] of groups){
  const complete=group.filter(t=>outcomes.get(t)?.status==='completed').length;
  const year=id.slice(11,15),y=report.byYear[year]||=counts();
  let status='incompleteGroups';
  if(complete===group.length){
   const r=records.get(id);
   if(r?.owners.length!==1)status='identityUnavailableAfterComplete';
   else{
    const {doc,items}=r.owners[0];
    status=natureMonetaryEligibility(doc,items,{today,observations:r.observations,uniqueIdentity:true}).ndBlockers.length?
     'blockedAfterComplete':'eligibleAfterComplete';
   }
  }
  for(const b of [report,y]){
   b.plannedNotes++;b.plannedItems+=group.length;b.completedItems+=complete;b[status]++;
   if(complete===group.length)b.completedGroups++;
  }
 }
 return report;
}
function orderGroups(groups,slot){
 // Custo baixo primeiro, rodizio dentro do mesmo custo e entre exercicios.
 const costs=[...new Set(groups.map(g=>g.tasks.length))].sort((a,b)=>a-b),result=[];
 for(const cost of costs){
   const same=groups.filter(g=>g.tasks.length===cost);
   const years=[...new Set(same.map(g=>g.year))].sort();
   const queues=rotate(years,slot).map(year=>rotate(same.filter(g=>g.year===year)
     .sort((a,b)=>a.id.localeCompare(b.id)),slot));
   while(queues.some(q=>q.length))for(const q of queues)if(q.length)result.push(q.shift());
 }
 return result;
}
function unique(rows){
 const seen=new Set();return rows.filter(t=>{const k=key(t);if(seen.has(k))return false;seen.add(k);return true});
}
function interleave(queues){
 const result=[];
 while(queues.some(q=>q.length))for(const q of queues)if(q.length)result.push(q.shift());
 return result;
}
const priorityTask=(t,tag)=>({...t,chronologyPriority:tag});

/** Reserva ate 60% dos historicos para grupos pequenos completos, mas conserva
 * rodizio normal e todas as vagas planejadas para NS e pagamentos.
 * Reconsultas de casos sem conciliacao ficam limitadas a duas por tipo.
 * Os tetos de tarefas e o orcamento HTTP existente continuam soberanos. */
export function planChronologyEnrichment(base,months,{
 slot=0,state={},now=new Date(),maxItems=7,maxItemHistories=10,maxHistoryRechecks=2,review=false,cguContracts=[],rapTrajectories=new Map(),ndHistoryPriority=true,relationalCatalogPriority=false
}={}){
 maxItems=Number(maxItems);maxItemHistories=Number(maxItemHistories);maxHistoryRechecks=Number(maxHistoryRechecks);
 if(!Number.isSafeInteger(slot)||slot<0||
    !Number.isSafeInteger(maxItems)||maxItems<1||maxItems>20||
    !Number.isSafeInteger(maxItemHistories)||maxItemHistories<1||maxItemHistories>30||
    !Number.isSafeInteger(maxHistoryRechecks)||maxHistoryRechecks<1||maxHistoryRechecks>8)
   throw Error('Cotas de conciliacao invalidas');
 const records=indexCommitmentChronology(months).entries,byId=new Map(records.map(r=>[r.id,r]));
 const contractCounts=new Map();
 for(const c of cguContracts)for(const id of new Set(c.refs||[]))contractCounts.set(id,(contractCounts.get(id)||0)+1);
 const contractual=id=>contractCounts.get(id)===1;
 const catalogs=[],groups=[],largeGroups=[],repairs=[],workById=new Map();
 const ndHistory={enabled:ndHistoryPriority,...ndHistoryCounts(),byYear:{}};
 const today=currentDateInBrazil(now);
 for(const record of records){
   const work=classifyChronologyWork(record,{state,now});workById.set(record.id,work);
   const year=record.id.slice(11,15);
   const opportunity=ndHistoryPriority?ndPartialHistoryOpportunity(record,{today}):{status:'not_partial'};
   countNdOpportunity(ndHistory,opportunity,work);
   if(opportunity.status!=='not_partial')countNdOpportunity(ndHistory.byYear[year]||=ndHistoryCounts(),opportunity,work);
   const tagged={...work,id:record.id,year,ndCandidate:opportunity.status==='candidate'&&
    work.kind==='history'&&work.canFinish&&work.tasks.length===opportunity.pendingItems&&!work.tasks.some(t=>t.recheck)};
   if(work.kind==='catalog')catalogs.push(tagged);
   else if(work.kind==='history')(work.canFinish&&work.tasks.length<=MAX_GROUP?groups:largeGroups).push(tagged);
   else if(work.kind==='repair')repairs.push(tagged);
 }
 const eligible=t=>{
   const record=byId.get(t.id);
   if(record?.owners.length!==1)return false;
   const work=workById.get(t.id);
   if(t.kind==='items'&&['history','repair','cooldown'].includes(work?.kind))return false;
   const item=t.kind==='itemHistory'?record.owners[0].items?.find(i=>i.seq===t.seq):null;
   if(t.kind==='itemHistory'&&(!item||!hasValidHistoryCatalog(record)))return false;
   const freshRequired=item&&requiresCanonicalHistoryCheckpoint(record,item);
   const missing=t.kind==='items'&&needsInitialCatalog(record);
   return !recentlyAttempted(record,t,state,now,t.recheck&&!freshRequired&&!missing?7:1);
 };
 const baseItems=base.filter(t=>t.kind==='items');
 const baseHistory=base.filter(t=>t.kind==='itemHistory');
 const missing=catalogs.filter(x=>x.missingCatalog);
 // Um catalogo ausente impede investigar os sequenciais da NE.
 // Reservar apenas origens 2025 com componente RAP explicito, nao
 // simples referencias interanuais. Identidade/cooldown ja validados.
 const rapCatalogPriority=id=>{
  const e=rapTrajectories.get(id);
  return e?.originStatus==='collected'&&e.originYear===2025&&
   e.explicitRapEvidence&&e.history.status==='unavailable'&&e.history.observations===0;
 };
 const related=relationalCatalogPriority?collectReliableImpactOrigins(months):new Map();
 const relationPriority=id=>{
  const v=related.get(id),doc=byId.get(id)?.owners[0]?.doc;
  return !!v?.liquidation&&!!v?.payment&&documentNature(doc).status==='complete'&&
   Number.isSafeInteger(doc.cents)&&doc.amountKnown!==false;
 };
 const initial=orderMissingCatalogs(missing,{limit:maxItems,slot,contractual,rapPriority:rapCatalogPriority,relationPriority});
 const initialTasks=initial.map(x=>({...priorityTask(x.task,'catalog_pending'),initialCatalog:true}));
 const reviewCatalogs=rotate(catalogs.filter(x=>!x.missingCatalog).sort((a,b)=>
  Number(b.observed)-Number(a.observed)||a.id.localeCompare(b.id)),slot);
 const reviewSlots=Math.min(MAX_REPAIRS,Math.max(0,maxItems+(review?2:0)-initialTasks.length));
 const reviewTasks=unique([...reviewCatalogs.map(x=>priorityTask(x.task,'catalog_review')),
  ...baseItems.filter(t=>t.recheck&&eligible(t)&&!needsInitialCatalog(byId.get(t.id)))]).slice(0,reviewSlots);
 const priorityItems=[...initialTasks,...reviewTasks];
 const itemLimit=Math.min(maxItems+(review?2:0),Math.max(baseItems.length,priorityItems.length));
 const items=unique([...priorityItems,...baseItems.filter(t=>eligible(t)&&(!needsInitialCatalog(byId.get(t.id))||initial.some(x=>x.id===t.id)))])
  .slice(0,itemLimit);
 const catalogIds=new Set(items.map(t=>t.id));
 const historyQuota=Math.max(1,Math.floor(maxItemHistories*0.6));
 const ordered=orderGroups(groups.filter(g=>g.observed),slot).concat(orderGroups(groups.filter(g=>!g.observed),slot));
 const priorityHistory=[];
 let groupsSelected=0;
 const selectedGroups=new Set();
 const addGroup=(group,limit,tag='finish_group')=>{
   if(catalogIds.has(group.id)||selectedGroups.has(group.id)||group.tasks.length>limit-priorityHistory.length)return;
   priorityHistory.push(...group.tasks.map(t=>priorityTask(t,tag)));groupsSelected++;selectedGroups.add(group.id);
 };
 // Reserva pequena para contratos univocos; o restante segue rodizio geral.
 const contractHistoryQuota=Math.max(1,Math.floor(historyQuota/3));
 for(const group of ordered.filter(g=>contractual(g.id)))addGroup(group,contractHistoryQuota);
 // Reservar parte dos grupos para NEs que podem ganhar reconstrucao interna
 // mesmo quando a conferencia documental permanece pendente.
 const independentQuota=Math.min(historyQuota,priorityHistory.length+Math.max(1,Math.floor(historyQuota/3)));
 for(const group of ordered.filter(g=>g.independent))addGroup(group,independentQuota);
 // Dentro da reserva existente, até quatro itens (e no máximo um terço
 // da reserva de fechamento). Contratos e reconstrução independente
 // mantêm precedência. Menor grupo primeiro, rodízio entre exercícios.
 const ndQuota=ndHistoryPriority?Math.min(MAX_ND_HISTORY_RESERVE,Math.floor(historyQuota/3)):0;
 const ndLimit=Math.min(historyQuota,priorityHistory.length+ndQuota);
 for(const group of orderGroups(groups.filter(g=>g.ndCandidate),slot))addGroup(group,ndLimit,'nd_finish_group');
 const reservedNd=priorityHistory.filter(t=>t.chronologyPriority==='nd_finish_group');
 for(const group of ordered)addGroup(group,historyQuota);
 const groupTasks=priorityHistory.length;
 const repairLimit=Math.min(MAX_REPAIRS,maxHistoryRechecks,maxItemHistories-groupTasks);
 const repairTasks=orderGroups(repairs,slot).filter(g=>!catalogIds.has(g.id)).flatMap(g=>g.tasks.slice(0,1)).slice(0,repairLimit);
 priorityHistory.push(...repairTasks.map(t=>priorityTask(t,'history_review')));
 // Pistas da trajetoria orientam consultas API, nao classificam RAP.
 // Reservar no maximo quatro vagas gerais, sem retirar grupos fechados,
 // contratos, reparos ou tarefas das outras fases. Uma vaga por NE.
 const historyKeys=new Set(priorityHistory.map(key));
 const rapCandidates=[...groups,...largeGroups].flatMap(g=>{
  const e=rapTrajectories.get(g.id);
  if(e?.originStatus!=='collected'||catalogIds.has(g.id))return [];
  const missingInscription=e.history.observations===0;
  const search2025=missingInscription&&e.originYear===2025&&e.counts.interannual>0;
  if(!e.explicitRapEvidence&&!search2025)return [];
  const available=g.tasks.filter(t=>!historyKeys.has(key(t))&&eligible(t));
  if(!available.length)return [];
  const rank=search2025?(e.explicitRapEvidence?0:1):missingInscription?2:3;
  return [{id:g.id,year:g.year,rank,explicit:e.explicitRapEvidence,tasks:available}];
 });
 const rapQuota=Math.min(MAX_RAP_HISTORY_RESERVE,Math.floor(maxItemHistories/6),
  Math.max(0,maxItemHistories-priorityHistory.length));
 const rapSelected=[];
 for(const rank of [0,1,2,3]){
  const candidates=rotate(rapCandidates.filter(g=>g.rank===rank).sort((a,b)=>a.id.localeCompare(b.id)),slot);
  for(const group of candidates){
   if(rapSelected.length>=rapQuota)break;
   const task=rotate(group.tasks,slot)[0];
   rapSelected.push({task:priorityTask(task,'rap_history'),year:group.year,explicit:group.explicit});
  }
 }
 priorityHistory.push(...rapSelected.map(r=>r.task));
 // As demais fases conservam suas vagas e os grupos de historico.
 const itemIds=new Set(items.map(t=>t.id));
 const availableHistories=ordered.concat(orderGroups(largeGroups,slot)).filter(g=>!itemIds.has(g.id)).flatMap(g=>g.tasks);
 // A fila dirigida pode encontrar historicos que nao estavam na amostra
 // mensal inicial; ocupar vagas livres sem ampliar o teto configurado.
 const historyLimit=Math.min(maxItemHistories+maxHistoryRechecks,Math.max(baseHistory.length,priorityHistory.length,
  Math.min(maxItemHistories,availableHistories.length)));
 const histories=unique([...priorityHistory,...baseHistory.filter(t=>eligible(t)&&!itemIds.has(t.id)),...availableHistories]).slice(0,historyLimit);
 const other=base.filter(t=>!isNeTask(t));
 // Duas vagas de catalogo novo por ciclo enquanto houver passivo, sem
 // retirar tarefas das demais fases. Revisoes seguem depois das recuperacoes.
 const first=items.filter(t=>t.initialCatalog),reviews=items.filter(t=>!t.initialCatalog);
 const tasks=interleave([first.filter((_,i)=>i%2===0),first.filter((_,i)=>i%2===1),
   [...histories],other.filter(t=>t.kind==='liquidation'),other.filter(t=>t.kind==='payment'),
   other.filter(t=>!['liquidation','payment'].includes(t.kind)),reviews]);
 const selectedNdGroups=groups.filter(g=>g.ndCandidate&&selectedGroups.has(g.id));
 return {tasks,summary:{groupsSelected,groupTasks,catalogTasks:priorityItems.length,repairTasks:repairTasks.length,
   ndHistory:{...ndHistory,reserveLimit:ndQuota,reservedItems:reservedNd.length,
    reservedNotes:new Set(reservedNd.map(t=>t.id)).size,selectedCompleteGroups:selectedNdGroups.length,
    selectedGroupItems:selectedNdGroups.reduce((n,g)=>n+g.tasks.length,0)},
   eligibleSmallGroups:groups.length,eligibleCatalogs:catalogs.length,eligibleHistoryReviews:repairs.length,
   compatibleCatalogReviewsDeferred:[...workById.values()].filter(w=>w.reason==='compatible_catalog_reviewed').length,
   rapHistoryEligibleNotes:rapCandidates.length,rapHistoryReserved:rapSelected.length,
   rapHistoryOrigin2025:rapSelected.filter(r=>r.year==='2025').length,
   rapHistoryWithExplicitEvidence:rapSelected.filter(r=>r.explicit).length,
   independentHistoryNotes:[...groups,...largeGroups].filter(g=>g.independent).length,
   independentHistoryTasks:histories.filter(t=>needsIndependentHistory(byId.get(t.id))).length,
   historyTasksByYear:Object.fromEntries([...new Set(histories.map(t=>t.id.slice(11,15)))].map(y=>[y,histories.filter(t=>t.id.slice(11,15)===y).length])),
   rapCatalogEligible2025:missing.filter(x=>rapCatalogPriority(x.id)).length,
   rapCatalogSelected2025:initial.filter(x=>rapCatalogPriority(x.id)).length,
   relationalCatalog:{enabled:relationalCatalogPriority,eligible:missing.filter(x=>relationPriority(x.id)).length,
    selected:initial.filter(x=>relationPriority(x.id)).length,byYear:Object.fromEntries([...new Set(missing.map(x=>x.year))].map(y=>[y,{
     missing:missing.filter(x=>x.year===y).length,eligible:missing.filter(x=>x.year===y&&relationPriority(x.id)).length,
     selected:initial.filter(x=>x.year===y&&relationPriority(x.id)).length}]))},
   initialCatalogEligible:missing.length,initialCatalogSelected:initialTasks.length,initialCatalogByYear:Object.fromEntries([...new Set(initial.map(x=>x.year))].map(y=>[y,initial.filter(x=>x.year===y).length])),
   contractCatalogTasks:items.filter(t=>contractual(t.id)).length,contractHistoryTasks:histories.filter(t=>contractual(t.id)).length,
   filledCatalogSlots:items.filter(t=>!baseItems.some(b=>key(b)===key(t))).length,
   filledHistorySlots:Math.max(0,histories.length-unique([...priorityHistory,...baseHistory.filter(t=>eligible(t)&&!itemIds.has(t.id))]).length)}};
}

/** Apos concluir um catalogo pequeno, recuperar seus historicos na mesma
 * rodada, substituindo apenas vagas ainda nao tentadas e sem aumentar o lote.
 * Nao desaloca grupos de fechamento nem tarefas de NS/OB. */
export function promoteCatalogHistories(tasks,index,record,{remaining=6,state={},now=new Date()}={}){
 const work=classifyChronologyWork(record,{state,now});
 if(work.kind!=='history'||!work.canFinish||work.tasks.length>MAX_FOLLOWUP||work.tasks.length>remaining)return 0;
 const done=new Set(tasks.slice(0,index+1).map(key));
 if(work.tasks.some(t=>done.has(key(t))))return 0;
 const needed=work.tasks.map(key),remove=[];
 for(let i=index+1;i<tasks.length;i++)if(needed.includes(key(tasks[i]))){
   if(tasks[i].chronologyPriority)return 0;
   remove.push(i);
 }
 for(let i=tasks.length-1;i>index&&remove.length<needed.length;i--){
   const t=tasks[i];
   if(t.kind==='itemHistory'&&!t.chronologyPriority&&!remove.includes(i))remove.push(i);
 }
 if(remove.length!==needed.length)return 0;
 for(const i of remove.sort((a,b)=>b-a))tasks.splice(i,1);
 tasks.splice(index+1,0,...work.tasks.map(t=>priorityTask(t,'catalog_followup')));
 return needed.length;
}
