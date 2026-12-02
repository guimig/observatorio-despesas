import {test} from 'node:test';
import assert from 'node:assert/strict';
import {auditFinancialRelations,collectReliableImpactOrigins} from '../src/financial-relation-audit.mjs';
import {buildIntegratedIndex} from '../assets/integrated-trajectory.js';
import {orderMissingCatalogs,planChronologyEnrichment} from '../src/chronology-enrichment.mjs';
const id=(year,type,n)=>'15845926422'+year+type+String(n).padStart(6,'0');
const doc=(id,phase,extra={})=>({id,phase,date:'2026-11-01',cents:100,...extra});
const month=(documents,relations=[],extra={})=>({unit:'158459',month:'2026-11',documents,relations,...extra});
const edge=(from,to,cents=100)=>({from,to,cents});
const nd={economicCategory:'3',group:'3',applicationMode:'90',element:'39'};
test('R3 distingue lacunas, vazio confirmado, divergência, valor negativo e origem anterior ao recorte',()=>{
 const ne=id(2026,'NE',1),old=id(2023,'NE',2),missing=id(2025,'NE',3),p=id(2026,'OB',1),q=id(2026,'OB',2),
  z=id(2026,'OB',3),w=id(2026,'OB',4),v=id(2026,'OB',5),ns=id(2026,'NS',1);
 const m=month([doc(ne,1,{relatedIds:[z]}),doc(p,3,{paymentLinksChecked:true,cents:80}),doc(q,3,{paymentLinksChecked:true}),
  doc(z,3),doc(w,3,{paymentLinksChecked:true,cents:90}),doc(v,3,{paymentLinksChecked:true,relatedIds:[ne]}),
  doc(ns,2,{liquidationLinksChecked:true})],[edge(p,ne,100),edge(p,old,-20),edge(w,missing),edge(ns,ne)]);
 const index=buildIntegratedIndex({months:[m]}),r=auditFinancialRelations([m],index),p3=r.byPhase[3];
 assert.deepEqual(p3.relationStatus,{checked_with_impacts:2,checked_without_impacts:2,impacts_pending:1});
 assert.deepEqual(p3.valueComparison,{matches_document:1,not_comparable:3,differs_from_document:1});
 assert.deepEqual(p3.originScope,{mixed:1,not_observed:3,local_unresolved:1});
 assert.equal(p3.relatedOnlyDocuments,2);assert.equal(p3.relatedOnlyCheckedDocuments,1);assert.equal(p3.negativeImpacts,1);
 assert.deepEqual(p3.temporal,{same_exercise:1,origin_before_cutoff:1,prior_exercise:1});
 assert.equal(r.byPhase[2].valueComparison.matches_document,1);
 assert.deepEqual(collectReliableImpactOrigins([m]).get(ne),{liquidation:1,payment:1});
 assert.equal(r.monetaryReconciliationAuthorized,false);assert.ok(!JSON.stringify(r).includes(ne));
});
test('R3 não conta pares duplicados, documentos com aparição de fase ou pista como impacto confiável',()=>{
 const ne=id(2026,'NE',1),p=id(2026,'OB',1),q=id(2026,'OB',2),z=id(2026,'OB',3);
 const m=month([doc(ne,1),doc(p,3,{paymentLinksChecked:true}),doc(q,3,{paymentLinksChecked:true}),
  doc(z,3,{paymentLinksChecked:true,relatedIds:[ne]})],[edge(p,ne),edge(p,ne),edge(q,ne)],
  {phaseObservations:[{id:q,phase:2,date:'2026-11-01'}]});
 const r=auditFinancialRelations([m],buildIntegratedIndex({months:[m]}));
 assert.deepEqual(r.byPhase[3].relationStatus,{ambiguous_impacts:1,ambiguous_document:1,checked_without_impacts:1});
 assert.equal(r.byPhase[3].impacts,0);assert.equal(collectReliableImpactOrigins([m]).size,0);
});
test('R3 não compara valor documental quando existe identidade explícita sem impacto',()=>{
 const ne=id(2026,'NE',1),a=id(2025,'NE',2),p=id(2026,'OB',1);
 const m=month([doc(ne,1),doc(a,1),doc(p,3,{paymentLinksChecked:true,relatedIds:[a]})],[edge(p,ne)]);
 const r=auditFinancialRelations([m],buildIntegratedIndex({months:[m]}));
 assert.equal(r.byPhase[3].valueComparison.identity_only_gap,1);
 assert.equal(r.byPhase[3].relatedOnlyCheckedDocuments,1);
});
test('R4 mantém contratos, RAP, piso anual e tentativa mais antiga',()=>{
 const rows=[...Array.from({length:20},(_,i)=>({id:id(2026,'NE',i+1),year:'2026',lastAttempt:''})),
  {id:id(2025,'NE',1),year:'2025',lastAttempt:''},{id:id(2024,'NE',1),year:'2024',lastAttempt:''}];
 const contract=rows[19].id,rap=rows[18].id,related=rows[17].id;
 const chosen=orderMissingCatalogs(rows,{limit:12,slot:0,contractual:x=>x===contract,rapPriority:x=>x===rap,relationPriority:x=>x===related});
 assert.equal(chosen.length,12);for(const x of [contract,rap,related,rows[20].id,rows[21].id])assert.ok(chosen.some(r=>r.id===x));
 assert.ok(chosen.findIndex(r=>r.id===contract)<chosen.findIndex(r=>r.id===related));
 assert.ok(chosen.findIndex(r=>r.id===rap)<chosen.findIndex(r=>r.id===related));
 const later=rows.map(r=>r.id===related?{...r,lastAttempt:'2026-11-10'}:r);
 const result=orderMissingCatalogs(later,{limit:8,slot:0,relationPriority:x=>x===related});
 assert.ok(!result.some(r=>r.id===related));
});
test('R4 identifica candidatos com ambas as fases e ND conhecida sem liberar elegibilidade',()=>{
 const ne=id(2026,'NE',1),other=id(2026,'NE',2),p=id(2026,'OB',1),ns=id(2026,'NS',1);
 const m=month([doc(ne,1,{nature:nd}),doc(other,1,{nature:nd}),doc(p,3,{paymentLinksChecked:true}),
  doc(ns,2,{liquidationLinksChecked:true})],[edge(p,ne),edge(ns,ne),edge(p,other)]);
 const r=planChronologyEnrichment([], [m], {now:new Date('2026-12-01T16:00:00Z'),maxItems:8,relationalCatalogPriority:true});
 assert.equal(r.summary.relationalCatalog.eligible,1);assert.equal(r.summary.relationalCatalog.selected,1);
 assert.equal(r.summary.initialCatalogSelected,2);
 const off=planChronologyEnrichment([], [m], {now:new Date('2026-12-01T16:00:00Z'),maxItems:8});
 assert.equal(off.summary.relationalCatalog.eligible,0);
});
