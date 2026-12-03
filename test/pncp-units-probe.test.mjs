import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pncpUnitProbePlan,summarizeUnitRegistry,runPncpUnitProbe} from '../src/probe-pncp-units.mjs';
const campus='10635424000348',reitoria='10635424000186';
const row=(cnpj=campus,unit='158459',name='Instituto Federal Catarinense - Campus Araquari')=>({
 orgao:{cnpj,validado:true,hashChaveAcesso:'fixture-secret-never-output'},codigoUnidade:unit,nomeUnidade:name,
 municipio:{nome:'Araquari',uf:{siglaUF:'SC'}},rawMarker:'fixture-raw-never-output'
});
test('R35: identifica registro exato e alternativa descritiva sem autorizar atribuicao historica',()=>{
 const point=summarizeUnitRegistry(row(),{scope:'campus',kind:'point'});
 assert.equal(point.status,'exact_record_observed');assert.equal(point.counts.exactCodeAndDescription,1);
 assert.deepEqual(point.candidateCodes,['158459']);assert.equal(point.attributionAuthorized,false);
 const list=summarizeUnitRegistry({listaUnidades:[row(reitoria,'123456'),row(reitoria,'654321','Outro setor')]},{scope:'reitoria',kind:'list'});
 assert.equal(list.status,'list_observed');assert.equal(list.counts.exactKnownCode,0);
 assert.deepEqual(list.candidateCodes,['123456']);assert.equal(list.counts.descriptiveMatch,1);
 for(const r of [point,list]){const s=JSON.stringify(r);assert.ok(!s.includes('fixture-'));assert.ok(!s.includes(campus));assert.ok(!s.includes(reitoria));}
});
test('R35: nao aceita identidade errada, duplicada, envelope desconhecido ou codigo pessoal',()=>{
 assert.equal(summarizeUnitRegistry(row(reitoria),{scope:'campus',kind:'point'}).status,'inconsistent_direct_identity');
 assert.equal(summarizeUnitRegistry(row(campus,'123456'),{scope:'campus',kind:'point'}).status,'inconsistent_direct_identity');
 const duplicates=summarizeUnitRegistry([row(),row()],{scope:'campus',kind:'list'});
 assert.equal(duplicates.status,'inconsistent_list');assert.deepEqual(duplicates.candidateCodes,[]);
 assert.equal(summarizeUnitRegistry({data:[row()]},{scope:'campus',kind:'list'}).status,'unexpected_schema');
 assert.equal(summarizeUnitRegistry([],{scope:'campus',kind:'list'}).status,'empty_list_observed');
 const odd=summarizeUnitRegistry([row(campus,'12345678901')],{scope:'campus',kind:'list'});
 assert.equal(odd.counts.descriptiveMatch,1);assert.deepEqual(odd.candidateCodes,[]);
 assert.ok(!JSON.stringify(odd).includes('12345678901'));
});
test('R35: no maximo quatro GETs sem retry, interrompe em restricao, limita corpo e nao imprime resposta',async()=>{
 let calls=0;
 const dry=await runPncpUnitProbe({dryRun:true,fetchFn:async()=>{throw Error('unexpected request')}});
 assert.deepEqual(dry,pncpUnitProbePlan());assert.equal(dry.maxCalls,4);
 const r=await runPncpUnitProbe({fetchFn:async(url,options)=>{
  calls++;assert.ok(url.startsWith('https://pncp.gov.br/api/pncp/v1/orgaos/'));
  assert.equal(options.redirect,'error');assert.ok(!Object.hasOwn(options.headers,'Authorization'));
  return calls===1?new Response(JSON.stringify(row()),{status:200}):new Response('fixture-raw-never-output',{status:403});
 }});
 assert.equal(calls,2);assert.equal(r.executed,2);assert.equal(r.deferred,2);
 assert.equal(r.results[1].status,'http_403');assert.equal(r.historicalIdentityAuthorized,false);
 assert.ok(!JSON.stringify(r).includes('fixture-'));
 calls=0;
 const bounded=await runPncpUnitProbe({fetchFn:async()=>{calls++;return new Response('x'.repeat(257*1024),{status:200})}});
 assert.equal(calls,4);assert.ok(bounded.results.every(x=>x.status==='response_too_large'));
 calls=0;
 const failed=await runPncpUnitProbe({fetchFn:async()=>{calls++;throw Error('fixture-raw-never-output')}});
 assert.equal(calls,2);assert.equal(failed.executed,2);assert.ok(!JSON.stringify(failed).includes('fixture-'));
});
