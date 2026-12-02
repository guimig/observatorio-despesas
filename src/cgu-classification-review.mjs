/** Reconsulta restrita de classificacao: nunca altera cobertura, valor, data,
 * relacoes, favorecido, itens ou a identidade do documento. */
import {documentNature,mergeNatureNdFields} from '../assets/expense-nature.js';
import {natureMonetaryEligibility,ndRecoveryCohort} from '../assets/nature-monetary-eligibility.js';
import {inScopeDate,inScopeMonth,inScopeNe} from './collection-scope.mjs';
import {currentDateInBrazil} from './backfill.mjs';
import {validateMonth} from './store.mjs';
import {buildNdRelationReview} from './financial-relation-audit.mjs';
import {effectiveDay,stateKey,validDay} from './operational-state.mjs';
export const classificationKey=doc=>stateKey(['classification-v1',doc.id,doc.date,doc.phase,doc.cents,doc.nature||{},doc.natureCheckedAt||null]);
const TARGET=['function','subfunction','economicCategory','applicationMode','locator','subtitle','budgetPlan'];
const DAY=86400000;
const FAILURE_COOLDOWN_DAYS=2;
export const classificationAttemptKey=(date,phase)=>stateKey(['classification-attempt-v1',date,phase]);
export function classificationAttemptCooling(date,phase,state,now){
 const stamp=state[classificationAttemptKey(date,phase)],today=currentDateInBrazil(now);
 return validDay(stamp)&&stamp<=today&&Date.parse(today)-Date.parse(stamp)<FAILURE_COOLDOWN_DAYS*DAY;
}
export function needsClassification(doc){
 return TARGET.some(key=>!doc.nature?.[key])||['missing','partial'].includes(documentNature(doc).status);
}
export function planClassificationReview(months,{now=new Date(),batch=6,exclude=[],state={},report=()=>{}}={}){
 if(!Array.isArray(months)||!Number.isSafeInteger(batch)||batch<0||batch>12)throw Error('Lote classificacao invalido');
 if(!batch){report({selectedDates:0,selectedNdPriorityDates:0,selectedDensityDates:0,selectedNdPendingDocuments:0,failedAttemptCooldownDates:0,financialCandidates:{dates:0,documents:0,reservedDates:0,selectedDates:0,selectedDocuments:0},relationalCandidates:{dates:0,documents:0,reservedDates:0,selectedDates:0,selectedDocuments:0},byPhase:{}});return [];}
 const today=currentDateInBrazil(now),excluded=new Set(exclude),keys=new Set(),priority=new Set(),ndPending=new Map();
 const financialPriority=new Map(),owners=new Map(),observations=new Map(),coolingDates=new Set();
 const relational=buildNdRelationReview(months),relationalPriority=new Map();
 // A prioridade exige identidade única e todas as observações do acervo
 // fornecido, inclusive fora da competência da NE. Nenhum dado é persistido.
 for(const month of months){
  if(!inScopeMonth(month.month))continue;
  for(const doc of month.documents||[])if(inScopeNe(doc.id))
   owners.set(doc.id,(owners.get(doc.id)||0)+1);
  for(const o of month.commitmentObservations||[])if(inScopeNe(o.id)){
   const rows=observations.get(o.id)||[];rows.push(o);observations.set(o.id,rows);
  }
 }
 for(const month of months){
  if(!inScopeMonth(month.month))continue;
  for(const doc of month.documents||[]){
   const key=doc.date+'/'+doc.phase;
   if(!inScopeDate(doc.date)||doc.date>=today||![1,2,3].includes(doc.phase)||excluded.has(key)||!needsClassification(doc))continue;
   const stamp=effectiveDay(doc.natureCheckedAt,state[classificationKey(doc)],now);
   if(stamp&&now.getTime()-Date.parse(stamp+'T00:00:00Z')<90*DAY)continue;
   if(classificationAttemptCooling(doc.date,doc.phase,state,now)){coolingDates.add(key);continue;}
   keys.add(key);
   const incompleteNd=['missing','partial'].includes(documentNature(doc).status);
   if(incompleteNd){
    if(!ndPending.has(key))ndPending.set(key,new Set());
    ndPending.get(key).add(doc.id);
    if(relational.candidates.has(doc.id)){
     const ids=relationalPriority.get(key)||new Set();ids.add(doc.id);relationalPriority.set(key,ids);
    }
   }
   if(doc.phase===1&&inScopeNe(doc.id)&&doc.itemsDetailVersion===2&&
     Array.isArray(month.itemsByDocument?.[doc.id])&&month.itemsByDocument[doc.id].length&&incompleteNd){
    priority.add(key);
    if(owners.get(doc.id)===1){
     const gate=natureMonetaryEligibility(doc,month.itemsByDocument[doc.id],{today,observations:observations.get(doc.id)||[],uniqueIdentity:true});
     if(ndRecoveryCohort(gate)==='classification_only_missing_or_partial'){
      const ids=financialPriority.get(key)||new Set();ids.add(doc.id);financialPriority.set(key,ids);
     }
    }
   }
  }
 }
 const slot=Math.floor(now.getTime()/(12*3600000));
 const rotate=(set,n)=>{const all=[...set].sort(),offset=all.length?(slot*Math.max(1,n))%all.length:0;return all.slice(offset).concat(all.slice(0,offset));};
 const reserved=Math.floor(batch/2);
 // Até metade da reserva ND existente (arredondada para cima) é dirigida
 // a NEs cujo único bloqueio monetário atual é a classificação ausente/parcial.
 // Densidade dentro da data, com rodízio nos empates; não aumenta o lote.
 const rotatedPriority=rotate(priority,reserved);
 const financial=rotatedPriority.filter(k=>financialPriority.has(k))
  .sort((a,b)=>financialPriority.get(b).size-financialPriority.get(a).size)
  .slice(0,Math.ceil(reserved/2));
 const financialSet=new Set(financial);
 const preferred=[...financial,...rotatedPriority.filter(k=>!financialSet.has(k))].slice(0,reserved);
 const general=new Set([...keys].filter(k=>!priority.has(k)));
 // Reservar no máximo um quarto do lote à densidade de ND incompleta;
 // a outra parcela geral permanece rotativa, inclusive sem ganho em ND.
 const densityLimit=Math.floor(batch/4);
 const rankedDensity=rotate(general,Math.max(1,densityLimit))
  .filter(k=>ndPending.has(k)).sort((a,b)=>ndPending.get(b).size-ndPending.get(a).size);
 // Uma única vaga dentro da reserva de densidade, quando houver pelo menos
 // duas. Não desloca NEs, reconsulta geral, ou amplia cota. Rodízio nos empates.
 const directed=densityLimit>=2?rankedDensity.filter(k=>relationalPriority.has(k))
  .sort((a,b)=>relationalPriority.get(b).size-relationalPriority.get(a).size).slice(0,1):[];
 const density=[...directed,...rankedDensity.filter(k=>!directed.includes(k))].slice(0,densityLimit);
 const denseSet=new Set(density);
 const rest=[...rotate(general,batch-reserved).filter(k=>!denseSet.has(k)),...rotate(priority,batch).filter(k=>!preferred.includes(k))];
 const selected=[...preferred,...density,...rest].slice(0,batch),byPhase={},pendingIds=new Set();
 for(const key of selected){
  const phase=key.split('/')[1],stats=byPhase[phase]??={dates:0,ndPendingDocuments:0};
  stats.dates++;
  const ids=ndPending.get(key)||[];
  for(const id of ids)pendingIds.add(id);
  stats.ndPendingDocuments+=ndPending.get(key)?.size||0;
 }
 const selectedFinancial=selected.filter(k=>financialPriority.has(k));
 const selectedRelational=selected.filter(k=>relationalPriority.has(k));
 const countRelational=dates=>dates.reduce((n,k)=>n+relationalPriority.get(k).size,0);
 const countFinancial=dates=>dates.reduce((n,k)=>n+financialPriority.get(k).size,0);
 report({selectedDates:selected.length,selectedNdPriorityDates:preferred.length,selectedDensityDates:density.length,
  selectedNdPendingDocuments:pendingIds.size,failedAttemptCooldownDates:coolingDates.size,financialCandidates:{
   dates:financialPriority.size,documents:countFinancial([...financialPriority.keys()]),
   reservedDates:financial.length,selectedDates:selectedFinancial.length,selectedDocuments:countFinancial(selectedFinancial)
  },relationalContext:relational.report,relationalCandidates:{dates:relationalPriority.size,
   documents:countRelational([...relationalPriority.keys()]),reservedDates:directed.length,
   selectedDates:selectedRelational.length,selectedDocuments:countRelational(selectedRelational)},byPhase});
 return selected.map(key=>{
  const [date,phase]=key.split('/');return {date,phase:Number(phase)};
 });
}
export function mergeObservedNature(previous,incoming){
 const old={...(previous||{})};
 if(['action','program','function','subfunction'].some(k=>incoming?.[k]!==undefined&&incoming[k]!==old[k])){
  for(const k of ['budgetPlan','locator','subtitle'])delete old[k];
 }
 return {...old,...incoming};
}
export function applyClassificationPatch(month,patch,{now=new Date(),state}={}){
 validateMonth(month);
 const c=patch?.coverage;
 if(!c||c.complete!==true||!inScopeDate(c.date)||!c.date.startsWith(month.month)||
  c.date>=currentDateInBrazil(now)||![1,2,3].includes(c.phase)||
  !Array.isArray(patch.documents)||patch.documents.length!==c.count)
  throw Error('Reconsulta classificacao incompleta ou fora do escopo');
 const incoming=new Map();
 for(const row of patch.documents){
  if(row.date!==c.date||row.phase!==c.phase||typeof row.id!=='string'||incoming.has(row.id))
   throw Error('Identidade da listagem divergente');
  incoming.set(row.id,row);
 }
 const next=structuredClone(month),checkpoints={};let matched=0,updated=0,skipped=0,ndRecovered=0,ndConflicts=0;
 const today=currentDateInBrazil(now);
 for(const doc of next.documents){
  if(doc.date!==c.date||doc.phase!==c.phase)continue;
  const row=incoming.get(doc.id);
  if(!row||(Number.isSafeInteger(row.cents)&&Number.isSafeInteger(doc.cents)&&row.cents!==doc.cents)){skipped++;continue;}
  matched++;
  const before=JSON.stringify(doc.nature||{});
  const {nature:merged,status}=mergeNatureNdFields(doc.nature,row.nature,mergeObservedNature(doc.nature,row.nature),{date:doc.date,review:true});
  if(status==='complete_recovered')ndRecovered++;
  if(status==='conflict_preserved')ndConflicts++;
  if(Object.keys(merged).length)doc.nature=merged;
  else delete doc.nature;
  const material=before!==JSON.stringify(doc.nature||{});
  if(needsClassification(doc)){
   if(!state||material||!doc.natureCheckedAt)doc.natureCheckedAt=today;
   checkpoints[classificationKey(doc)]=today;
  }else delete doc.natureCheckedAt;
  if(material)updated++;
 }
 validateMonth(next);
 if(state)Object.assign(state,checkpoints);
 if(JSON.stringify(next)===JSON.stringify(month))return {changed:false,data:month,matched,updated,skipped,ndRecovered,ndConflicts};
 next.updated_at=now.toISOString();
 return {changed:true,data:next,matched,updated,skipped,ndRecovered,ndConflicts};
}
