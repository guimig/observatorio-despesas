import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildIntegratedIndex} from '../assets/integrated-trajectory.js';
import {buildContractRelationRecovery,localAdministrativeContext,alternativeProcessShape,processComparisonKey} from '../src/contract-relation-recovery.mjs';
import {planClassificationReview,applyAdministrativeContextPatch,administrativeContextKey} from '../src/cgu-classification-review.mjs';
import {planCommitmentChecks} from '../src/collect-pncp-commitments.mjs';
import {emptyMonth,mergeMonth,validateMonth} from '../src/store.mjs';
const now=new Date('2026-12-12T12:00:00Z'),p='23349.000001/2026-01',cnpj='12345678000190';
const purchase='10635424000186-1-000001/2026';
const id=n=>'158459264222026NE'+String(n).padStart(6,'0');
const d=(n,extra={})=>({id:id(n),phase:1,date:'2026-11-01',cents:100,...extra});
const c=(n,extra={})=>({id:'p'+n,pncpId:'10635424000186-2-'+String(n).padStart(6,'0')+'/2026',source:'pncp',kind:'Empenho',
 number:'2026NE'+String(n).padStart(6,'0'),publishedMonth:'2026-11',procurementId:purchase,...extra});
test('A06 decompõe contexto ausente, pessoa fisica e falta de alvo sem produzir aresta',()=>{
 const docs=[d(1,{process:p}),d(2,{process:p,cpfMasked:'***.123.456-**'}),d(3,{process:p,partyRef:cnpj}),
  d(4,{process:p,partyRef:cnpj}),d(5,{process:p.replace(/\D/g,''),partyRef:cnpj})];
 const contracts=[c(3,{supplierCnpj:cnpj}),c(4,{process:p,supplierCnpj:'98765432000100'})];
 const months=[{unit:'158459',month:'2026-11',documents:docs,relations:[],
  itemsByDocument:Object.fromEntries(docs.map(x=>[x.id,[{seq:1,purchaseItem:'1',cents:100}]]))}];
 const index=buildIntegratedIndex({months,contracts}),r=buildContractRelationRecovery(index,contracts),g=r.report.blockedItemInstruments;
 assert.equal(g.items,5);assert.equal(g.localContextGaps.items,3);assert.equal(g.localContextGaps.requeryEligibleItems,2);
 assert.equal(g.localContextGaps.itemsByReason['formatted+masked_person'],1);
 assert.equal(g.localContextGaps.itemsByReason['unformatted+corporate'],1);
 assert.equal(g.catalogTargetGaps.items,2);assert.equal(g.catalogTargetGaps.shortHints.items,2);
 assert.equal(r.contextPriority.has(id(2)),false);assert.equal(r.itemHintPriority.get('p3'),1);
 assert.equal(r.itemHintPriority.has('p4'),false);assert.equal(r.itemPriority.size,0);
 assert.ok(![...index.neEdges.values()].flat().some(e=>e.level==='confirmed'));
 assert.ok(!JSON.stringify(g).includes(cnpj));assert.ok(!JSON.stringify(g).includes(p));assert.ok(!JSON.stringify(g).includes(id(1)));
});
test('A06 pistas parciais concorrentes ou com campo divergente não viram alvo',()=>{
 const doc=d(1,{process:p,partyRef:cnpj}),months=[{unit:'158459',month:'2026-11',documents:[doc],relations:[],itemsByDocument:{[doc.id]:[{seq:1,purchaseItem:'1',cents:100}]}}];
 const first=c(1,{supplierCnpj:cnpj}),second=c(2,{number:first.number,process:p});
 const run=contracts=>buildContractRelationRecovery(buildIntegratedIndex({months,contracts}),contracts);
 assert.equal(run([first]).itemHintPriority.size,1);
 assert.equal(run([first,second]).itemHintPriority.size,0);
 assert.equal(run([{...first,process:'23349.000002/2026-01'}]).itemHintPriority.size,0);
 assert.equal(run([{...first,process:'0000'}]).itemHintPriority.size,0);
});
const coverage=(date,count)=>({date,phase:1,complete:true,count,invalid:0});
const patch=(date,docs)=>({documents:docs,links:[],coverage:coverage(date,docs.length)});
const build=(docs)=>mergeMonth(emptyMonth('2026-11'),'2026-11',docs.map(x=>patch(x.date,[x])),now).data;
test('A06 contexto recupera exclusivamente campos oficiais observados e conserva acervo',()=>{
 const doc=d(1),m=build([doc]),targets=new Map([[doc.id,5]]);
 const incoming={...doc,process:p,beneficiary:{type:'pj',id:cnpj,name:'NAO IMPORTAR'}};
 const out=applyAdministrativeContextPatch(m,patch(doc.date,[incoming]),{now,targets});
 assert.equal(out.stats.documentsRecovered,1);assert.equal(out.stats.processRecovered,1);assert.equal(out.stats.creditorRecovered,1);
 assert.deepEqual(out.data.documents[0],{...m.documents[0],process:p,partyRef:cnpj});
 assert.equal(out.data.beneficiaries[cnpj],'');
 assert.deepEqual(out.data.coverage,m.coverage);assert.deepEqual(out.data.relations,m.relations);
 assert.deepEqual(out.data.itemsByDocument,m.itemsByDocument);assert.doesNotThrow(()=>validateMonth(out.data));
 assert.equal(applyAdministrativeContextPatch(out.data,patch(doc.date,[incoming]),{now,targets}).changed,false);
 assert.ok(!JSON.stringify(out).includes('NAO IMPORTAR'));
 assert.ok(out.checkpoints[administrativeContextKey(doc)]);
});
test('A06 recusa conflito, valor divergente, pessoa fisica e listagem incompleta sem apagar evidência',()=>{
 const doc=d(1,{process:p}),m=build([doc]),targets=new Map([[doc.id,5]]);
 for(const incoming of [{...doc,cents:999,beneficiary:{type:'pj',id:cnpj}},
  {...doc,process:'23349.000002/2026-01',beneficiary:{type:'pj',id:cnpj}},
  {...doc,beneficiary:{type:'pf',id:'***.123.456-**'}}]){
  const out=applyAdministrativeContextPatch(m,patch(doc.date,[incoming]),{now,targets});
  assert.equal(out.changed,false);assert.equal(out.stats.conflicts,1);assert.deepEqual(out.data,m);
 }
 assert.throws(()=>applyAdministrativeContextPatch(m,patch(doc.date,[]),{now,targets}),/ausente/);
 assert.throws(()=>applyAdministrativeContextPatch(m,{...patch(doc.date,[doc]),coverage:{...coverage(doc.date,1),complete:false}},{now,targets}),/incompleta/);
 const formatted=build([d(2,{process:p.replace(/\D/g,''),beneficiary:{type:'pj',id:cnpj}})]);
 assert.equal(applyAdministrativeContextPatch(formatted,patch(doc.date,[d(2,{process:p})]),{now,targets:new Map([[id(2),1]])}).stats.processRecovered,1);
 assert.equal(localAdministrativeContext({process:p,cpfMasked:'***.123.456-**'}).eligible,false);
});
test('A06 reserva uma data de contexto sem ampliar lote e respeita exclusao e cooldown',()=>{
 const docs=Array.from({length:7},(_,i)=>d(i+1,{date:'2026-11-'+String(i+1).padStart(2,'0')}));
 const m=build(docs),target=m.documents.find(x=>x.id===id(7)),priority=new Map([[target.id,10]]);
 let report;
 const plan=planClassificationReview([m],{now,batch:4,contextPriority:priority,report:r=>report=r});
 assert.equal(plan.length,4);assert.equal(new Set(plan.map(t=>t.date)).size,4);
 assert.equal(plan.filter(t=>t.contextReview).length,1);assert.equal(plan.find(t=>t.contextReview).date,target.date);
 assert.equal(report.administrativeContext.selectedItems,10);
 assert.equal(planClassificationReview([m],{now,batch:4,contextPriority:priority,exclude:[target.date+'/1']}).some(t=>t.contextReview),false);
 assert.equal(planClassificationReview([m],{now,batch:4,contextPriority:priority,state:{[administrativeContextKey(target)]:'2026-12-11'}}).some(t=>t.contextReview),false);
});
test('A06 pista de metadado só usa reserva ordinária quando não há alvo completo novo',()=>{
 const rows=Array.from({length:24},(_,i)=>c(i+1)),formal=c(30,{kind:'Contrato (termo inicial)'}),formal2=c(31,{kind:'Contrato (termo inicial)'}),hint=c(32),target=c(33);
 const run=itemPriority=>{let report;const plan=planCommitmentChecks({contracts:[...rows,formal,formal2,hint,target]},
  {now,count:20,relationPriority:new Map([[formal.id,2],[formal2.id,2]]),itemHintPriority:new Map([[hint.id,10]]),itemPriority,report:r=>report=r});
 return {plan,report};};
 const a=run(new Map());assert.equal(a.plan.length,20);assert.equal(a.report.freshHintReserve,1);assert.equal(a.plan[2].id,hint.id);
 const b=run(new Map([[target.id,1]]));assert.equal(b.report.freshHintReserve,0);assert.equal(b.report.freshItemReserve,1);assert.equal(b.plan[2].id,target.id);
});

test('A06.3 conserva grupos, diferencia concorrencia e nao promove arestas',()=>{
 const q='23349.000002/2026-02',raw='123/2026';
 const docs=[d(1,{process:raw,partyRef:cnpj}),d(2,{process:p,partyRef:cnpj}),d(3,{process:q,partyRef:cnpj})];
 const contracts=[c(8,{process:raw,supplierCnpj:cnpj}),c(9,{process:q+'X',supplierCnpj:cnpj})];
 const notices=[{id:'n1',pncpId:purchase,source:'pncp',process:p},{id:'n2',pncpId:'10635424000186-1-000002/2026',source:'pncp',process:p}];
 const months=[{unit:'158459',month:'2026-11',documents:docs,relations:[],itemsByDocument:Object.fromEntries(docs.map(x=>[x.id,[{seq:1,purchaseItem:'1',cents:100}]]))}];
 const index=buildIntegratedIndex({months,contracts});
 const prior=buildContractRelationRecovery(index,contracts);
 const r=buildContractRelationRecovery(index,contracts,{notices});
 const g=r.report.blockedItemInstruments.processDiagnostics;
 assert.equal(g.otherFormatCorporate.notes,1);
 assert.equal(g.otherFormatCorporate.itemsByReason.numeric_with_separators_raw_instrument_unique,1);
 assert.equal(g.missingInstrumentProcess.notes,2);
 assert.deepEqual(g.missingInstrumentProcess.byReason,{multiple:1,none:1});
 assert.equal(g.missingInstrumentProcess.noticeMatches.itemsByReason.multiple_instrument_multiple_creditor_observed,1);
 assert.equal(prior.report.blockedItemInstruments.processDiagnostics.missingInstrumentProcess.byReason.catalog_not_supplied,2);
 assert.deepEqual(r.itemPriority,prior.itemPriority);
 assert.deepEqual(r.contextPriority,prior.contextPriority);
 assert.deepEqual(r.itemHintPriority,prior.itemHintPriority);
 const serialized=JSON.stringify(g);
 for(const secret of [p,q,raw,cnpj,id(1),purchase])assert.ok(!serialized.includes(secret));
 assert.ok(![...index.neEdges.values()].flat().some(e=>e.level==='confirmed'));
});

test('A06.4 compara sintaxe e referencias oficiais sem promover prioridades ou arestas',()=>{
 const formatted='03349.000001/2026-01',raw='03349-000001-2026-01',q='23349.000002/2026-02';
 const docs=[d(1,{process:raw,partyRef:cnpj}),d(2,{process:q,partyRef:cnpj})];
 const contracts=[c(8,{process:formatted,supplierCnpj:cnpj,procurementId:'10635424000186-1-000003/2026'})];
 const notices=[{id:'n1',pncpId:purchase,source:'pncp',process:q}];
 const ata={id:purchase+':ata:1',procurementId:purchase};
 const missing='10635424000186-2-000099/2026';
 const months=[{unit:'158459',month:'2026-11',documents:docs,relations:[],itemsByDocument:Object.fromEntries(docs.map(x=>[x.id,[{seq:1,purchaseItem:'1',cents:100}]]))}];
 const index=buildIntegratedIndex({months,contracts});
 const prior=buildContractRelationRecovery(index,contracts,{notices});
 const r=buildContractRelationRecovery(index,contracts,{notices,atas:[ata],arpDetails:[{ataId:ata.id,instruments:[{pncpId:missing},{pncpId:missing}]}]});
 const g=r.report.blockedItemInstruments.processDiagnostics;
 assert.equal(g.syntacticComparison.itemsByReason.notice_none_instrument_unique_creditor_observed,1);
 assert.equal(g.officialReferences.itemsByReason.missing_eligible_unique,1);
 assert.equal(prior.report.blockedItemInstruments.processDiagnostics.officialReferences.itemsByReason.ata_catalog_not_supplied,1);
 assert.deepEqual(r.contextPriority,prior.contextPriority);
 assert.deepEqual(r.itemPriority,prior.itemPriority);
 assert.deepEqual(r.itemHintPriority,prior.itemHintPriority);
 assert.equal(docs[0].process,raw);
 for(const secret of [raw,formatted,q,cnpj,missing,purchase,id(1)])assert.ok(!JSON.stringify(g).includes(secret));
 assert.ok(![...index.neEdges.values()].flat().some(e=>e.level==='confirmed'));
});

test('A06.4 distingue 15 de 17 digitos sem completar ou perder zeros',()=>{
 const canonical='03349.000001/2026-01',raw='03349-000001-2026-01',short='03349-0001-2026-01',invalidYear='03349-000001-1999-01';
 assert.equal(alternativeProcessShape(short),'separated_15_digits');
 assert.equal(alternativeProcessShape(raw),'separated_17_digits');
 assert.equal(alternativeProcessShape('123/2026'),'numeric_with_separators');
 assert.equal(processComparisonKey(canonical),'03349000001202601');
 assert.equal(processComparisonKey(raw),processComparisonKey(canonical));
 assert.equal(processComparisonKey(short),null);
 assert.equal(processComparisonKey(invalidYear),null);
 assert.equal(processComparisonKey('03349-000001-2026-0X'),null);
 assert.notEqual(processComparisonKey('33349-000001-2026-01'),processComparisonKey(raw));
 const docs=[d(1,{process:short,partyRef:cnpj}),d(2,{process:invalidYear,partyRef:cnpj})];
 const contracts=[c(8,{process:canonical,supplierCnpj:cnpj})];
 const months=[{unit:'158459',month:'2026-11',documents:docs,relations:[],itemsByDocument:Object.fromEntries(docs.map(x=>[x.id,[{seq:1,purchaseItem:'1',cents:100}]]))}];
 const index=buildIntegratedIndex({months,contracts});
 const r=buildContractRelationRecovery(index,contracts,{notices:[]}),g=r.report.blockedItemInstruments.processDiagnostics;
 assert.equal(g.otherFormatCorporate.notes,2);
 assert.equal(g.syntacticComparison.notes,2);
 assert.equal(g.syntacticComparison.items,2);
 assert.deepEqual(g.syntacticComparison.itemsByReason,{invalid_digit_length:1,invalid_year_structure:1});
 assert.equal(r.contextPriority.size,0);assert.equal(r.itemPriority.size,0);assert.equal(r.itemHintPriority.size,0);
 assert.deepEqual(docs.map(x=>x.process),[short,invalidYear]);
 for(const secret of [canonical,raw,short,invalidYear,cnpj,id(1),purchase])assert.ok(!JSON.stringify(g).includes(secret));
 assert.ok(![...index.neEdges.values()].flat().some(e=>e.level==='confirmed'));
});

test('A06.4 concorrencia sintatica nao promove alvos, inclusive com credor observado',()=>{
 const raw='03349-000001-2026-01',canonical='03349.000001/2026-01';
 const doc=d(1,{process:raw,partyRef:cnpj});
 const contracts=[c(8,{process:canonical,supplierCnpj:cnpj}),c(9,{process:raw,supplierCnpj:'98765432000100'})];
 const notices=[{id:'n1',pncpId:purchase,source:'pncp',process:canonical},{id:'n2',pncpId:'10635424000186-1-000002/2026',source:'pncp',process:raw}];
 const months=[{unit:'158459',month:'2026-11',documents:[doc],relations:[],itemsByDocument:{[doc.id]:[{seq:1,purchaseItem:'1',cents:100}]}}];
 const index=buildIntegratedIndex({months,contracts});
 const r=buildContractRelationRecovery(index,contracts,{notices}),g=r.report.blockedItemInstruments.processDiagnostics;
 assert.equal(g.syntacticComparison.itemsByReason.notice_multiple_instrument_multiple_creditor_observed,1);
 assert.equal(g.otherFormatCorporate.itemsByReason.separated_17_digits_raw_instrument_unique,1);
 assert.equal(g.syntacticCompetition.itemsByReason.creditor_unique_short_none_full_none_purchase_unique,1);
 assert.equal(g.syntacticUniqueCreditor.itemsByReason.purchase_qualified_commitment_substitute_no_refs_observed,1);
 assert.equal(r.contextPriority.size,0);assert.equal(r.itemPriority.size,0);assert.equal(r.itemHintPriority.size,0);
 assert.equal(doc.process,raw);
 for(const secret of [raw,canonical,cnpj,'98765432000100',id(1),purchase])assert.ok(!JSON.stringify(g).includes(secret));
 assert.ok(![...index.neEdges.values()].flat().some(e=>e.level==='confirmed'));
});

test('A06.5 separa cobertura SRP de ausencia de ata sem criar prioridades',()=>{
 const doc=d(1,{process:p,partyRef:cnpj});
 const months=[{unit:'158459',month:'2026-11',documents:[doc],relations:[],itemsByDocument:{[doc.id]:[{seq:1,purchaseItem:'1',cents:100}]}}];
 const index=buildIntegratedIndex({months,contracts:[]});
 const run=(srp,checks,pncpId=purchase)=>{
  const notices=[{id:'n1',pncpId,source:'pncp',process:p,srp}];
  const r=buildContractRelationRecovery(index,[],{notices,atas:[],arpDetails:[],ataChecks:checks,now});
  assert.equal(r.itemPriority.size,0);assert.equal(r.contextPriority.size,0);assert.equal(r.itemHintPriority.size,0);
  const g=r.report.blockedItemInstruments.processDiagnostics;
  assert.equal(g.missingAtaCoverage.notes,1);assert.equal(g.missingAtaCoverage.items,1);
  assert.equal(g.officialReferences.itemsByReason.no_ata_observed,1);
  assert.ok(!JSON.stringify(g).includes(pncpId));
  return Object.keys(g.missingAtaCoverage.byReason)[0];
 };
 assert.equal(run(false,[]),'non_srp');
 assert.equal(run(undefined,[]),'srp_not_observed');
 assert.equal(run(true,undefined),'checks_not_supplied');
 assert.equal(run(true,[]),'srp_unchecked');
 assert.equal(run(true,[{procurementId:purchase,checkedAt:'2026-12-11'}]),'srp_checked_no_ata_recent');
 assert.equal(run(true,[{procurementId:purchase,checkedAt:'2026-11-01'}]),'srp_checked_no_ata_due');
 assert.equal(run(true,[],'10635424000348-1-000001/2026'),'outside_ata_route');
});

test('A06.6 conta concorrentes por credor e NE curta sem desempate nem nova aresta',()=>{
 const raw='03349-000001-2026-01',canonical='03349.000001/2026-01';
 const doc=d(1,{process:raw,partyRef:cnpj});
 const contracts=[c(1,{process:canonical,supplierCnpj:cnpj}),c(8,{process:canonical,supplierCnpj:cnpj})];
 const months=[{unit:'158459',month:'2026-11',documents:[doc],relations:[],itemsByDocument:{[doc.id]:[{seq:1,purchaseItem:'1',cents:100}]}}];
 const index=buildIntegratedIndex({months,contracts});
 const r=buildContractRelationRecovery(index,contracts,{notices:[]}),g=r.report.blockedItemInstruments.processDiagnostics;
 assert.equal(g.syntacticCompetition.itemsByReason.creditor_multiple_short_unique_full_none_purchase_multiple,1);
 assert.equal(r.itemPriority.size,0);assert.equal(r.contextPriority.size,0);assert.equal(r.itemHintPriority.size,0);
 assert.ok(![...index.neEdges.values()].flat().some(e=>e.level==='confirmed'));
 for(const secret of [raw,canonical,cnpj,purchase,id(1)])assert.ok(!JSON.stringify(g).includes(secret));
});

test('A06.7 itens nao SRP conservam estados observados sem inferir instrumento',()=>{
 const doc=d(1,{process:p,partyRef:cnpj});
 const months=[{unit:'158459',month:'2026-11',documents:[doc],relations:[],itemsByDocument:{[doc.id]:Array.from({length:5},(_,n)=>({seq:n+1,purchaseItem:String(n+1),cents:20}))}}];
 const notices=[{id:'n1',pncpId:purchase,source:'pncp',process:p,srp:false}];
 const tender={procedures:[{pncpId:purchase,items:[{number:1},{number:2,results:[]},{number:3,results:[{supplierCnpj:cnpj}]},{number:4,results:[{supplierCnpj:'98765432000100'}]}]}]};
 const index=buildIntegratedIndex({months,contracts:[],notices,tender});
 const run=t=>buildContractRelationRecovery(index,[],{notices,atas:[],arpDetails:[],tender:t,now});
 const r=run(tender),g=r.report.blockedItemInstruments.processDiagnostics.nonSrpItemCoverage;
 assert.deepEqual(g,{items:5,byReason:{results_not_collected:1,results_checked_empty:1,creditor_observed:1,other_corporate_observed:1,item_not_observed:1}});
 assert.equal(run(undefined).report.blockedItemInstruments.processDiagnostics.nonSrpItemCoverage.byReason.catalog_not_supplied,5);
 assert.equal(run({procedures:[]}).report.blockedItemInstruments.processDiagnostics.nonSrpItemCoverage.byReason.catalog_not_observed,5);
 assert.deepEqual([...run({procedures:[]}).focalCatalogPurchases],[purchase]);
 assert.equal(r.focalCatalogPurchases.size,0);
 assert.deepEqual([...r.focalResultTargets],[purchase+'/1']);
 assert.equal(r.report.blockedItemInstruments.processDiagnostics.focalResultTargets,1);
 assert.equal(r.itemPriority.size+r.contextPriority.size+r.itemHintPriority.size,0);
 assert.ok(![...index.neEdges.values()].flat().some(e=>e.level==='confirmed'));
 for(const secret of [cnpj,p,purchase,id(1)])assert.ok(!JSON.stringify(g).includes(secret));
});

test('A06.9 separa referencia CGU direta de referencia PNCP integral sem inferir identidade',()=>{
 const doc=d(1,{process:p,partyRef:cnpj});
 const months=[{unit:'158459',month:'2026-11',documents:[doc],relations:[],itemsByDocument:{[doc.id]:[{seq:1,purchaseItem:'1',cents:100}]}}];
 const notices=[{id:'n1',pncpId:purchase,source:'pncp',process:p,srp:false}];
 const tender={procedures:[{pncpId:purchase,items:[{number:1,results:[{supplierCnpj:cnpj}]}]}]};
 const cguContracts=[{id:100,refs:[doc.id]}];
 const index=buildIntegratedIndex({months,contracts:[],notices,tender,cguContracts});
 const r=buildContractRelationRecovery(index,[],{notices,atas:[],arpDetails:[],tender,cguContracts,now});
 const g=r.report.blockedItemInstruments.processDiagnostics.nonSrpCreditorReferences;
 assert.deepEqual(g,{items:1,byReason:{pncp_full_none_cgu_direct_unique:1}});
 assert.equal(r.itemPriority.size+r.contextPriority.size+r.itemHintPriority.size,0);
 assert.ok(![...index.neEdges.values()].flat().some(e=>e.level==='confirmed'));
 assert.ok(!JSON.stringify(g).includes(doc.id));
});

test('A06.10 somente ID oficial institucional único vira alvo de consulta independente',()=>{
 const raw='03349-000001-2026-01',canonical='03349.000001/2026-01';
 const doc=d(1,{process:raw,partyRef:cnpj});
 const first=c(8,{process:canonical,supplierCnpj:cnpj});first.id='pncp:'+first.pncpId;
 const other=c(9,{process:raw,supplierCnpj:'98765432000100'});other.id='pncp:'+other.pncpId;
 const months=[{unit:'158459',month:'2026-11',documents:[doc],relations:[],itemsByDocument:{[doc.id]:[{seq:1,purchaseItem:'1',cents:100}]}}];
 const check=contracts=>{const index=buildIntegratedIndex({months,contracts});return buildContractRelationRecovery(index,contracts);};
 const r=check([first,other]);
 assert.deepEqual([...r.syntacticQueryTargets],[first.id]);assert.equal(r.itemPriority.size,0);
 assert.ok(!JSON.stringify(r.report).includes(first.id));
 assert.equal(check([{...first,commitmentStatus:'complete'},other]).syntacticQueryTargets.size,0);
 assert.equal(check([{...first,id:'not-official'},other]).syntacticQueryTargets.size,0);
 assert.equal(check([first,{...other,supplierCnpj:cnpj}]).syntacticQueryTargets.size,0);
});
