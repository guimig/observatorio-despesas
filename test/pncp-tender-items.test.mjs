import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fetchTenderItems,normalizeTenderItem,tenderCatalogFailureReason,MAX_TENDER_DESCRIPTION} from '../src/pncp-tender-items.mjs';
import {pncpAttemptKey} from '../src/pncp-recovery-control.mjs';
import {planTenderItems,validateTenderCatalog} from '../src/collect-pncp-tender-items.mjs';
const pncpId='10635424000186-1-000001/2026',notice={pncpId,srp:true};
const row=(n)=>({numeroItem:n,descricao:'Material de consumo',quantidade:5});
test('pagina todos os itens e nao infere saldo',async()=>{
 const items=await fetchTenderItems(pncpId,{fetcher:async url=>url.includes('pagina=1')?
  {data:[row(1)],totalPaginas:2}:{data:[row(2)],totalPaginas:2}});
 assert.equal(items.length,2);assert.equal(items[0].scope,'ifc_tendered');
 assert.equal(items[0].available,undefined);
});
test('descarta respostas incompletas e duplicadas',async()=>{
 await assert.rejects(fetchTenderItems(pncpId,{fetcher:async()=>({data:[row(1)],totalPaginas:2}),maxPages:1}),/Limite/);
 await assert.rejects(fetchTenderItems(pncpId,{fetcher:async()=>({data:[row(1),row(1)],totalPaginas:1})}),/duplicado/);
 assert.equal(normalizeTenderItem({numeroItem:1,descricao:'x',quantidade:-1},pncpId),null);
});
test('catalogo so aceita itens associados a licitacao cadastrada',()=>{
 const items=[{pncpId,number:1,description:'Material',quantity:5,scope:'ifc_tendered'}];
 const data={schema_version:1,procedures:[{pncpId,checkedAt:'2026-11-21',items}]};
 assert.equal(validateTenderCatalog(data,[notice]),data);
 assert.throws(()=>validateTenderCatalog(data,[]));
 assert.equal(planTenderItems([notice],data.procedures).length,0);
});

test('rotacao diaria evita bloqueio por licitacao indisponivel',()=>{
 const notices=Array.from({length:6},(_,i)=>({pncpId:'10635424000186-1-'+String(i+1).padStart(6,'0')+'/2026',srp:true}));
 const a=planTenderItems(notices,[],3,0).map(n=>n.pncpId);
 const b=planTenderItems(notices,[],3,3).map(n=>n.pncpId);
 assert.equal(a.length,3);assert.equal(b.length,3);
 assert.equal(new Set([...a,...b]).size,6);
 assert.deepEqual(planTenderItems(notices,[],3,0).map(n=>n.pncpId),a);
});

test('R58: descricao PNCP completa ate 2048, sem truncar ou fundir sufixos',async()=>{
 const prefix='Material '.repeat(40);
 const full=prefix+'especificacao final';
 const distinct=prefix+'outra especificacao final';
 assert.equal(MAX_TENDER_DESCRIPTION,2048);
 const rows=[{...row(1),descricao:full},{...row(2),descricao:distinct},{...row(3),descricao:'A'.repeat(2048)}];
 const items=await fetchTenderItems(pncpId,{fetcher:async()=>({data:rows,totalPaginas:1,totalRegistros:3})});
 assert.deepEqual(items.map(i=>i.description),[full,distinct,'A'.repeat(2048)]);
 for(const len of [240,241,2048]){
  assert.equal(normalizeTenderItem({...row(1),descricao:'A'.repeat(len)},pncpId).description.length,len);
 }
 assert.equal(normalizeTenderItem({...row(1),descricao:'A'.repeat(2049)},pncpId),null);
 assert.equal(validateTenderCatalog({schema_version:1,procedures:[{pncpId,checkedAt:'2026-12-07',items}]},[notice]).procedures[0].items.length,3);
});

test('R58: avalia texto longo inteiro; nenhum dado rejeitado no erro, nenhuma pagina parcial',async()=>{
 const prefix='Material '.repeat(40);
 const cases=[
  ['A'.repeat(2049),'description_raw_length'],
  [prefix+'contato reservado@example.invalid','description_public_policy'],
  [prefix+'CPF 123.456.789-01','description_public_policy'],
  [prefix+'conta corrente','description_public_policy'],
  [prefix+'https://example.invalid','description_public_policy'],
  [prefix+'controle\nindevido','description_layout_control_candidate']
 ];
 for(const [description,reason] of cases){
  let calls=0;
  await assert.rejects(fetchTenderItems(pncpId,{fetcher:async()=>{
   calls++;
   return {data:calls===1?[row(1)]:[{...row(2),descricao:description}],totalPaginas:2,totalRegistros:2};
  }}),e=>tenderCatalogFailureReason(e)===reason&&!e.message.includes(description)&&!JSON.stringify(e).includes(description));
  assert.equal(calls,2);
 }
});

test('R58: validacao de publicacao reaplica politica integral a novas descricoes longas',()=>{
 const prefix='Material '.repeat(40);
 const item={pncpId,number:1,description:prefix+'especificacao final',quantity:1,scope:'ifc_tendered'};
 const data=description=>({schema_version:1,procedures:[{pncpId,checkedAt:'2026-12-07',items:[{...item,description}]}]});
 assert.equal(validateTenderCatalog(data(item.description),[notice]).procedures[0].items[0].description,item.description);
 for(const desc of ['A'.repeat(2049),prefix+'email@example.invalid',prefix+'CPF 123.456.789-01',
  prefix+'controle\nindevido',prefix+'   espacos nao normalizados']){
  assert.throws(()=>validateTenderCatalog(data(desc),[notice]));
 }
});

test('R58: preserva dados anteriores e resultados quando revisao amplia descricao',async()=>{
 const {applyTenderCatalogRevision}=await import('../src/collect-pncp-tender-items.mjs');
 const results=[{sequence:1,status:1,date:'2026-12-01',quantity:'1',unitPrice:'1',supplierType:'PJ'}];
 const old={pncpId,checkedAt:'2026-12-01',items:[{pncpId,number:1,description:'Material',quantity:1,scope:'ifc_tendered',results}]};
 const fresh=normalizeTenderItem({...row(1),quantidade:1,descricao:'Material '.repeat(40)+'especificacao final'},pncpId);
 const r=applyTenderCatalogRevision(old,[fresh],'2026-12-07');
 assert.equal(r.changed,true);assert.equal(r.metadataChanged,1);
 assert.equal(r.data.items[0].description,fresh.description);
 assert.deepEqual(r.data.items[0].results,results);
 assert.equal(old.items[0].description,'Material');
});


test('R59.3: validacao de publicacao exige politica integral tambem para descricoes curtas',()=>{
 const item={pncpId,number:1,description:'Material publico',quantity:1,scope:'ifc_tendered'};
 const data=description=>({schema_version:1,procedures:[{pncpId,checkedAt:'2026-12-07',items:[{...item,description}]}]});
 for(const description of ['Material publico','A'.repeat(240),'A'.repeat(241),'A'.repeat(2048)]){
  assert.equal(validateTenderCatalog(data(description),[notice]).procedures[0].items[0].description,description);
 }
 for(const description of ['Material contato@example.invalid','Material conta corrente','Material\npublico','  Material  publico  ','   ','A'.repeat(2049)]){
  assert.throws(()=>validateTenderCatalog(data(description),[notice]),/Item de licitacao invalido/);
 }
});

test('A07 usa no maximo uma vaga ordinaria focal sem deslocar reservas nem cooldown',()=>{
 const notices=Array.from({length:10},(_,i)=>({pncpId:'10635424000186-1-'+String(i+1).padStart(6,'0')+'/2026'}));
 const priority=new Set(notices.slice(0,2).map(n=>n.pncpId)),relation=new Set([notices[0].pncpId]);
 const focalPurchases=new Set(notices.slice(-2).map(n=>n.pncpId));let report;
 const plan=planTenderItems(notices,[],6,0,priority,relation,{focalPurchases,report:r=>report=r});
 assert.equal(plan.length,6);assert.equal(report.focalSelected,1);
 assert.ok(plan.includes(notices[0])&&plan.includes(notices[1])&&plan.includes(notices[8]));
 const now=new Date('2026-12-29T12:00:00Z');
 const state=Object.fromEntries([...focalPurchases].map(id=>[pncpAttemptKey('catalog',id),'2026-12-29']));
 const cooled=planTenderItems(notices,[],6,0,priority,relation,{focalPurchases,state,now,report:r=>report=r});
 assert.equal(cooled.length,6);assert.equal(report.focalEligible,0);assert.equal(report.focalSelected,0);
});
