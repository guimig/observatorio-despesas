import {test} from 'node:test';
import assert from 'node:assert/strict';
import {officialAtaId,comprasAtaUrls,scanComprasArp,scanAtaInstruments,inspectArpBalances,applyArpDetail,validateArpDetails,planArpDetails,summarizeReferencedArpDetails,arpKey,allPages,scanAtaFiles,memoizedArpFetcher,arpFailureCategory,arpRemainingPattern,arpFailureKey} from '../src/arp-details.mjs';
import {HttpFailure,CatalogScanFailure} from '../src/procurement.mjs';
import {validateParticipantReferences} from '../src/collect-pncp-ata-participants.mjs';
const purchase='10635424000186-1-000054/2026';
const ata={id:purchase+':ata:1',procurementId:purchase,sequence:1,starts:'2026-05-21'};
const notice={pncpId:purchase,unitCode:'158125',number:'90114'};
const header={numeroControlePncpAta:purchase+'-000001',numeroControlePncpCompra:purchase,codigoUnidadeGerenciadora:158125,dataVigenciaInicial:ata.starts,numeroAtaRegistroPreco:'00078/2026',quantidadeItens:1};
const row={...header,numeroItem:'1',niFornecedor:'00012345678',quantidadeHomologadaVencedor:2.5,valorUnitario:1.234,quantidadeEmpenhada:0,itemExcluido:false,nomeRazaoSocialFornecedor:'PESSOA PRIVADA'};
const envelope=rows=>({resultado:rows,totalRegistros:rows.length,totalPaginas:rows.length?1:0,paginasRestantes:0});
test('chave oficial, recorte e filtros documentados',()=>{
 assert.equal(officialAtaId(ata),header.numeroControlePncpAta);
 const u=new URL(comprasAtaUrls(ata,notice).items(1));
 assert.equal(u.searchParams.get('dataVigenciaInicialMin'),ata.starts);
 assert.equal(u.searchParams.get('numeroCompra'),'90114');
 assert.throws(()=>officialAtaId({...ata,id:ata.id.replace('2026','2023'),procurementId:purchase.replace('2026','2023')}));
 assert.throws(()=>comprasAtaUrls(ata,{...notice,unitCode:'999999'}));
});
test('correspondencia completa; nenhum CPF integral, nenhum saldo presumido',async()=>{
 const fetcher=async u=>u.includes('1_consultarARP?')?envelope([header]):envelope([row,{...row,numeroControlePncpAta:purchase+'-000002'}]);
 const r=await scanComprasArp(ata,notice,{fetcher});
 assert.equal(r.ok,true);assert.equal(r.data.items.length,1);
 assert.equal(r.data.items[0].supplierCpfMasked,'***.123.456-**');
 assert.equal(r.data.items[0].committedQuantity,'0');assert.equal(r.data.items[0].unitPrice,'1.234');
 assert.equal(r.data.items[0].saldo,undefined);assert.ok(!JSON.stringify(r).includes('00012345678'));assert.ok(!JSON.stringify(r).includes('PESSOA PRIVADA'));
 const next=applyArpDetail(null,ata,'compras',r.data);
 assert.equal(applyArpDetail(next,ata,'compras',r.data),next);
 assert.doesNotThrow(()=>validateParticipantReferences({schema_version:1,checks:[],details:[next]},[ata]));
 assert.throws(()=>validateArpDetails([next],[]));
});
test('numero de ata coincidente nao basta; contagem e paginacao divergentes impedem publicacao',async()=>{
 const wrong={...header,numeroControlePncpAta:purchase+'-000002'};
 assert.equal((await scanComprasArp(ata,notice,{fetcher:async()=>envelope([wrong])})).reason,'unmatched_header');
 const r=await scanComprasArp(ata,notice,{fetcher:async u=>u.includes('1_consultarARP?')?envelope([{...header,quantidadeItens:2}]):envelope([row])});
 assert.equal(r.reason,'item_count_conflict');
 await assert.rejects(allPages(()=>'',{fetcher:async()=>({resultado:[row],totalPaginas:1,totalRegistros:2})}));
});
test('vinculo direto PNCP, corte e protecao de dados anteriores',async()=>{
 const pncpId='10635424000186-2-000123/2026';
 const link={numeroControle:pncpId,sequencialContrato:123,orgaoEntidade:{cnpj:'10635424000186'},unidadeExecutora:{codigo:'158125'},frutoAdesao:false};
 const result=await scanAtaInstruments(ata,{fetcher:async()=>envelope([link,{...link,numeroControle:pncpId.replace('2026','2023')}])});
 assert.deepEqual(result,[{pncpId,unitCode:'158125',adhesion:false}]);
 const d=applyArpDetail(null,ata,'instruments',result);
 assert.throws(()=>applyArpDetail(d,ata,'instruments',[]));
 assert.equal(applyArpDetail(d,ata,'instruments',result),d);
});
test('saldo sem exercicio explicito nao e consultado; sondagem so retorna contagens',async()=>{
 let calls=0;const base={control:officialAtaId(ata),manager:'158125',number:'00078',items:[{number:1}]};
 assert.equal((await inspectArpBalances(ata,base,{fetcher:async()=>{calls++}})).eligible,false);
 assert.equal(calls,0);
 const r=await inspectArpBalances(ata,{...base,number:'00078/2026'},{fetcher:async()=>{calls++;return envelope([{unidade:'158459',saldoEmpenho:99,nome:'DADO'}])}});
 assert.equal(calls,2);assert.equal(r.balances.exactCampus,0);assert.ok(!JSON.stringify(r).includes('DADO'));assert.ok(!JSON.stringify(r).includes('99'));
});
test('cache evita consultas repetidas e perda nao apaga dados',()=>{
 const now=new Date('2026-11-24'),state={[arpKey(ata,'compras')]:'2026-11-24'};
 assert.equal(planArpDetails([ata],[],{kind:'compras',now,state}).length,0);
 assert.equal(planArpDetails([ata],[],{kind:'compras',now}).length,1);
});

test('lista de arquivos consulta somente metadados; nao baixa arquivo nem persiste URL ou titulo arbitrario',async()=>{
 const seen=[];
 const files=await scanAtaFiles(ata,{fetcher:async u=>{seen.push(u);return [{sequencialDocumento:2,tipoDocumentoId:14,dataPublicacaoPncp:'2026-05-21T10:00:00',url:'https://example.invalid/a.pdf',titulo:'nome e CPF 00012345678'}]}});
 assert.equal(seen.length,1);assert.ok(seen[0].endsWith('/atas/1/arquivos'));
 assert.deepEqual(files,[{seq:2,type:14,published:'2026-05-21'}]);
 assert.deepEqual(await scanAtaFiles(ata,{fetcher:async()=>[]}),[]);
 await assert.rejects(scanAtaFiles(ata,{fetcher:async()=>({data:[],totalRegistros:1,totalPaginas:1})}));
 await assert.rejects(scanAtaFiles(ata,{fetcher:async()=>[{sequencialDocumento:1},{sequencialDocumento:1}]}));
 await assert.rejects(scanAtaFiles(ata,{fetcher:async()=>{throw Error('timeout')}}));
 const d=applyArpDetail(null,ata,'files',files);
 assert.equal(applyArpDetail(d,ata,'files',files),d);
 assert.throws(()=>applyArpDetail(d,ata,'files',[]));
 assert.throws(()=>validateArpDetails([{ataId:ata.id,files:[{seq:1,url:'https://example.invalid/a.pdf'}]}],[ata]));
});
test('zero explicito pagina 0 e aceito; totais divergentes e falha nao viram lista vazia',async()=>{
 assert.deepEqual(await allPages(()=>'',{fetcher:async()=>({data:[],totalRegistros:0,totalPaginas:0,numeroPagina:0,empty:true})}),[]);
 await assert.rejects(allPages(()=>'',{fetcher:async()=>({data:[],totalRegistros:1,totalPaginas:1})}));
 await assert.rejects(allPages(()=>'',{fetcher:async()=>({data:[row],totalRegistros:0,totalPaginas:0})}));
 assert.equal(arpFailureCategory(Error('Paginacao divergente ou sem totais')),'pagination_conflict');
 assert.equal(arpFailureCategory(Error('Instrumento sem identidade oficial')),'instrument_identity_conflict');
});
test('reuso efemero de consultas e prioridade de pendencias sem bloqueio por falha',async()=>{
 let calls=0;const fetcher=memoizedArpFetcher(async u=>{calls++;if(u==='bad')throw Error('timeout');return {data:[]}});
 await fetcher('one');await fetcher('one');assert.equal(calls,1);
 await assert.rejects(fetcher('bad'));await assert.rejects(fetcher('bad'));assert.equal(calls,3);
 const second={...ata,id:purchase+':ata:2',sequence:2},now=new Date('2026-11-26');
 const known={ataId:ata.id,files:[]};
 assert.deepEqual(planArpDetails([ata,second],[known],{kind:'files',now,limit:1}),[second]);
 assert.deepEqual(planArpDetails([ata,second],[known],{kind:'files',now,limit:1,state:{[arpFailureKey(second,'files')]:'2026-11-26'}}),[ata]);
});


test('I6.1: distingue envelope, totais, pagina e contagens sem aceitar lote invalido',async()=>{
 const base={data:[row],totalRegistros:1,totalPaginas:1};
 for(const [body,category] of [
  [{data:'externo'},'pagination_invalid_envelope'],
  [{data:[row],totalPaginas:1},'pagination_missing_totals'],
  [{...base,totalRegistros:'1'},'pagination_invalid_totals'],
  [{...base,numeroPagina:0},'pagination_page_changed'],
  [{...base,paginasRestantes:1},'pagination_remaining_changed'],
  [{...base,data:[]},'pagination_empty_page'],
  [{...base,totalRegistros:0},'pagination_count_exceeded'],
  [{...base,totalRegistros:2},'pagination_count_mismatch']
 ]){
  await assert.rejects(allPages(()=>'',{fetcher:async()=>body}),error=>{
   assert.equal(arpFailureCategory(error),category);
   assert.ok(!error.message.includes('00012345678'));
   return true;
  });
 }
});

test('I6.1: lote multipagina integral permanece valido e totais instaveis bloqueiam',async()=>{
 const pages=[
  {data:[row],totalRegistros:2,totalPaginas:2,numeroPagina:1,paginasRestantes:1},
  {data:[{...row,numeroItem:'2'}],totalRegistros:2,totalPaginas:2,numeroPagina:2,paginasRestantes:0}
 ];
 const result=await allPages(p=>p,{fetcher:async p=>pages[p-1]});
 assert.equal(result.length,2);
 await assert.rejects(allPages(p=>p,{fetcher:async p=>p===1?pages[0]:
  {...pages[1],totalRegistros:3}}),e=>arpFailureCategory(e)==='pagination_totals_changed');
 assert.deepEqual(await allPages(()=>'',{fetcher:async()=>({dados:[],totalPaginas:0})}),[]);
});

test('I6.1: teto declarado impossivel encerra na primeira pagina sem novas requisicoes',async()=>{
 let calls=0;
 await assert.rejects(allPages(p=>p,{maxPages:4,fetcher:async()=>{
  calls++;return {data:[row],totalRegistros:50,totalPaginas:5};
 }}),e=>arpFailureCategory(e)==='page_limit');
 assert.equal(calls,1);
});

test('I6.1: diagnostico de fonte restrito a categorias conhecidas e sem mensagens externas',()=>{
 assert.equal(arpFailureCategory(new HttpFailure(503)),'http_503');
 assert.equal(arpFailureCategory(new HttpFailure(0,'timeout_or_abort')),'timeout_or_abort');
 assert.equal(arpFailureCategory(new HttpFailure(0,'transport')),'transport');
 assert.equal(arpFailureCategory(new CatalogScanFailure('invalid_json','CPF 00012345678')),'invalid_json');
 assert.equal(arpFailureCategory({status:'secret 00012345678'}),'validation_or_conflict');
 assert.equal(arpFailureCategory({category:'pagination_missing_totals'}),'validation_or_conflict');
});

test('I6.2: distingue vazio com -1 sem aceitar nem presumir ausência',async()=>{
 const base={data:[],totalRegistros:0,totalPaginas:0,numeroPagina:1,paginasRestantes:-1};
 for(const [body,pattern] of [
  [{...base,empty:true},'empty_zero_negative_one_confirmed'],
  [base,'empty_zero_negative_one_unflagged'],
  [{...base,empty:false},'empty_zero_contradictory_flag'],
  [{...base,paginasRestantes:3},'empty_zero_other'],
  [{...base,totalRegistros:1},'empty_other_totals']
 ]){
  await assert.rejects(allPages(()=>'',{fetcher:async()=>body}),error=>{
   assert.equal(arpFailureCategory(error),'pagination_remaining_changed');
   assert.equal(arpRemainingPattern(error),pattern);
   return true;
  });
 }
 assert.deepEqual(await allPages(()=>'',{fetcher:async()=>({...base,paginasRestantes:0,empty:true})}),[]);
});

test('I6.2: padrões não vazios separados sem flexibilizar a conciliação',async()=>{
 const base={data:[row],totalRegistros:2,totalPaginas:2,numeroPagina:1};
 for(const [value,pattern] of [[2,'nonempty_offset_plus_one'],[0,'nonempty_offset_minus_one'],[-1,'nonempty_negative'],[5,'nonempty_other'],['CPF 00012345678','remaining_invalid_type']]){
  await assert.rejects(allPages(()=>'',{fetcher:async()=>({...base,paginasRestantes:value})}),error=>{
   assert.equal(arpRemainingPattern(error),pattern);
   assert.ok(!JSON.stringify(error).includes('00012345678'));
   return true;
  });
 }
 assert.equal(arpRemainingPattern({remainingPattern:'empty_zero_negative_one_confirmed'}),null);
 assert.equal(arpRemainingPattern(Error('arbitrario')),null);
});

const pncpEmptyI63={data:[],totalRegistros:0,totalPaginas:0,numeroPagina:1,paginasRestantes:-1,empty:true};
test('I6.3: formato vazio explícito observado é aceito apenas no endpoint de instrumentos',async()=>{
 let calls=0,normalized=0;
 const result=await scanAtaInstruments(ata,{fetcher:async url=>{
  calls++;assert.ok(url.includes('/atas/1/contratos?pagina=1'));
  return pncpEmptyI63;
 },onNormalizedEmpty:()=>normalized++});
 assert.deepEqual(result,[]);assert.equal(calls,1);assert.equal(normalized,1);
 assert.equal(pncpEmptyI63.paginasRestantes,-1);
 await assert.rejects(allPages(()=>'',{fetcher:async()=>pncpEmptyI63}),e=>arpFailureCategory(e)==='pagination_remaining_changed');
 const next=applyArpDetail(null,ata,'instruments',result);
 assert.deepEqual(next,{ataId:ata.id,instruments:[]});
 assert.equal(applyArpDetail(next,ata,'instruments',[]),next);
 assert.doesNotThrow(()=>validateParticipantReferences({schema_version:1,checks:[],details:[next]},[ata]));
});

test('I6.3: vazio sem evidência convergente, aliases concorrentes e metadados inválidos não passam',async()=>{
 for(const body of [
  {...pncpEmptyI63,empty:false},
  {...pncpEmptyI63,empty:undefined},
  {...pncpEmptyI63,totalRegistros:1},
  {...pncpEmptyI63,totalPaginas:1},
  {...pncpEmptyI63,numeroPagina:2},
  {...pncpEmptyI63,numeroPagina:true},
  {...pncpEmptyI63,paginasRestantes:-2},
  {...pncpEmptyI63,data:[row]},
  {...pncpEmptyI63,resultado:[]},
  {...pncpEmptyI63,resultado:[],data:[row]}
 ]){
  let normalized=0;
  await assert.rejects(scanAtaInstruments(ata,{fetcher:async()=>body,onNormalizedEmpty:()=>normalized++}));
  assert.equal(normalized,0);
 }
});

test('I6.3: segunda página vazia nunca completa lote não vazio',async()=>{
 const link={numeroControle:'10635424000186-2-000123/2026',sequencialContrato:123,orgaoEntidade:{cnpj:'10635424000186'}};
 let calls=0,normalized=0;
 await assert.rejects(scanAtaInstruments(ata,{fetcher:async()=>{
  calls++;
  return calls===1?{data:[link],totalRegistros:2,totalPaginas:2,numeroPagina:1,paginasRestantes:1}:
   {...pncpEmptyI63,numeroPagina:2};
 },onNormalizedEmpty:()=>normalized++}));
 assert.equal(calls,2);assert.equal(normalized,0);
});

test('I6.3: normalização não apaga vínculo confirmado nem transforma falha de transporte em vazio',async()=>{
 const pncpId='10635424000186-2-000123/2026';
 const previous=applyArpDetail(null,ata,'instruments',[{pncpId}]);
 const empty=await scanAtaInstruments(ata,{fetcher:async()=>pncpEmptyI63});
 assert.throws(()=>applyArpDetail(previous,ata,'instruments',empty),/Instrumento confirmado ausente/);
 assert.deepEqual(previous.instruments,[{pncpId}]);
 await assert.rejects(scanAtaInstruments(ata,{fetcher:async()=>{throw new HttpFailure(503)}}));
});


test('R32: reserva de ate um terco respeita rodizio, cache, evidencias existentes e tamanho do lote',()=>{
 const make=(n,seq=1)=>{const p='10635424000186-1-'+String(n).padStart(6,'0')+'/2026';return {id:p+':ata:'+seq,procurementId:p,sequence:seq,starts:'2026-05-21'}};
 const rows=[...Array.from({length:12},(_,i)=>make(i+1)),make(10,2)];
 const refs=rows.slice(8),priorityIds=new Set(refs.map(a=>a.id)),now=new Date('2026-12-03T12:00:00Z');
 const details=[{ataId:refs[0].id,instruments:[]}];
 const plan=planArpDetails(rows,details,{kind:'instruments',now,limit:6,priorityIds,slot:0});
 assert.equal(plan.length,6);assert.equal(new Set(plan.map(a=>a.id)).size,6);
 assert.ok(plan.slice(0,2).every(a=>priorityIds.has(a.id)&&a.id!==refs[0].id));
 assert.equal(new Set(plan.slice(0,2).map(a=>a.procurementId)).size,2);
 assert.equal(plan.filter(a=>priorityIds.has(a.id)).length,2);
 const rotated=planArpDetails(rows,details,{kind:'instruments',now,limit:6,priorityIds,slot:1});
 assert.notDeepEqual(rotated.slice(0,2),plan.slice(0,2));
 const cooled=planArpDetails(rows,details,{kind:'instruments',now,limit:6,priorityIds,slot:0,
  state:{[arpFailureKey(plan[0],'instruments')]:'2026-12-03'}});
 assert.ok(!cooled.some(a=>a.id===plan[0].id));
 assert.equal(cooled.length,6);
 const noReserve=planArpDetails(rows,details,{kind:'instruments',now,limit:1,priorityIds,slot:0});
 assert.deepEqual(noReserve,planArpDetails(rows,details,{kind:'instruments',now,limit:1,slot:0}));
});
test('R32: coorte distingue parametros ausentes, cache, listas vazias e novos detalhes',()=>{
 const make=n=>{const p='10635424000186-1-'+String(n).padStart(6,'0')+'/2026';return {id:p+':ata:1',procurementId:p,sequence:1}};
 const [a,b,c,d,e]=[1,2,3,4,5].map(make),priorityIds=new Set([a,b,c,d,e].map(x=>x.id));
 const now=new Date('2026-12-03T12:00:00Z'),beforeDetails=[{ataId:a.id,files:[]}];
 const eligibleAtas=[a,b,c,d],state={[arpFailureKey(c,'files')]:'2026-12-03'};
 const plan=planArpDetails(eligibleAtas,beforeDetails,{kind:'files',now,state,limit:3,priorityIds,slot:0});
 const afterDetails=[...beforeDetails,{ataId:b.id,files:[]}];
 const r=summarizeReferencedArpDetails({kind:'files',priorityIds,eligibleAtas,beforeDetails,afterDetails,plan,state,now});
 assert.deepEqual(r,{referenced:5,observedBefore:1,pendingBefore:4,blockedPrerequisites:1,deferredOperational:1,
  eligiblePending:2,selectedPending:2,newlyObserved:1,newlyObservedSelected:1,observedAfter:2,pendingAfter:3});
 assert.ok(!JSON.stringify(r).includes(b.id));
 assert.throws(()=>summarizeReferencedArpDetails({kind:'files',priorityIds,eligibleAtas,beforeDetails,afterDetails:[],plan,state,now}),/Conservacao/);
});


test('R59.4.3: separa cabecalho vazio, controle ausente ou divergente e rejeicao por campos',async()=>{
 const wrong={...header,numeroControlePncpAta:purchase+'-000002'};
 const cases=[
  [[],{emptyScans:1,exactControlRows:0,missingControlRows:0,otherControlRows:0,noExactControlScans:0}],
  [[{...header,numeroControlePncpAta:null},wrong],{emptyScans:0,exactControlRows:0,missingControlRows:1,otherControlRows:1,noExactControlScans:1}],
  [[{...header,numeroControlePncpCompra:'private_marker',codigoUnidadeGerenciadora:'999999'},
    {...header,dataVigenciaInicial:'2026-05-22'}],{emptyScans:0,exactControlRows:2,exactControlPurchaseMismatchRows:1,exactControlManagerMismatchRows:1,exactControlStartMismatchRows:1,fullMatchRows:0,noExactControlScans:0}]
 ];
 for(const [rows,expected] of cases){
  let calls=0;
  const result=await scanComprasArp(ata,notice,{fetcher:async()=>{calls++;return envelope(rows)}});
  assert.equal(calls,1);assert.equal(result.ok,false);assert.equal(result.reason,'unmatched_header');
  assert.equal(result.data,undefined);
  for(const [key,value] of Object.entries(expected))assert.equal(result.headerMismatch[key],value);
  assert.equal(result.headerMismatch.rows,result.headerMismatch.exactControlRows+result.headerMismatch.missingControlRows+result.headerMismatch.otherControlRows);
  assert.ok(Object.values(result.headerMismatch).every(Number.isSafeInteger));
  assert.ok(!JSON.stringify(result).includes(purchase));assert.ok(!JSON.stringify(result).includes('private_marker'));
 }
});

test('R59.4.3: ambiguidade continua rejeitada; sucesso e paginacao preservados',async()=>{
 let calls=0;
 const rejected=await scanComprasArp(ata,notice,{fetcher:async()=>{calls++;return envelope([header,header])}});
 assert.equal(calls,1);assert.equal(rejected.reason,'ambiguous_header');
 assert.equal(rejected.headerMismatch.ambiguousScans,1);assert.equal(rejected.headerMismatch.fullMatchRows,2);
 const good=await scanComprasArp(ata,notice,{fetcher:async u=>u.includes('1_consultarARP?')?envelope([header]):envelope([row])});
 assert.equal(good.ok,true);assert.equal(good.headerMismatch,undefined);
 await assert.rejects(scanComprasArp(ata,notice,{fetcher:async()=>({...envelope([header]),totalRegistros:2})}));
});
