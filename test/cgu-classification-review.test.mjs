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
