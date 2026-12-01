import {test} from 'node:test';
import assert from 'node:assert/strict';
import {emptyMonth,mergeMonth,validateMonth} from '../src/store.mjs';
import {planClassificationReview,applyClassificationPatch,classificationKey} from '../src/cgu-classification-review.mjs';
const now=new Date('2026-11-26T12:00:00Z'),day='2024-05-03',id='158459264222024NE000123';
const doc={id,date:day,phase:1,cents:100,nature:{action:'20RL',budgetPlan:'0000',locator:'0042',subtitle:'20RL0042'}};
const patch=d=>({documents:[d],links:[],coverage:{date:day,phase:1,complete:true,count:1,invalid:0}});
const old=mergeMonth(emptyMonth('2024-05'),'2024-05',[patch(doc)],now).data;
test('revisa datas historicas e respeita recorte e checkpoint de campos ausentes',()=>{
 assert.deepEqual(planClassificationReview([old],{now}),[{date:day,phase:1}]);
 assert.deepEqual(planClassificationReview([old],{now,exclude:[day+'/1']}),[]);
 const checked=applyClassificationPatch(old,patch({...doc,nature:{...doc.nature,function:'12'}}),{now});
 assert.equal(checked.data.documents[0].natureCheckedAt,'2026-11-26');
 assert.deepEqual(planClassificationReview([checked.data],{now}),[]);
 assert.deepEqual(planClassificationReview([{...old,month:'2023-05'}],{now}),[]);
});
test('enriquece so classificacao; invalida PO/localizador/subtitulo se contexto alterado',()=>{
 const result=applyClassificationPatch(old,patch({...doc,nature:{action:'2994',function:'12'}}),{now});
 const d=result.data.documents[0];
 assert.equal(d.nature.action,'2994');assert.equal(d.nature.budgetPlan,undefined);
 assert.equal(d.nature.locator,undefined);assert.equal(d.nature.subtitle,undefined);
 assert.equal(d.cents,100);assert.equal(d.date,day);
 assert.deepEqual(result.data.coverage,old.coverage);assert.deepEqual(result.data.relations,old.relations);
 assert.doesNotThrow(()=>validateMonth(result.data));
 assert.equal(applyClassificationPatch(old,patch({...doc,cents:999}),{now}).changed,false);
 assert.throws(()=>applyClassificationPatch(old,{...patch(doc),coverage:{...patch(doc).coverage,complete:false}},{now}));
});

test('classificacao identica registra reconferencia no cache sem alterar JSON',()=>{
 const first=applyClassificationPatch(old,patch(doc),{now:new Date('2025-01-01')}).data;
 const state={};
 const result=applyClassificationPatch(first,patch(doc),{now,state});
 assert.equal(result.changed,false);
 assert.equal(state[classificationKey(first.documents[0])],'2026-11-26');
 assert.deepEqual(planClassificationReview([first],{now,state}),[]);
 assert.equal(applyClassificationPatch(first,patch({...doc,nature:{...doc.nature,function:'12'}}),{now,state}).changed,true);
});

test('revisao ND recupera bloco completo sem alterar cobertura ou valor',()=>{
 const partial={...doc,nature:{...doc.nature,group:'3',element:'39'}};
 const m=mergeMonth(emptyMonth('2024-05'),'2024-05',[patch(partial)],now).data;
 const result=applyClassificationPatch(m,patch({...partial,nature:{...partial.nature,economicCategory:'3',applicationMode:'90'}}),{now});
 assert.equal(result.ndRecovered,1);assert.equal(result.ndConflicts,0);
 assert.equal(result.data.documents[0].nature.applicationMode,'90');
 assert.deepEqual(result.data.coverage,m.coverage);assert.equal(result.data.documents[0].cents,100);
 const conflict=applyClassificationPatch(result.data,patch({...partial,nature:{...partial.nature,group:'4',economicCategory:'4',applicationMode:'90'}}),{now});
 assert.equal(conflict.ndConflicts,1);assert.equal(conflict.data.documents[0].nature.group,'3');
});
test('lote reserva espaco a NEs com itens e a revisao geral, sem repetir datas',()=>{
 const a={...doc,itemsDetailVersion:2},b={...doc,id:'158459264222024NE000124',date:'2024-05-04'};
 const month={month:'2024-05',documents:[a,b],itemsByDocument:{[a.id]:[{seq:1,sub:'01'}]}};
 const plan=planClassificationReview([month],{now,batch:2});
 assert.deepEqual(plan,[{date:day,phase:1},{date:b.date,phase:1}]);
 assert.deepEqual(planClassificationReview([month],{now,batch:2,exclude:[day+'/1']}),[{date:b.date,phase:1}]);
});
test('coleta ordinaria nao compoe ND de fragmentos de consultas diferentes',()=>{
 const a={...doc,nature:{group:'3',element:'39'}};
 const m=mergeMonth(emptyMonth('2024-05'),'2024-05',[patch(a)],now).data;
 const next=mergeMonth(m,'2024-05',[patch({...a,nature:{economicCategory:'3',applicationMode:'90'}})],now).data;
 assert.equal(next.documents[0].nature.group,'3');
 assert.equal(next.documents[0].nature.applicationMode,undefined);
});

test('prioridade por densidade preserva NEs com itens, revisao geral e teto do lote',()=>{
 const ndPartial={group:'3',element:'39'},ndComplete={economicCategory:'3',group:'3',applicationMode:'90',element:'39'};
 const make=(n,date,phase,nature,extra={})=>({id:'158459264222024'+(phase===1?'NE':phase===2?'NS':'OB')+String(n).padStart(6,'0'),date,phase,cents:100,nature,...extra});
 const a=make(1,'2024-05-01',1,ndPartial,{itemsDetailVersion:2}),b=make(2,'2024-05-02',1,ndPartial,{itemsDetailVersion:2});
 const dense=Array.from({length:7},(_,i)=>make(i+10,'2024-05-03',3,ndPartial));
 const stale=dense.map((d,i)=>({...d,id:make(i+30,'2024-05-04',3,ndPartial).id,date:'2024-05-04',natureCheckedAt:'2026-11-25'}));
 const general=make(50,'2024-05-05',2,ndComplete);
 const sparse=make(51,'2024-05-06',2,ndPartial);
 const month={month:'2024-05',documents:[a,b,...dense,...stale,general,sparse],
  itemsByDocument:{[a.id]:[{seq:1,sub:'01'}],[b.id]:[{seq:1,sub:'01'}]}};
 let report;
 const plan=planClassificationReview([month],{now,batch:4,report:r=>{report=r;}});
 assert.equal(plan.length,4);assert.equal(new Set(plan.map(t=>t.date+'/'+t.phase)).size,4);
 assert.deepEqual(new Set(plan.slice(0,2).map(t=>t.date)),new Set([a.date,b.date]));
 assert.deepEqual(plan[2],{date:'2024-05-03',phase:3});
 assert.ok([general.date,sparse.date].includes(plan[3].date));
 assert.equal(report.selectedNdPriorityDates,2);assert.equal(report.selectedDensityDates,1);
 assert.equal(report.byPhase[3].ndPendingDocuments,7);
 assert.ok(report.selectedNdPendingDocuments>=9);
 assert.ok(!JSON.stringify(report).includes(a.id));
 const excluded=planClassificationReview([month],{now,batch:4,exclude:['2024-05-03/3']});
 assert.ok(!excluded.some(t=>t.date==='2024-05-03'||t.date==='2024-05-04'));
 assert.equal(planClassificationReview([month],{now,batch:2}).length,2);
});

test('reserva financeira prioriza somente classificação faltante com todos os demais gates aprovados',()=>{
 const make=(n,date,extra={})=>({...doc,id:'158459264222024NE'+String(n).padStart(6,'0'),date,
  nature:{group:'3',element:'39'},itemsDetailVersion:2,...extra});
 const a=make(201,'2024-05-01'),b=make(202,'2024-05-01'),c=make(203,'2024-05-02'),
  partial=make(204,'2024-05-03'),dup=make(205,'2024-05-04'),conflict=make(206,'2024-05-05'),
  checked=make(207,'2024-05-06',{natureCheckedAt:'2026-11-25'}),
  general={...make(208,'2024-05-07'),phase:3,id:'158459264222024OB000208'},
  dense={...make(209,'2024-05-08'),phase:2,id:'158459264222024NS000209'};
 const good=d=>({seq:1,sub:'01',cents:100,historyChecked:true,historyCheckedAt:'2026-11-25',
  movements:[{date:d.date,type:'original',cents:100}]});
 const month={month:'2024-05',documents:[a,b,c,partial,dup,conflict,checked,general,dense],
  itemsByDocument:Object.fromEntries([a,b,c,partial,dup,conflict,checked].map(d=>[d.id,[d===partial?{seq:1,cents:100}:good(d)]]))};
 const later={month:'2025-01',documents:[{...dup,date:'2025-01-02'}],
  commitmentObservations:[{id:conflict.id,date:'2025-01-03',ownerDate:conflict.date,cents:99}]};
 let report;
 const plan=planClassificationReview([month,later],{now,batch:4,report:r=>{report=r;}});
 assert.deepEqual(plan[0],{date:'2024-05-01',phase:1});
 assert.equal(plan.length,4);assert.equal(new Set(plan.map(t=>t.date+'/'+t.phase)).size,4);
 assert.equal(report.selectedNdPriorityDates,2);assert.equal(report.selectedDensityDates,1);
 assert.equal(report.financialCandidates.dates,2);assert.equal(report.financialCandidates.documents,3);
 assert.equal(report.financialCandidates.reservedDates,1);
 assert.ok(report.financialCandidates.selectedDocuments>=2);
 assert.ok(report.financialCandidates.selectedDates<=2);
 assert.ok(!plan.some(t=>t.date===checked.date));
 assert.ok(!JSON.stringify(report).includes(a.id));
 const excluded=planClassificationReview([month,later],{now,batch:4,exclude:['2024-05-01/1'],report:r=>{report=r;}});
 assert.deepEqual(excluded[0],{date:c.date,phase:1});assert.equal(report.financialCandidates.documents,1);
 planClassificationReview([month,later],{now,batch:4,state:{[classificationKey(c)]:'2026-11-25'},report:r=>{report=r;}});
 assert.equal(report.financialCandidates.dates,1);assert.equal(report.financialCandidates.documents,2);
});
test('prioridade financeira não cria vagas quando a reserva ND é zero',()=>{
 const a={...doc,itemsDetailVersion:2,nature:{group:'3',element:'39'}};
 const month={month:'2024-05',documents:[a],itemsByDocument:{[a.id]:[{seq:1,sub:'01',cents:100,
  historyChecked:true,historyCheckedAt:'2026-11-25',movements:[{date:day,type:'original',cents:100}]}]}};
 let report;assert.deepEqual(planClassificationReview([month],{now,batch:0,report:r=>{report=r;}}),[]);
 assert.equal(report.financialCandidates.reservedDates,0);
 assert.equal(planClassificationReview([month],{now,batch:1,report:r=>{report=r;}}).length,1);
 assert.equal(report.financialCandidates.documents,1);assert.equal(report.financialCandidates.reservedDates,0);
});
