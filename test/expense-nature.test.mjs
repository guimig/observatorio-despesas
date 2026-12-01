import {test} from 'node:test';
import assert from 'node:assert/strict';
import {documentNature,itemSubelement,candidateDetailedNature,mergeNatureNdFields} from '../assets/expense-nature.js';
import {auditExpenseNature} from '../src/audit-expense-nature.mjs';
const nature={economicCategory:'3 - Corrente',group:'3 - ODC',applicationMode:'90 - Direta',element:'39 - Serviços'};
const doc=(n,phase=1,fields={})=>({id:'158459000012026'+(phase===1?'NE':phase===2?'NS':'OB')+String(n).padStart(6,'0'),date:'2026-01-02',phase,nature,cents:100,itemsDetailVersion:2,...fields});
test('ND estrutural preserva zeros e distingue ausencia, multiplicidade e formato',()=>{
 const nd=documentNature(doc(1));assert.equal(nd.code,'339039');
 assert.equal(documentNature(doc(2,1,{nature:{...nature,element:'-4 - Múltiplo'}})).status,'multiple');
 assert.equal(documentNature(doc(3,1,{nature:{...nature,element:'abc'}})).status,'invalid');
 assert.equal(documentNature(doc(4,1,{nature:{group:'3'}})).status,'partial');
 assert.equal(documentNature(doc(5,1,{nature:{}})).status,'missing');
 assert.equal(candidateDetailedNature(nd,{sub:'01'}).code,'33903901');
 assert.equal(itemSubelement({sub:'00'}).status,'zero_unspecified');
 assert.equal(itemSubelement({sub:'1'}).status,'unsupported_format');
 assert.equal(itemSubelement({code:'16',purchaseItem:'16'}).status,'missing');
 assert.equal(candidateDetailedNature({status:'partial'},{sub:'16'}).status,'parent_nd_unavailable');
});
test('contagens por identidade e item sem replicar valores nem atribuir NDD a outras fases',()=>{
 const a=doc(1),b=doc(2,1,{nature:{group:'3'}}),c=doc(3,2),d=doc(4);
 const docs=[a,b,c,d];
 const index={docs:new Map(docs.map(d=>[d.id,d])),owners:new Map(docs.map(x=>[x.id,x===d?['a','b']:['a']])),
 byNe:new Map([[a.id,{items:[{seq:1,sub:'01',cents:40},{seq:2,sub:'16',cents:60,subdesc:'private_marker'}]}],
 [b.id,{items:[{seq:1,sub:'16',cents:50}]}]])};
 const r=auditExpenseNature({index,years:[2026]});const y=r.years[0];
 assert.equal(y.phases[1].documents,3);assert.equal(y.phases[1].nd.complete,1);
 assert.equal(y.phases[1].nd.ambiguous_identity,1);assert.equal(y.phases[2].nd.complete,1);
 assert.equal(y.ndd.commitments,3);assert.equal(y.ndd.items,3);
 assert.equal(y.ndd.nddByCommitment.all_items_multiple_candidates,1);
 assert.equal(y.ndd.candidate.parent_nd_unavailable,1);
 assert.equal(y.ndd.distinctCandidateCodes,2);
 assert.equal(y.ndd.catalogValueEvidence.item_sum_matches_document,1);
 assert.equal(y.ndd.catalogValueEvidence.item_sum_differs,1);
 assert.equal(r.monetaryAggregationAuthorized,false);
 assert.ok(!JSON.stringify(r).includes(a.id));assert.ok(!JSON.stringify(r).includes('private_marker'));
});
test('catalogo legado e sequencias repetidas nao geram candidatos',()=>{
 const a=doc(1,1,{itemsDetailVersion:1}),b=doc(2);
 const index={docs:new Map([[a.id,a],[b.id,b]]),owners:new Map([[a.id,['a']],[b.id,['a']]]),
 byNe:new Map([[a.id,{items:[{seq:1,sub:'01'}]}],[b.id,{items:[{seq:1,sub:'01'},{seq:1,sub:'02'}]}]])};
 const r=auditExpenseNature({index,dictionaries:[{source:'SIOP',uo:'26422',year:2026,rows:[{kind:'element',code:'39'}]}]});
 assert.equal(r.years[0].ndd.items,0);assert.deepEqual(r.years[0].ndd.catalog,{legacy_catalog:1,ambiguous_sequence:1});
 assert.equal(r.years[0].siop.dimensions.element,1);assert.equal(r.institutionalJointNdValidated,false);
});

test('bloco ND não combina observações parciais nem altera conflito em revisão',()=>{
 const date='2026-01-02',old={economicCategory:'3',group:'3'},fresh={applicationMode:'90',element:'39'};
 const merged=mergeNatureNdFields(old,fresh,{...old,...fresh},{date});
 assert.equal(documentNature({date,nature:merged.nature}).status,'partial');
 const complete={...old,...fresh};
 assert.equal(mergeNatureNdFields(old,complete,complete,{date,review:true}).status,'complete_recovered');
 const conflict={...complete,group:'4'};
 assert.equal(mergeNatureNdFields(complete,conflict,conflict,{date,review:true}).nature.group,'3');
 assert.equal(mergeNatureNdFields(complete,{group:'4'},{...complete,group:'4'},{date}).nature.element,undefined);
 assert.deepEqual(mergeNatureNdFields(complete,{},complete,{date}).nature,complete);
});

const auditToday='2026-03-01';
const historyItem=(seq,sub,cents=100)=>({seq,sub,cents,historyChecked:true,historyCheckedAt:'2026-02-28',
 movements:[{date:'2026-01-02',type:'original',cents}]});
function monetaryAudit(d,items,observations=[],owners=['a']){
 const index={docs:new Map([[d.id,d]]),owners:new Map([[d.id,owners]]),
 byNe:new Map([[d.id,{items}]]),observations:new Map([[d.id,observations]])};
 return auditExpenseNature({index,today:auditToday});
}
test('preflight distingue ND completa de NDD e nunca autoriza montantes',()=>{
 const d=doc(1),items=[historyItem(1,'01',40),historyItem(2,'16',60)];
 const r=monetaryAudit(d,items),p=r.years[0].ndd.monetaryPreflight;
 assert.equal(p.ndTechnicalCandidates,1);assert.equal(p.technicalCandidates,1);
 assert.equal(p.technicalCandidateItems,2);assert.equal(p.operationCounts.initial,2);
 assert.equal(r.monetaryAggregationAuthorized,false);
 assert.equal(JSON.stringify(r).includes(d.id),false);
 const partial=monetaryAudit(d,[items[0],{...items[1],sub:'00'}]).years[0].ndd.monetaryPreflight;
 assert.equal(partial.ndTechnicalCandidates,1);assert.equal(partial.technicalCandidates,0);
 assert.equal(partial.excludedReasons.classification_incomplete,1);
});
test('preflight separa reforco e anulacao do exercicio e cancelamento de RAP',()=>{
 const d=doc(1,1,{id:'158459000012025NE000001',date:'2025-01-02',cents:100});
 const i={...historyItem(1,'16'),movements:[{date:'2025-01-02',type:'original',cents:100},
 {date:'2025-03-01',type:'reinforcement',cents:40},{date:'2025-04-01',type:'annulment',cents:10},
 {date:'2026-01-03',type:'cancellation',cents:30}]};
 const p=monetaryAudit(d,[i]).years[0].ndd.monetaryPreflight;
 assert.equal(p.technicalCandidates,1);
 assert.deepEqual(p.operationCounts,{initial:1,issue_year_reinforcement:1,issue_year_annulment:1,prior_year_cancellation:1});
});
test('preflight bloqueia referencia ambigua, historico desatualizado e data aberta',()=>{
 const d=doc(1),i=historyItem(1,'16');
 const conflict=monetaryAudit(d,[i],[{id:d.id,date:d.date,cents:99}]).years[0].ndd.monetaryPreflight;
 assert.equal(conflict.technicalCandidates,0);assert.equal(conflict.excludedReasons.ambiguous_or_invalid_reference,1);
 const stale=monetaryAudit(d,[{...i,historyCheckedAt:'2026-01-01'}]).years[0].ndd.monetaryPreflight;
 assert.equal(stale.ndTechnicalCandidates,0);assert.equal(stale.ndExcludedReasons.history_reference_date_unverified,1);
 const future=monetaryAudit(d,[{...i,historyCheckedAt:auditToday,movements:[...i.movements,{date:auditToday,type:'reinforcement',cents:0}]}]).years[0].ndd.monetaryPreflight;
 assert.equal(future.technicalCandidates,0);assert.equal(future.excludedReasons.movement_window_unverified,1);
 const missing=monetaryAudit(d,[{...i,historyChecked:false}]).years[0].ndd.monetaryPreflight;
 assert.equal(missing.technicalCandidates,0);assert.equal(missing.excludedReasons.history_partial,1);
});

test('coerencia de descricoes NDD separa exercicio, codigo completo e NEs distintas sem homologar valores',()=>{
 const fixtures=[
  [doc(11),[{...historyItem(1,'01',40),subdesc:'Serviços   A'},{...historyItem(2,'01',60),subdesc:'SERVICOS A'}]],
  [doc(12),[{...historyItem(1,'01'),subdesc:'servicos a'}]],
  [doc(13),[{...historyItem(1,'16'),subdesc:'Rótulo B'}]],
  [doc(14),[{...historyItem(1,'16'),subdesc:'Rótulo C'}]],
  [doc(15),[{...historyItem(1,'22',40),subdesc:'Rótulo D'},{...historyItem(2,'22',60),subdesc:'Rótulo D'}]],
  [doc(16),[historyItem(1,'23')]],
  [doc(17),[{...historyItem(1,'24',40),subdesc:'Rótulo E'},historyItem(2,'24',60)]],
  [doc(18,1,{nature:{...nature,element:'00'}}),[{...historyItem(1,'99'),subdesc:'Rótulo F'}]],
  [doc(19,1,{id:'158459000012025NE000019',date:'2025-01-02'}),[{...historyItem(1,'01'),subdesc:'Rótulo histórico',movements:[{date:'2025-01-02',type:'original',cents:100}]}]]
 ];
 const index={docs:new Map(fixtures.map(([d])=>[d.id,d])),owners:new Map(fixtures.map(([d])=>[d.id,['a']])),
  byNe:new Map(fixtures.map(([d,items])=>[d.id,{items}])),observations:new Map()};
 const report=auditExpenseNature({index,today:auditToday}),y=report.years.find(y=>y.year===2026).ndd;
 const evidence=y.descriptionEvidence;
 assert.equal(evidence.codes,6);assert.equal(evidence.items,11);
 assert.equal(evidence.technicalItems,y.monetaryPreflight.technicalCandidateItems);
 assert.deepEqual(evidence.statuses.repeated_description,{codes:1,items:3,technicalItems:3});
 assert.equal(evidence.statuses.description_variants.items,2);
 assert.equal(evidence.statuses.single_commitment_description.items,2);
 assert.equal(evidence.statuses.missing_description.items,1);
 assert.equal(evidence.statuses.partial_description.items,2);
 assert.equal(evidence.statuses.parent_element_unspecified.items,1);
 assert.equal(evidence.reviewCodes.find(r=>r.code==='33903916').descriptionVariants,2);
 assert.equal(report.years.find(y=>y.year===2025).ndd.descriptionEvidence.statuses.single_commitment_description.items,1);
 assert.equal(evidence.independentReferenceValidated,false);assert.equal(evidence.monetaryAggregationAuthorized,false);
 const serialized=JSON.stringify(report);
 for(const [d] of fixtures)assert.ok(!serialized.includes(d.id));
 for(const marker of ['Serviços   A','servicos a','Rótulo B','Rótulo histórico'])assert.ok(!serialized.includes(marker));
});
test('coerencia de descricoes NDD limita diagnostico a vinte codigos e preserva contagens',()=>{
 const docs=Array.from({length:25},(_,i)=>doc(i+100));
 const index={docs:new Map(docs.map(d=>[d.id,d])),owners:new Map(docs.map(d=>[d.id,['a']])),
  byNe:new Map(docs.map((d,i)=>[d.id,{items:[historyItem(1,String(i+1).padStart(2,'0'))]}])),observations:new Map()};
 const r=auditExpenseNature({index,today:auditToday,years:[2024]});
 const y=r.years.find(y=>y.year===2026).ndd.descriptionEvidence;
 assert.equal(y.codes,25);assert.equal(y.items,25);assert.equal(y.technicalItems,25);
 assert.deepEqual(y.statuses.missing_description,{codes:25,items:25,technicalItems:25});
 assert.equal(y.reviewCodes.length,20);assert.equal(y.omittedReviewCodes,5);
 const empty=r.years.find(y=>y.year===2024).ndd.descriptionEvidence;
 assert.equal(empty.codes,0);assert.equal(empty.items,0);assert.deepEqual(empty.reviewCodes,[]);
});

test('plano de referencia NDD deduplica codigos entre exercicios, preserva contagens e exclui pai 00',()=>{
 const docs=Array.from({length:9},(_,i)=>doc(100+i));
 docs.push(doc(120,1,{id:'158459000012025NE000120',date:'2025-01-02'}));
 docs.push(doc(121,1,{nature:{...nature,element:'00'}}));
 const items=docs.map((d,i)=>[historyItem(1,i===9?'01':i===10?'99':String(i+1).padStart(2,'0'))]);
 items[9][0].movements=[{date:'2025-01-02',type:'original',cents:100}];
 const index={docs:new Map(docs.map(d=>[d.id,d])),owners:new Map(docs.map(d=>[d.id,['a']])),
  byNe:new Map(docs.map((d,i)=>[d.id,{items:items[i]}])),observations:new Map()};
 const p=auditExpenseNature({index,today:auditToday}).referenceProbePlan;
 assert.equal(p.distinctCodes,9);assert.equal(p.items,10);assert.equal(p.selected.length,6);
 assert.equal(p.selected[0].code,'33903901');assert.deepEqual(p.selected[0].years.map(y=>y.year),[2025,2026]);
 assert.equal(p.excludedParent00.items,1);assert.equal(p.omittedCodes,3);
 assert.equal(p.selected.reduce((n,r)=>n+r.items,0)+p.omittedItems,p.items);
 assert.equal(p.selected.reduce((n,r)=>n+r.technicalItems,0)+p.omittedTechnicalItems,p.technicalItems);
 assert.equal(p.independentReferenceValidated,false);assert.equal(p.monetaryAggregationAuthorized,false);
 for(const d of docs)assert.ok(!JSON.stringify(p).includes(d.id));
});

test('coortes ND são exclusivas, distinguem recuperação classificatória e preservam todos os bloqueios',()=>{
 const a=doc(101),b=doc(102,1,{nature:{group:'3',element:'39'}}),
  c=doc(103,1,{nature:{...nature,element:'-4 - Múltiplo'}}),
  d=doc(104,1,{nature:{group:'3',element:'39'}}),e=doc(105),f=doc(106),g=doc(107);
 const docs=[a,b,c,d,e,f,g];
 const entries=[[a,[historyItem(1,'01')]],[b,[historyItem(1,'01')]],[c,[historyItem(1,'01')]],
  [d,[{seq:1,sub:'01',cents:100}]],[f,[{seq:1,sub:'01',cents:100}]]];
 const index={docs:new Map(docs.map(d=>[d.id,d])),owners:new Map(docs.map(x=>[x.id,x===g?['a','b']:['a']])),
  byNe:new Map(entries.map(([d,items])=>[d.id,{items}])),observations:new Map()};
 const p=auditExpenseNature({index,today:auditToday}).years[0].ndd.monetaryPreflight;
 assert.deepEqual(p.ndRecovery.cohorts,{eligible:1,classification_only_missing_or_partial:1,classification_only_other:1,
  classification_with_other_blockers:1,catalog_unavailable:1,history_or_reference:1,ambiguous_identity:1});
 assert.equal(Object.values(p.ndRecovery.blockerCombinations).reduce((n,v)=>n+v,0),7);
 assert.equal(p.ndRecovery.blockerCombinations.classification_incomplete,2);
 assert.equal(p.ndRecovery.blockerCombinations.none,1);assert.equal(p.ndTechnicalCandidates,1);
 assert.equal(p.ndExcludedReasons.classification_incomplete,3);
 for(const d of docs)assert.ok(!JSON.stringify(p.ndRecovery).includes(d.id));
 const noDate=auditExpenseNature({index}).years[0].ndd.monetaryPreflight.ndRecovery;
 assert.equal(noDate.cohorts.audit_date_unavailable,5);
});

test('auditoria ND distingue referência que coincide com medida anterior da que não coincide com nenhuma',()=>{
 const a=doc(301,1,{cents:100}),b=doc(302,1,{cents:150}),c=doc(303,1,{cents:100,nature:{group:'3'}}),
  d=doc(304,1,{cents:200});
 const events=[{date:'2026-01-02',type:'original',cents:100},{date:'2026-02-01',type:'reinforcement',cents:100}];
 const items=[{...historyItem(1,'01',200),movements:events}];
 const docs=[a,b,c,d],index={docs:new Map(docs.map(d=>[d.id,d])),owners:new Map(docs.map(d=>[d.id,['a']])),
  byNe:new Map(docs.map(d=>[d.id,{items}])),observations:new Map()};
 const p=auditExpenseNature({index,today:auditToday}).years[0].ndd.monetaryPreflight;
 assert.deepEqual(p.ndRecovery.referenceOnly,{commitments:2,comparison:{different:2},
  meaning:{initial:1,matches_none:1},chronologyReason:{catalog_amount_mismatch:2}});
 assert.equal(p.ndRecovery.blockerCombinations.reference_not_confirmed,2);
 assert.equal(p.ndTechnicalCandidates,1);
 assert.equal(p.ndRecovery.cohorts.classification_with_other_blockers,1);
 for(const d of docs)assert.ok(!JSON.stringify(p.ndRecovery.referenceOnly).includes(d.id));
});
