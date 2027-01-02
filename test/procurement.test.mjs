import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
 CAMPUS_CNPJ,REITORIA_CNPJ,pncpUrl,comprasUrl,uasgUrl,monthBounds,
 normalizePncp,normalizeCompras,scanPncp,scanPncpScope,scanCompras,matchDocumentContract,
 paginate,requestPublicJSON,describeCatalogFailure,HttpFailure
} from '../src/procurement.mjs';
import {blankProcurement,mergeProcurement,validateProcurement} from '../src/procurement-store.mjs';
import {scanPncpMonthly,summarizeContractScans,diagnoseOmittedInstrument} from '../src/collect-procurement.mjs';

const idReitoria=REITORIA_CNPJ+'-2-000001/2026';
const idCampus=CAMPUS_CNPJ+'-2-000001/2026';
const fixture=(pncpId=idReitoria,unit='158125')=>({
 numeroControlePNCP:pncpId,numeroControlePNCPCompra:REITORIA_CNPJ+'-1-000001/2026',
 orgaoEntidade:{cnpj:pncpId.slice(0,14)},unidadeOrgao:{codigoUnidade:unit},
 numeroContratoEmpenho:'2026NE000001',processo:'23349.000001/2026-01',
 tipoContrato:{nome:'Contrato'},tipoPessoa:'PJ',niFornecedor:'12.345.678/0001-90',
 nomeRazaoSocialFornecedor:'Empresa Exemplo Ltda',valorGlobal:'1234,56',
 dataPublicacaoPncp:'2026-11-04T09:00:00',dataAssinatura:'2026-11-01',
 dataVigenciaInicio:'2026-11-10',dataVigenciaFim:'2027-11-09',
 objetoContrato:'Aquisição de material para laboratório'
});
const compra=()=>({
 codigoUnidadeGestora:'158459',numeroContrato:'7/2026',
 dataVigenciaInicial:'2026-11-02 00:00:00',dataVigenciaFinal:'2027-11-02',
 processo:'23349.000001/2026-01',niFornecedor:'000.123.456-78',
 nomeRazaoSocialFornecedor:'NOME DE PESSOA QUE NÃO SERÁ PUBLICADO',
 objeto:'Fornecimento de serviço',valorGlobal:'10.000,00'
});

test('CNPJs dos âmbitos IFC e Araquari e filtros são separados',()=>{
 assert.equal(new URL(pncpUrl('2026-11',CAMPUS_CNPJ)).searchParams.get('cnpjOrgao'),CAMPUS_CNPJ);
 assert.equal(new URL(pncpUrl('2026-11',REITORIA_CNPJ)).searchParams.get('cnpjOrgao'),REITORIA_CNPJ);
 assert.equal(new URL(comprasUrl('26422','2026-11')).searchParams.get('codigoUnidadeGestora'),'158459');
 assert.equal(new URL(uasgUrl()).pathname,'/modulo-uasg/1_consultarUasg');
 assert.equal(new URL(uasgUrl()).searchParams.get('statusUasg'),'true');
 assert.equal(new URL(uasgUrl()).searchParams.has('tamanhoPagina'),false);
 assert.throws(()=>pncpUrl('2026-11','00012345678901'));
 assert.throws(()=>comprasUrl('../private','2026-11'));
 assert.throws(()=>monthBounds('2026-13'));
});
test('PNCP institucional não é automaticamente atribuído ao campus',()=>{
 const rec=normalizePncp(fixture());
 assert.equal(rec.scope,'ifc');
 assert.equal(rec.orgCnpj,REITORIA_CNPJ);
 assert.equal(rec.amountCents,123456);
 assert.equal(rec.supplierCnpj,'12345678000190');
 assert.equal(rec.process,'23349.000001/2026-01');
 assert.equal(rec.object,'Aquisição de material para laboratório');
 assert.equal(rec.procurementId,REITORIA_CNPJ+'-1-000001/2026');
});
test('Cadastro PNCP centralizado não se torna contratação do campus pela unidadeOrgao',()=>{
 assert.equal(normalizePncp(fixture(idCampus)).scope,'campus');
 assert.equal(normalizePncp(fixture(idReitoria,'158459')).scope,'ifc');
 assert.equal(normalizePncp({...fixture(),orgaoEntidade:{cnpj:'00000000000000'}}),null);
});
test('CPF integral não é publicado; nome de PF suprimido em ambas as fontes',()=>{
 const rec=normalizePncp({...fixture(),niFornecedor:'000.123.456-78',
  tipoPessoa:'PF',nomeRazaoSocialFornecedor:'NOME PRIVADO'});
 assert.equal(rec.supplierCpfMasked,'***.123.456-**');
 assert.equal(rec.supplierName,undefined);
 assert.equal(JSON.stringify(rec).includes('000.123.456-78'),false);
 const c=normalizeCompras(compra());
 assert.equal(c.supplierCpfMasked,'***.123.456-**');
 assert.equal(c.supplierName,undefined);
 assert.equal(JSON.stringify(c).includes('NOME DE PESSOA'),false);
});
test('descrições inseguras são suprimidas e nunca publicadas',()=>{
 const value=normalizePncp({...fixture(),objetoContrato:
  'CPF 000.123.456-78 e e-mail servidor@example.com'});
 assert.equal(value.object,undefined);
 assert.equal(JSON.stringify(value).includes('000.123.456-78'),false);
});
test('paginação PNCP exige todas as páginas e não aceita páginas repetidas',async()=>{
 const fetched=[];
 const get=async url=>{
  const page=Number(new URL(url).searchParams.get('pagina'));
  fetched.push(page);
  return {data:page===1?[fixture()]:[fixture(idCampus)],
    totalPaginas:2};
 };
 const result=await paginate(page=>pncpUrl('2026-11',REITORIA_CNPJ,page),{fetcher:get});
 assert.equal(result.length,2);
 assert.deepEqual(fetched,[1,2]);
 await assert.rejects(paginate(page=>pncpUrl('2026-11',REITORIA_CNPJ,page),{
  fetcher:async()=>({data:[fixture()],totalPaginas:2})}),/duplicada/);
 await assert.rejects(paginate(page=>pncpUrl('2026-11',REITORIA_CNPJ,page),{
  fetcher:get,maxPages:1}),/incompleta/);
});
test('sem conteúdo PNCP é página completa vazia; scan não mistura CNPJs',async()=>{
 let requested=0;
 const result=await scanPncp('2026-11',{
  fetcher:async url=>{
    requested++;
    return new URL(url).searchParams.get('cnpjOrgao')===CAMPUS_CNPJ?
      {data:[],totalPaginas:0}:{data:[fixture()],totalPaginas:1};
  }
 });
 assert.equal(requested,2);
 assert.equal(result.records.length,1);
 assert.equal(result.records[0].scope,'ifc');
});
test('Compras.gov exige UASG confirmada e filtra registros de outra unidade',async()=>{
 const data=await scanCompras('2026-11',{fetcher:async url=>
  url.includes('/modulo-uasg/')?
  {resultado:[{codigoUasg:'158459',codigoOrgao:26422}],totalPaginas:1}:
  {resultado:[compra(),{...compra(),codigoUnidadeGestora:'158125'}],totalPaginas:1}
 });
 assert.equal(data.records.length,1);
 assert.equal(data.skipped,1);
 assert.equal(data.records[0].scope,'campus');
 await assert.rejects(scanCompras('2026-11',{fetcher:async()=>({
  resultado:[{codigoUasg:'158459'}],totalPaginas:1})}),/não confirmado/);
});
test('falha HTTP e dados ausentes não equivalem a zero contratos',async()=>{
 await assert.rejects(requestPublicJSON(uasgUrl(),{
  fetcher:async()=>({ok:false,status:404})}),e=>e.status===404);
 await assert.rejects(requestPublicJSON('https://exemplo.com/privado'),/não autorizado/);
});
test('Vínculo NE exige unidade oficial e correspondência CGU, não CNPJ publicador',()=>{
 const doc={id:'158459000012026NE000001',phase:1,
  process:'23349.000001/2026-01',partyRef:'12345678000190'};
 const institutional=normalizePncp(fixture());
 assert.equal(matchDocumentContract(doc,institutional).level,'context');
 const campus=normalizePncp(fixture(idReitoria,'158459'));
 assert.equal(campus.scope,'ifc');
 assert.equal(matchDocumentContract(doc,campus).level,'ne_indication');
 assert.equal(matchDocumentContract({...doc,partyRef:'00000000000000'},institutional).level,'process');
 assert.equal(matchDocumentContract({...doc,process:'23349.000002/2026-01'},institutional),null);
});
test('JSON contratual único é idempotente e falha remota não remove registros',()=>{
 const row=normalizePncp(fixture());
 const old=mergeProcurement(blankProcurement(),[{
  source:'pncp',month:'2026-11',status:'complete',records:[row],skipped:0
 }]);
 assert.equal(old.changed,true);
 const again=mergeProcurement(old.data,[{source:'pncp',month:'2026-11',
  status:'complete',records:[row],skipped:0}]);
 assert.equal(again.changed,false);
 const failed=mergeProcurement(old.data,[{source:'pncp',month:'2026-11',
  status:'unavailable',httpStatus:503,records:[]}]);
 assert.equal(failed.changed,false);
 assert.equal(failed.data.contracts.length,1);
 assert.doesNotThrow(()=>validateProcurement(failed.data));
});
test('cobertura incompleta é identificada, não transformada em completa',()=>{
 const row=normalizePncp(fixture());
 const data=mergeProcurement(null,[{source:'pncp',month:'2026-11',
  status:'partial',records:[row],skipped:1}]);
 assert.equal(data.data.coverage[0].status,'partial');
 assert.throws(()=>validateProcurement({...data.data,contracts:[
  {...row,supplierCpfMasked:'000.123.456-78'}]}));
});

test('PNCP oficial pagina com data, não somente dados',async()=>{
 const result=await scanPncp('2026-11',{fetcher:async url=>{
  const org=new URL(url).searchParams.get('cnpjOrgao');
  return org===CAMPUS_CNPJ?{data:[],totalPaginas:0}:
    {data:[fixture()],totalPaginas:1};
 }});
 assert.equal(result.records.length,1);
 assert.equal(result.skipped,0);
});

test('R16: zero declarado com registros ou total contraditório não é ausência',async()=>{
 const url=page=>pncpUrl('2026-11',REITORIA_CNPJ,page);
 for(const [body,reason] of [
  [{data:[fixture()],totalPaginas:0},'invalid_envelope'],
  [{data:[],totalPaginas:0,totalRegistros:1},'record_count_mismatch'],
  [{data:[],totalPaginas:null},'invalid_page_count'],
  [{data:[],totalPaginas:0,totalRegistros:false},'invalid_record_count']
 ]){
  await assert.rejects(paginate(url,{fetcher:async()=>body,verifyRecordTotal:true}),
   e=>describeCatalogFailure(e).failureReason===reason);
 }
 assert.deepEqual(await paginate(url,{fetcher:async()=>({data:[],totalPaginas:'0',totalRegistros:'0'}),
  verifyRecordTotal:true}),[]);
});
test('R16: rejeita contagem PNCP incompleta e localiza página e escopo sem expor conteúdo',async()=>{
 const fetcher=async url=>{
  const p=new URL(url).searchParams;
  if(p.get('cnpjOrgao')===CAMPUS_CNPJ)return {data:[],totalPaginas:0,totalRegistros:0};
  const page=Number(p.get('pagina'));
  return {data:[page===1?fixture():fixture(REITORIA_CNPJ+'-2-000002/2026')],
    totalPaginas:2,totalRegistros:3};
 };
 await assert.rejects(scanPncp('2026-11',{fetcher}),e=>{
  assert.deepEqual(describeCatalogFailure(e),{httpStatus:0,failureReason:'record_count_mismatch',
    failureScope:'reitoria',failurePage:2});return true;
 });
});
test('R16: total declarado estável permite fechamento e divergência interrompe o lote',async()=>{
 const url=page=>pncpUrl('2026-11',REITORIA_CNPJ,page);
 const fixturePage=url=>Number(new URL(url).searchParams.get('pagina'))===1?fixture():
   fixture(REITORIA_CNPJ+'-2-000002/2026');
 const good=async u=>({data:[fixturePage(u)],totalPaginas:2,totalRegistros:2});
 assert.equal((await paginate(url,{fetcher:good,verifyRecordTotal:true})).length,2);
 const bad=async u=>({...await good(u),totalRegistros:Number(new URL(u).searchParams.get('pagina'))+1});
 await assert.rejects(paginate(url,{fetcher:bad,verifyRecordTotal:true}),
  e=>describeCatalogFailure(e).failureReason==='record_count_changed');
});
test('R16: teto conhecido na primeira página evita chamadas sem possibilidade de fechamento',async()=>{
 let calls=0;
 await assert.rejects(paginate(page=>pncpUrl('2026-11',REITORIA_CNPJ,page),{
  fetcher:async()=>{calls++;return {data:[fixture()],totalPaginas:16};},maxPages:15
 }),e=>describeCatalogFailure(e).failureReason==='page_limit');
 assert.equal(calls,1);
});
test('R16: diagnóstico fechado de HTTP, transporte e timeout sem mensagens externas',async()=>{
 const url=uasgUrl(),wait=async()=>{};
 for(const [name,reason] of [['TimeoutError','timeout_or_abort'],['Error','transport']]){
  let attempts=0;
  await assert.rejects(requestPublicJSON(url,{wait,fetcher:async()=>{
    attempts++;const e=Error('dado privado simulado');e.name=name;throw e;
   }}),e=>{assert.deepEqual(describeCatalogFailure(e),{httpStatus:0,failureReason:reason});return true;});
  assert.equal(attempts,3);
 }
 assert.deepEqual(describeCatalogFailure(new HttpFailure(429)),{httpStatus:429,failureReason:'http'});
 assert.deepEqual(describeCatalogFailure(Object.assign(Error('dado privado simulado'),{
  reason:'http',scope:'reitoria',page:1,status:429
 })),{httpStatus:0,failureReason:'unexpected_error'});
 await assert.rejects(requestPublicJSON(url,{wait,fetcher:async()=>({ok:true,status:200,
   json:async()=>{throw Error('dado privado simulado');}})}),
  e=>describeCatalogFailure(e).failureReason==='invalid_json');
});

test('R18: timeout do campus não impede Reitoria e sucesso parcial não equivale a mês completo',async()=>{
 const calls=[];
 const result=await scanPncpMonthly('2026-11',{fetcher:async url=>{
  const org=new URL(url).searchParams.get('cnpjOrgao');calls.push(org);
  if(org===CAMPUS_CNPJ)throw new HttpFailure(0,'timeout_or_abort');
  return {data:[fixture()],totalPaginas:1,totalRegistros:1};
 }});
 assert.deepEqual(calls,[CAMPUS_CNPJ,REITORIA_CNPJ]);
 assert.equal(result.status,'partial');
 assert.deepEqual(result.scopeEvidence,[REITORIA_CNPJ]);
 assert.equal(result.scopeResults[0].failureReason,'timeout_or_abort');
 assert.equal(result.scopeResults[1].status,'complete');
 const merged=mergeProcurement(null,[{source:'pncp',month:'2026-11',...result}]);
 assert.equal(merged.data.contracts.length,1);
 assert.equal(merged.data.coverage[0].status,'partial');
 assert.equal(merged.data.coverage[0].closedMonth,undefined);
});
test('R18: restrição global impede consulta do segundo escopo e não declara cobertura',async()=>{
 for(const status of [401,403,429]){
  let calls=0;
  const r=await scanPncpMonthly('2026-11',{scanScope:async()=>{
   calls++;throw new HttpFailure(status);
  }});
  assert.equal(calls,1);assert.equal(r.status,'unavailable');
  assert.equal(r.scopeResults[1].status,'deferred');assert.equal(r.scopeEvidence,undefined);
 }
});
test('R18: escopo não coincidente é rejeitado; duas consultas íntegras preservam completude',async()=>{
 const wrong=await scanPncpMonthly('2026-11',{fetcher:async url=>
  new URL(url).searchParams.get('cnpjOrgao')===CAMPUS_CNPJ?
   {data:[fixture()],totalPaginas:1,totalRegistros:1}:{data:[],totalPaginas:0}});
 assert.equal(wrong.status,'partial');assert.equal(wrong.records.length,0);assert.equal(wrong.skipped,1);
 const ok=await scanPncpMonthly('2026-11',{fetcher:async url=>{
  const org=new URL(url).searchParams.get('cnpjOrgao');
  return {data:[fixture(org+'-2-000001/2026')],totalPaginas:1,totalRegistros:1};
 }});
 assert.equal(ok.status,'complete');assert.equal(ok.records.length,2);assert.equal(ok.scopeEvidence,undefined);
});
test('R18: inclusão parcial preserva identidades, campos e vínculos anteriores; não duplica',()=>{
 const old=normalizePncp(fixture(idCampus,'158459'));
 const base=mergeProcurement(null,[{source:'pncp',month:'2026-11',status:'complete',
  records:[old],closedMonth:true}]).data;
 const newer=normalizePncp(fixture());
 const scan={source:'pncp',month:'2026-11',status:'partial',scopeEvidence:[REITORIA_CNPJ],
  records:[newer],skipped:0};
 const outcome=mergeProcurement(base,[scan]);
 assert.equal(outcome.data.contracts.length,2);
 assert.deepEqual(outcome.data.contracts.find(r=>r.id===old.id),old);
 assert.equal(outcome.data.coverage[0].status,'partial');
 assert.equal(outcome.data.coverage[0].count,2);
 assert.equal(outcome.data.coverage[0].closedMonth,undefined);
 assert.equal(mergeProcurement(outcome.data,[{...scan,records:[{...newer,object:'Texto novo'}]}]).changed,false);
 assert.throws(()=>mergeProcurement(base,[{...scan,records:[old]}]),/escopo/);
 assert.throws(()=>mergeProcurement(base,[{...scan,records:[newer,newer]}]),/escopo/);
 const noAdd=mergeProcurement(base,[{...scan,scopeEvidence:[CAMPUS_CNPJ],records:[old]}]);
 assert.equal(noAdd.changed,false);
 assert.equal(noAdd.data.coverage[0].status,'complete');
});

test('B1: lote completo vazio, reduzido ou substituído com mesma contagem não apaga contratos',()=>{
 const a=normalizePncp(fixture()),b=normalizePncp(fixture(REITORIA_CNPJ+'-2-000002/2026'));
 const c=normalizePncp(fixture(REITORIA_CNPJ+'-2-000003/2026'));
 const scan={source:'pncp',month:'2026-11',status:'complete',closedMonth:true,records:[a,b]};
 const base=mergeProcurement(null,[scan]).data;
 for(const records of [[],[a],[a,c]]){
  const outcome=mergeProcurement(base,[{...scan,records}]);
  assert.deepEqual(outcome.data.contracts,base.contracts);
  assert.deepEqual(outcome.data.coverage[0],{source:'pncp',month:'2026-11',status:'partial',count:2,skipped:0});
  assert.equal(outcome.rejected[0].reason,'listing_regression');
  assert.ok(!JSON.stringify(outcome.rejected).includes(a.id));
  const repeated=mergeProcurement(outcome.data,[{...scan,records}]);
  assert.equal(repeated.changed,false);
 }
 const expanded=mergeProcurement(base,[{...scan,records:[a,b,c]}]);
 assert.equal(expanded.data.contracts.length,3);assert.equal(expanded.data.coverage[0].status,'complete');
 assert.equal(expanded.rejected,undefined);
});
test('B1: conflito de escopo ou identidade duplicada não substitui lote e outras fontes avançam',()=>{
 const a=normalizePncp(fixture()),b=normalizeCompras(compra());
 const pncp={source:'pncp',month:'2026-11',status:'complete',records:[a],closedMonth:true};
 const compras={source:'compras',month:'2026-11',status:'complete',records:[b],closedMonth:true};
 const base=mergeProcurement(null,[pncp]).data;
 for(const [records,reason] of [[[a,a],'listing_duplicate_identity'],[[a,b],'listing_scope_conflict']]){
  const attempt={...pncp,records};
  const outcome=mergeProcurement(base,[attempt,compras]);
  assert.equal(outcome.rejected[0].reason,reason);
  assert.equal(outcome.data.contracts.length,2);
  const report=summarizeContractScans([attempt,compras],outcome.rejected);
  assert.equal(report.status,'partial');assert.equal(report.mergeConflicts,1);
  assert.equal(report.sources[0].status,'merge_conflict');assert.equal(report.sources[1].status,'complete');
 }
});

test('B3: sobreposição parcial de identidades PNCP não pode satisfazer contagem bruta',async()=>{
 const url=page=>pncpUrl('2026-11',REITORIA_CNPJ,page);
 const a=fixture(),b=fixture(REITORIA_CNPJ+'-2-000002/2026'),c=fixture(REITORIA_CNPJ+'-2-000003/2026');
 await assert.rejects(paginate(url,{verifyRecordTotal:true,fetcher:async u=>({
  data:Number(new URL(u).searchParams.get('pagina'))===1?[a,b]:[b,c],
  totalPaginas:2,totalRegistros:4
 })}),e=>{assert.equal(describeCatalogFailure(e).failureReason,'duplicate_identity');
  assert.equal(describeCatalogFailure(e).failurePage,2);return true;});
 await assert.rejects(paginate(url,{verifyRecordTotal:true,fetcher:async()=>({data:[a,a],totalPaginas:1,totalRegistros:2})}),
  e=>describeCatalogFailure(e).failureReason==='duplicate_identity');
});
test('B3: presença de total de registros tem de ser consistente em todas as páginas',async()=>{
 const url=page=>pncpUrl('2026-11',REITORIA_CNPJ,page);
 for(const firstHas of [true,false])
  await assert.rejects(paginate(url,{verifyRecordTotal:true,fetcher:async u=>{
   const first=Number(new URL(u).searchParams.get('pagina'))===1;
   return {data:[first?fixture():fixture(REITORIA_CNPJ+'-2-000002/2026')],totalPaginas:2,
    ...(first===firstHas?{totalRegistros:2}:{})};
  }}),e=>describeCatalogFailure(e).failureReason==='record_count_presence_changed');
});
test('B3: recuperação integral não trata resposta de outro CNPJ como evidência do escopo',async()=>{
 const result=await scanPncp('2026-11',{fetcher:async()=>({data:[fixture()],totalPaginas:1,totalRegistros:1})});
 assert.equal(result.records.length,1);assert.equal(result.skipped,1);
});


test('R28: classificacao exclusiva das rejeicoes PNCP preserva limites e cobertura parcial',async()=>{
 const reitoria=(n,year=2026,type=2)=>fixture(REITORIA_CNPJ+'-'+type+'-'+String(n).padStart(6,'0')+'/'+year);
 const other='12345678000199';
 const rows=[
  reitoria(1),
  null,
  {...reitoria(2),numeroControlePNCP:'private_marker'},
  fixture(other+'-2-000003/2026'),
  {...reitoria(4),dataPublicacaoPncp:'2026-11-31'},
  {...reitoria(5),dataPublicacaoPncp:'2026-10-01'},
  fixture(CAMPUS_CNPJ+'-2-000006/2026'),
  {...fixture(CAMPUS_CNPJ+'-2-000007/2026'),orgaoEntidade:{cnpj:REITORIA_CNPJ}},
  reitoria(8,2026,1),
  reitoria(9,2023)
 ];
 const fetcher=async url=>new URL(url).searchParams.get('cnpjOrgao')===CAMPUS_CNPJ?
  {data:[],totalPaginas:0,totalRegistros:0}:{data:rows,totalPaginas:1,totalRegistros:rows.length};
 const result=await scanPncpMonthly('2026-11',{fetcher});
 assert.equal(result.status,'partial');assert.equal(result.skipped,9);assert.equal(result.records.length,1);
 assert.equal(result.scopeResults[0].status,'complete');assert.equal(result.scopeResults[0].skippedReasons,undefined);
 assert.deepEqual(result.scopeResults[1].skippedReasons,{
  invalid_record_shape:1,invalid_pncp_identity:1,outside_institutional_org:1,invalid_publication_date:1,
  publication_month_mismatch:1,queried_org_mismatch:1,identity_org_mismatch:1,identity_not_instrument:1,identity_before_cutoff:1
 });
 const scan={source:'pncp',month:'2026-11',...result};
 const report=summarizeContractScans([scan]);
 assert.equal(report.status,'partial');
 assert.equal(report.sources[0].scopeResults[1].skipped,9);
 assert.deepEqual(report.sources[0].scopeResults[1].rejectionPartition,{beforeCutoff:1,otherRejected:8});
 assert.ok(!JSON.stringify(report).includes('private_marker'));assert.ok(!JSON.stringify(report).includes(idCampus));
 const data=mergeProcurement(null,[scan]).data;
 assert.equal(data.coverage[0].status,'partial');assert.equal(data.coverage[0].skipped,9);
 assert.ok(!JSON.stringify(data.coverage).includes('skippedReasons'));
});
test('R28: observador opcional nao altera contrato da funcao e classes arbitrarias nao entram no log',async()=>{
 const reasons=[];
 const r=await scanPncpScope('2026-11',CAMPUS_CNPJ,{requireOrgMatch:true,onSkipped:x=>reasons.push(x),
  fetcher:async()=>({data:[fixture()],totalPaginas:1,totalRegistros:1})});
 assert.deepEqual(r,{records:[],skipped:1});assert.deepEqual(reasons,['queried_org_mismatch']);
 const compatible=await scanPncpScope('2026-11',CAMPUS_CNPJ,{fetcher:async()=>({data:[fixture()],totalPaginas:1,totalRegistros:1})});
 assert.equal(compatible.records.length,1);assert.equal(compatible.skipped,0);
 const result=await scanPncpMonthly('2026-11',{scanScope:async(month,org,{onSkipped})=>{
  if(org===CAMPUS_CNPJ)return {records:[],skipped:0};
  onSkipped('private_marker');return {records:[],skipped:2};
 }});
 assert.deepEqual(result.scopeResults[1].skippedReasons,{unclassified:2});
 assert.equal(result.status,'partial');assert.ok(!JSON.stringify(result).includes('private_marker'));
});

test('A06.11 instrumentos anteriores ao recorte em publicação posterior permanecem excluídos e cobertura parcial',async()=>{
 const rows=Array.from({length:6},(_,i)=>({...fixture(REITORIA_CNPJ+'-2-'+String(i+1).padStart(6,'0')+'/2023'),dataPublicacaoPncp:'2024-04-02'}));
 const result=await scanPncpMonthly('2024-04',{fetcher:async url=>new URL(url).searchParams.get('cnpjOrgao')===CAMPUS_CNPJ?
  {data:[],totalPaginas:0,totalRegistros:0}:{data:rows,totalPaginas:1,totalRegistros:6}});
 assert.equal(result.status,'partial');assert.equal(result.records.length,0);assert.equal(result.skipped,6);
 assert.deepEqual(result.scopeResults[1].rejectionPartition,{beforeCutoff:6,otherRejected:0});
 assert.ok(!JSON.stringify(result.scopeResults).includes(rows[0].numeroControlePNCP));
 const summary=summarizeContractScans([{source:'pncp',month:'2024-04',...result}]);
 assert.equal(summary.status,'partial');
});

test('A06.11.1 detalhe de omissão único cabe no teto e não altera guarda ou publica identidade',async()=>{
 const old=normalizePncp(fixture()),current=normalizePncp(fixture(idCampus));
 const previous={...blankProcurement(),contracts:[old],coverage:[{source:'pncp',month:'2026-11',status:'complete',count:1,skipped:0}]};
 const before=structuredClone(previous);
 const scan={source:'pncp',month:'2026-11',status:'complete',records:[current],skipped:0,
  scopeResults:[{scope:'reitoria',status:'complete',pagesUsed:14}]};
 const outcome=mergeProcurement(previous,[scan]);
 const conflict=outcome.rejected[0];
 assert.equal(conflict.reason,'listing_regression');assert.deepEqual(outcome.data.contracts,[old]);
 let calls=0;
 const fetcher=async url=>{calls++;assert.ok(url.endsWith('/contratos/2026/1'));return fixture();};
 const result=await diagnoseOmittedInstrument(previous,scan,conflict,{fetcher});
 assert.deepEqual(result,{status:'same_publication_month',requests:1});
 assert.ok(!JSON.stringify(result).includes(idReitoria));
 const moved=await diagnoseOmittedInstrument(previous,scan,conflict,{fetcher:async()=>({...fixture(),dataPublicacaoPncp:'2026-12-01'})});
 assert.equal(moved.status,'different_publication_month');
 const wrong=await diagnoseOmittedInstrument(previous,scan,conflict,{fetcher:async()=>fixture(idCampus)});
 assert.equal(wrong.status,'identity_unverified');
 assert.equal((await diagnoseOmittedInstrument(previous,scan,{...conflict,omitted:2},{fetcher})).requests,0);
 assert.equal((await diagnoseOmittedInstrument(previous,scan,{...conflict,retained:2},{fetcher})).requests,0);
 assert.equal((await diagnoseOmittedInstrument(previous,scan,conflict,{maxPages:14,fetcher})).status,'no_spare_slot');
 assert.equal(calls,1);assert.deepEqual(previous,before);
});

test('A06.11.2 HTTP410 usa cooldown por identidade, sem liberar a regressao ou gastar nova vaga',async()=>{
 const old=normalizePncp(fixture()),current=normalizePncp(fixture(idCampus));
 const previous={...blankProcurement(),contracts:[old],coverage:[{source:'pncp',month:'2026-11',status:'complete',count:1,skipped:0}]};
 const scan={source:'pncp',month:'2026-11',status:'complete',records:[current],skipped:0,
  scopeResults:[{scope:'reitoria',status:'complete',pagesUsed:14}]};
 const outcome=mergeProcurement(previous,[scan]),conflict=outcome.rejected[0],state={};
 let calls=0;const fetcher=async()=>{calls++;throw new HttpFailure(410);};
 const first=await diagnoseOmittedInstrument(previous,scan,conflict,{state,fetcher,now:new Date('2026-12-01T12:00Z')});
 assert.equal(first.httpStatus,410);assert.equal(first.requests,1);
 const repeat=await diagnoseOmittedInstrument(previous,scan,conflict,{state,fetcher,now:new Date('2026-12-02T12:00Z')});
 assert.deepEqual(repeat,{status:'cooldown',requests:0});assert.equal(calls,1);
 assert.equal(Object.keys(state).length,1);assert.match(Object.keys(state)[0],/^[a-f0-9]{64}$/);
 assert.ok(!JSON.stringify(state).includes(idReitoria));
 const summary=summarizeContractScans([{...scan,omissionDiagnostic:repeat}],outcome.rejected);
 assert.equal(summary.status,'partial');assert.deepEqual(outcome.data.contracts,[old]);
 const due=await diagnoseOmittedInstrument(previous,scan,conflict,{state,fetcher,now:new Date('2026-12-03T12:00Z')});
 assert.equal(due.httpStatus,410);assert.equal(calls,2);
 const restricted={};await diagnoseOmittedInstrument(previous,scan,conflict,{state:restricted,fetcher:async()=>{throw new HttpFailure(429);}});
 assert.deepEqual(restricted,{});
 const otherOld=normalizePncp(fixture(REITORIA_CNPJ+'-2-000002/2026'));
 const otherPrevious={...previous,contracts:[otherOld]};
 const otherConflict=mergeProcurement(otherPrevious,[scan]).rejected[0];
 assert.equal((await diagnoseOmittedInstrument(otherPrevious,scan,otherConflict,{state,fetcher,now:new Date('2026-12-03T12:00Z')})).requests,1);
});

test('A06.11.4 cooldown por fonte e competencia preserva pendencia e permite rodizio',async()=>{
 const {planContractRecovery,contractMonthKey}=await import('../src/collect-procurement.mjs');
 const now=new Date('2024-03-02T12:00:00Z'),coverage=['2024-01','2024-02'].flatMap(month=>['pncp','compras'].map(source=>({month,source,status:'partial',skipped:1})));
 const state={[contractMonthKey('2024-01','pncp')]:'2024-03-02',[contractMonthKey('2024-01','compras')]:'2024-03-02'};
 assert.deepEqual(planContractRecovery(coverage,[],{now,slot:1,state}),{month:'2024-02',missing:[],pending:['pncp','compras']});
 state[contractMonthKey('2024-02','pncp')]='2024-03-02';
 assert.deepEqual(planContractRecovery(coverage,[{signed:'2024-02-01'}],{now,slot:4,state}),{month:'2024-02',missing:[],pending:['compras']});
 state[contractMonthKey('2024-02','compras')]='2024-03-02';
 assert.deepEqual(planContractRecovery(coverage,[],{now,slot:1,state}),{reason:'cooldown',pending:[]});
 assert.notEqual(planContractRecovery(coverage,[],{now:new Date('2024-03-04T12:00:00Z'),slot:1,state}).reason,'cooldown');
 assert.equal(coverage.every(c=>c.status==='partial'),true);
});
