import {test} from 'node:test';
import assert from 'node:assert/strict';
import {noticeUrl,normalizeNotice,scanNotices} from '../src/pncp-notices.mjs';
import {blankNotices,validateNotices,mergeNotices} from '../src/pncp-notices-store.mjs';
import {assessNoticeAttribution} from '../assets/procurement-links.js';
import {MODALITIES} from '../assets/pncp-modalities.js';
import {HttpFailure,describeCatalogFailure} from '../src/procurement.mjs';
import {scanNoticeModalities,reconcileNoticeSummary} from '../src/collect-pncp-notices.mjs';

const fixture=(modality=6)=>({
  numeroControlePNCP:'10635424000186-1-000123/2026',numeroCompra:'90024/2026',
  dataPublicacaoPncp:'2026-11-19T12:00:00',
  modalidadeId:modality,orgaoEntidade:{cnpj:'10635424000186'},
  unidadeOrgao:{codigoUnidade:'158125'},
  processo:'23349.000111/2026-18',
  objetoCompra:'Aquisição de equipamentos de laboratório',
  valorTotalEstimado:25000,valorTotalHomologado:18000,
  situacaoCompraId:1,srp:true,modoDisputaId:3,amparoLegal:{codigo:22},
  dataAberturaProposta:'2026-11-20T08:00:00',dataEncerramentoProposta:'2026-11-27T18:00:00'
});
test('14 modalidades do PNCP varridas sob CNPJ publicador Reitoria',()=>{
 assert.equal(Object.keys(MODALITIES).length,14);
 for(const m of [1,4,5,6,7,8,9,12,13,14]){
   const url=new URL(noticeUrl('2026-11',m));
   assert.equal(url.searchParams.get('cnpj'),'10635424000186');
   assert.equal(url.searchParams.get('codigoModalidadeContratacao'),String(m));
   assert.equal(url.searchParams.get('tamanhoPagina'),'50');
 }
 assert.throws(()=>noticeUrl('2026-13',6));
 assert.throws(()=>noticeUrl('2026-11',99));
});
test('normalizar edital PNCP não atribui pela UASG 158125',()=>{
 const n=normalizeNotice(fixture(),6);
 assert.equal(n.publicationUasg,'158125');
 assert.equal(n.modality,6);
 assert.equal(n.process,'23349.000111/2026-18');
 assert.equal(n.estimatedCents,2500000);
 assert.equal(n.homologatedCents,1800000);
 assert.equal(n.srp,true);
 assert.equal(n.disputeMode,3);
 assert.equal(n.legalBasisCode,22);
 assert.equal(n.proposalStart,'2026-11-20');
 assert.equal(n.proposalEnd,'2026-11-27');
 assert.equal(n.object,'Aquisição de equipamentos de laboratório');
 assert.equal(assessNoticeAttribution(n).level,'process_indication');
 const other=normalizeNotice({...fixture(),processo:'23350.000111/2026-18'},6);
 assert.equal(assessNoticeAttribution(other).level,'unverified');
});
test('objeto inseguro suprimido e sem CPF integral publicado',()=>{
 const n=normalizeNotice({...fixture(8),
  objetoCompra:'CPF 000.123.456-78 de servidor e email user@example.com'},8);
 assert.equal(n.object,undefined);
 assert.equal(JSON.stringify(n).includes('000.123.456-78'),false);
 assert.equal(normalizeNotice({...fixture(),orgaoEntidade:{cnpj:'10635424000348'}},6),null);
});
test('API PNCP retorna data e totalPaginas, inclusive páginas vazias',async()=>{
 const result=await scanNotices('2026-11',6,{fetcher:async()=>({
  data:[fixture()],totalPaginas:1
 })});
 assert.equal(result.records.length,1);
 assert.equal(result.skipped,0);
 const empty=await scanNotices('2026-11',9,{fetcher:async()=>({
  data:[],totalPaginas:0
 })});
 assert.deepEqual(empty,{records:[],skipped:0});
});
test('paginação truncada e registros não normalizáveis não são completude',async()=>{
 await assert.rejects(scanNotices('2026-11',6,{maxPages:1,fetcher:async()=>({
  data:[fixture()],totalPaginas:2
 })}),/excedido/);
 const partial=await scanNotices('2026-11',6,{fetcher:async()=>({
  data:[fixture(),{...fixture(),numeroControlePNCP:'outro CNPJ'}],totalPaginas:1
 })});
 assert.equal(partial.skipped,1);
 assert.equal(partial.records.length,1);
});
test('catálogo admite cobertura por modalidade sem dados inventados',()=>{
 const first=mergeNotices(blankNotices(),[{
  month:'2026-11',modality:6,status:'complete',records:[
    normalizeNotice(fixture(),6)],skipped:0
 }]);
 assert.equal(first.changed,true);
 assert.equal(first.data.notices.length,1);
 const again=mergeNotices(first.data,[{
  month:'2026-11',modality:6,status:'complete',records:[
    normalizeNotice(fixture(),6)],skipped:0
 }]);
 assert.equal(again.changed,false);
 const failed=mergeNotices(first.data,[{
  month:'2026-11',modality:6,status:'unavailable',httpStatus:503
 }]);
 assert.equal(failed.changed,false);
 assert.doesNotThrow(()=>validateNotices(first.data));
 assert.throws(()=>validateNotices({...first.data,notices:first.data.notices.map(n=>({...n,proposalEnd:'2026-02-30'}))}),/Prazo PNCP/);
});
test('outra modalidade mantém cobertura independente e nunca substitui histórico',()=>{
 const a=normalizeNotice(fixture(),6);
 const b=normalizeNotice({...fixture(8),numeroControlePNCP:
  '10635424000186-1-000124/2026'},8);
 const merged=mergeNotices(null,[{
  month:'2026-11',modality:6,status:'complete',records:[a]
 },{
  month:'2026-11',modality:8,status:'complete',records:[b]
 }]);
 assert.equal(merged.data.notices.length,2);
 assert.equal(merged.data.coverage.length,2);
 const other=mergeNotices(merged.data,[{
  month:'2026-10',modality:6,status:'unavailable',httpStatus:500
 }]);
 assert.equal(other.data.notices.length,2);
 assert.equal(other.data.coverage.length,3);
});
test('vínculo de edital não é confirmado só por processo 23349',()=>{
 const notice=normalizeNotice(fixture(),6);
 const contract={
  procurementId:notice.pncpId,pncpId:'10635424000186-2-000333/2026',
  source:'pncp',process:notice.process,commitmentRefs:['158459264222026NE000111']
 };
 assert.equal(assessNoticeAttribution(notice,[contract]).level,'confirmed');
 assert.equal(assessNoticeAttribution({...notice,process:'23350.000111/2026-18'},[]).level,
  'unverified');
});
test('schema proíbe CPF bruto e chaves não autorizadas no catálogo',()=>{
 const n=normalizeNotice(fixture(),6);
 const data=mergeNotices(null,[{
  month:'2026-11',modality:6,status:'complete',records:[n]
 }]).data;
 const bad=structuredClone(data);bad.notices[0].cpf='000.123.456-78';
 assert.throws(()=>validateNotices(bad));
});

test('R17: editais usam fechamento do R16, sem zero contraditório ou truncamento',async()=>{
 for(const [body,reason] of [
  [{data:[fixture()],totalPaginas:0},'invalid_envelope'],
  [{data:[],totalPaginas:null},'invalid_page_count'],
  [{data:[fixture()],totalPaginas:1,totalRegistros:2},'record_count_mismatch'],
  [{resultado:[fixture()],totalPaginas:1},'invalid_envelope']
 ]){
  await assert.rejects(scanNotices('2026-11',6,{fetcher:async()=>body}),
   e=>describeCatalogFailure(e).failureReason===reason);
 }
 let calls=0;
 await assert.rejects(scanNotices('2026-11',6,{maxPages:20,fetcher:async()=>{
  calls++;return {data:[fixture()],totalPaginas:21};
 }}),e=>describeCatalogFailure(e).failureReason==='page_limit');
 assert.equal(calls,1);
 const result=await scanNotices('2026-11',6,{fetcher:async()=>({
  data:[fixture()],totalPaginas:1,totalRegistros:1
 })});
 assert.equal(result.records.length,1);
});
test('R17: bloqueio global interrompe modalidades sem gravar adiamentos',async()=>{
 for(const status of [401,403,429]){
  const calls=[];
  const result=await scanNoticeModalities('2026-11',[6,8,9,10],{closedMonth:true,
   scan:async(_,m)=>{calls.push(m);if(m===8)throw new HttpFailure(status);
    return {records:[normalizeNotice(fixture(m),m)],skipped:0};}
  });
  assert.deepEqual(calls,[6,8]);
  assert.equal(result.summary.status,'partial');assert.equal(result.summary.complete,1);
  assert.equal(result.summary.unavailable,1);assert.equal(result.summary.deferred,2);
  assert.equal(result.summary.stopReason,'source_restricted');
  const merged=mergeNotices(null,result.scans);
  assert.equal(merged.data.notices.length,1);
  assert.deepEqual(merged.data.coverage.map(c=>c.modality),[6,8]);
 }
});
test('R17: três falhas transitórias consecutivas interrompem a rodada sem perder sucessos',async()=>{
 const calls=[];
 const result=await scanNoticeModalities('2026-11',[1,2,3,4,5,6],{closedMonth:true,
  scan:async(_,m)=>{calls.push(m);if(m===1)return {records:[],skipped:0};
   throw m===2?new HttpFailure(0,'timeout_or_abort'):new HttpFailure(503);}
 });
 assert.deepEqual(calls,[1,2,3,4]);
 assert.equal(result.summary.stopReason,'consecutive_transient_failures');
 assert.deepEqual(result.summary.failureReasons,{timeout_or_abort:1,http:2});
 assert.equal(result.summary.deferred,2);assert.equal(result.summary.complete,1);
});
test('R17: sucesso ou erro estrutural interrompe sequência transitória, sem falsa completude',async()=>{
 const calls=[];
 const result=await scanNoticeModalities('2026-11',[1,2,3,4,5,6,7,8],{closedMonth:true,
  scan:async(_,m)=>{calls.push(m);
   if(m===3)return {records:[],skipped:0};
   if(m===6)throw Error('texto externo privado');
   if(m===8)return {records:[],skipped:1};
   throw new HttpFailure(0);}
 });
 assert.equal(calls.length,8);assert.equal(result.summary.deferred,0);
 assert.equal(result.summary.stopReason,null);assert.equal(result.summary.partial,1);
 assert.equal(result.summary.status,'partial');
 assert.ok(!JSON.stringify(result.summary).includes('texto externo privado'));
 assert.equal((await scanNoticeModalities('2026-11',[],{scan:async()=>{throw Error('não chamar')}})).summary.status,'complete');
});

test('B1: omissão ou substituição de edital reabre modalidade, preserva identidades e outros lotes',()=>{
 const a=normalizeNotice(fixture(),6);
 const b=normalizeNotice({...fixture(),numeroControlePNCP:'10635424000186-1-000124/2026'},6);
 const c=normalizeNotice({...fixture(8),numeroControlePNCP:'10635424000186-1-000125/2026'},8);
 const d=normalizeNotice({...fixture(),numeroControlePNCP:'10635424000186-1-000126/2026'},6);
 const scan={month:'2026-11',modality:6,status:'complete',records:[a,b],closedMonth:true};
 const base=mergeNotices(null,[scan]).data;
 for(const records of [[],[a],[a,d]]){
  const outcome=mergeNotices(base,[{...scan,records},{month:'2026-11',modality:8,status:'complete',records:[c],closedMonth:true}]);
  assert.equal(outcome.data.notices.length,3);assert.deepEqual(outcome.data.notices.filter(n=>n.modality===6),base.notices);
  assert.deepEqual(outcome.data.coverage.find(x=>x.modality===6),{month:'2026-11',modality:6,status:'partial',count:2,skipped:0});
  assert.equal(outcome.data.coverage.find(x=>x.modality===8).status,'complete');
  assert.equal(outcome.rejected[0].reason,'listing_regression');
  const report=reconcileNoticeSummary({status:'complete',complete:2,attempted:2},outcome.rejected);
  assert.equal(report.status,'partial');assert.equal(report.complete,1);assert.equal(report.mergeConflicts,1);
  assert.ok(!JSON.stringify(report).includes(a.id));
 }
 const reopened=mergeNotices(base,[{...scan,records:[a]}]);
 assert.equal(mergeNotices(reopened.data,[{...scan,records:[a]}]).changed,false);
 const restored=mergeNotices(reopened.data,[{...scan,records:[a,b,d]}]);
 assert.equal(restored.data.notices.length,3);assert.equal(restored.data.coverage[0].closedMonth,true);
});
test('B1: conflito de identidade entre modalidades e duplicatas não alteram catálogo',()=>{
 const a=normalizeNotice(fixture(),6);
 const base=mergeNotices(null,[{month:'2026-11',modality:6,status:'complete',records:[a]}]).data;
 const wrong={...a,modality:8};
 const cross=mergeNotices(base,[{month:'2026-11',modality:8,status:'complete',records:[wrong]}]);
 assert.equal(cross.changed,false);assert.equal(cross.rejected[0].reason,'listing_scope_conflict');
 const dup=mergeNotices(base,[{month:'2026-11',modality:6,status:'complete',records:[a,a]}]);
 assert.equal(dup.changed,false);assert.equal(dup.rejected[0].reason,'listing_duplicate_identity');
});

test('B3: editais também rejeitam identidade repetida em páginas distintas',async()=>{
 const a=fixture(),b={...fixture(),numeroControlePNCP:'10635424000186-1-000124/2026'},c={...fixture(),numeroControlePNCP:'10635424000186-1-000125/2026'};
 await assert.rejects(scanNotices('2026-11',6,{fetcher:async u=>({
  data:Number(new URL(u).searchParams.get('pagina'))===1?[a,b]:[a,c],
  totalPaginas:2,totalRegistros:4
 })}),e=>describeCatalogFailure(e).failureReason==='duplicate_identity');
});
