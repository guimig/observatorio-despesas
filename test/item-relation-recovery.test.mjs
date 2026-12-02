import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildIntegratedIndex,itemReferenceCandidates,itemReferenceContext} from '../assets/integrated-trajectory.js';
import {buildItemRelationRecovery,tenderResultTarget} from '../src/item-relation-recovery.mjs';
import {planTenderItems} from '../src/collect-pncp-tender-items.mjs';
import {planItemResults,resultKey} from '../src/pncp-item-results.mjs';
const ne='158459264222026NE000001',purchase='10635424000186-1-000001/2026',
 other='10635424000186-1-000002/2026',cnpj='12345678000190',process='23349.000001/2026-01';
const instrument={id:'c1',pncpId:'10635424000186-2-000001/2026',source:'pncp',procurementId:purchase,number:'01/2026',kind:'Contrato',supplierCnpj:cnpj,process,commitmentRefs:[ne]};
const doc={id:ne,phase:1,date:'2026-11-01',cents:100,partyRef:cnpj,process};
const item=(id,n,extra={})=>({pncpId:id,number:n,description:'Material',quantity:8,scope:'ifc_tendered',...extra});
const months=[{unit:'158459',month:'2026-11',documents:[doc],relations:[],itemsByDocument:{[ne]:[{seq:1,purchaseItem:'0002',cents:100},{seq:2,purchaseItem:'0002',cents:200},{seq:3,purchaseItem:'3',cents:100}]}}];
const build=opts=>buildIntegratedIndex({months,contracts:[instrument],notices:[{pncpId:purchase}],...opts});
test('R5 identifica catálogo pendente e deduplica compra, sem promover vínculo',()=>{
 const i=build(),r=buildItemRelationRecovery(i);
 assert.equal(r.report.explicitItems,3);assert.equal(r.report.qualifiedItems,3);
 assert.deepEqual(r.report.tenderState,{catalog_missing:3});assert.deepEqual([...r.priorityPurchases],[purchase]);
 assert.equal(r.report.candidateReferences,0);assert.equal(itemReferenceCandidates(i,i.byNe.get(ne)).length,0);
 const missingNotice=buildItemRelationRecovery(build({notices:[]}));
 assert.equal(missingNotice.priorityPurchases.size,0);assert.equal(missingNotice.report.tenderState.notice_missing,3);
 const none=buildItemRelationRecovery(build({contracts:[]}));
 assert.deepEqual(none.report.blocked,{no_qualified_instrument:3});
 assert.equal(none.priorityPurchases.size,0);assert.ok(!JSON.stringify(r.report).includes(ne));
});
test('R5 usa somente item realmente encontrado, resultados vazios e CNPJ observados',()=>{
 const t={procedures:[{pncpId:purchase,items:[item(purchase,2)]}]};
 const i=build({tender:t}),r=buildItemRelationRecovery(i);
 assert.deepEqual(r.report.tenderState,{item_found:2,item_not_in_collected_catalog:1});
 assert.equal(r.report.candidateReferences,2);assert.equal(r.report.withTender,2);
 assert.deepEqual(r.report.resultState,{not_collected:2});
 assert.deepEqual([...r.priorityResults],[tenderResultTarget(purchase,2)]);
 const empty=buildItemRelationRecovery(build({tender:{procedures:[{pncpId:purchase,items:[item(purchase,2,{results:[]})]}]}}));
 assert.equal(empty.report.resultState.checked_empty,2);assert.equal(empty.priorityResults.size,0);
 const observed=buildItemRelationRecovery(build({tender:{procedures:[{pncpId:purchase,items:[item(purchase,2,{results:[{supplierCnpj:cnpj}]})]}]}}));
 assert.equal(observed.report.supplierComparison.same_cnpj_observed,2);
 assert.equal(observed.priorityResults.size,0);
});
test('R5 não usa numeração da ata de outra compra',()=>{
 const ata={id:other+':ata:1',procurementId:other,sequence:1};
 const i=build({contracts:[{...instrument,ataControl:other+'-000001'}],atas:[ata],
  arpDetails:[{ataId:ata.id,compras:{items:[{number:2,supplierCnpj:cnpj}]}}]});
 assert.equal(itemReferenceContext(i,i.byNe.get(ne)).status,'qualified');
 const r=buildItemRelationRecovery(i);assert.equal(r.report.ataContext.different_purchase,3);
 assert.equal(r.report.withAtaItem,0);assert.equal(r.report.candidateReferences,0);
});
test('R5 preserva cotas de catálogo e revisão de resultados',()=>{
 const notices=Array.from({length:12},(_,i)=>({pncpId:'10635424000186-1-'+String(i+1).padStart(6,'0')+'/2026'}));
 const p=notices[11].pncpId,selected=planTenderItems(notices,[],8,0,new Set([notices[0].pncpId]),new Set([p]));
 assert.equal(selected.length,8);assert.equal(selected[0].pncpId,p);assert.ok(selected.includes(notices[0]));
 assert.equal(new Set(selected.map(n=>n.pncpId)).size,8);
 const procedures=notices.map(n=>({pncpId:n.pncpId,items:[item(n.pncpId,1),item(n.pncpId,2,{results:[]})]}));
 const target=new Set([tenderResultTarget(p,1)]),now=new Date('2026-12-02T15:00:00Z');
 const results=planItemResults(procedures,{limit:10,slot:0,now,priorityTargets:target});
 assert.equal(results.length,10);assert.equal(results[0].pncpId,p);assert.equal(results[0].number,1);
 assert.equal(results.filter(i=>Object.hasOwn(i,'results')).length,2);
 assert.equal(new Set(results.map(i=>tenderResultTarget(i.pncpId,i.number))).size,10);
 const state=Object.fromEntries(procedures.flatMap(x=>x.items.filter(i=>i.results).map(i=>[resultKey(i),'2026-12-01'])));
 const noReview=planItemResults(procedures,{limit:10,slot:0,now,state,priorityTargets:target});
 assert.ok(noReview.every(i=>!Object.hasOwn(i,'results')));
});

test('D2: faltas repetidas nao multiplicam quantidade de numeros distintos para revisao',()=>{
 const i=build({tender:{procedures:[{pncpId:purchase,items:[item(purchase,1),item(purchase,3)]}]}});
 const r=buildItemRelationRecovery(i);
 assert.equal(r.report.missingItemPurchases,1);
 assert.equal(r.report.missingDistinctItemNumbers,1);
 assert.deepEqual(r.report.missingItemContext,{within_catalog_range:2});
 assert.deepEqual(r.report.missingDistinctItemContext,{within_catalog_range:1});
 assert.deepEqual(r.catalogReviews.get(purchase),{references:2,distinct:1,byReason:{within_catalog_range:1}});
});
