import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fetchTenderItems,normalizeTenderItem} from '../src/pncp-tender-items.mjs';
import {planTenderItems,applyTenderCatalogRevision,catalogRevisionKey,collectTenderEvidence} from '../src/collect-pncp-tender-items.mjs';
import {pncpAttemptKey} from '../src/pncp-recovery-control.mjs';
const now=new Date('2026-12-02T12:00:00Z'),id=n=>'10635424000186-1-'+String(n).padStart(6,'0')+'/2026';
const item=(n,num,extra={})=>({pncpId:id(n),number:num,description:'Material',quantity:5,scope:'ifc_tendered',...extra});
const p=(n,checkedAt,items)=>({pncpId:id(n),checkedAt,items});
test('R14 total declarado e identidade protegem contra catálogo truncado e quantidade ausente',async()=>{
 const row=n=>({numeroItem:n,quantidade:1,descricao:'Material'});
 const call=async url=>({data:[row(url.includes('pagina=1')?1:2)],totalPaginas:2,totalRegistros:2});
 assert.equal((await fetchTenderItems(id(1),{fetcher:call})).length,2);
 await assert.rejects(fetchTenderItems(id(1),{fetcher:async()=>({data:[row(1)],totalPaginas:1,totalRegistros:2})}),/Total/);
 await assert.rejects(fetchTenderItems(id(1),{fetcher:async url=>url.includes('pagina=1')?{data:[row(1)],totalPaginas:2,totalRegistros:2}:{data:[row(2)],totalPaginas:2,totalRegistros:3}}),/Total/);
 await assert.rejects(fetchTenderItems(id(1),{fetcher:async()=>({data:[],totalPaginas:0,totalRegistros:1})}),/Total/);
 for(const quantity of [null,undefined,'',false])assert.equal(normalizeTenderItem({...row(1),quantidade:quantity},id(1)),null);
 assert.equal(normalizeTenderItem({...row(1),numeroControlePNCPCompra:id(2)},id(1)),null);
});
test('R14 reserva limitada, intervalo e cooldown preservam descoberta e revisão geral',()=>{
 const notices=Array.from({length:12},(_,i)=>({pncpId:id(i+1)}));
 const procedures=[p(1,'2026-11-01',[item(1,1)]),p(2,'2026-11-01',[item(2,1)]),p(3,'2026-12-01',[item(3,1)]),p(4,'2026-11-20',[])];
 const reviewTargets=new Map([[id(1),5],[id(2),4],[id(3),9]]),state={[pncpAttemptKey('catalog',id(2))]:'2026-12-01'};
 let report;const plan=planTenderItems(notices,procedures,8,0,new Set([id(12)]),new Set([id(12)]),{now,state,reviewTargets,report:r=>report=r});
 assert.equal(plan.length,8);assert.deepEqual(plan.slice(-2).map(n=>n.pncpId),[id(4),id(1)]);
 assert.ok(plan.some(n=>n.pncpId===id(12)));assert.equal(report.reviewDue,3);assert.equal(report.reviewCooling,1);
 state[catalogRevisionKey(procedures[0])]='2026-12-01';
 planTenderItems(notices,procedures,8,0,new Set(),new Set(),{now,state,reviewTargets,report:r=>report=r});
 assert.equal(report.reviewSelected,1);
});
test('R14 não elimina item ou resultado, preserva igualdade e aceita nova evidência integral',()=>{
 const old=p(1,'2026-11-01',[item(1,1,{results:[]}),item(1,2)]);
 assert.throws(()=>applyTenderCatalogRevision(old,[item(1,1)],'2026-12-02'),/omitido/);
 const same=applyTenderCatalogRevision(old,[item(1,1),item(1,2)],'2026-12-02');
 assert.equal(same.data,old);assert.equal(same.changed,false);
 const revised=applyTenderCatalogRevision(old,[item(1,1,{quantity:6}),item(1,2),item(1,3)],'2026-12-02');
 assert.equal(revised.itemsAdded,1);assert.equal(revised.metadataChanged,1);assert.deepEqual(revised.data.items[0].results,[]);
 assert.equal(revised.data.items.length,3);assert.equal(old.items.length,2);
 assert.equal(applyTenderCatalogRevision(old,[item(1,1),item(1,2)],'2026-12-02',{cacheAvailable:false}).changed,true);
});
test('R14 rotina reconsulta catálogo sem duplicá-lo e registra só checkpoint se não mudou',async()=>{
 const old=p(1,'2026-11-01',[item(1,1,{results:[]})]),data={schema_version:1,procedures:[old]},state={};
 const r=await collectTenderEvidence(data,[{pncpId:id(1)}],{state,clock:()=>now.getTime(),warn:()=>{},fetchTender:async()=>[item(1,1)],planResults:()=>[]});
 assert.equal(r.catalogChanged,0);assert.equal(r.unchangedRevisions,1);assert.equal(data.procedures.length,1);
 assert.equal(state[catalogRevisionKey(old)],'2026-12-02');
 const fail=await collectTenderEvidence(data,[{pncpId:id(1)}],{state,clock:()=>now.getTime(),warn:()=>{},fetchTender:async()=>[],planResults:()=>[]});
 assert.equal(fail.catalogFailedAttempts,1);assert.equal(data.procedures[0],old);
 const revised=await collectTenderEvidence(data,[{pncpId:id(1)}],{state,clock:()=>now.getTime(),warn:()=>{},fetchTender:async()=>[item(1,1),item(1,2)],planResults:()=>[]});
 assert.equal(revised.revisedCatalogs,1);assert.equal(revised.itemsAdded,1);assert.equal(data.procedures.length,1);
 assert.deepEqual(data.procedures[0].items[0].results,[]);
});

test('D2: atualizacao oficial habilita revisao seletiva antes de 30 dias, sem romper cooldown',()=>{
 const procedures=[p(1,'2026-11-20',[item(1,1)]),p(2,'2026-11-20',[item(2,1)]),p(3,'2026-11-01',[item(3,1)]),p(4,'2026-11-01',[item(4,1)])];
 const notices=Array.from({length:12},(_,i)=>({pncpId:id(i+1),...(i===0?{sourceUpdatedAt:'2026-11-22'}:i===1?{sourceUpdatedAt:'2027-01-01'}:{})}));
 const reviewTargets=new Map([[id(1),{references:2,distinct:1,byReason:{beyond_catalog_max:1}}],[id(2),1],
 [id(3),{references:100,distinct:1,byReason:{beyond_catalog_max:1}}],[id(4),{references:1,distinct:1,byReason:{within_catalog_range:1}}]]);
 let report;
 const select=(state={})=>planTenderItems(notices,procedures,8,0,new Set(),new Set(),{now,state,reviewTargets,report:r=>report=r});
 assert.deepEqual(select().slice(-2).map(n=>n.pncpId),[id(1),id(4)]);
 assert.equal(report.reviewSourceChangedDue,1);
 assert.equal(report.reviewWithinRangeDue,1);
 assert.deepEqual(select({[pncpAttemptKey('catalog',id(1))]:'2026-12-01'}).slice(-2).map(n=>n.pncpId),[id(4),id(3)]);
 const noRepeat=select({[catalogRevisionKey(procedures[0])]:'2026-11-23'});
 assert.ok(!noRepeat.some(n=>n.pncpId===id(1)));
});
