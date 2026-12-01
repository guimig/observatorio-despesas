import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogProbePlan,summarizeCatalogPage,runCatalogProbe} from '../src/probe-ndd-catalog.mjs';
const reference={selected:[{code:'33903007'},{code:'33903916'},{code:'33900007'},{code:'33903900'},{code:'33903007'}]};
test('sondagem de catalogo usa codigos completos deduplicados e controle ND6, sem validar exercicio',()=>{
 const p=catalogProbePlan(reference);
 assert.equal(p.maxCalls,6);assert.equal(p.queries.filter(q=>q.control).length,2);
 assert.deepEqual([...new Set(p.queries.map(q=>q.code))],['339030','33903007','33903916']);
 assert.equal(p.annualReference,false);assert.equal(p.monetaryAggregationAuthorized,false);
});
test('resposta distingue codigo exato, ND6 e codigo alheio; nao publica rotulos',()=>{
 const p=summarizeCatalogPage({resultado:[{codigoNaturezaDespesa:'33903007',nomeNaturezaDespesa:'Rótulo reservado'},{codigoNaturezaDespesa:'33903007',nomeNaturezaDespesa:'ROTULO RESERVADO'},{codigoNaturezaDespesa:'339030'},{codigoNaturezaDespesa:'33903916'},{}],totalRegistros:'12',totalPaginas:2},'33903007');
 assert.equal(p.status,'exact_code_observed');assert.deepEqual(p.counts,{exact:2,otherSix:1,otherEight:1,unknown:1});
 assert.equal(p.distinctExactLabels,1);assert.ok(!JSON.stringify(p).includes('reservado'));
 assert.equal(summarizeCatalogPage({resultado:[],totalRegistros:0},'33903007').status,'empty_first_page');
 assert.equal(summarizeCatalogPage({resultado:[],totalRegistros:2},'33903007').status,'empty_or_inconsistent_page');
 assert.equal(summarizeCatalogPage({resultado:[{codigoNaturezaDespesa:'339030'}]},'33903007').status,'no_exact_match_first_page');
 assert.equal(summarizeCatalogPage({},'33903007').status,'unexpected_schema');
});
test('sondagem respeita limite e interrompe restricao HTTP sem novas tentativas',async()=>{
 let calls=0;
 const dry=await runCatalogProbe(reference,{dryRun:true,fetchFn:()=>{throw Error('no API');}});
 assert.equal(dry.maxCalls,6);
 const p=await runCatalogProbe(reference,{fetchFn:async url=>{
  calls++;assert.equal(url.searchParams.get('pagina'),'1');
  if(calls===1)return new Response(JSON.stringify({resultado:[{codigoNaturezaDespesa:'339030'}],totalRegistros:1,totalPaginas:1}));
  return new Response('',{status:429});
 }});
 assert.equal(calls,2);assert.equal(p.executed,2);assert.equal(p.results[0].status,'exact_code_observed');
 assert.equal(p.results[1].status,'http_429');assert.equal(p.independentReferenceValidated,false);
});
test('sondagem rejeita payload excessivo sem registrar corpo',async()=>{
 const p=await runCatalogProbe({selected:[{code:'33903007'}]},{fetchFn:async()=>new Response('x'.repeat(256*1024+1))});
 assert.equal(p.executed,4);assert.ok(p.results.every(r=>r.status==='response_too_large'));
});
