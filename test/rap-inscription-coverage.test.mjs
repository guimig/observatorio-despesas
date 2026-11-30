import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeRapInscriptionCoverage} from '../src/rap-inscription-coverage.mjs';
const ne=n=>'158459264222025NE'+String(n).padStart(6,'0');
const ob=n=>'158459264222026OB'+String(n).padStart(6,'0');
const doc=(n,version=2)=>({id:ne(n),phase:1,date:'2025-12-01',itemsDetailVersion:version});
const pay=n=>({id:ob(n),phase:3,date:'2026-01-02',paymentLinksChecked:true});
const m=(month,documents=[],relations=[],itemsByDocument={})=>({month,unit:'158459',documents,relations,itemsByDocument});
const e=(operation,date='2026-01-02')=>({operation,date,cents:100,type:'other'});
const item=(movements,historyChecked=true)=>({seq:1,historyChecked,movements});
const components={rowCount:1,repeatedRows:0,liquidatedCents:0,paidCents:0,rpInscribedCents:0,rpCancelledCents:0,rpPaidCents:100};
const link=(n,explicit=false)=>({from:ob(n),to:ne(n),cents:100,...(explicit?{impactComponents:components}:{})});
test('RAP por origem distingue catalogo ausente, parcial, vazio e historico consultado sem rotulo',()=>{
 const ids=[1,2,3,4,5,6,7,8];
 const months=[m('2025-12',[doc(1,1),doc(2),doc(3),doc(4),doc(5),doc(6),doc(7)],[],{
  [ne(2)]:[item([],false)],[ne(3)]:[],[ne(4)]:[item([])],[ne(5)]:[item([e('INSCRICAO')])],
  [ne(6)]:[item([e('INSCRICAO EM RP'),e('INSCRICAO EM RP')])],
  [ne(7)]:[item([e('INCLUSAO','2025-12-01')])]}),
  m('2026-01',ids.map(pay),ids.map(n=>link(n,n===5)))];
 const before=JSON.stringify(months),report=summarizeRapInscriptionCoverage(months),r=report.byYear[0];
 assert.equal(r.year,2025);assert.equal(r.all.notes,8);assert.equal(r.interannual.notes,8);
 assert.deepEqual(r.all.stages,{origin_unavailable:1,origin_ambiguous:0,catalog_unavailable:1,
  catalog_ambiguous:0,empty_catalog:1,partial_catalog:1,checked_catalog:4});
 assert.equal(r.all.withQualifiedInscription,1);assert.equal(r.all.withRepeatedInscription,1);
 assert.equal(r.all.checkedWithoutQualified,3);assert.equal(r.all.checkedWithoutQualifiedEmptyMovements,1);
 assert.equal(r.all.checkedWithoutQualifiedUnqualifiedLabel,1);
 assert.equal(r.all.checkedWithoutQualifiedLaterMovement,1);assert.equal(r.all.checkedWithoutQualifiedNoLaterMovement,2);
 assert.equal(r.explicitRapImpact.notes,1);assert.equal(r.explicitRapImpact.checkedWithoutQualified,1);
 assert.equal(JSON.stringify(months),before);assert.ok(!JSON.stringify(report).includes(ne(1)));
 assert.ok(!JSON.stringify(report).includes('INSCRICAO'));
});
test('origem ou itens ambiguos nao comprovam historico consultado; zero nao comprova componente RAP',()=>{
 const months=[m('2025-11',[doc(1)]),m('2025-12',[doc(1),doc(2)],[],{
 [ne(2)]:[item([e('INSCRICAO EM RP')]),item([])]}),
 m('2026-01',[pay(1),pay(2)],[link(1),{...link(2),cents:0,impactComponents:{...components,rpPaidCents:0}}])];
 const r=summarizeRapInscriptionCoverage(months).byYear[0];
 assert.equal(r.all.stages.origin_ambiguous,1);assert.equal(r.all.stages.catalog_ambiguous,1);
 assert.equal(r.all.checkedWithoutQualified,0);assert.equal(r.all.withQualifiedInscription,0);
 assert.equal(r.explicitRapImpact.notes,0);
});
test('movimento com data invalida nao comprova movimento posterior e campo omitido nao vira evidência',()=>{
 const months=[m('2025-12',[doc(1)],[],{[ne(1)]:[item([e('INSCRICAO','2026-02-30')])]}),
 m('2026-01',[pay(1)],[link(1)])];
 const r=summarizeRapInscriptionCoverage(months).byYear[0].all;
 assert.equal(r.checkedWithoutQualified,1);assert.equal(r.checkedWithoutQualifiedUnqualifiedLabel,1);
 assert.equal(r.checkedWithoutQualifiedLaterMovement,0);assert.equal(r.checkedWithoutQualifiedNoLaterMovement,1);
});
