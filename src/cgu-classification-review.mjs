/** Reconsulta restrita de classificacao: nunca altera cobertura, valor, data,
 * relacoes, favorecido, itens ou a identidade do documento. */
import {documentNature,mergeNatureNdFields} from '../assets/expense-nature.js';
import {natureMonetaryEligibility,ndRecoveryCohort} from '../assets/nature-monetary-eligibility.js';
import {inScopeDate,inScopeMonth,inScopeNe} from './collection-scope.mjs';
import {currentDateInBrazil} from './backfill.mjs';
import {validateMonth} from './store.mjs';
import {buildNdRelationReview} from './financial-relation-audit.mjs';
import {localAdministrativeContext} from './contract-relation-recovery.mjs';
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
export const administrativeContextKey=doc=>stateKey(['administrative-context-v1',doc.id,doc.date,doc.cents,doc.process??null,doc.partyRef??null,doc.cpfMasked??null]);
const EMPTY_CONTEXT_PLAN={eligibleDates:0,eligibleNotes:0,eligibleItems:0,selectedDates:0,selectedNotes:0,selectedItems:0,replacedOrdinaryDates:0};
export function planClassificationReview(months,{now=new Date(),batch=6,exclude=[],state={},contextPriority=new Map(),report=()=>{}}={}){
 if(!Array.isArray(months)||!Number.isSafeInteger(batch)||batch<0||batch>12)throw Error('Lote classificacao invalido');
 if(!batch){report({selectedDates:0,selectedNdPriorityDates:0,selectedDensityDates:0,selectedNdPendingDocuments:0,failedAttemptCooldownDates:0,financialCandidates:{dates:0,documents:0,reservedDates:0,selectedDates:0,selectedDocuments:0},relationalCandidates:{dates:0,documents:0,reservedDates:0,selectedDates:0,selectedDocuments:0},administrativeContext:{...EMPTY_CONTEXT_PLAN},byPhase:{}});return [];}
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
 // Uma data existente ou uma unica vaga geral, sem deslocar reservas ND
 // e densidade. Cache por documento e contexto, sem chamadas adicionais.
 const contextDates=new Map();
 if(batch>=4&&contextPriority.size){
  for(const month of months)for(const doc of month.documents||[]){
   const count=contextPriority.get(doc.id),key=doc.date+'/1';
   if(!Number.isSafeInteger(count)||count<1||doc.phase!==1||owners.get(doc.id)!==1||
    !inScopeNe(doc.id)||!inScopeDate(doc.date)||doc.date>=today||excluded.has(key)||
    !localAdministrativeContext(doc).eligible||observations.has(doc.id)||
    month.phaseObservations?.some(o=>o.id===doc.id)||
    !month.coverage?.some(c=>c.date===doc.date&&c.phase===1&&c.complete===true&&c.invalid===0)||
    classificationAttemptCooling(doc.date,1,state,now))continue;
   const stamp=state[administrativeContextKey(doc)];
   if(validDay(stamp)&&stamp<=today&&Date.parse(today)-Date.parse(stamp)<30*DAY)continue;
   const group=contextDates.get(key)||{notes:0,items:0};group.notes++;group.items+=count;contextDates.set(key,group);
  }
 }
 const protectedDates=new Set([...preferred,...density]);
 const ordinary=selected.filter(k=>!protectedDates.has(k));
 const canReplace=ordinary.length>=2;
 const rankedContext=rotate(new Set(contextDates.keys()),1)
  .sort((a,b)=>contextDates.get(b).items-contextDates.get(a).items);
 const contextDate=rankedContext.find(k=>selected.includes(k)||selected.length<batch||canReplace);
 let replaced=0;
 if(contextDate&&!selected.includes(contextDate)){
  if(selected.length<batch)selected.push(contextDate);
  else{selected[selected.lastIndexOf(ordinary.at(-1))]=contextDate;replaced=1;}
 }
 const contextReport={eligibleDates:contextDates.size,
  eligibleNotes:[...contextDates.values()].reduce((n,x)=>n+x.notes,0),
  eligibleItems:[...contextDates.values()].reduce((n,x)=>n+x.items,0),
  selectedDates:Number(Boolean(contextDate)),selectedNotes:contextDates.get(contextDate)?.notes||0,
  selectedItems:contextDates.get(contextDate)?.items||0,replacedOrdinaryDates:replaced};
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
   selectedDates:selectedRelational.length,selectedDocuments:countRelational(selectedRelational)},administrativeContext:contextReport,byPhase});
 return selected.map(key=>{
  const [date,phase]=key.split('/');return {date,phase:Number(phase),...(key===contextDate?{contextReview:true}:{})};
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

/** Somente processo ausente/equivalente e CNPJ ausente observados na mesma
 * listagem oficial. Nenhum dado de outra nota ou instrumento. */
export function applyAdministrativeContextPatch(month,patch,{now=new Date(),targets=new Map()}={}){
 validateMonth(month);
 const c=patch?.coverage;
 if(!c||c.complete!==true||c.invalid!==0||c.phase!==1||!inScopeDate(c.date)||
  !c.date.startsWith(month.month)||c.date>=currentDateInBrazil(now)||
  !month.coverage.some(x=>x.date===c.date&&x.phase===1&&x.complete===true&&x.invalid===0)||
  !Array.isArray(patch.documents)||patch.documents.length!==c.count)
  throw Error('Reconsulta de contexto incompleta');
 const rows=new Map();
 for(const row of patch.documents){
  if(row.date!==c.date||row.phase!==1||!/^158459\d{5}20\d{2}[A-Z]{2}\d{6}$/.test(row.id||'')||rows.has(row.id))
   throw Error('Identidade de contexto divergente');
  rows.set(row.id,row);
 }
 const expected=[...month.documents.filter(d=>d.date===c.date&&d.phase===1),
  ...(month.phaseObservations||[]).filter(d=>d.date===c.date&&d.phase===1),
  ...(month.commitmentObservations||[]).filter(d=>d.date===c.date)];
 if(expected.some(d=>!rows.has(d.id)))throw Error('Documento anteriormente observado ausente');
 const next=structuredClone(month),checkpoints={},today=currentDateInBrazil(now);
 const stats={targeted:0,matched:0,conflicts:0,processRecovered:0,creditorRecovered:0,documentsRecovered:0,eligibleAfter:0};
 const formatted=/^\d{5}\.\d{6}\/20\d{2}-\d{2}$/;
 for(const d of next.documents){
  if(d.phase!==1||d.date!==c.date||!inScopeNe(d.id)||!targets.has(d.id)||!localAdministrativeContext(d).eligible||
   next.commitmentObservations?.some(o=>o.id===d.id)||next.phaseObservations?.some(o=>o.id===d.id))continue;
  stats.targeted++;
  const originalKey=administrativeContextKey(d),row=rows.get(d.id),status=localAdministrativeContext(d);
  checkpoints[originalKey]=today;
  if(!row||!Number.isSafeInteger(row.cents)||!Number.isSafeInteger(d.cents)||row.cents!==d.cents){
   stats.conflicts++;stats.eligibleAfter++;continue;
  }
  const sourceProcess=formatted.test(row.process||'')?row.process:null;
  const sourceParty=row.beneficiary?.type==='pj'&&/^\d{14}$/.test(row.beneficiary.id||'')?row.beneficiary.id:null;
  if((sourceProcess&&status.process==='formatted'&&sourceProcess!==d.process)||
   (sourceProcess&&status.process==='unformatted'&&sourceProcess.replace(/\D/g,'')!==d.process)||
   (sourceParty&&status.creditor==='corporate'&&sourceParty!==d.partyRef)||
   row.beneficiary?.type==='pf'){
   stats.conflicts++;stats.eligibleAfter++;continue;
  }
  stats.matched++;let changed=false;
  if(sourceProcess&&['missing','unformatted'].includes(status.process)){
   d.process=sourceProcess;stats.processRecovered++;changed=true;
  }
  if(sourceParty&&status.creditor==='missing'){
   next.beneficiaries||={};next.beneficiaries[sourceParty]??='';
   d.partyRef=sourceParty;stats.creditorRecovered++;changed=true;
  }
  if(changed)stats.documentsRecovered++;
  if(localAdministrativeContext(d).eligible)stats.eligibleAfter++;
  checkpoints[administrativeContextKey(d)]=today;
 }
 if(!stats.documentsRecovered)return {changed:false,data:month,checkpoints,stats};
 if(next.beneficiaries)next.beneficiaries=Object.fromEntries(Object.entries(next.beneficiaries).sort(([a],[b])=>a.localeCompare(b)));
 next.updated_at=now.toISOString();validateMonth(next);
 return {changed:true,data:next,checkpoints,stats};
}
