import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planEnrichment,planEnrichmentAcrossMonths,MAX_PAYMENT_TASKS} from '../src/enrich-month.mjs';
import {mergeMonth,emptyMonth} from '../src/store.mjs';
import {INTENSIVE_LIMITS} from '../src/cgu-budget.mjs';
import {fetchTenderItems,normalizeTenderItem,tenderCatalogFailureReason,validPublishedTenderDescription} from '../src/pncp-tender-items.mjs';
import {validateTenderCatalog,applyTenderCatalogRevision} from '../src/collect-pncp-tender-items.mjs';
const now=new Date('2026-12-12T12:00:00Z');
const id='10635424000186-1-000011/2026';
const row=(number,description)=>({numeroItem:number,descricao:description,quantidade:1});
const envelope=(rows,total=rows.length,pages=1)=>({data:rows,totalPaginas:pages,totalRegistros:total});
function monthly(month,start,count){
 const documents=Array.from({length:count},(_,i)=>({id:'15845926422'+month.slice(0,4)+'OB'+String(start+i).padStart(6,'0'),date:month+'-01',phase:3,cents:100}));
 return mergeMonth(emptyMonth(month),month,[{documents,links:[],coverage:{date:month+'-01',phase:3,complete:true,count,invalid:0}}],now).data;
}
test('A04: 60 pagamentos por lote, cota global, defaults e teto HTTP preservados',()=>{
 const a=monthly('2025-01',1,65),b=monthly('2025-02',101,65);
 assert.equal(MAX_PAYMENT_TASKS,60);
 assert.equal(planEnrichment(a,{now}).payments.length,15);
 assert.equal(planEnrichment(a,{now,maxPayments:60}).payments.length,60);
 assert.equal(planEnrichment(a,{now,maxPayments:50}).payments.length,50);
 assert.throws(()=>planEnrichment(a,{now,maxPayments:61}),/Limite de lote/);
 const tasks=planEnrichmentAcrossMonths([a,b],{now,maxPayments:60});
 assert.equal(tasks.length,60);
 assert.equal(new Set(tasks.map(t=>t.id)).size,60);
 assert.equal(new Set(tasks.map(t=>t.month)).size,2);
 assert.throws(()=>planEnrichmentAcrossMonths([a,b],{now,maxPayments:61}),/Limite de lote/);
 assert.deepEqual(INTENSIVE_LIMITS,{requests:240,durationMs:480000,spacingMs:1500,days:42});
});
test('A05: layout qualificado em varias paginas, contagem apenas no catalogo integral',async()=>{
 let calls=0,counts=[];
 const items=await fetchTenderItems(id,{normalizeLayout:true,onLayoutNormalized:n=>counts.push(n),fetcher:async()=>++calls===1?
  envelope([row(1,'Material\r\npublico\tresistente')],2,2):envelope([row(2,'Material\nfinal')],2,2)});
 assert.deepEqual(items.map(i=>i.description),['Material publico resistente','Material final']);
 assert.deepEqual(counts,[2]);
 assert.ok(items.every(i=>validPublishedTenderDescription(i.description)));
 assert.equal(validateTenderCatalog({schema_version:1,procedures:[{pncpId:id,checkedAt:'2026-12-12',items}]},[{pncpId:id}]).procedures.length,1);
 assert.equal(normalizeTenderItem(row(1,'Material\npublico'),id),null);
 assert.equal(normalizeTenderItem(row(1,'Material\npublico'),id,{normalizeLayout:true}).description,'Material publico');
});
test('A05: controles mistos, variantes sensiveis, excesso e controles fora de layout continuam bloqueados',async()=>{
 const cases=[
 ['con\nta\tcorrente','description_layout_control_policy_blocked'],
 ['Material C\nPF dados reservados','description_layout_control_policy_blocked'],
 ['Material\ncontato@example.invalid','description_layout_control_policy_blocked'],
 ['Material\u000b\npublico','description_other_control_character'],
 ['\u000cMaterial publico','description_other_control_character'],
 ['Material\u007fpublico','description_other_control_character'],
 [Array(8).fill('Material').join('\n'),'description_layout_control_diagnostic_limit'],
 ['Material\n'+'A'.repeat(2048),'description_raw_length'],
 ];
 for(const [value,reason] of cases){
  const counts=[];
  await assert.rejects(fetchTenderItems(id,{normalizeLayout:true,onLayoutNormalized:n=>counts.push(n),fetcher:async()=>envelope([row(1,value)])}),
   e=>tenderCatalogFailureReason(e)===reason&&!e.message.includes(value)&&!JSON.stringify(e).includes(value));
  assert.deepEqual(counts,[]);
 }
});
test('A05: erro em pagina posterior nao contabiliza nem retorna recuperacao parcial',async()=>{
 let calls=0,counts=[];
 await assert.rejects(fetchTenderItems(id,{normalizeLayout:true,onLayoutNormalized:n=>counts.push(n),fetcher:async()=>++calls===1?
  envelope([row(1,'Material\npublico')],2,2):envelope([row(2,'Contato reservado@example.invalid')],2,2)}),
  e=>tenderCatalogFailureReason(e)==='description_public_policy');
 assert.deepEqual(counts,[]);
});
test('A05: revisao conserva resultados existentes, nao altera quantidade ou identidade',async()=>{
 const current={pncpId:id,checkedAt:'2026-12-01',items:[{pncpId:id,number:1,description:'Material',quantity:1,scope:'ifc_tendered',results:[]}]};
 const items=await fetchTenderItems(id,{normalizeLayout:true,fetcher:async()=>envelope([row(1,'Material\npublico')])});
 const revision=applyTenderCatalogRevision(current,items,'2026-12-12');
 assert.deepEqual(revision.data.items[0],{...current.items[0],description:'Material publico'});
 assert.equal(current.items[0].description,'Material');
});
