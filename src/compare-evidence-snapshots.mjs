/** R11: comparação de revisões canônicas com a MESMA régua e data de corte.
 * Sem nova base, consultas a fontes, valores ou identificadores nos logs. */
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {readFourFrontsInputs,auditFourFronts} from './audit-four-fronts.mjs';
import {validateBudgetHistory} from './budget-history-store.mjs';
import {closedDaysInMonth} from '../assets/quality.js';
import {documentNature,itemNatureCatalogStatus} from '../assets/budget-classification.js';
import {inScopeNe,inScopeMonth,closedCatalogCoverage,FIRST_YEAR} from './collection-scope.mjs';
import {MODALITIES} from '../assets/pncp-modalities.js';
import {validDay} from './operational-state.mjs';
import {summarizePncpReferenceGaps} from './pncp-reference-coverage.mjs';
import {inScopeRelatedDocument,validRelatedPair} from '../assets/trajectory.js';

const inc=(o,k)=>{o[k]=(o[k]||0)+1;};
const setOf=x=>new Set(x);
const intersection=(a,b)=>[...a].filter(k=>b.has(k));
const difference=(a,b)=>[...a].filter(k=>!b.has(k));
function sets(before,after){
 return {before:before.size,after:after.size,added:difference(after,before).length,removed:difference(before,after).length};
}
function mapDelta(before,after){
 return sets(setOf(before.keys()),setOf(after.keys()));
}
function uniqueMap(rows,key){
 const map=new Map();
 for(const row of rows){const k=key(row);if(map.has(k))throw Error('Identidade duplicada na comparacao');map.set(k,row);}
 return map;
}
function coverage(months,now){
 const completeDays=new Set(),completePhases=new Set();
 for(const m of months){
  const phases=new Map(),last=m.month+'-'+String(closedDaysInMonth(m.month,now)).padStart(2,'0');
  for(const c of m.coverage)if(c.date.startsWith(m.month+'-')&&c.date<=last&&c.complete===true&&c.invalid===0){
   if(!phases.has(c.date))phases.set(c.date,new Set());
   phases.get(c.date).add(c.phase);completePhases.add(c.date+'/'+c.phase);
  }
  for(const [date,p] of phases)if([1,2,3].every(n=>p.has(n)))completeDays.add(date);
 }
 return {completeDays,completePhases};
}
function indexDocs(months){
 const map=new Map();
 for(const m of months)for(const doc of m.documents){
  const rows=map.get(doc.id)||[];rows.push({doc,month:m.month,items:m.itemsByDocument?.[doc.id]});map.set(doc.id,rows);
 }
 return map;
}
function documentState(rows){
 if(rows.length!==1)return {nd:'ambiguous_identity',checked:false,kind:'ambiguous_identity',catalog:null};
 const {doc,items}=rows[0],nd=documentNature(doc);
 return {nd:nd.status,code:nd.code,kind:String(doc.phase),checked:doc.phase===2?doc.liquidationLinksChecked===true:
  doc.phase===3?doc.paymentLinksChecked===true:items!==undefined,
  catalog:doc.phase===1&&inScopeNe(doc.id)?itemNatureCatalogStatus(doc,items):null};
}
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function documentTransitions(before,after){
 const delta=mapDelta(before,after),ndByPhase={},checkedByPhase={},catalog={},changes={};
 for(const id of intersection(setOf(before.keys()),setOf(after.keys()))){
  const old=before.get(id),fresh=after.get(id),a=documentState(old),b=documentState(fresh);
  if(a.kind!==b.kind){inc(changes,'phase_or_identity_changed');continue;}
  const phase=b.kind;
  if(a.nd!==b.nd)inc(ndByPhase[phase]||={},a.nd+'>'+b.nd);
  if(a.nd==='complete'&&b.nd==='complete'&&a.code!==b.code)inc(changes,'complete_nd_code_changed');
  if(a.checked!==b.checked)inc(checkedByPhase[phase]||={},a.checked?'checked_to_pending':'pending_to_checked');
  if(a.catalog!==b.catalog)inc(catalog,String(a.catalog)+'>'+String(b.catalog));
  if(old.length===1&&fresh.length===1){
   if(old[0].doc.cents!==fresh[0].doc.cents)inc(changes,'document_value_changed');
   if(old[0].doc.date!==fresh[0].doc.date||old[0].month!==fresh[0].month)inc(changes,'listing_relocated');
  }
 }
 return {...delta,ndByPhase,checkedByPhase,catalog,changes};
}
function pairPhase(index,id){
 const rows=index.get(id);
 return rows?.length===1&&[2,3].includes(rows[0].doc.phase)?String(rows[0].doc.phase):'other_or_ambiguous';
}
/** R24: classifica a origem do par, não o valor ou a regularidade da despesa. */
function originState(index,id){
 if(typeof id!=='string'||!/^158459\d{5}20\d{2}NE\d{6}$/.test(id))return 'invalid_identity';
 if(Number(id.slice(11,15))<FIRST_YEAR)return 'before_cutoff';
 const rows=index.get(id)||[];
 if(!rows.length)return 'local_missing';
 if(rows.length!==1)return 'local_ambiguous';
 return rows[0].doc.phase===1?'local_unique':'local_incompatible';
}
/** R25: conta NEs distintas, independentemente da multiplicidade de pares.
 * Origem ausente com referência nova não equivale à perda de uma NE catalogada.
 * Apenas identidades NE válidas e dentro do recorte entram na fila de lacunas.
 */
function distinctOriginGaps(a,b,beforeIndex,afterIndex){
 const referenced=map=>new Set([...map.values()].map(r=>r.to).filter(inScopeNe));
 const old=referenced(a),fresh=referenced(b);
 const missing=(refs,index)=>new Set([...refs].filter(id=>originState(index,id)==='local_missing'));
 const oldMissing=missing(old,beforeIndex),newMissing=missing(fresh,afterIndex);
 const out={...sets(oldMissing,newMissing),persistent:0,cataloged:0,referenceNotObserved:0,
  changedToUnresolved:0,newReferences:0,catalogIdentityLost:0,previouslyUnresolved:0};
 for(const id of oldMissing){
  if(newMissing.has(id))out.persistent++;
  else if(!fresh.has(id))out.referenceNotObserved++;
  else if(originState(afterIndex,id)==='local_unique')out.cataloged++;
  else out.changedToUnresolved++;
 }
 for(const id of newMissing)if(!oldMissing.has(id)){
  // A existência da NE antes da primeira referência também importa.
  const state=originState(beforeIndex,id);
  if(state==='local_unique')out.catalogIdentityLost++;
  else if(!old.has(id))out.newReferences++;
  else out.previouslyUnresolved++;
 }
 if(out.before!==out.persistent+out.cataloged+out.referenceNotObserved+out.changedToUnresolved||
    out.after!==out.persistent+out.newReferences+out.catalogIdentityLost+out.previouslyUnresolved||
    out.removed!==out.cataloged+out.referenceNotObserved+out.changedToUnresolved||
    out.added!==out.newReferences+out.catalogIdentityLost+out.previouslyUnresolved)
  throw Error('Conservacao de lacunas de NE distinta divergente');
 return {...out,distinctReferenced:sets(old,fresh),
  caveat:'NEs distintas referenciadas por pares de impacto financeiro dentro do recorte. Nao inclui referencias apenas documentais ou contratuais; origem localizada nao prova conciliacao.'};
}
function pairTransitions(before,after,beforeIndex,afterIndex){
 const a=uniqueMap(before.flatMap(m=>m.relations),r=>r.from+'/'+r.to),b=uniqueMap(after.flatMap(m=>m.relations),r=>r.from+'/'+r.to);
 const byPhase=Object.fromEntries(['2','3','other_or_ambiguous'].map(p=>[p,
  {before:0,after:0,added:0,removed:0,addedWithKnownOrigin:0,reclassifiedIn:0,reclassifiedOut:0}]));
 const out={...mapDelta(a,b),changedCents:0,componentsFirstObserved:0,componentsLost:0,componentsChanged:0,
  commonPhaseReclassified:0,byPhase,
  originPresence:{beforeStates:{},afterStates:{},addedStates:{},removedStates:{},addedByPhase:{},statusTransitions:{}},
  distinctOriginGaps:distinctOriginGaps(a,b,beforeIndex,afterIndex)};
 const origins=out.originPresence;
 for(const [key,v] of a){
  const p=pairPhase(beforeIndex,v.from),state=originState(beforeIndex,v.to);byPhase[p].before++;
  inc(origins.beforeStates,state);
  if(!b.has(key)){byPhase[p].removed++;inc(origins.removedStates,state);}
 }
 for(const [key,w] of b){
  const p=pairPhase(afterIndex,w.from),state=originState(afterIndex,w.to);byPhase[p].after++;
  inc(origins.afterStates,state);
  if(!a.has(key)){
   byPhase[p].added++;
   inc(origins.addedStates,state);inc(origins.addedByPhase[p]||={},state);
   if(state==='local_unique')byPhase[p].addedWithKnownOrigin++;
  }
 }
 for(const [key,v] of a)if(b.has(key)){
  const w=b.get(key),p=pairPhase(beforeIndex,v.from),q=pairPhase(afterIndex,w.from);
  if(p!==q){out.commonPhaseReclassified++;byPhase[p].reclassifiedOut++;byPhase[q].reclassifiedIn++;}
  const oldOrigin=originState(beforeIndex,v.to),newOrigin=originState(afterIndex,w.to);
  if(oldOrigin!==newOrigin)inc(origins.statusTransitions,oldOrigin+'>'+newOrigin);
  if(v.cents!==w.cents)out.changedCents++;
  if(!v.impactComponents&&w.impactComponents)out.componentsFirstObserved++;
  else if(v.impactComponents&&!w.impactComponents)out.componentsLost++;
  else if(!equal(v.impactComponents,w.impactComponents))out.componentsChanged++;
 }
 for(const group of Object.values(byPhase)){
  if(group.before+group.added-group.removed+group.reclassifiedIn-group.reclassifiedOut!==group.after)
   throw Error('Conservacao de pares por fase divergente');
 }
 const sum=o=>Object.values(o).reduce((s,n)=>s+n,0);
 if(sum(origins.beforeStates)!==out.before||sum(origins.afterStates)!==out.after||
    sum(origins.addedStates)!==out.added||sum(origins.removedStates)!==out.removed)
  throw Error('Conservacao de pares por origem divergente');
 for(const [phase,group] of Object.entries(byPhase)){
  const added=origins.addedByPhase[phase]||{};
  if(sum(added)!==group.added||(added.local_unique||0)!==group.addedWithKnownOrigin)
   throw Error('Conservacao de novos pares por origem e fase divergente');
 }
 const expected={...origins.beforeStates};
 for(const [state,n] of Object.entries(origins.addedStates))expected[state]=(expected[state]||0)+n;
 for(const [state,n] of Object.entries(origins.removedStates))expected[state]=(expected[state]||0)-n;
 for(const [transition,n] of Object.entries(origins.statusTransitions)){
  const [from,to]=transition.split('>');expected[from]=(expected[from]||0)-n;expected[to]=(expected[to]||0)+n;
 }
 for(const state of new Set([...Object.keys(expected),...Object.keys(origins.afterStates)]))
  if((expected[state]||0)!==(origins.afterStates[state]||0))throw Error('Transicao de origem nao conservada');
 return out;
}
/** R20: evidência de identidade documental CGU, distinta dos impactos monetários.
 * Preserva a direção das referências e separa ausência de consulta, vazio explícito
 * e identidade ambígua. Nenhum identificador é devolvido.
 */
function indexRelatedEvidence(index){
 const states=new Map(),directed=new Set();
 const phase=id=>id.slice(15,17)==='NE'?1:id.slice(15,17)==='NS'?2:3;
 for(const [id,rows] of index){
  if(!inScopeRelatedDocument(id))continue;
  const expected=phase(id);
  const compatible=rows.filter(({doc})=>doc.phase===expected);
  if(!compatible.length)continue;
  const state=rows.length!==1?'ambiguous_identity':compatible[0].doc.relatedIds===undefined?'not_checked':
   Array.isArray(compatible[0].doc.relatedIds)&&compatible[0].doc.relatedIds.length?'checked_with_refs':'checked_empty';
  states.set(id,state);
  for(const {doc} of compatible){
   if(doc.relatedIds===undefined)continue;
   if(!Array.isArray(doc.relatedIds)||doc.relatedIds.some(ref=>!validRelatedPair(id,ref)))throw Error('Referencia documental invalida');
   for(const ref of doc.relatedIds)directed.add(id+'>'+ref);
  }
 }
 const reciprocal=new Set(),ambiguousSources=new Set(),missingTargets=new Set(),ambiguousTargets=new Set(),uniqueTargets=new Set();
 const direction=Object.fromEntries(['ne_to_liquidation','ne_to_payment','liquidation_to_ne','payment_to_ne'].map(k=>[k,new Set()]));
 for(const key of directed){
  const [from,to]=key.split('>');
  const p=phase(from),q=phase(to);
  direction[p===1?(q===2?'ne_to_liquidation':'ne_to_payment'):(p===2?'liquidation_to_ne':'payment_to_ne')].add(key);
  if(directed.has(to+'>'+from))reciprocal.add([from,to].sort().join('>'));
  if(states.get(from)==='ambiguous_identity')ambiguousSources.add(key);
  const target=index.get(to);
  if(!target)missingTargets.add(key);
  else if(target.length!==1||target[0].doc.phase!==q)ambiguousTargets.add(key);
  else uniqueTargets.add(key);
 }
 if(missingTargets.size+ambiguousTargets.size+uniqueTargets.size!==directed.size||
    Object.values(direction).reduce((n,s)=>n+s.size,0)!==directed.size)
  throw Error('Conservacao das referencias documentais divergente');
 return {states,directed,reciprocal,ambiguousSources,missingTargets,ambiguousTargets,uniqueTargets,direction};
}
function relatedEvidenceTransitions(beforeIndex,afterIndex){
 const a=indexRelatedEvidence(beforeIndex),b=indexRelatedEvidence(afterIndex);
 const totals=states=>{const out={not_checked:0,checked_empty:0,checked_with_refs:0,ambiguous_identity:0};for(const s of states.values())inc(out,s);return out;};
 const transitions={};
 for(const id of setOf([...a.states.keys(),...b.states.keys()])){
  const old=a.states.get(id)||'not_observed',fresh=b.states.get(id)||'not_observed';
  if(old!==fresh)inc(transitions,old+'>'+fresh);
 }
 return {documents:{...mapDelta(a.states,b.states),beforeStates:totals(a.states),afterStates:totals(b.states),transitions},
  directedReferences:sets(a.directed,b.directed),reciprocalIdentities:sets(a.reciprocal,b.reciprocal),
  ambiguousSourceReferences:sets(a.ambiguousSources,b.ambiguousSources),
  targetPresence:{unique:sets(a.uniqueTargets,b.uniqueTargets),ambiguous:sets(a.ambiguousTargets,b.ambiguousTargets),missing:sets(a.missingTargets,b.missingTargets)},
  byDirection:Object.fromEntries(Object.keys(a.direction).map(k=>[k,sets(a.direction[k],b.direction[k])])),
  caveat:'Referencias identificadoras, nao impactos financeiros. Reciprocidade nao comprova liquidacao, pagamento ou valor. Ausencia de consulta nao equivale a ausencia de vinculo.'};
}
function resultTransitions(before,after){
 const index=t=>uniqueMap(t.procedures.flatMap(p=>p.items.map(i=>({key:p.pncpId+'/'+i.number,item:i}))),r=>r.key);
 const a=index(before),b=index(after),state=x=>!Object.hasOwn(x.item,'results')?'pending':x.item.results.length?'observed':'empty';
 const transitions={};let changedResults=0;
 for(const [key,r] of a)if(b.has(key)){
  const v=b.get(key),s=state(r),t=state(v);
  if(s!==t)inc(transitions,s+'>'+t);
  else if(s==='observed'&&!equal(r.item.results,v.item.results))changedResults++;
 }
 return {...mapDelta(a,b),transitions,changedResults};
}
function contractTransitions(before,after){
 const a=uniqueMap(before,x=>x.id),b=uniqueMap(after,x=>x.id),transitions={};
 for(const [id,v] of a)if(b.has(id)){
  const w=b.get(id),s=v.commitmentStatus||'not_collected',t=w.commitmentStatus||'not_collected';
  if(s!==t)inc(transitions,s+'>'+t);
 }
 return {...mapDelta(a,b),transitions};
}
function checkpointState(row){
 if(!row)return 'not_observed';
 if(row.status!=='complete')return row.status;
 if(!closedCatalogCoverage(row))return 'complete_unclosed';
 return row.count===0?'closed_complete_empty':'closed_complete_nonempty';
}
function checkpointCounts(a,b){
 const stateTotals=map=>{
  const out={};for(const r of map.values())inc(out,checkpointState(r));return out;
 };
 const states={};let countChanges=0;
 for(const key of setOf([...a.keys(),...b.keys()])){
  const x=a.get(key),y=b.get(key),s=checkpointState(x),t=checkpointState(y);
  if(s!==t)inc(states,s+'>'+t);
  if(Number.isSafeInteger(x?.count)&&Number.isSafeInteger(y?.count)&&x.count!==y.count)countChanges++;
 }
 const closed=map=>setOf([...map].filter(([,r])=>closedCatalogCoverage(r)).map(([key])=>key));
 const empty=map=>setOf([...map].filter(([,r])=>checkpointState(r)==='closed_complete_empty').map(([key])=>key));
 return {...mapDelta(a,b),beforeStates:stateTotals(a),afterStates:stateTotals(b),transitions:states,
  closedComplete:sets(closed(a),closed(b)),confirmedClosedEmpty:sets(empty(a),empty(b)),countChanges};
}
/** Compara checkpoints observados, não equipara ausência de registro a zero.
 * O estado da consulta não comprova recuperação de novas identidades. */
function catalogCheckpointTransitions(before,after,kind){
 if(!Array.isArray(before)||!Array.isArray(after))return {available:false};
 const valid=r=>r&&inScopeMonth(r.month)&&
  (kind==='source'?['pncp','compras'].includes(r.source):
   Number.isSafeInteger(r.modality)&&Object.hasOwn(MODALITIES,r.modality))&&
  ['complete','partial','unavailable'].includes(r.status)&&
  (r.closedMonth===undefined||(r.closedMonth===true&&r.status==='complete'))&&
  (r.status!=='complete'||(Number.isSafeInteger(r.count)&&r.count>=0&&(r.skipped||0)===0));
 if(!before.every(valid)||!after.every(valid))throw Error('Checkpoint contratual invalido');
 const index=rows=>uniqueMap(rows,r=>r.month+'/'+r[kind]);
 const a=index(before),b=index(after),out={available:true,...checkpointCounts(a,b)};
 if(kind==='source')out.bySource=Object.fromEntries(['pncp','compras'].map(source=>[source,
  checkpointCounts(index(before.filter(r=>r.source===source)),index(after.filter(r=>r.source===source)))]));
 return out;
}
/** I12: acompanhar as mesmas referências ausentes entre duas revisões.
 * A lacuna pode desaparecer sem que a identidade tenha sido recuperada.
 * Os conjuntos são efêmeros e o resultado contém somente contagens.
 */
export function comparePncpReferenceGaps(before,after){
 const required=['contracts','notices','atas','arpDetails'];
 if(!required.every(key=>Array.isArray(before[key])&&Array.isArray(after[key])))return {available:false};
 const index=snapshot=>{
  const gaps={purchases:new Map(),atas:new Map(),instruments:new Map()};
  const counts=summarizePncpReferenceGaps({contracts:snapshot.contracts,notices:snapshot.notices,
   atas:snapshot.atas,details:snapshot.arpDetails},{onGap:g=>gaps[g.kind].set(g.id,g.status)});
  return {gaps,counts,catalog:{
   purchases:new Set(snapshot.notices.map(n=>n.pncpId)),
   atas:new Set(snapshot.atas.map(a=>a.id)),
   instruments:new Set(snapshot.contracts.map(c=>c.pncpId))}};
 };
 const a=index(before),b=index(after);
 const groups=Object.fromEntries(Object.keys(a.gaps).map(kind=>{
  const old=a.gaps[kind],fresh=b.gaps[kind],transitions={};
  let cataloged=0,referenceNotObserved=0,newReferences=0,catalogIdentityLost=0,persistent=0;
  for(const [id,status] of old){
   if(fresh.has(id)){
    persistent++;
    if(status!==fresh.get(id))inc(transitions,status+'>'+fresh.get(id));
   }else if(b.catalog[kind].has(id))cataloged++;
   else referenceNotObserved++;
  }
  for(const id of fresh.keys())if(!old.has(id)){
   if(a.catalog[kind].has(id))catalogIdentityLost++;
   else newReferences++;
  }
  const out={before:old.size,after:fresh.size,persistent,cataloged,referenceNotObserved,
   newReferences,catalogIdentityLost,statusTransitions:transitions};
  if(old.size!==persistent+cataloged+referenceNotObserved||
     fresh.size!==persistent+newReferences+catalogIdentityLost||
     old.size!==a.counts[kind].total||fresh.size!==b.counts[kind].total)
   throw Error('Conservacao de lacunas PNCP divergente');
  return [kind,out];
 }));
 return {available:true,...groups,
  caveat:'Cataloged indica identidade presente na nova revisao, nao causa da recuperacao nem execucao financeira. Referencia nao observada nao significa inexistencia. Transicoes de bloqueio nao provam disponibilidade da API.'};
}
export function compareEvidenceSnapshots(before,after,{now,eligibleBefore=new Set(),eligibleAfter=new Set()}={}){
 const a=coverage(before.months,now),b=coverage(after.months,now);
 const years=setOf([...a.completeDays,...b.completeDays].map(d=>d.slice(0,4)));
 const beforeIndex=indexDocs(before.months),afterIndex=indexDocs(after.months);
 return {scope:'same_closed_day_reference',coverage:{days:sets(a.completeDays,b.completeDays),
  phases:sets(a.completePhases,b.completePhases),byYear:Object.fromEntries([...years].sort().map(y=>[y,
    sets(setOf([...a.completeDays].filter(d=>d.startsWith(y))),setOf([...b.completeDays].filter(d=>d.startsWith(y))))]))},
  documents:documentTransitions(beforeIndex,afterIndex),
  relations:pairTransitions(before.months,after.months,beforeIndex,afterIndex),
  relatedDocuments:relatedEvidenceTransitions(beforeIndex,afterIndex),ndEligible:sets(eligibleBefore,eligibleAfter),
  pncp:{contracts:contractTransitions(before.contracts,after.contracts),
   notices:mapDelta(uniqueMap(before.notices,n=>n.pncpId),uniqueMap(after.notices,n=>n.pncpId)),
   atas:mapDelta(uniqueMap(before.atas,n=>n.id),uniqueMap(after.atas,n=>n.id)),
   items:resultTransitions(before.tender,after.tender),
   referenceGaps:comparePncpReferenceGaps(before,after),
   monthlyCoverage:{contracts:catalogCheckpointTransitions(before.contractCoverage,after.contractCoverage,'source'),
    notices:catalogCheckpointTransitions(before.noticeCoverage,after.noticeCoverage,'modality')}}};
}
function summary(r){
 return {financial:r.financial,contractual:r.contractual,nd:{eligible:r.ndPilot.eligible||0,items:r.ndPilot.items||0,commitments:r.ndPilot.commitments||0,
   years:r.ndPilot.years||[]},joint:r.jointEvidence.total,rap:r.rapLocalReadiness.localStatus,
   rapGlobalGaps:r.rapLocalReadiness.withGlobalCoverageGap,
   itemRelations:r.itemRelationRecovery,contractRelations:r.contractRelationRecovery,
   ndCohorts:r.expenseNature.years.map(y=>({year:y.year,cohorts:y.ndd.monetaryPreflight.ndRecovery.cohorts})),
   originRecovery:r.originRecovery,
   phaseRelations:Object.fromEntries([2,3].map(p=>[p,r.financialRelations.byPhase[p].relationStatus]))};
}
export function compareAuditedSnapshots(before,after,{now,beforeRevision,afterRevision}){
 const eligibleBefore=new Set(),eligibleAfter=new Set();
 const a=auditFourFronts({...before,now,onNdEligible:id=>eligibleBefore.add(id)});
 const b=auditFourFronts({...after,now,onNdEligible:id=>eligibleAfter.add(id)});
 const transitions=compareEvidenceSnapshots(before,after,{now,eligibleBefore,eligibleAfter});
 if(transitions.coverage.days.before!==a.financial.completeDays||transitions.coverage.days.after!==b.financial.completeDays||
    transitions.documents.before!==a.financial.documents||transitions.documents.after!==b.financial.documents||
    transitions.ndEligible.before!==(a.ndPilot.eligible||0)||transitions.ndEligible.after!==(b.ndPilot.eligible||0))
  throw Error('Comparacao diverge da auditoria canonica');
 return {schemaVersion:1,asOf:a.asOf,beforeRevision,afterRevision,before:summary(a),after:summary(b),transitions,
  causalityEstablished:false,accountingReconciled:false};
}
const SHA=/^[a-f0-9]{40}$/;
/** R21: a mesma revisão, sob a mesma régua, não pode produzir transições.
 * Valida o relatório completo e devolve somente um resumo operacional mínimo.
 */
export function verifyIdenticalComparison(report){
 if(!report||report.schemaVersion!==1||!SHA.test(report.beforeRevision||'')||
    report.beforeRevision!==report.afterRevision||!validDay(report.asOf)||
    !report.before||!report.after||!equal(report.before,report.after)||
    report.causalityEstablished!==false||report.accountingReconciled!==false)
  throw Error('Autocomparacao canonica invalida');
 const t=report.transitions;
 if(!t?.coverage?.days||!t.documents||!t.relations?.originPresence||!t.relations?.distinctOriginGaps||!t.relatedDocuments?.directedReferences||
    !t.ndEligible||t.pncp?.referenceGaps?.available!==true)
  throw Error('Autocomparacao sem diagnosticos obrigatorios');
 const zeroKeys=new Set(['added','removed','changedCents','componentsFirstObserved','componentsLost',
  'componentsChanged','commonPhaseReclassified','reclassifiedIn','reclassifiedOut','addedWithKnownOrigin',
  'changedResults','countChanges','cataloged','referenceNotObserved','newReferences','catalogIdentityLost','changedToUnresolved','previouslyUnresolved']);
 const emptyKeys=new Set(['transitions','statusTransitions','ndByPhase','checkedByPhase','catalog','changes','addedStates','removedStates','addedByPhase']);
 const inspect=value=>{
  if(!value||typeof value!=='object')return;
  if(Object.hasOwn(value,'before')&&Object.hasOwn(value,'after')&&!equal(value.before,value.after))
   throw Error('Autocomparacao alterou contagem');
  if(Object.hasOwn(value,'beforeStates')&&!equal(value.beforeStates,value.afterStates))
   throw Error('Autocomparacao alterou estados');
  for(const [key,entry] of Object.entries(value)){
   if(zeroKeys.has(key)&&entry!==0)throw Error('Autocomparacao produziu delta');
   if(emptyKeys.has(key)&&(!entry||typeof entry!=='object'||Object.keys(entry).length))
    throw Error('Autocomparacao produziu transicao');
   inspect(entry);
  }
 };
 inspect(t);
 const financialGaps=t.relations.distinctOriginGaps;
 if(financialGaps.persistent!==financialGaps.before)
  throw Error('Autocomparacao nao conservou lacunas financeiras');
 const gaps=t.pncp.referenceGaps;
 for(const kind of ['purchases','atas','instruments']){
  if(!gaps[kind]||gaps[kind].persistent!==gaps[kind].before)
   throw Error('Autocomparacao nao conservou lacunas');
 }
 return {ok:true,revision:report.beforeRevision,asOf:report.asOf,
  documents:t.documents.before,financialPairs:t.relations.before,
  relatedReferences:t.relatedDocuments.directedReferences.before,
  pncpGaps:Object.fromEntries(['purchases','atas','instruments'].map(kind=>[kind,gaps[kind].before])),
  accountingReconciled:false};
}

export async function readRevisionInputs(root,revision,now){
 if(!SHA.test(revision))throw Error('Revisao deve ser SHA completo');
 const git=args=>execFileSync('git',['--no-pager',...args],{cwd:root,encoding:'utf8',maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe']});
 if(git(['cat-file','-t',revision]).trim()!=='commit')throw Error('Revisao indisponivel');
 const read=async path=>JSON.parse(git(['show',revision+':data/'+path]));
 const budget=()=>validateBudgetHistory(root,now,{load:async(path,validate)=>validate(await read(path.slice(5)))});
 return readFourFrontsInputs(root,now,{read,budget});
}
async function main(){
 const [beforeRevision,afterRevision,asOf,...rest]=process.argv.slice(2);
 if(!SHA.test(beforeRevision||'')||!SHA.test(afterRevision||'')||!validDay(asOf)||rest.length)throw Error('Argumentos invalidos');
 const now=new Date(asOf+'T12:00:00Z'),root=process.cwd();
 const before=await readRevisionInputs(root,beforeRevision,now),after=await readRevisionInputs(root,afterRevision,now);
 console.log(JSON.stringify(compareAuditedSnapshots(before,after,{now,beforeRevision,afterRevision}),null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 main().catch(()=>{console.error('Comparacao indisponivel: confira SHAs locais, recorte e esquemas; nenhum dado publicado.');process.exitCode=1;});
