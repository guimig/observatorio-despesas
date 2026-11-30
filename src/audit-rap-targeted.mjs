/** Sondagem dirigida de inscrições e impactos CGU, efêmera e somente leitura. */
import {readFile} from 'node:fs/promises';
import {buildRapTrajectories} from '../assets/rap-trajectory.js';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateManifest,validateMonth} from './store.mjs';
import {getCguArray} from './cgu.mjs';
import {createCguBudget} from './cgu-budget.mjs';
import {historyUrl,resolveItemMovements} from './item-movements.mjs';
import {resolvePaymentLinks,resolveLiquidationLinks,requestPaymentPage,requestLiquidationPage} from './enrich-cgu.mjs';
import {emptyRapSchemaEvidence,summarizeRapSchema,mergeRapSchemaEvidence,planRapDetailSamples,auditRapDetailSchema} from './rap-schema-discovery.mjs';
import {reviewRapItem,isRapInscription,summarizeRapEvidence,IMPACT_FIELDS} from './rap-evidence.mjs';
import {rapOperationEvidence,emptyRapOperationEvidence,summarizeRapOperations,mergeRapOperationEvidence} from './rap-inscription-review.mjs';

const NE=/^158459\d{5}20\d{2}NE\d{6}$/;
const DOC=/^158459\d{5}20\d{2}(NS|OB|DF)\d{6}$/;
const scope=id=>typeof id==='string'&&NE.test(id)&&Number(id.slice(11,15))>=2024;
const year=id=>Number(id.slice(11,15));
const moneyKeys=Object.keys(IMPACT_FIELDS);
const key=(event)=>JSON.stringify([event.date,event.operation,event.quantity,event.unitPrice,event.cents]);
const multiset=events=>{
 const out=new Map();
 for(const e of events){const k=key(e);out.set(k,(out.get(k)||0)+1);}
 return out;
};
const stable=value=>Array.isArray(value)?value.map(stable):
 value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])])):value;
const rawKey=value=>JSON.stringify(stable(value));
const sameCounts=(a,b)=>a.size===b.size&&[...a].every(([k,n])=>b.get(k)===n);
const candidateKeys=['id','idMovimentacao','codigoMovimentacao','sequencialMovimentacao','codigoEvento',
 'dataHora','dataLancamento','numeroDocumento','codigoDocumento','sequencial'];
const identityFields=rows=>Object.fromEntries(candidateKeys.map(k=>[k,rows.filter(r=>
  Object.hasOwn(r,k)&&r[k]!==null&&r[k]!=='').length]));
const reasons=new Set(['consulta_indisponivel','resposta_invalida','pagina_repetida','limite_paginacao',
 'movimentacao_invalida','impacto_nao_identificado','valor_fora_limite','acesso_negado',
 'recurso_nao_encontrado','erro_http']);
const safeReason=value=>reasons.has(value)?value:'other_failure';

/** Escolhe primeiro duplicidades conhecidas, depois inscrições não repetidas.
 * Só usa proprietários únicos, não procura exercício anterior a 2024. */
export function planTargetedRap(months,{historyLimit=10,impactLimit=6,window=0,discovery=false}={}){
 if(!Number.isSafeInteger(historyLimit)||historyLimit<1||historyLimit>12||
    !Number.isSafeInteger(impactLimit)||impactLimit<1||impactLimit>8||
    !Number.isSafeInteger(window)||window<0)throw Error('Limites inválidos');
 const owners=new Map();
 for(const m of months)for(const d of m.documents||[]){
  if(!owners.has(d.id))owners.set(d.id,[]);
  owners.get(d.id).push({doc:d,month:m});
 }
 const histories=[],search2025=[],adjustments=[],cancellationHistories=[],knownNotes=new Set(),duplicateNotes=new Set();
 // Campo financeiro explícito, sem deduzir evento por ano ou sinal isolado.
 const cancellationPairs=months.flatMap(m=>(m.relations||[]).filter(l=>
  scope(l.to)&&DOC.test(l.from)&&year(l.from)>=year(l.to)&&
  owners.get(l.from)?.length===1&&owners.get(l.from)[0].month===m&&
  owners.get(l.from)[0].doc.phase===(l.from.slice(15,17)==='NS'?2:3)&&
  Number.isSafeInteger(l.impactComponents?.rpCancelledCents)&&
  l.impactComponents.rpCancelledCents!==0&&l.impactComponents.repeatedRows===0));
 const cancelledNotes=new Set(cancellationPairs.map(l=>l.to));
 const links2025=months.flatMap(m=>(m.relations||[]).filter(l=>scope(l.to)&&year(l.to)===2025&&year(l.from)>2025));
 const linked2025=new Set(links2025.map(l=>l.to));
 const paid2025=new Set(links2025.filter(l=>Number.isSafeInteger(l.impactComponents?.rpPaidCents)&&l.impactComponents.rpPaidCents>0&&l.impactComponents.repeatedRows===0).map(l=>l.to));
 const adjustmentLabels=new Set(['qualified_cancellation','qualified_reversal','unqualified_cancellation','unqualified_reversal']);
 for(const [id,entries] of owners){
  if(!scope(id)||entries.length!==1||entries[0].doc.phase!==1)continue;
  const items=entries[0].month.itemsByDocument?.[id]||[];
  if(new Set(items.map(i=>i.seq)).size!==items.length)continue;
  for(const item of items){
   if(!Number.isSafeInteger(item.seq)||item.seq<1||item.seq>100000)continue;
   const checked=item.historyChecked===true&&Array.isArray(item.movements);
   if(discovery&&cancelledNotes.has(id)&&(checked||entries[0].doc.itemsDetailVersion===2)){
    const stored=checked?item.movements:[];
    cancellationHistories.push({id,seq:item.seq,stored,storedChecked:checked,
     cohort:'cancellation_component',rank:stored.some(e=>['qualified_cancellation','qualified_reversal'].includes(rapOperationEvidence(e.operation)))?0:
      stored.some(e=>adjustmentLabels.has(rapOperationEvidence(e.operation)))?1:checked?3:2});
   }
   if(!checked){
    if(discovery&&year(id)===2025&&linked2025.has(id)&&entries[0].doc.itemsDetailVersion===2)
     search2025.push({id,seq:item.seq,stored:[],storedChecked:false,cohort:'search_2025_unchecked',
      linked:true,paid:paid2025.has(id)});
    continue;
   }
   const review=reviewRapItem(item);
   if(discovery&&item.movements.some(e=>adjustmentLabels.has(rapOperationEvidence(e.operation))))
    adjustments.push({id,seq:item.seq,stored:item.movements,cohort:'adjustment_hint',
     rank:item.movements.some(e=>['qualified_cancellation','qualified_reversal'].includes(rapOperationEvidence(e.operation)))?0:1});
   if(!review.observations){
    if(year(id)===2025)search2025.push({id,seq:item.seq,stored:item.movements,
      cohort:'search_2025',linked:linked2025.has(id),paid:paid2025.has(id)});
    continue;
   }
   knownNotes.add(id);
   if(review.repeated)duplicateNotes.add(id);
   histories.push({id,seq:item.seq,stored:item.movements,cohort:review.repeated?'duplicate':'control'});
  }
 }
 histories.sort((a,b)=>(a.cohort==='duplicate'?0:1)-(b.cohort==='duplicate'?0:1)||
  a.id.localeCompare(b.id)||a.seq-b.seq);
 // Uma vaga de controle se houver, inclusive se a fila de repetidos for grande.
 const duplicates=histories.filter(x=>x.cohort==='duplicate');
 const controls=histories.filter(x=>x.cohort==='control');
 const rotate=(pool,count)=>{
  if(!pool.length||!count)return [];
  const offset=((window%pool.length)*Math.min(count,pool.length))%pool.length;
  return pool.slice(offset).concat(pool.slice(0,offset)).slice(0,count);
 };
 // Uma pequena reserva de busca de inscrições ainda não identificadas em
 // NEs de 2025; preferir vínculos explícitos com execução de 2026.
 // No máximo duas histórias de NEs com componente de cancelamento observado.
 // Reservar vagas dentro do limite existente, sem abandonar busca 2025/controle.
 const cancellationChosen=[];
 if(discovery&&historyLimit>=4){
  const ranked=[0,1,2,3].flatMap(rank=>{
   const pool=cancellationHistories.filter(x=>x.rank===rank).sort((a,b)=>a.id.localeCompare(b.id)||a.seq-b.seq);
   const offset=pool.length?window%pool.length:0;return pool.slice(offset).concat(pool.slice(0,offset));
  });
  const picked=new Set();
  for(const x of ranked){if(cancellationChosen.length>=2)break;if(picked.has(x.id))continue;
   const {rank,...candidate}=x;cancellationChosen.push(candidate);picked.add(x.id);}
  for(const x of ranked){if(cancellationChosen.length>=2)break;
   if(cancellationChosen.some(y=>x.id===y.id&&x.seq===y.seq))continue;
   const {rank,...candidate}=x;cancellationChosen.push(candidate);}
 }
 const cancellationKeys=new Set(cancellationChosen.map(x=>x.id+'/'+x.seq));
 const searchQuota=discovery?Math.min(Math.max(0,historyLimit-cancellationChosen.length-(historyLimit>1&&controls.length?1:0)),
  historyLimit>=4?Math.max(1,Math.floor(historyLimit*.6)-cancellationChosen.length):1,search2025.length):
  historyLimit>=4?Math.min(2,search2025.length):0;
 const controlQuota=controls.length&&historyLimit>1?1:0;
 const search=search2025.filter(x=>!cancellationKeys.has(x.id+'/'+x.seq)).sort((a,b)=>Number(b.linked)-Number(a.linked)||a.id.localeCompare(b.id)||a.seq-b.seq);
 const linkedSearch=search.filter(x=>x.linked),otherSearch=search.filter(x=>!x.linked);
 let searchChosen;
 if(discovery){
  // Amostrar notas distintas antes de repetir sequenciais. Rotacionar em
  // estratos de evidência sem tratar vínculo temporal como inscrição.
  const pool=[...rotate(linkedSearch.filter(x=>x.paid),linkedSearch.filter(x=>x.paid).length?1:0),
   ...rotate(linkedSearch.filter(x=>!x.paid),linkedSearch.filter(x=>!x.paid).length?1:0)];
  const ordered=[...pool,...rotate(linkedSearch,Math.min(searchQuota,linkedSearch.length)),
   ...rotate(otherSearch,Math.min(searchQuota,otherSearch.length)),...linkedSearch,...otherSearch];
  const picked=new Set(),notes=new Set();searchChosen=[];
  const pick=x=>{const k=x.id+'/'+x.seq;if(!picked.has(k)&&searchChosen.length<searchQuota){
   picked.add(k);notes.add(x.id);searchChosen.push(x);
  }};
  // Incluir histórico ainda não consultado e controle já consultado quando
  // há vagas, sem inventar catálogo; o restante segue estratos/rodízio.
  if(searchQuota>=2){
   const pending=linkedSearch.filter(x=>x.storedChecked===false);
   const checked=linkedSearch.filter(x=>x.storedChecked!==false);
   for(const cohort of [pending,checked]){const x=rotate(cohort,1)[0];if(x)pick(x);}
  }
  for(const x of ordered)if(!notes.has(x.id))pick(x);
  for(const x of ordered)pick(x);
 }else searchChosen=[...rotate(linkedSearch,searchQuota),...rotate(otherSearch,searchQuota)].slice(0,searchQuota);
 searchChosen=searchChosen.map(({linked,paid,...x})=>x);
 const chosen=[];
 if(discovery){
  chosen.push(...cancellationChosen,...searchChosen);
  const used=new Set(chosen.map(x=>x.id+'/'+x.seq));
  const eligible=adjustments.filter(x=>!used.has(x.id+'/'+x.seq));
  const ranked=[...rotate(eligible.filter(x=>x.rank===0),1),...rotate(eligible.filter(x=>x.rank===1),1)];
  if(chosen.length<historyLimit-controlQuota&&ranked.length){
   const {rank,...sample}=ranked[0];chosen.push(sample);used.add(sample.id+'/'+sample.seq);
  }
  const remaining=Math.max(0,historyLimit-chosen.length-controlQuota);
  for(const x of rotate(duplicates.filter(x=>!used.has(x.id+'/'+x.seq)),remaining)){
   chosen.push(x);used.add(x.id+'/'+x.seq);
  }
  chosen.push(...rotate(controls.filter(x=>!used.has(x.id+'/'+x.seq)),historyLimit-chosen.length));
  // Se sobra vaga, não abandonar outros controles conhecidos.
  for(const x of [...duplicates,...controls]){
   if(chosen.length>=historyLimit)break;
   if(!chosen.some(y=>y.id===x.id&&y.seq===x.seq))chosen.push(x);
  }
 }else{
  chosen.push(...rotate(duplicates,historyLimit-controlQuota-searchChosen.length));
  chosen.push(...searchChosen,...rotate(controls,historyLimit-chosen.length-searchChosen.length));
 }
 const candidates=[];
 for(const [id,entries] of owners){
  if(entries.length!==1||!DOC.test(id))continue;
  const {doc,month}=entries[0];
  if(![2,3].includes(doc.phase)||Number(id.slice(11,15))<2024||
     (id.slice(15,17)==='NS'?2:3)!==doc.phase)continue;
  const links=(month.relations||[]).filter(l=>l.from===id&&scope(l.to)&&(year(l.to)<year(id)||
   discovery&&year(l.to)===year(id)&&cancellationPairs.some(p=>p.from===id&&p.to===l.to)));
  if(!links.length)continue;
  const rank=links.some(l=>duplicateNotes.has(l.to))?0:links.some(l=>knownNotes.has(l.to))?1:2;
  candidates.push({id,phase:doc.phase,links,rank,
   origin2025:links.some(l=>year(l.to)===2025),
   cancellationHint:links.some(l=>Number.isSafeInteger(l.impactComponents?.rpCancelledCents)&&l.impactComponents.rpCancelledCents!==0&&l.impactComponents.repeatedRows===0),
   cohort:rank===0?'linked_duplicate':rank===1?'linked_inscription':'other_interannual'});
 }
 candidates.sort((a,b)=>a.rank-b.rank||b.id.slice(11,15).localeCompare(a.id.slice(11,15))||a.id.localeCompare(b.id));
 const groups=discovery?[2,3].map(phase=>{
  const pool=candidates.filter(x=>x.phase===phase);
  const ordered=[...rotate(pool.filter(x=>x.cancellationHint),Math.min(2,Math.ceil(impactLimit/2))),...rotate(pool.filter(x=>x.origin2025),1),
   ...rotate(pool.filter(x=>x.origin2025),Math.ceil(impactLimit/2)),...rotate(pool,Math.ceil(impactLimit/2)),...pool];
  return [...new Map(ordered.map(x=>[x.id,x])).values()];
 }):[2,3].map(phase=>[0,1,2].flatMap(rank=>{
  const group=candidates.filter(x=>x.phase===phase&&x.rank===rank);
  return rotate(group,group.length?1:0).concat(group.length?group.slice((window%group.length)+1).concat(group.slice(0,window%group.length)):[]);
 })),impacts=[];
 while(impacts.length<impactLimit&&groups.some(x=>x.length)){
  for(const group of groups){if(group.length&&impacts.length<impactLimit)impacts.push(group.shift());}
 }
 return {histories:chosen,impacts,counts:{knownNotes:knownNotes.size,duplicateNotes:duplicateNotes.size,
  candidateHistories:histories.length,duplicateHistories:duplicates.length,search2025Candidates:search2025.length,
  selectedSearch2025:searchChosen.length,selectedSearch2025Unchecked:searchChosen.filter(x=>x.storedChecked===false).length,
  selectedSearch2025Notes:new Set(searchChosen.map(x=>x.id)).size,
  adjustmentCandidates:adjustments.length,selectedAdjustmentHistories:chosen.filter(x=>x.cohort==='adjustment_hint').length,
  selectedOrigin2025ImpactDocuments:impacts.filter(x=>x.origin2025).length,
  cancellationComponentPairs:cancellationPairs.length,cancellationComponentNotes:cancelledNotes.size,
  cancellationComponentHistoryCandidates:cancellationHistories.length,selectedCancellationComponentHistories:cancellationChosen.length,
  selectedCancellationHintImpactDocuments:impacts.filter(x=>x.cancellationHint).length,
  selectedHistories:chosen.length,selectedDuplicateHistories:chosen.filter(x=>x.cohort==='duplicate').length,
  candidateImpactDocuments:candidates.length,selectedImpactDocuments:impacts.length}};
}


const comparisonCohorts=['origin_2025_missing_inscription','origin_2024_control'];
const hasExplicitRap=impact=>impact.interannual&&['rpInscribedCents','rpCancelledCents','rpPaidCents'].some(k=>
 Number.isSafeInteger(impact.components[k])&&impact.components[k]!==0);
/** Um item por NE distinta, em coortes com impacto interanual explícito
 * validado. Controle positivo 2024; casos sem inscrição 2025.
 * Não é amostra aleatória, não mede prevalência nem prova ausência. */
export function planInscriptionComparison(months,{window=0}={}){
 if(!Number.isSafeInteger(window)||window<0)throw Error('Janela inválida');
 const trajectories=buildRapTrajectories(months);
 const owners=new Map();
 for(const m of months)for(const d of m.documents)if(d.phase===1&&scope(d.id)){
  if(owners.has(d.id))owners.set(d.id,null);
  else owners.set(d.id,m.itemsByDocument?.[d.id]??null);
 }
 const pools=comparisonCohorts.map((cohort,i)=>{
  const origin=i===0?2025:2024;
  const rows=[];
  for(const entry of trajectories.values()){
   if(entry.originYear!==origin||entry.originStatus!=='collected'||entry.history.status!=='checked_catalog'||
    (i===0?entry.history.observations!==0:entry.history.observations===0))continue;
   const impacts=entry.impacts.filter(hasExplicitRap);
   if(!impacts.length)continue;
   const items=(owners.get(entry.id)||[]).filter(item=>Number.isSafeInteger(item.seq)&&item.seq>=1&&item.seq<=100000&&
    item.historyChecked===true&&Array.isArray(item.movements)&&(i===0||reviewRapItem(item).observations>0));
   if(!items.length)continue;
   items.sort((a,b)=>i===1?Number(reviewRapItem(a).repeated>0)-Number(reviewRapItem(b).repeated>0)||a.seq-b.seq:a.seq-b.seq);
   // Preferir controle sem repetição; variar itens elegíveis por execução.
   const preferred=i===1&&items.some(item=>!reviewRapItem(item).repeated)?items.filter(item=>!reviewRapItem(item).repeated):items;
   const item=preferred[window%preferred.length];
   rows.push({id:entry.id,seq:item.seq,stored:item.movements,storedChecked:true,cohort,impacts});
  }
  return rows.sort((a,b)=>a.id.localeCompare(b.id));
 });
 const choose=(pool,count)=>{
  if(!pool.length)return [];
  const offset=((window%pool.length)*Math.min(count,pool.length))%pool.length;
  return pool.slice(offset).concat(pool.slice(0,offset)).slice(0,count);
 };
 const selected=pools.map((pool,i)=>choose(pool,i===0?6:4));
 const histories=[],impacts=[],usedDocs=new Set();
 // Alternar coortes para que o orçamento não exclua os controles.
 for(let i=0;i<Math.max(...selected.map(p=>p.length));i++)for(const pool of selected){
  const row=pool[i];if(!row)continue;
  const {impacts:available,...history}=row;histories.push(history);
  const max=row.cohort===comparisonCohorts[0]?4:2;
  if(impacts.filter(x=>x.cohort===row.cohort).length>=max)continue;
  for(const candidate of available){
   if(usedDocs.has(candidate.id)||!DOC.test(candidate.id))continue;
   const month=months.find(m=>m.month===candidate.month);
   const links=(month?.relations||[]).filter(l=>l.from===candidate.id&&l.to===row.id);
   if(links.length!==1)continue;
   impacts.push({id:candidate.id,phase:candidate.phase,cohort:row.cohort,links});
   usedDocs.add(candidate.id);break;
  }
 }
 const counts=Object.fromEntries(comparisonCohorts.map((c,i)=>[c,{eligibleNotes:pools[i].length,
  selectedHistories:histories.filter(x=>x.cohort===c).length,selectedImpactDocuments:impacts.filter(x=>x.cohort===c).length}]));
 return {histories,impacts,counts};
}
export function summarizeInscriptionComparison(plan,histories,impacts){
 const out={};
 for(const c of comparisonCohorts){
  const h=histories.filter(x=>x.cohort===c),p=impacts.filter(x=>x.cohort===c);
  const complete=h.filter(x=>x.status!=='unavailable'),ok=p.filter(x=>x.status!=='unavailable');
  const withLater=r=>Object.values(r.operationEvidence).some(e=>e.years.following+e.years.later>0);
  const hasFreshRap=r=>['rpInscribedCents','rpCancelledCents','rpPaidCents'].some(k=>r.fields[k].positive+r.fields[k].negative>0);
  out[c]={...plan.counts[c],historiesAttempted:h.length,historiesCompleted:complete.length,
   historiesUnavailable:h.length-complete.length,historiesEmpty:complete.filter(r=>r.status==='empty').length,
   sameMultiset:complete.filter(r=>r.historyComparison==='same_multiset').length,
   withFreshQualifiedInscription:complete.filter(r=>r.freshInscription.observations>0).length,
   withRawQualifiedInscription:complete.filter(r=>r.rawQualifiedInscription>0).length,
   withRawNormalizedLabelDifference:complete.filter(r=>r.rawLabelDifferences>0).length,
   withLaterMovement:complete.filter(withLater).length,
   impactsAttempted:p.length,impactsCompleted:ok.length,impactsUnavailable:p.length-ok.length,
   matchedTargetPairs:ok.reduce((n,r)=>n+r.matchedPriorPairs,0),
   impactDocumentsWithFreshNonzeroRap:ok.filter(hasFreshRap).length};
 }
 return out;
}

/** Captura linhas brutas somente em memória, e somente usa resultados após a
 * mesma validação e paginação completa da rotina regular. */
export async function auditTargetHistory(sample,{token,budget,request=getCguArray}={}){
 const raw=[];
 const result=await resolveItemMovements(sample.id,sample.seq,{token,budget,limit:4,
  request:async(id,seq,p,opts)=>{
   const rows=await request(historyUrl(id,seq,p),opts);
   if(Array.isArray(rows))raw.push(...rows);
   return rows;
  }});
 if(!result.ok)return {cohort:sample.cohort,status:'unavailable',reason:safeReason(result.reason)};
 const events=result.movements;
 const checked=sample.storedChecked!==false;
 const old=multiset(sample.stored),fresh=multiset(events);
 const groups=new Map();
 for(let i=0;i<events.length;i++){
  if(!isRapInscription(events[i]))continue;
  const signature=key(events[i]);
  if(!groups.has(signature))groups.set(signature,[]);
  groups.get(signature).push(raw[i]);
 }
 let duplicateGroups=0,rawIdenticalGroups=0,rawDifferentGroups=0,extraIdentityFieldGroups=0;
 for(const rows of groups.values()){
  if(rows.length<2)continue;
  duplicateGroups++;
  if(new Set(rows.map(rawKey)).size===1)rawIdenticalGroups++;
  else rawDifferentGroups++;
  if(candidateKeys.some(k=>new Set(rows.filter(r=>Object.hasOwn(r,k)&&r[k]!==null&&r[k]!=='')
    .map(r=>rawKey(r[k]))).size>1))extraIdentityFieldGroups++;
 }
 const sameUnique=old.size===fresh.size&&[...old.keys()].every(k=>fresh.has(k));
 return {cohort:sample.cohort,status:events.length?'complete':'empty',storedMovements:checked?sample.stored.length:null,
  observedMovements:events.length,historyComparison:!checked?'not_checked':sameCounts(old,fresh)?'same_multiset':
   sameUnique?'changed_multiplicity':'changed_content',
  missingStoredSignatures:checked?[...old.keys()].filter(k=>!fresh.has(k)).length:0,
  additionalSignatures:checked?[...fresh.keys()].filter(k=>!old.has(k)).length:0,
  operationEvidence:summarizeRapOperations(events,year(sample.id)),schemaEvidence:summarizeRapSchema(raw),
  rawQualifiedInscription:raw.filter(r=>rapOperationEvidence(r?.operacao)==='qualified_inscription').length,
  rawLabelDifferences:events.filter((e,i)=>rapOperationEvidence(raw[i]?.operacao)!==rapOperationEvidence(e.operation)).length,
  storedInscription:reviewRapItem({movements:sample.stored}),
  freshInscription:reviewRapItem({movements:events}),
  duplicateGroups,rawIdenticalGroups,rawDifferentGroups,extraIdentityFieldGroups,
  identityFields:identityFields(raw)};
}
const emptyFieldCounts=()=>Object.fromEntries(moneyKeys.map(k=>[k,{positive:0,zero:0,negative:0,unavailable:0}]));
const emptyCancellationComparison=()=>({storedNonzero:0,confirmed:0,differentNonzero:0,
 nowZero:0,nowUnavailable:0,missingPair:0,newNonzeroFromZero:0,newNonzeroFromUnavailable:0});
const cancellationValue=link=>link?.impactComponents?.repeatedRows===0&&
 Number.isSafeInteger(link.impactComponents.rpCancelledCents)?link.impactComponents.rpCancelledCents:null;
function compareCancellation(old,fresh,counts){
 const before=cancellationValue(old),after=cancellationValue(fresh);
 if(before!==null&&before!==0){
  counts.storedNonzero++;
  if(!fresh)counts.missingPair++;
  else if(after===null)counts.nowUnavailable++;
  else if(after===before)counts.confirmed++;
  else if(after===0)counts.nowZero++;
  else counts.differentNonzero++;
 }else if(after!==null&&after!==0)counts[before===0?'newNonzeroFromZero':'newNonzeroFromUnavailable']++;
}
function mergeCancellation(into,from){
 for(const k of Object.keys(into))into[k]+=from?.[k]||0;
}
export async function auditTargetImpact(sample,{token,budget,request}={}){
 const fn=sample.phase===2?resolveLiquidationLinks:resolvePaymentLinks;
 const source=request||(sample.phase===2?requestLiquidationPage:requestPaymentPage),raw=[];
 const outcome=await fn(sample.id,{token,budget,limit:4,includeRapComponents:true,request:async(id,p,opts)=>{
  const rows=await source(id,p,opts);if(Array.isArray(rows))raw.push(...rows);return rows;
 }});
 if(!outcome.ok)return {cohort:sample.cohort,phase:sample.phase,status:'unavailable',reason:safeReason(outcome.reason)};
 const expected=new Map(sample.links.map(l=>[l.to,l]));
 const fields=emptyFieldCounts(),cancellations=emptyCancellationComparison(),freshByNe=new Map();
 let matched=0,legacyMatches=0,legacyDifferences=0,repeated=0,additionalPriorPairs=0;
 for(const link of outcome.links){
  if(!scope(link.to)||year(link.to)>year(sample.id))continue;
  const old=expected.get(link.to);
  if(year(link.to)===year(sample.id)&&!old)continue;
  freshByNe.set(link.to,link);
  if(year(link.to)===year(sample.id))continue;
  if(!old){additionalPriorPairs++;continue;}
  matched++;
  if(old.cents===link.cents)legacyMatches++;else legacyDifferences++;
  const components=link.impactComponents;
  if(components?.repeatedRows)repeated++;
  for(const k of moneyKeys){
   const n=components?.[k];
   fields[k][!Number.isSafeInteger(n)?'unavailable':n>0?'positive':n<0?'negative':'zero']++;
  }
 }
 for(const [id,old] of expected)compareCancellation(old,freshByNe.get(id),cancellations);
 return {cohort:sample.cohort,phase:sample.phase,status:outcome.links.length?'complete':'empty',
  expectedPriorPairs:[...expected.keys()].filter(id=>year(id)<year(sample.id)).length,matchedPriorPairs:matched,missingPriorPairs:[...expected.keys()].filter(id=>year(id)<year(sample.id)).length-matched,
  additionalPriorPairs,legacyMatches,legacyDifferences,repeatedPairs:repeated,fields,cancellations,schemaEvidence:summarizeRapSchema(raw)};
}
export function summarizeTargetAudits(histories,impacts){
 const out={histories:{attempted:histories.length,completed:0,unavailable:0,empty:0,
  sameMultiset:0,changedMultiplicity:0,changedContent:0,notPreviouslyChecked:0,operationEvidence:emptyRapOperationEvidence(),duplicateGroups:0,
  rawIdenticalGroups:0,rawDifferentGroups:0,extraIdentityFieldGroups:0,missingStoredSignatures:0,
  additionalSignatures:0,byCohort:{},reasons:{}},impacts:{attempted:impacts.length,
  completed:0,unavailable:0,empty:0,matchedPriorPairs:0,missingPriorPairs:0,additionalPriorPairs:0,
  legacyMatches:0,legacyDifferences:0,repeatedPairs:0,fields:emptyFieldCounts(),cancellations:emptyCancellationComparison(),byPhase:{},reasons:{}}};
 for(const r of histories){
  const h=out.histories,c=h.byCohort[r.cohort]||={attempted:0,completed:0,unavailable:0,empty:0,
   repeatedInscriptionObservations:0,inscriptionObservations:0,operationEvidence:emptyRapOperationEvidence()};
  c.attempted++;
  if(r.status==='unavailable'){h.unavailable++;c.unavailable++;h.reasons[r.reason]=(h.reasons[r.reason]||0)+1;continue;}
  h.completed++;c.completed++;if(r.status==='empty'){h.empty++;c.empty++;}
  h[r.historyComparison==='not_checked'?'notPreviouslyChecked':r.historyComparison==='same_multiset'?'sameMultiset':r.historyComparison==='changed_multiplicity'?'changedMultiplicity':'changedContent']++;
  mergeRapOperationEvidence(h.operationEvidence,r.operationEvidence);
  mergeRapOperationEvidence(c.operationEvidence,r.operationEvidence);
  for(const k of ['duplicateGroups','rawIdenticalGroups','rawDifferentGroups','extraIdentityFieldGroups','missingStoredSignatures','additionalSignatures'])h[k]+=r[k];
  c.repeatedInscriptionObservations+=r.freshInscription.repeated;
  c.inscriptionObservations+=r.freshInscription.observations;
 }
 for(const r of impacts){
  const h=out.impacts,p=h.byPhase[r.phase]||={attempted:0,completed:0,unavailable:0,empty:0,fields:emptyFieldCounts(),cancellations:emptyCancellationComparison()};
  p.attempted++;
  if(r.status==='unavailable'){h.unavailable++;p.unavailable++;h.reasons[r.reason]=(h.reasons[r.reason]||0)+1;continue;}
  h.completed++;p.completed++;if(r.status==='empty'){h.empty++;p.empty++;}
  mergeCancellation(h.cancellations,r.cancellations);mergeCancellation(p.cancellations,r.cancellations);
  for(const k of ['matchedPriorPairs','missingPriorPairs','additionalPriorPairs','legacyMatches','legacyDifferences','repeatedPairs'])h[k]+=r[k];
  for(const k of moneyKeys)for(const cat of Object.keys(h.fields[k])){
   h.fields[k][cat]+=r.fields[k][cat];p.fields[k][cat]+=r.fields[k][cat];
  }
 }
 return out;
}
async function main(){
 const root=process.cwd(),token=process.env.CGU_API_KEY;
 const manifest=validateManifest(JSON.parse(await readFile(join(root,'data/manifest.json'),'utf8')));
 const months=[];
 for(const month of manifest.months.filter(m=>m>='2024-01'))
  months.push(validateMonth(JSON.parse(await readFile(join(root,'data/months',month+'.json'),'utf8'))));
 const runNumber=Number(process.env.GITHUB_RUN_NUMBER||0);
 const window=Number.isSafeInteger(runNumber)&&runNumber>=0?runNumber:0;
 const compare=process.argv.includes('--compare-inscription');
 const plan=compare?planInscriptionComparison(months,{window}):planTargetedRap(months,{window,discovery:process.argv.includes('--discovery')});
 console.log('Cobertura RAP canônica (somente contagens): '+JSON.stringify(summarizeRapEvidence(months)));
 console.log('Plano dirigido RAP (somente contagens): '+JSON.stringify(plan.counts));
 if(process.argv.includes('--dry-run'))return;
 if(!token)throw Error('CGU_API_KEY ausente');
 // Lote único, sem cron; todas as páginas e tentativas compartilham o limite.
 const budget=createCguBudget({requests:48,durationMs:4*60*1000,spacingMs:1500});
 const histories=[],impacts=[];
 // Alterna história e impacto para que uma fase não consuma toda a janela.
 for(let i=0;i<Math.max(plan.histories.length,plan.impacts.length);i++){
  if(plan.histories[i]&&!budget.stopped())histories.push(await auditTargetHistory(plan.histories[i],{token,budget}));
  if(plan.impacts[i]&&!budget.stopped())impacts.push(await auditTargetImpact(plan.impacts[i],{token,budget}));
 }
 console.log('Auditoria dirigida RAP (somente contagens): '+JSON.stringify(summarizeTargetAudits(histories,impacts)));
 const schema={history:emptyRapSchemaEvidence(),liquidation:emptyRapSchemaEvidence(),payment:emptyRapSchemaEvidence()};
 for(const h of histories)if(h.schemaEvidence)mergeRapSchemaEvidence(schema.history,h.schemaEvidence);
 for(const i of impacts)if(i.schemaEvidence)mergeRapSchemaEvidence(schema[i.phase===2?'liquidation':'payment'],i.schemaEvidence);
 if(compare)console.log('Comparacao de inscricoes por origem (somente contagens): '+JSON.stringify(summarizeInscriptionComparison(plan,histories,impacts)));
 const details=await auditRapDetailSchema(compare?[]:planRapDetailSamples(months,{window}),{token,budget});
 console.log('Sondagem de estrutura RAP (somente contagens): '+JSON.stringify({schema,details}));
 console.log('Orçamento HTTP: '+JSON.stringify(budget.snapshot()));
 if(histories.length+impacts.length===0||(histories.every(x=>x.status==='unavailable')&&impacts.every(x=>x.status==='unavailable')))
  throw Error('Nenhuma consulta concluída');
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1]))
 main().catch(()=>{console.error('Auditoria dirigida RAP não concluída; dados preservados.');process.exitCode=1;});
