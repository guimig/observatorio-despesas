import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildRapTrajectories} from '../assets/rap-trajectory.js';
import {buildCommitmentChronology,indexCommitmentChronology,summarizeCommitmentValues} from '../assets/siafi-movement-reconciliation.js';
import {classifyChronologyWork,planChronologyEnrichment,chronologyAttemptKey,requiresCanonicalHistoryCheckpoint,promoteCatalogHistories,summarizeCatalogDivergences,summarizeCatalogBacklog,needsInitialCatalog,orderMissingCatalogs,catalogPaginationKey,catalogPageLimit,summarizeHistoryBacklog,historyPaginationKey,historyPageLimit,compatibleCatalogReviewKey,rememberStableCatalogReview,ndPartialHistoryOpportunity,summarizeNdHistoryRecovery} from '../src/chronology-enrichment.mjs';
const now=new Date('2026-11-27T17:00:00Z'),today='2026-11-27';
const id=(n,year=2026)=>'15845900001'+year+'NE'+String(n).padStart(6,'0');
const doc=(n,extra={})=>({id:id(n),date:'2026-11-10',phase:1,cents:100,itemsDetailVersion:2,...extra});
const pending=(seq,cents)=>({seq,cents});
const checked=(seq,cents)=>({seq,cents,historyChecked:true,historyCheckedAt:'2026-11-26',
 movements:[{type:'original',date:'2026-11-10',cents}]});
function month(rows,observations=[]){
 return {month:'2026-11',documents:rows.map(r=>r.doc),itemsByDocument:Object.fromEntries(rows.filter(r=>r.items!==undefined).map(r=>[r.doc.id,r.items])),commitmentObservations:observations};
}
const record=(rows,obs=[])=>indexCommitmentChronology([month(rows,obs)]).entries[0];
const task=(n,seq=1)=>({kind:'itemHistory',month:'2026-11',id:id(n),seq,recheck:false});
test('motivos de pendencia exclusivos e totais por exercicio nao revelam identidades',()=>{
 const a=month([{doc:doc(1),items:[checked(1,100)]},{doc:doc(2),items:[pending(1,100)]},
  {doc:doc(3,{itemsDetailVersion:undefined})},{doc:doc(4,{cents:null})},{doc:doc(5),items:[]}]);
 const r=buildCommitmentChronology([a],{today});
 assert.equal(r.identities,5);assert.equal(r.reconciled,1);assert.equal(r.pending,4);
 assert.deepEqual(r.pendingReasons,{histories_pending:1,items_not_collected:1,reference_amount_pending:1,empty_item_catalog:1});
 assert.deepEqual(r.byYear,[{year:'2026',identities:5,reconciled:1,pending:4}]);
 assert.ok(!JSON.stringify(r).includes(id(1)));
});
test('planeja grupos completos pequenos, preserva liquidações e pagamentos, respeita cotas',()=>{
 const a=month([{doc:doc(1),items:[pending(1,50),pending(2,50)]},{doc:doc(2),items:[checked(1,50),pending(2,50)]},
 {doc:doc(3),items:[pending(1,20),pending(2,20),pending(3,20),pending(4,20),pending(5,20)]}]);
 const ns={kind:'liquidation',id:'ns'},ob={kind:'payment',id:'ob'};
 const base=[ns,ob,task(3),task(3,2),task(3,3),task(3,4),task(3,5)];
 const {tasks,summary}=planChronologyEnrichment(base,[a],{now,maxItemHistories:5});
 assert.equal(summary.groupsSelected,2);assert.equal(summary.groupTasks,3);
 assert.deepEqual(tasks.filter(t=>t.chronologyPriority==='finish_group').map(t=>[t.id,t.seq]),[[id(2),2],[id(1),1],[id(1),2]]);
 assert.equal(tasks.filter(t=>t.kind==='itemHistory').length,5);
 assert.ok(tasks.includes(ns)&&tasks.includes(ob));
 assert.equal(new Set(tasks.map(t=>[t.kind,t.id,t.seq].join('/'))).size,tasks.length);
});
test('NE com reaparição exige data de checkpoint e revisita historico mesmo com valor igual',()=>{
 const d=doc(1),obs=[{id:d.id,ownerDate:d.date,date:'2026-11-26',cents:100}];
 const i={...checked(1,100),historyCheckedAt:'2026-11-25'};
 const r=record([{doc:d,items:[i]}],obs);
 assert.equal(requiresCanonicalHistoryCheckpoint(r,i),true);
 const work=classifyChronologyWork(r,{now});
 assert.equal(work.kind,'history');assert.equal(work.tasks[0].recheck,true);
 assert.equal(requiresCanonicalHistoryCheckpoint(r,{...i,historyCheckedAt:today}),false);
});
test('catalogo divergente com historicos completos revisado sem repetir consulta sem mudança por sete dias',()=>{
 const r=record([{doc:doc(1),items:[checked(1,80)]}]);
 const w=classifyChronologyWork(r,{now});
 assert.equal(w.kind,'catalog');assert.equal(w.recheck,true);
 const k=chronologyAttemptKey(r,w.task),state={[k]:'2026-11-26'};
 assert.equal(classifyChronologyWork(r,{state,now}).kind,'cooldown');
 assert.equal(classifyChronologyWork(r,{state,now:new Date('2026-12-04T17:00:00Z')}).kind,'catalog');
 const fresh=record([{doc:doc(1,{cents:120}),items:[checked(1,80)]}]);
 assert.equal(classifyChronologyWork(fresh,{state,now}).kind,'catalog');
 assert.ok(/^[a-f0-9]{64}$/.test(k));
});
test('historico nao conciliavel tem revisao separada, sem alterar regra financeira',()=>{
 const r=record([{doc:doc(1),items:[{...checked(1,100),movements:[{type:'other',date:'2026-11-10',cents:100}]}]}]);
 const w=classifyChronologyWork(r,{now});assert.equal(w.kind,'repair');
 assert.equal(classifyChronologyWork(r,{now,state:{[chronologyAttemptKey(r,w.tasks[0])]:today}}).kind,'cooldown');
 assert.equal(buildCommitmentChronology([month([{doc:r.owners[0].doc,items:r.owners[0].items}])],{today}).reconciled,0);
});
test('apos catalogo pequeno antecipa grupo sem ampliar fila nem desalocar fases ou grupos reservados',()=>{
 const r=record([{doc:doc(1),items:[pending(1,50),pending(2,50)]}]);
 const cat={kind:'items',id:id(1)},ns={kind:'liquidation',id:'ns'},group={...task(2),chronologyPriority:'finish_group'};
 const tasks=[cat,ns,group,task(3),task(4)];
 assert.equal(promoteCatalogHistories(tasks,0,r,{now}),2);
 assert.equal(tasks.length,5);assert.deepEqual(tasks.slice(1,3).map(t=>[t.id,t.seq]),[[id(1),1],[id(1),2]]);
 assert.ok(tasks.includes(ns)&&tasks.includes(group));
 const limited=[cat,ns,group,task(3)];assert.equal(promoteCatalogHistories(limited,0,r,{now}),0);assert.equal(limited.length,4);
});
test('identidade duplicada nao vira prioridade nem entra em subtotal',()=>{
 const a=month([{doc:doc(1),items:[pending(1,100)]}]);
 const {tasks}=planChronologyEnrichment([task(1)],[a,a],{now});
 assert.equal(tasks.length,0);
 const r=buildCommitmentChronology([a,a],{today});
 assert.equal(r.pendingReasons.duplicate_identity,1);
});

test('NE anterior ao recorte permanece referenciada mas não entra na fila ou denominador',()=>{
 const oldId=id(1,2023);
 const a=month([{doc:{...doc(1),id:oldId},items:[pending(1,100)]},{doc:doc(2),items:[pending(1,100)]}]);
 const r=buildCommitmentChronology([a],{today});
 assert.equal(r.identities,1);assert.equal(r.pending,1);assert.equal(r.beforeCutoffIdentities,1);
 const {tasks}=planChronologyEnrichment([{kind:'items',id:oldId,month:'2026-11'},task(2)],[a],{now});
 assert.ok(!tasks.some(t=>t.id===oldId));assert.equal(tasks.filter(t=>t.id===id(2)).length,1);
});
test('soma divergente de itens é motivo próprio antes mesmo de recuperar históricos',()=>{
 const a=month([{doc:doc(1),items:[pending(1,80)]}]);
 const r=buildCommitmentChronology([a],{today});
 assert.deepEqual(r.pendingReasons,{catalog_amount_mismatch:1});
});

test('reserva contratual seleciona grupo integral sem prejudicar demais fases',()=>{
 const a=month([{doc:doc(1),items:[pending(1,100)]},{doc:doc(2),items:[pending(1,100)]},{doc:doc(3),items:[pending(1,100)]}]);
 const base=[{kind:'payment',id:'ob'},task(1),task(2),task(3)];
 const {tasks,summary}=planChronologyEnrichment(base,[a],{now,slot:0,maxItemHistories:3,cguContracts:[{refs:[id(3)]}]});
 assert.equal(tasks.find(t=>t.kind==='itemHistory').id,id(3));
 assert.equal(summary.contractHistoryTasks,1);
 assert.equal(tasks.filter(t=>t.kind==='itemHistory').length,3);
 assert.equal(tasks.filter(t=>t.kind==='payment').length,1);
});
test('catalogos com cooldown nao desperdicam vagas quando outras NEs aguardam itens',()=>{
 const a=month([1,2,3,4].map(n=>({doc:doc(n,{itemsDetailVersion:undefined})})));
 const records=indexCommitmentChronology([a]).entries;
 const base=[1,2,3].map(n=>({kind:'items',id:id(n),month:'2026-11'}));
 const state=Object.fromEntries(records.filter(r=>r.id===id(1)||r.id===id(2)).map(r=>[chronologyAttemptKey(r,classifyChronologyWork(r,{now}).task),today]));
 const {tasks}=planChronologyEnrichment(base,[a],{now,slot:0,maxItems:3,state});
 assert.deepEqual(tasks.filter(t=>t.kind==='items').map(t=>t.id).sort(),[id(3),id(4)]);
});
test('catalogo com quatro itens pode completar grupo no mesmo lote sem aumentar chamadas planejadas',()=>{
 const r=record([{doc:doc(1),items:[pending(1,25),pending(2,25),pending(3,25),pending(4,25)]}]);
 const cat={kind:'items',id:id(1)},ns={kind:'liquidation',id:'ns'};
 const tasks=[cat,ns,task(2),task(3),task(4),task(5)];
 assert.equal(promoteCatalogHistories(tasks,0,r,{now}),4);
 assert.equal(tasks.length,6);assert.ok(tasks.includes(ns));
});

test('diagnostico de catalogos distingue observacao anterior sem promover conciliacao',()=>{
 const a=month([{doc:doc(1),items:[checked(1,100)]},{doc:doc(2),items:[pending(1,80)]},{doc:doc(3),items:[pending(1,120)]},{doc:doc(4),items:[checked(1,100)]}],
  [{id:id(1),ownerDate:'2026-11-10',date:'2026-11-21',cents:110},{id:id(3),ownerDate:'2026-11-10',date:'2026-11-21',cents:110}]);
 const result=summarizeCatalogDivergences([a],[{refs:[id(1)]}]);
 assert.equal(result.total,3);assert.equal(result.contractual,1);
 assert.deepEqual(result.reasons,{matches_earlier_listing:1,single_listing_mismatch:1,different_from_all_observations:1});
 assert.deepEqual(result.history,{complete:1,partial:0,none:2});
 assert.deepEqual(result.direction,{above:1,below:2});
 assert.equal(buildCommitmentChronology([a],{today}).reconciled,1);
 assert.ok(!JSON.stringify(result).includes(id(1)));
});

test('passivo distingue catalogo ausente ou legado, consulta vazia v2 e identidade duplicada',()=>{
 const a=month([{doc:doc(1,{itemsDetailVersion:undefined})},{doc:doc(2,{itemsDetailVersion:1}),items:[pending(1,100)]},
  {doc:doc(3),items:[]},{doc:doc(4),items:[pending(1,100)]},{doc:doc(5)}]);
 const b=month([{doc:doc(5)}]);
 const result=summarizeCatalogBacklog([a,b]);
 assert.equal(result.identities,5);assert.equal(result.missing,2);assert.equal(result.empty,1);
 assert.equal(result.available,1);assert.equal(result.duplicate,1);
 assert.deepEqual(result.byYear['2026'],{missing:2,empty:1,available:1,duplicate:1});
 assert.ok(!JSON.stringify(result).includes(id(1)));
});
test('planejamento ocupa as vagas de catalogos com NEs novas e limita revisoes',()=>{
 const rows=[...Array.from({length:12},(_,i)=>({doc:doc(i+1,{itemsDetailVersion:undefined})})),
  ...Array.from({length:5},(_,i)=>({doc:doc(i+20),items:[checked(1,80)]}))];
 const a=month(rows),ns={kind:'liquidation',id:'ns'},ob={kind:'payment',id:'ob'};
 const base=[ns,ob,...[20,21,22].map(n=>({kind:'items',id:id(n),month:a.month,recheck:true}))];
 const {tasks,summary}=planChronologyEnrichment(base,[a],{now,maxItems:10,review:true});
 assert.equal(tasks.filter(t=>t.initialCatalog).length,10);
 assert.equal(tasks.filter(t=>t.kind==='items'&&!t.initialCatalog).length,2);
 assert.equal(tasks[0].initialCatalog,true);assert.equal(tasks[1].initialCatalog,true);
 assert.ok(tasks.includes(ns)&&tasks.includes(ob));
 assert.equal(summary.initialCatalogEligible,12);assert.equal(summary.initialCatalogSelected,10);
 assert.equal(summary.initialCatalogByYear['2026'],10);
 assert.ok(tasks.findIndex(t=>t===ns)<5);assert.ok(tasks.findIndex(t=>t===ob)<5);
});
test('distribuicao por exercicio reserva cobertura minima e considera volume do passivo',()=>{
 const rows=[...Array.from({length:60},(_,i)=>({id:id(i+1,2024),year:'2024',lastAttempt:''})),
 ...Array.from({length:20},(_,i)=>({id:id(i+1,2025),year:'2025',lastAttempt:''})),
 ...Array.from({length:5},(_,i)=>({id:id(i+1,2026),year:'2026',lastAttempt:''}))];
 const selected=orderMissingCatalogs(rows,{limit:12,slot:0});
 const count=y=>selected.filter(r=>r.year===y).length;
 assert.equal(selected.length,12);assert.ok(count('2024')>count('2025'));
 assert.ok(count('2025')>=count('2026'));assert.ok(count('2026')>=1);
 assert.equal(new Set(selected.map(r=>r.id)).size,12);
 const priority=orderMissingCatalogs(rows,{limit:12,slot:0,contractual:code=>code===id(5,2026)});
 assert.ok(priority.some(r=>r.id===id(5,2026)));
 const small=orderMissingCatalogs(rows,{limit:1,slot:1});
 assert.equal(small[0].year,'2025');
});
test('catalogo independe do valor documental e preserva sequenciais legados em reconsulta',()=>{
 const r=record([{doc:doc(1,{cents:null,itemsDetailVersion:undefined})}]);
 assert.equal(needsInitialCatalog(r),true);assert.equal(classifyChronologyWork(r,{now}).missingCatalog,true);
 const old=record([{doc:doc(1,{itemsDetailVersion:1}),items:[pending(1,80)]}]);
 const w=classifyChronologyWork(old,{now});
 assert.equal(w.missingCatalog,true);assert.equal(w.task.recheck,true);
 const state={[chronologyAttemptKey(old,w.task)]:today};
 assert.equal(classifyChronologyWork(old,{now,state}).kind,'cooldown');
 assert.equal(classifyChronologyWork(old,{now:new Date('2026-11-28T17:00:00Z'),state}).kind,'catalog');
});
test('amplia limite de paginas apenas apos falha de paginacao e somente com evidencia vigente',()=>{
 const r=record([{doc:doc(1,{itemsDetailVersion:undefined})}]);
 assert.equal(catalogPageLimit(r,{},now),8);
 const key=catalogPaginationKey(r),state={[key]:today};
 assert.equal(catalogPageLimit(r,state,now),20);
 assert.equal(catalogPageLimit(r,{[key]:'2026-11-28'},now),8);
 assert.equal(catalogPageLimit(r,state,new Date('2026-12-28T17:00:00Z')),8);
 const other=record([{doc:doc(1,{itemsDetailVersion:undefined,cents:101})}]);
 assert.equal(catalogPageLimit(other,state,now),8);
 const complete=record([{doc:doc(1),items:[pending(1,100)]}]);
 assert.equal(catalogPaginationKey(complete),null);assert.equal(catalogPageLimit(complete,state,now),8);
});

test('historicos de catalogos validos avancam mesmo com valor documental distinto ou indisponivel',()=>{
 const a=month([{doc:doc(1),items:[pending(1,80)]},{doc:doc(2,{cents:null}),items:[pending(1,100)]}]);
 for(const r of indexCommitmentChronology([a]).entries){
  const w=classifyChronologyWork(r,{now});
  assert.equal(w.kind,'history');assert.equal(w.independent,true);assert.equal(w.canFinish,true);
 }
 const review=[1,2].map(n=>({kind:'items',id:id(n),month:a.month,recheck:true}));
 const {tasks,summary}=planChronologyEnrichment(review,[a],{now,maxItemHistories:3,review:true});
 assert.equal(tasks.filter(t=>t.kind==='items').length,0);
 assert.equal(tasks.filter(t=>t.kind==='itemHistory').length,2);
 assert.equal(summary.independentHistoryNotes,2);assert.equal(summary.independentHistoryTasks,2);
 assert.equal(buildCommitmentChronology([a],{today}).reconciled,0);
 const complete=month([{doc:doc(1),items:[checked(1,80)]},{doc:doc(2,{cents:null}),items:[checked(1,100)]}]);
 const values=summarizeCommitmentValues([complete],{today});
 assert.equal(values.internal,2);assert.equal(values.documentDifferent,1);assert.equal(values.documentUnavailable,1);
 assert.equal(buildCommitmentChronology([complete],{today}).reconciled,0);
});
test('cooldown de um sequencial nao bloqueia os outros nem promete fechamento do grupo',()=>{
 const a=month([{doc:doc(1),items:[pending(1,50),pending(2,50)]}]);
 const r=indexCommitmentChronology([a]).entries[0],state={[chronologyAttemptKey(r,task(1,1))]:today};
 const work=classifyChronologyWork(r,{now,state});
 assert.equal(work.kind,'history');assert.equal(work.canFinish,false);assert.deepEqual(work.tasks.map(t=>t.seq),[2]);
 const {tasks,summary}=planChronologyEnrichment([],[a],{now,state,maxItemHistories:3});
 assert.equal(tasks.length,1);assert.equal(tasks[0].seq,2);assert.equal(summary.groupsSelected,0);
 assert.equal(promoteCatalogHistories([{kind:'items',id:id(1)},task(2)],0,r,{now,state}),0);
 assert.equal(classifyChronologyWork(r,{now:new Date('2026-11-28T17:00:00Z'),state}).canFinish,true);
});
test('prioriza historicos ainda ausentes sem descartar revisoes e valida catalogo antes de consultar',()=>{
 const bad={...checked(1,50),movements:[{type:'other',date:'2026-11-10',cents:50}]};
 const r=record([{doc:doc(1),items:[bad,pending(2,50)]}]);
 const work=classifyChronologyWork(r,{now});
 assert.equal(work.kind,'history');assert.equal(work.canFinish,false);assert.deepEqual(work.tasks.map(t=>t.seq),[2]);
 const next=record([{doc:doc(1),items:[bad,checked(2,50)]}]);
 assert.equal(classifyChronologyWork(next,{now}).kind,'repair');
 for(const items of [[pending(1,50),pending(1,50)],[{seq:1}],[pending(1,-10)]]){
  const a=month([{doc:doc(1),items}]);
  assert.equal(classifyChronologyWork(indexCommitmentChronology([a]).entries[0],{now}).kind,'catalog');
  assert.ok(!planChronologyEnrichment([task(1)],[a],{now}).tasks.some(t=>t.kind==='itemHistory'));
 }
});
test('catalogo pequeno divergente pode antecipar historicos sem ampliar lote ou subtotal',()=>{
 const r=record([{doc:doc(1),items:[pending(1,80)]}]);
 const ns={kind:'liquidation',id:'ns'},tasks=[{kind:'items',id:id(1)},ns,task(2)];
 assert.equal(promoteCatalogHistories(tasks,0,r,{now}),1);
 assert.equal(tasks.length,3);assert.equal(tasks[1].id,id(1));assert.ok(tasks.includes(ns));
});
test('telemetria distingue itens ausentes, checkpoints desatualizados e reparos sem expor identidades',()=>{
 const d=doc(2),obs=[{id:d.id,ownerDate:d.date,date:'2026-11-27',cents:100}];
 const a=month([{doc:doc(1),items:[pending(1,80)]},{doc:d,items:[checked(1,100)]},
  {doc:doc(3),items:[{...checked(1,100),movements:[]}]},{doc:doc(4),items:[checked(1,100)]},
  {doc:doc(5,{itemsDetailVersion:undefined})}],obs);
 const b=month([{doc:{...doc(6),id:id(6,2024),date:'2024-01-10'},items:[pending(1,100)]}]);
 const r=summarizeHistoryBacklog([a,b]);
 assert.equal(r.validCatalogs,5);assert.equal(r.notesWithWork,4);assert.equal(r.independentNotesWithWork,1);
 assert.equal(r.uncheckedItems,2);assert.equal(r.staleItems,1);assert.equal(r.repairItems,1);
 assert.equal(r.byYear['2024'].uncheckedItems,1);assert.equal(r.byYear['2026'].notesWithWork,3);
 assert.ok(!JSON.stringify(r).includes(id(1)));
});
test('limite ampliado de historico depende do sequencial e da evidencia da tentativa anterior',()=>{
 const r=record([{doc:doc(1),items:[pending(1,50),pending(2,50)]}]),t=task(1,1);
 const k=historyPaginationKey(r,t),state={[k]:today};
 assert.equal(historyPageLimit(r,t,{},now),8);assert.equal(historyPageLimit(r,t,state,now),20);
 assert.equal(historyPageLimit(r,task(1,2),state,now),8);
 assert.equal(historyPageLimit(r,t,state,new Date('2026-12-28T17:00:00Z')),8);
 assert.equal(historyPageLimit(r,t,{[k]:'2026-11-28'},now),8);
 assert.equal(historyPaginationKey(r,task(1,3)),null);
 const changed=record([{doc:doc(1),items:[pending(1,60),pending(2,40)]}]);
 assert.equal(historyPageLimit(changed,t,state,now),8);
});


test('API reserva historicos RAP em NEs de 2025 sem ampliar vagas nem retirar grupos ou fases',()=>{
 const old=(n,y)=>({doc:{...doc(n),id:id(n,y),date:y+'-12-10',cents:700},
  items:Array.from({length:7},(_,i)=>pending(i+1,100))});
 const a={...month([...Array.from({length:12},(_,i)=>({doc:doc(i+1),items:[pending(1,100)]})),
  old(40,2025),old(41,2025),old(42,2024)]),unit:'158459',relations:[]};
 for(const [n,y,explicit] of [[40,2025,true],[41,2025,false],[42,2024,true]]){
  const source='158459000012026OB'+String(n).padStart(6,'0');
  a.documents.push({id:source,phase:3,date:'2026-11-10',cents:100,paymentLinksChecked:true});
  a.relations.push({from:source,to:id(n,y),cents:100,...(explicit?{impactComponents:{
   rowCount:1,repeatedRows:0,liquidatedCents:0,paidCents:0,rpInscribedCents:0,rpCancelledCents:0,rpPaidCents:100}}:{})});
 }
 const rapTrajectories=buildRapTrajectories([a],{today});
 assert.equal(rapTrajectories.get(id(40,2025)).explicitRapEvidence,true);
 assert.equal(rapTrajectories.get(id(41,2025)).explicitRapEvidence,false);
 const ns={kind:'liquidation',id:'ns'},ob={kind:'payment',id:'ob'};
 const base=[ns,ob,...Array.from({length:12},(_,i)=>task(i+1))];
 const r=planChronologyEnrichment(base,[a],{now,maxItemHistories:12,rapTrajectories,cguContracts:[{refs:[id(1)]}]});
 const selected=r.tasks.filter(t=>t.chronologyPriority==='rap_history');
 assert.deepEqual(selected.map(t=>t.id),[id(40,2025),id(41,2025)]);
 assert.equal(r.summary.rapHistoryEligibleNotes,3);
 assert.equal(r.summary.rapHistoryReserved,2);
 assert.equal(r.summary.rapHistoryOrigin2025,2);
 assert.equal(r.summary.rapHistoryWithExplicitEvidence,1);
 assert.equal(r.tasks.filter(t=>t.kind==='itemHistory').length,12);
 assert.ok(r.tasks.includes(ns)&&r.tasks.includes(ob));
 assert.ok(r.tasks.some(t=>t.id===id(1)&&t.chronologyPriority==='finish_group'));
 assert.equal(new Set(r.tasks.map(t=>[t.kind,t.id,t.seq].join('/'))).size,r.tasks.length);
 assert.ok(!JSON.stringify(r.summary).includes(id(40,2025)));
 const next=planChronologyEnrichment(base,[a],{now,maxItemHistories:12,rapTrajectories,slot:1});
 assert.notEqual(next.tasks.find(t=>t.chronologyPriority==='rap_history').seq,selected[0].seq);
});

test('reserva RAP respeita cooldown, identidade, catalogo invalido e lote pequeno',()=>{
 const oldId=id(50,2025),invalidId=id(51,2025),ambiguousId=id(52,2025);
 const a=month([{doc:{...doc(50),id:oldId,date:'2025-12-10',cents:700},
  items:Array.from({length:7},(_,i)=>pending(i+1,100))},
  {doc:{...doc(51),id:invalidId,date:'2025-12-10'},items:[pending(1,50),pending(1,50)]},
  {doc:{...doc(52),id:ambiguousId,date:'2025-12-10'},items:[pending(1,100)]}]);
 const duplicate=month([{doc:{...doc(52),id:ambiguousId,date:'2025-12-10'},items:[pending(1,100)]}]);
 const rapTrajectories=new Map([oldId,invalidId,ambiguousId].map(id=>[id,{originStatus:'collected',originYear:2025,
  explicitRapEvidence:true,history:{observations:0},counts:{interannual:1}}]));
 const r=indexCommitmentChronology([a,duplicate]).entries.find(r=>r.id===oldId);
 const work=classifyChronologyWork(r,{now});
 const state=Object.fromEntries(work.tasks.map(t=>[chronologyAttemptKey(r,t),today]));
 const cooled=planChronologyEnrichment([],[a,duplicate],{now,state,maxItemHistories:12,rapTrajectories});
 assert.equal(cooled.summary.rapHistoryReserved,0);
 assert.ok(!cooled.tasks.some(t=>t.kind==='itemHistory'&&[oldId,invalidId,ambiguousId].includes(t.id)));
 const small=planChronologyEnrichment([],[a,duplicate],{now,maxItemHistories:5,rapTrajectories});
 assert.equal(small.summary.rapHistoryReserved,0);
 const normal=planChronologyEnrichment([],[a,duplicate],{now,maxItemHistories:12});
 assert.equal(normal.summary.rapHistoryReserved,0);
});


test('catalogo divergente compativel com valor inicial e reconsultado sem mudanca espera 30 dias',()=>{
 const item={...checked(1,150),movements:[{type:'original',date:'2026-11-10',cents:100},
  {type:'reinforcement',date:'2026-11-15',cents:50}]};
 const a=month([{doc:doc(1),items:[item]}]);
 const r=indexCommitmentChronology([a]).entries[0],state={};
 assert.ok(/^[a-f0-9]{64}$/.test(compatibleCatalogReviewKey(r,now)));
 assert.equal(classifyChronologyWork(r,{now,state}).kind,'catalog');
 assert.equal(rememberStableCatalogReview(r,structuredClone(r),state,now),true);
 const later=new Date('2026-12-05T17:00:00Z');
 assert.deepEqual(classifyChronologyWork(r,{now:later,state}),{kind:'cooldown',reason:'compatible_catalog_reviewed'});
 const p=planChronologyEnrichment([{kind:'items',month:'2026-11',id:id(1),recheck:true}],[a],{now:later,state,review:true});
 assert.equal(p.summary.compatibleCatalogReviewsDeferred,1);
 assert.equal(p.tasks.length,0);
 assert.equal(classifyChronologyWork(r,{now:new Date('2026-12-27T17:00:00Z'),state}).kind,'catalog');
 assert.equal(buildCommitmentChronology([a],{today}).pendingReasons.catalog_amount_mismatch,1);
 assert.ok(!JSON.stringify(state).includes(id(1)));
});
test('nova evidencia, divergencia sem medida compativel ou historico incompleto nao ganham prazo estendido',()=>{
 const item={...checked(1,150),movements:[{type:'original',date:'2026-11-10',cents:100},
  {type:'reinforcement',date:'2026-11-15',cents:50}]};
 const r=record([{doc:doc(1),items:[item]}]),state={};
 const changed=record([{doc:doc(1),items:[{...item,cents:160,movements:[item.movements[0],{...item.movements[1],cents:60}]}]}]);
 assert.equal(rememberStableCatalogReview(r,changed,state,now),false);
 assert.deepEqual(state,{});
 assert.equal(rememberStableCatalogReview(r,r,state,now),true);
 assert.equal(classifyChronologyWork(changed,{now,state}).kind,'catalog');
 const unexplained=record([{doc:doc(1,{cents:120}),items:[item]}]);
 assert.equal(compatibleCatalogReviewKey(unexplained,now),null);
 const work=classifyChronologyWork(unexplained,{now});
 assert.equal(work.kind,'catalog');
 state[chronologyAttemptKey(unexplained,work.task)]=today;
 assert.equal(classifyChronologyWork(unexplained,{state,now:new Date('2026-12-04T17:00:00Z')}).kind,'catalog');
 const partial=record([{doc:doc(1),items:[{...item,historyChecked:false}]}]);
 assert.equal(compatibleCatalogReviewKey(partial,now),null);
 assert.equal(classifyChronologyWork(partial,{now,state}).kind,'history');
 const observed=record([{doc:doc(1),items:[item]}],[{id:id(1),ownerDate:'2026-11-10',date:'2026-11-27',cents:100}]);
 assert.equal(compatibleCatalogReviewKey(observed,now),null);
 assert.equal(classifyChronologyWork(observed,{now,state}).kind,'history');
});


test('catalogos RAP de 2025 recebem reserva pequena sem retirar contrato ou cobertura anual',()=>{
 const rows=[...Array.from({length:16},(_,i)=>({id:id(i+1,2024),year:'2024',lastAttempt:''})),
  ...Array.from({length:16},(_,i)=>({id:id(i+1,2025),year:'2025',lastAttempt:''})),
  ...Array.from({length:4},(_,i)=>({id:id(i+1,2026),year:'2026',lastAttempt:''}))];
 const targets=new Set([id(15,2025),id(16,2025)]);
 const contractual=code=>code===id(4,2026),rapPriority=code=>targets.has(code);
 const normal=orderMissingCatalogs(rows,{limit:12,slot:0,contractual});
 assert.ok(!normal.some(x=>targets.has(x.id)));
 const chosen=orderMissingCatalogs(rows,{limit:12,slot:0,contractual,rapPriority});
 assert.equal(chosen.length,12);
 assert.equal(chosen.filter(x=>targets.has(x.id)).length,2);
 assert.ok(chosen.some(x=>contractual(x.id)));
 assert.equal(new Set(chosen.map(x=>x.year)).size,3);
 assert.equal(new Set(chosen.map(x=>x.id)).size,12);
 const small=orderMissingCatalogs(rows,{limit:3,slot:0,rapPriority});
 assert.equal(new Set(small.map(x=>x.year)).size,3);
 assert.ok(!small.some(x=>targets.has(x.id)));
 const one=orderMissingCatalogs(rows,{limit:6,slot:1,rapPriority});
 assert.equal(one.filter(x=>targets.has(x.id)).length,1);
 assert.equal(new Set(one.map(x=>x.year)).size,3);
});

test('reserva de catalogo RAP usa evidencias reais e exclui cooldown, origem duplicada e referencia simples',()=>{
 const absent=(n,y)=>({doc:doc(n,{id:id(n,y),date:y+'-11-10',itemsDetailVersion:undefined})});
 const targets=[31,32,33,34,35];
 const a={...month([...Array.from({length:12},(_,i)=>absent(i+1,2024)),
  ...Array.from({length:12},(_,i)=>absent(i+1,2025)),
  ...Array.from({length:4},(_,i)=>absent(i+1,2026)),
  ...targets.map(n=>absent(n,2025))]),unit:'158459',relations:[]};
 for(const n of targets){
  const source='158459000012026OB'+String(n).padStart(6,'0');
  a.documents.push({id:source,phase:3,date:'2026-11-10',cents:100,paymentLinksChecked:true});
  a.relations.push({from:source,to:id(n,2025),cents:100,...(n===35?{}:{impactComponents:{
   rowCount:1,repeatedRows:0,liquidatedCents:0,paidCents:0,rpInscribedCents:0,rpCancelledCents:0,rpPaidCents:100}})});
 }
 const duplicate={...month([absent(34,2025)]),month:'2025-11',unit:'158459',relations:[]};
 const records=indexCommitmentChronology([a,duplicate]).entries;
 const cooled=records.find(r=>r.id===id(33,2025)),work=classifyChronologyWork(cooled,{now});
 const state={[chronologyAttemptKey(cooled,work.task)]:today};
 const rapTrajectories=buildRapTrajectories([a,duplicate],{today});
 const base=[{kind:'liquidation',id:'ns'},{kind:'payment',id:'ob'}];
 const p=planChronologyEnrichment(base,[a,duplicate],{now,state,maxItems:12,rapTrajectories});
 assert.equal(p.summary.rapCatalogEligible2025,2);
 assert.equal(p.summary.rapCatalogSelected2025,2);
 assert.equal(p.tasks.filter(t=>t.kind==='items').length,12);
 assert.ok([31,32].every(n=>p.tasks.some(t=>t.kind==='items'&&t.id===id(n,2025))));
 assert.ok(!p.tasks.some(t=>[33,34].some(n=>t.id===id(n,2025))));
 assert.ok(base.every(t=>p.tasks.includes(t)));
 assert.equal(new Set(p.tasks.filter(t=>t.kind==='items').map(t=>t.id.slice(11,15))).size,3);
 assert.ok(!JSON.stringify(p.summary).includes(id(31,2025)));
});

const ndNature={economicCategory:'3',group:'3',applicationMode:'90',element:'39'};
test('oportunidade ND exige referência compatível, classificação completa e itens já consultados válidos',()=>{
 const good=doc(801,{nature:ndNature}),items=[checked(1,60),pending(2,40)];
 const candidate=(d,its,obs=[])=>ndPartialHistoryOpportunity(record([{doc:d,items:its}],obs),{today});
 assert.deepEqual(candidate(good,items),{status:'candidate',pendingItems:1,checkedItems:1});
 assert.equal(candidate({...good,nature:{group:'3'}},items).status,'classification_pending');
 assert.equal(candidate({...good,cents:110},items).status,'reference_or_catalog_unverified');
 assert.equal(candidate(good,[{...items[0],movements:[{type:'original',date:'2026-11-10',cents:59}]},items[1]]).status,'checked_history_unverified');
 assert.equal(candidate(good,[{...items[0],historyCheckedAt:undefined},items[1]]).status,'checked_history_unverified');
 assert.equal(candidate(good,[{...items[0],movements:[{type:'original',date:today,cents:60}]},items[1]]).status,'checked_history_unverified');
 assert.equal(candidate(good,[checked(1,100)]).status,'not_partial');
 assert.equal(candidate(good,[pending(1,100)]).checkedItems,0);
 assert.notEqual(candidate(good,items,[{id:good.id,date:good.date,cents:110}]).status,'candidate');
 assert.equal(candidate(good,items,[{id:good.id,date:'2026-11-27',cents:100}]).status,'not_partial');
});
test('reserva ND usa grupos inteiros, respeita contrato, reconstrução independente, RAP, cooldown e demais fases',()=>{
 const rows=[{doc:doc(1),items:[pending(1,100)]},{doc:doc(2,{cents:120}),items:[pending(1,100)]},
  {doc:doc(3,{nature:ndNature}),items:[checked(1,50),pending(2,50)]},
  {doc:doc(4,{nature:ndNature}),items:[pending(1,100)]},
  {doc:doc(5,{nature:ndNature}),items:[pending(1,50),pending(2,50)]},
  {doc:doc(6),items:[pending(1,100)]},{doc:doc(7),items:[pending(1,100)]},
  {doc:doc(8,{nature:ndNature}),items:[pending(1,100)]}];
 const a=month(rows),records=indexCommitmentChronology([a]).entries,blocked=records.find(r=>r.id===id(8));
 const state={[chronologyAttemptKey(blocked,classifyChronologyWork(blocked,{now}).tasks[0])]:today};
 const ns={kind:'liquidation',id:'ns'},ob={kind:'payment',id:'ob'};
 const rapTrajectories=new Map([[id(7),{originStatus:'collected',originYear:2026,history:{observations:0},counts:{interannual:1},explicitRapEvidence:true}]]);
 const options={now,slot:0,state,maxItemHistories:10,cguContracts:[{refs:[id(1)]}],rapTrajectories};
 const {tasks,summary}=planChronologyEnrichment([ns,ob],[a],options);
 assert.ok(tasks.includes(ns)&&tasks.includes(ob));
 assert.ok(tasks.some(t=>t.id===id(1)&&t.chronologyPriority==='finish_group'));
 assert.ok(tasks.some(t=>t.id===id(2)&&t.chronologyPriority==='finish_group'));
 const reserved=tasks.filter(t=>t.chronologyPriority==='nd_finish_group');
 assert.deepEqual(reserved.map(t=>[t.id,t.seq]),[[id(3),2],[id(4),1]]);
 assert.equal(summary.ndHistory.reserveLimit,2);assert.equal(summary.ndHistory.reservedItems,2);
 assert.equal(summary.ndHistory.candidateNotes,4);assert.equal(summary.ndHistory.deferredOrRepair,1);
 assert.equal(summary.ndHistory.smallGroups,3);
 assert.ok(tasks.some(t=>t.id===id(7)));
 assert.ok(!tasks.some(t=>t.id===id(8)));
 assert.ok(tasks.filter(t=>t.kind==='itemHistory').length<=12);
 assert.ok(!JSON.stringify(summary).includes(id(3)));
 const manual=planChronologyEnrichment([ns,ob],[a],{...options,ndHistoryPriority:false});
 assert.equal(manual.summary.ndHistory.enabled,false);assert.equal(manual.summary.ndHistory.reservedItems,0);
 assert.ok(!manual.tasks.some(t=>t.chronologyPriority==='nd_finish_group'));
});
test('telemetria de fechamento ND distingue grupo completo, bloqueio residual e execução incompleta',()=>{
 const a=doc(901,{nature:ndNature}),b=doc(902,{nature:ndNature}),c=doc(903,{nature:ndNature});
 const row=(d,seq)=>({kind:'itemHistory',id:d.id,seq,chronologyPriority:'nd_finish_group'});
 const tasks=[row(a,1),row(b,1),row(c,1),row(c,2)],outcomes=new Map(tasks.slice(0,3).map(t=>[t,{status:'completed'}]));
 const months=[month([{doc:a,items:[checked(1,100)]},{doc:b,items:[checked(1,80)]},
  {doc:c,items:[checked(1,50),pending(2,50)]}])];
 const r=summarizeNdHistoryRecovery(tasks,outcomes,months,{today});
 assert.equal(r.plannedNotes,3);assert.equal(r.plannedItems,4);assert.equal(r.completedItems,3);
 assert.equal(r.completedGroups,2);assert.equal(r.eligibleAfterComplete,1);
 assert.equal(r.blockedAfterComplete,1);assert.equal(r.incompleteGroups,1);
 assert.equal(r.byYear[2026].eligibleAfterComplete,1);
 assert.ok(!JSON.stringify(r).includes(a.id));
 assert.equal(summarizeNdHistoryRecovery(tasks,outcomes,[],{today}).identityUnavailableAfterComplete,2);
});
