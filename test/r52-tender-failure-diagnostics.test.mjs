import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fetchTenderItems,tenderCatalogFailureReason} from '../src/pncp-tender-items.mjs';
import {publicItemDescription} from '../src/enrich-cgu.mjs';
import {collectTenderEvidence} from '../src/collect-pncp-tender-items.mjs';
import {HttpFailure,CatalogScanFailure} from '../src/procurement.mjs';
import {pncpAttemptKey} from '../src/pncp-recovery-control.mjs';
const id='10635424000186-1-000011/2026',other='10635424000186-1-000012/2026';
const now=new Date('2026-12-05T12:00:00Z'),clock=()=>now.getTime();
const row=(n=1,extra={})=>({numeroItem:n,descricao:'Material',quantidade:1,...extra});
const envelope=(rows,extra={})=>({data:rows,totalPaginas:1,...extra});
const item=(pncpId=id,number=1)=>({pncpId,number,description:'Material',quantity:1,scope:'ifc_tendered'});
const catalog=(...procedures)=>({schema_version:1,procedures});
test('R52 distingue as primeiras barreiras do catalogo sem aceitar linhas rejeitadas',async()=>{
 const cases=[
  [null,'invalid_envelope_or_pagination'],
  [envelope([row()],{totalRegistros:true}),'declared_total_invalid_or_conflicting'],
  [envelope([row()],{totalRegistros:2}),'declared_total_mismatch'],
  [envelope([row(),row(2)],{totalRegistros:1}),'declared_total_exceeded'],
  [envelope([]),'empty_or_excess_page'],
  [envelope([row(1,{numeroControlePNCPCompra:other})]),'invalid_item_identity'],
  [envelope([row(0)]),'invalid_item_number'],
  [envelope([row(1,{quantidade:null})]),'invalid_item_quantity'],
  [envelope([row(1,{descricao:''})]),'description_empty'],
  [envelope([row(1,{descricao:null})]),'description_not_string'],
  [envelope([row(1,{descricao:'Material '.repeat(250)})]),'description_raw_length'],
  [envelope([row(1,{descricao:'Material\nde consumo'})]),'description_layout_control_candidate'],
  [envelope([row(1,{descricao:'Contato exemplo@invalid.example'})]),'description_public_policy'],
  [envelope([row(),row()]),'duplicate_item_number']
 ];
 for(const [body,reason] of cases)await assert.rejects(fetchTenderItems(id,{fetcher:async()=>body}),e=>tenderCatalogFailureReason(e)===reason);
 const good=await fetchTenderItems(id,{fetcher:async()=>envelope([row()],{totalRegistros:1})});
 assert.deepEqual(good,[item()]);
});
test('R52 separa omissao de total e limite de paginas de resposta completa',async()=>{
 const first={data:[row()],totalPaginas:2,totalRegistros:2},second={data:[row(2)],totalPaginas:2};
 await assert.rejects(fetchTenderItems(id,{fetcher:async u=>u.includes('pagina=1')?first:second}),e=>tenderCatalogFailureReason(e)==='declared_total_omitted');
 await assert.rejects(fetchTenderItems(id,{fetcher:async()=>first,maxPages:1}),e=>tenderCatalogFailureReason(e)==='page_limit');
});
test('R52 reutiliza classificacao HTTP e transporte sem divulgar mensagem arbitraria',()=>{
 assert.equal(tenderCatalogFailureReason(new HttpFailure(503)),'http_503');
 assert.equal(tenderCatalogFailureReason(new HttpFailure(0,'timeout_or_abort')),'timeout_or_abort');
 assert.equal(tenderCatalogFailureReason(new CatalogScanFailure('invalid_json','private_marker')),'invalid_json');
 assert.equal(tenderCatalogFailureReason(Error('private_marker')),'query_or_validation_unknown');
});
test('R52 identifica falha focal, conserva contagem, sucesso ordinario e cooldown sem identificadores',async()=>{
 const data=catalog(),state={},warnings=[];
 const r=await collectTenderEvidence(data,[{pncpId:id},{pncpId:other}],{state,clock,warn:m=>warnings.push(m),focalPurchaseId:id,
  fetchTender:async pncpId=>pncpId===id?fetchTenderItems(id,{fetcher:async()=>envelope([row(),row()])}):[item(other)],planResults:()=>[]});
 assert.equal(r.focalCatalogOutcome,'duplicate_item_number');assert.deepEqual(r.catalogFailureReasons,{duplicate_item_number:1});
 assert.equal(r.failed,1);assert.equal(r.success,1);assert.equal(data.procedures.length,1);
 assert.equal(state[pncpAttemptKey('catalog',id)],'2026-12-05');
 assert.ok(!JSON.stringify([r.catalogFailureReasons,r.focalCatalogOutcome,warnings]).includes(id));
});
test('R52 distingue revisao rejeitada e restricao global de tentativa focal nao realizada',async()=>{
 const previous={pncpId:id,checkedAt:'2026-12-01',items:[item()]},data=catalog(previous);
 const revision=await collectTenderEvidence(data,[{pncpId:id}],{clock,warn:()=>{},focalPurchaseId:id,fetchTender:async()=>[],planResults:()=>[]});
 assert.equal(revision.focalCatalogOutcome,'catalog_apply_or_revision');assert.equal(data.procedures[0],previous);
 const r=await collectTenderEvidence(data,[{pncpId:other},{pncpId:id}],{clock,warn:()=>{},focalPurchaseId:id,
  fetchTender:async()=>{throw new HttpFailure(429)},planResults:()=>{throw Error('restricao ignorada')}});
 assert.equal(r.focalCatalogOutcome,'not_attempted');assert.deepEqual(r.catalogFailureReasons,{http_429:1});assert.equal(r.stopReason,'http_429');
 const ok=await collectTenderEvidence(catalog(),[{pncpId:id}],{clock,warn:()=>{},focalPurchaseId:id,fetchTender:async()=>[item()],planResults:()=>[]});
 assert.equal(ok.focalCatalogOutcome,'success');assert.deepEqual(ok.catalogFailureReasons,{});
});

test('R52-A2 preserva a politica de descricao e nunca emite texto rejeitado',async()=>{
 const value='private_marker@example.invalid';
 await assert.rejects(fetchTenderItems(id,{fetcher:async()=>envelope([row(1,{descricao:value})])}),
  e=>tenderCatalogFailureReason(e)==='description_public_policy'&&!JSON.stringify(e).includes(value)&&!e.message.includes(value));
 const ok=await fetchTenderItems(id,{fetcher:async()=>envelope([row(1,{descricao:'  Material   publico  '})])});
 assert.equal(ok[0].description,'Material publico');
});


test('R59: distingue layout, outros controles e politica em ambas as variantes sem aceitar texto',async()=>{
 const cases=[
  ['Material\r\nespecificacao\tfinal','description_layout_control_candidate'],
  ['Material\u0000especificacao\nfinal','description_other_control_character'],
  ['Material\u0007especificacao','description_other_control_character'],
  ['Material\u007fespecificacao','description_other_control_character'],
  ['Material\ncontato reservado@example.invalid','description_layout_control_policy_blocked'],
  ['Material C\nPF dados reservados','description_layout_control_policy_blocked'],
  ['Material conta\tcorrente','description_layout_control_policy_blocked'],
  ['Material https:\n//example.invalid','description_layout_control_policy_blocked'],
  ['Material\n'+'A'.repeat(2048),'description_raw_length']
 ];
 for(const [value,reason] of cases){
  await assert.rejects(fetchTenderItems(id,{fetcher:async()=>envelope([row(1,{descricao:value})])}),
   e=>tenderCatalogFailureReason(e)===reason&&!e.message.includes(value)&&!JSON.stringify(e).includes(value));
 }
 const clean=await fetchTenderItems(id,{fetcher:async()=>envelope([row(1,{descricao:'Material especificacao final'})])});
 assert.equal(clean[0].description,'Material especificacao final');
});

test('R59: conserva rejeicao de catalogo completo, cooldown e contagens sem persistir variante de layout',async()=>{
 const data=catalog(),state={},warnings=[];
 const raw='Material\r\nespecificacao privada\tfinal';
 const r=await collectTenderEvidence(data,[{pncpId:id},{pncpId:other}],{
  state,clock,warn:m=>warnings.push(m),focalPurchaseId:id,
  fetchTender:async pncpId=>pncpId===id?fetchTenderItems(id,{fetcher:async()=>envelope([row(),row(2,{descricao:raw})])}):[item(other)],
  planResults:()=>[]
 });
 assert.equal(r.focalCatalogOutcome,'description_layout_control_candidate');
 assert.deepEqual(r.catalogFailureReasons,{description_layout_control_candidate:1});
 assert.equal(r.failed,1);assert.equal(r.success,1);
 assert.equal(state[pncpAttemptKey('catalog',id)],'2026-12-05');
 assert.equal(data.procedures.length,1);assert.equal(data.procedures[0].pncpId,other);
 assert.ok(!JSON.stringify([data,warnings,r.catalogFailureReasons]).includes('especificacao privada'));
 assert.ok(!JSON.stringify([warnings,r.catalogFailureReasons]).includes(id));
});


test('R59.2: controles mistos nas extremidades nao viram candidatos de layout apos trim',async()=>{
 const cases=[
  ['\u000bMaterial\npublico','description_other_control_character'],
  ['Material\tpublico\u000c','description_other_control_character'],
  ['\u000cMaterial\r\npublico\u000b','description_other_control_character'],
  [' \u000bMaterial\npublico \t','description_other_control_character'],
  ['\r\nMaterial\tpublico\n','description_layout_control_candidate'],
  ['\tMaterial C\nPF reservado\r\n','description_layout_control_policy_blocked']
 ];
 for(const [value,reason] of cases){
  await assert.rejects(fetchTenderItems(id,{fetcher:async()=>envelope([row(1,{descricao:value})])}),
   e=>tenderCatalogFailureReason(e)===reason&&!e.message.includes(value)&&!JSON.stringify(e).includes(value));
 }
 // Apenas os diagnosticos de rejeicoes mudam; a normalizacao existente
 // continua aceitando separadores de layout nas bordas do texto.
 const accepted=await fetchTenderItems(id,{fetcher:async()=>envelope([row(1,{descricao:'\t Material publico \r\n'})])});
 assert.equal(accepted[0].description,'Material publico');
});


test('R59.4: diagnostico misto conservador, mesmo quando os extremos passam',async()=>{
 const cases=[
  'con\nta\tcorrente',
  'agên\ncia\tbancária',
  'ende\nreço\tresidencial'
 ];
 for(const value of cases){
  assert.ok(publicItemDescription(value.replace(/[\t\r\n]+/g,' '),2048));
  assert.ok(publicItemDescription(value.replace(/[\t\r\n]+/g,''),2048));
  await assert.rejects(fetchTenderItems(id,{fetcher:async()=>envelope([row(1,{descricao:value})])}),
   e=>tenderCatalogFailureReason(e)==='description_layout_control_policy_blocked'&&!JSON.stringify(e).includes(value)&&!e.message.includes(value));
 }
});

test('R59.4: limite de combinacoes nao se confunde com candidato ou rejeicao da politica',async()=>{
 const six=Array(7).fill('Material').join('\n');
 const seven=Array(8).fill('Material').join('\t');
 const cases=[
  [six,'description_layout_control_candidate'],
  [seven,'description_layout_control_diagnostic_limit'],
  [seven+'\nCPF reservado','description_layout_control_policy_blocked']
 ];
 for(const [value,reason] of cases)await assert.rejects(fetchTenderItems(id,{fetcher:async()=>envelope([row(1,{descricao:value})])}),
  e=>tenderCatalogFailureReason(e)===reason&&!JSON.stringify(e).includes(value)&&!e.message.includes(value));
 const data=catalog(),state={},warnings=[];
 const r=await collectTenderEvidence(data,[{pncpId:id}],{state,clock,warn:m=>warnings.push(m),focalPurchaseId:id,
  fetchTender:async()=>fetchTenderItems(id,{fetcher:async()=>envelope([row(),row(2,{descricao:seven})])}),planResults:()=>[]});
 assert.equal(r.focalCatalogOutcome,'description_layout_control_diagnostic_limit');
 assert.deepEqual(r.catalogFailureReasons,{description_layout_control_diagnostic_limit:1});
 assert.equal(data.procedures.length,0);assert.equal(r.failed,1);
 assert.equal(state[pncpAttemptKey('catalog',id)],'2026-12-05');
 assert.ok(!JSON.stringify([warnings,r.catalogFailureReasons]).includes(id));
});

test('A07 resultados focais distinguem vazio, erro e adiamento sem expor chaves',async()=>{
 const {tenderResultTarget}=await import('../src/item-relation-recovery.mjs');
 const items=[item(id,1),item(id,2),item(id,3),item(other,1)];
 const data=catalog({pncpId:id,checkedAt:'2026-12-05',items:items.slice(0,3)},
  {pncpId:other,checkedAt:'2026-12-05',items:[items[3]]});
 const r=await collectTenderEvidence(data,[],{clock,warn:()=>{},planResults:()=>items,
  getFocalResultTargets:()=>new Set(items.slice(0,3).map(i=>tenderResultTarget(i.pncpId,i.number))),
  fetchResults:async i=>{if(i.number===2)throw new HttpFailure(429);return [];}});
 assert.deepEqual(r.focalResultOutcome,{selected:3,successWithRows:0,successEmpty:1,failed:1,deferred:1});
 assert.equal(r.resultSuccess,1);assert.equal(r.resultFailed,1);
 assert.ok(!JSON.stringify(r.focalResultOutcome).includes(id));
});
