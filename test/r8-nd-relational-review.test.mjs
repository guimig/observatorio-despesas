import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildNdRelationReview} from '../src/financial-relation-audit.mjs';
import {planClassificationReview,classificationKey} from '../src/cgu-classification-review.mjs';
const now=new Date('2026-12-02T12:00:00Z');
const nd={economicCategory:'3',group:'3',applicationMode:'90',element:'39'};
const make=(n,phase,day,extra={})=>({id:'158459264222024'+(phase===1?'NE':phase===2?'NS':'OB')+String(n).padStart(6,'0'),date:'2024-05-'+String(day).padStart(2,'0'),phase,cents:100,...extra});
const ne=make(1,1,1,{nature:nd});
const payment=(n,extra={})=>make(n,3,2,{paymentLinksChecked:true,...extra});
const edge=(p,n=ne,cents=100)=>({from:p.id,to:n.id,cents});
const month=(documents,relations=[],extra={})=>({month:'2024-05',documents,relations,...extra});
test('ND relacional separa concordância, divergência, falta e candidato sem preencher classificação',()=>{
 const a=payment(2),b=payment(3,{nature:{group:'3'}}),c=payment(4,{nature:nd}),
  d=payment(5,{nature:{...nd,element:'30'}}),e=payment(6,{nature:{element:'30'}});
 const ps=[a,b,c,d,e],m=month([ne,...ps],ps.map(p=>edge(p))),before=JSON.stringify(m);
 const r=buildNdRelationReview([m]);
 assert.deepEqual([...r.candidates],[a.id,b.id]);
 assert.deepEqual(r.report.byPhase[3].context,{review_candidate:2,observed_agreement:1,observed_difference:1,observed_partial_difference:1});
 assert.equal(r.report.inferenceAuthorized,false);assert.equal(r.report.monetaryAggregationAuthorized,false);
 assert.equal(JSON.stringify(m),before);assert.ok(!JSON.stringify(r.report).includes(a.id));
});
test('ND relacional exclui origem múltipla, interanual, impacto parcial ou referência sem valor',()=>{
 const n2=make(7,1,1,{nature:{...nd,element:'30'}}),a=payment(2),b=payment(3),c=payment(4,{paymentLinksChecked:false}),
 d=payment(5),e=payment(6,{relatedIds:[n2.id]}),f=payment(8);
 const old={...ne,id:ne.id.replace('2024NE','2023NE'),date:'2023-05-01'};
 const m=month([ne,n2,a,b,c,d,e,f],[edge(a,ne,50),edge(a,n2,50),edge(b,old),edge(c),edge(d,ne,99),edge(e),edge(f)],{phaseObservations:[{id:f.id}]});
 const r=buildNdRelationReview([m]);assert.equal(r.candidates.size,0);
 assert.deepEqual(r.report.byPhase[3].context,{origin_nd_multiple:1,origin_unresolved_or_out_of_scope:1,impacts_pending:1,amount_differs:1,identity_only_gap:1,ambiguous_document:1});
});
test('ND relacional usa no máximo uma vaga da densidade sem deslocar reserva NE, cooldown ou exclusões',()=>{
 const a=make(10,1,3,{itemsDetailVersion:2}),b=make(11,1,4,{itemsDetailVersion:2});
 const p=payment(2),q=payment(3,{date:'2024-05-05'}),dense=Array.from({length:9},(_,i)=>payment(30+i,{date:'2024-05-06',paymentLinksChecked:false}));
 const more=Array.from({length:5},(_,i)=>make(50+i,2,7+i,{}));
 const m=month([ne,a,b,p,q,...dense,...more],[edge(p),edge(q)],{itemsByDocument:{[a.id]:[{seq:1}],[b.id]:[{seq:1}]}});
 let r;const plan=planClassificationReview([m],{now,batch:8,report:v=>r=v});
 assert.equal(plan.length,8);assert.equal(r.selectedNdPriorityDates,2);assert.equal(r.selectedDensityDates,2);
 assert.equal(r.relationalCandidates.reservedDates,1);assert.equal(r.relationalCandidates.documents,2);
 assert.ok(plan.some(x=>x.date==='2024-05-06'));
 planClassificationReview([m],{now,batch:4,report:v=>r=v});assert.equal(r.relationalCandidates.reservedDates,0);
 const excluded=planClassificationReview([m],{now,batch:8,exclude:[p.date+'/3'],state:{[classificationKey(q)]:'2026-12-01'},report:v=>r=v});
 assert.equal(r.relationalCandidates.documents,0);assert.equal(r.relationalCandidates.reservedDates,0);
 assert.ok(!excluded.some(x=>x.date===p.date&&x.phase===3));
});
