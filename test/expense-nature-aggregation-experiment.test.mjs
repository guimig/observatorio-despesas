import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createNatureAggregationExperiment} from '../src/expense-nature-aggregation-experiment.mjs';
const nd={status:'complete',code:'339039'};
const doc=n=>({id:'158459000012025NE'+String(n).padStart(6,'0'),phase:1});
const item=(seq,sub,cents,movements)=>({seq,sub,cents,movements});
const m=(date,type,cents)=>({date,type,cents});
const evidence=(initial,net,before,updated)=>({initialCents:initial,issueYearNetCents:net,netBeforeCancellationsCents:before,updatedCents:updated,referenceCents:updated,itemsStatus:'internally_reconciled',comparison:'matching'});
test('agregacao conserva valores por item, natureza e mes, separando operacoes interanuais',()=>{
 const x=createNatureAggregationExperiment();
 x.observeEligible({doc:doc(1),nd,nddEligible:true,items:[
 item(1,'01',100,[m('2025-01-01','original',100),m('2025-02-01','reinforcement',40),m('2025-03-01','annulment',10),m('2026-01-01','cancellation',30)]),
 item(2,'16',50,[m('2025-01-01','original',50)])],evidence:evidence(150,180,180,150)});
 assert.equal(x.readGroup(2025,'ndd','33903901').updated,100n);
 assert.equal(x.readGroup(2025,'nd','339039').updated,150n);
 assert.equal(x.readGroup(2025,'nd','339039','2026-01').priorYearCancellation,30n);
 assert.equal(x.readGroup(2025,'nd','339039','2026-01').updated,-30n);
 assert.equal(x.summarizeYear(2025).samePopulationHierarchyConservation,true);
 assert.equal(x.summarizeYear(2025).ndd.items,2);
 assert.equal(x.summarizeYear(2025).nd.commitments,1);
 assert.doesNotThrow(()=>JSON.stringify(x.summarizeYear(2025)));
});
test('populacoes ND e NDD distintas nao sao comparadas como iguais',()=>{
 const x=createNatureAggregationExperiment();
 for(const [n,sub,eligible] of [[1,'01',true],[2,'00',false]])
 x.observeEligible({doc:doc(n),nd,nddEligible:eligible,items:[item(1,sub,100,[m('2025-01-01','original',100)])],evidence:evidence(100,100,100,100)});
 assert.equal(x.readGroup(2025,'nd','339039').updated,200n);
 assert.equal(x.readGroup(2025,'ndCommon','339039').updated,100n);
 assert.equal(x.summarizeYear(2025).samePopulationHierarchyConservation,true);
 assert.equal(x.summarizeYear(2025).publicMonetaryAggregationAuthorized,false);
 assert.equal(x.summarizeYear(2024).samePopulationHierarchyConservation,null);
 assert.equal(x.readGroup(2024,'nd','339039'),null);
});
test('rejeita divergencia de referencia, item duplicado e NE repetida',()=>{
 const x=createNatureAggregationExperiment(),a={doc:doc(1),nd,nddEligible:true,items:[item(1,'16',100,[m('2025-01-01','original',100)])],evidence:evidence(100,100,100,100)};
 assert.throws(()=>x.observeEligible({...a,evidence:evidence(99,99,99,99)}));
 assert.throws(()=>x.observeEligible({...a,items:[a.items[0],a.items[0]]}));
 x.observeEligible(a);assert.throws(()=>x.observeEligible(a));
 assert.equal(x.summarizeYear(2025).nd.commitments,1);
});
