import {test} from 'node:test';
import assert from 'node:assert/strict';
import {officialAtaId} from '../src/arp-details.mjs';
import {planUnitFormatProbe,summarizeUnitFormatPage,runUnitFormatProbe} from '../src/probe-arp-unit-format.mjs';
const make=(n,year,number='00078/'+year)=>{
 const p='10635424000186-1-'+String(n).padStart(6,'0')+'/'+year;
 const ata={id:p+':ata:1',procurementId:p,sequence:1};
 return {ata,contract:{ataControl:p+'-000001'},detail:{ataId:ata.id,compras:{
  control:p+'-000001',number,manager:'158125',items:[{number:1,excluded:true},{number:2,supplierCnpj:'11111111000111'}]
 }}};
};
const sample=[make(1,2026),make(2,2025),make(3,2024),make(4,2026,'00079/2026')];
const input={atas:sample.map(x=>x.ata),contracts:sample.map(x=>x.contract),details:sample.map(x=>x.detail)};
const envelope=rows=>({resultado:rows,totalRegistros:rows.length,totalPaginas:rows.length?1:0,paginasRestantes:0,empty:rows.length===0});
test('R40: amostra limitada a dois exercicios, identidade canonica e variantes sem retirar ano',()=>{
 const plan=planUnitFormatProbe(input);
 assert.equal(plan.length,6);
 assert.deepEqual([...new Set(plan.map(q=>q.year))],['2026','2025']);
 assert.deepEqual(plan.slice(0,3).map(q=>q.queryNumber),['00078/2026','000782026','78/2026']);
 assert.ok(plan.every(q=>q.item===2&&q.queryNumber.endsWith(q.year)));
 assert.equal(new Set(plan.map(q=>q.sample+':'+q.queryNumber)).size,6);
 const duplicate=make(5,2026);
 const changed={atas:[...input.atas,duplicate.ata],contracts:[...input.contracts,duplicate.contract],details:[...input.details,duplicate.detail]};
 assert.ok(planUnitFormatProbe(changed).every(q=>q.canonicalNumber!=='00078/2026'));
 assert.equal(planUnitFormatProbe({...input,contracts:[]}).length,0);
});
test('R40: resposta positiva, parcial ou divergente permanece diagnostica e sem valores de origem',()=>{
 const q=planUnitFormatProbe(input)[1];
 const row={numeroAta:q.canonicalNumber,unidadeGerenciadora:q.manager,numeroItem:'2',
  codigoUnidade:'158459',numeroControlePncpAta:q.control,quantidadeRegistrada:321,excluida:false,
  fornecedor:'11111111000111',nomeUnidade:'fixture-name-never-output',extra:'fixture-secret-never-output'};
 const r=summarizeUnitFormatPage(envelope([row]),q);
 assert.equal(r.status,'complete_nonempty');assert.equal(r.counts.explicitCanonicalIdentity,1);
 assert.equal(r.counts.exactQueryNumber,0);assert.equal(r.counts.exactControl,1);
 assert.equal(r.counts.campusUnit,1);assert.equal(r.counts.supplierIdMatch,1);
 assert.equal(r.canonicalWriteAuthorized,false);
 const s=JSON.stringify(r);
 for(const v of ['fixture-','11111111000111',q.control,q.canonicalNumber,'321'])assert.ok(!s.includes(v));
 assert.equal(summarizeUnitFormatPage({...envelope([row]),totalRegistros:21,totalPaginas:2,paginasRestantes:1},q).status,'partial_first_page');
 assert.equal(summarizeUnitFormatPage({...envelope([]),empty:false},q).status,'inconsistent_page');
 assert.equal(summarizeUnitFormatPage(envelope([]),q).status,'complete_empty');
 const other=summarizeUnitFormatPage(envelope([{...row,numeroAta:'00078/2024',excluida:true}]),q);
 assert.equal(other.counts.explicitCanonicalIdentity,0);assert.equal(other.counts.excludedTrue,1);
 assert.equal(summarizeUnitFormatPage({data:[]},q).status,'unexpected_schema');
});
test('R40: sem chamadas no dry-run; limita a seis GETs, interrompe restricao e nao imprime payload',async()=>{
 let calls=0;
 const dry=await runUnitFormatProbe(input,{dryRun:true,fetchFn:async()=>{throw Error('unexpected request')}});
 assert.equal(dry.planned,6);assert.ok(!JSON.stringify(dry).includes('00078'));
 const r=await runUnitFormatProbe(input,{fetchFn:async(url,opts)=>{
  calls++;assert.equal(url.origin,'https://dadosabertos.compras.gov.br');
  assert.equal(url.searchParams.get('tamanhoPagina'),'20');assert.equal(opts.redirect,'error');
  assert.ok(!Object.hasOwn(opts.headers,'Authorization'));
  return calls===1?new Response(JSON.stringify(envelope([]))):new Response('fixture-raw-never-output',{status:429});
 }});
 assert.equal(r.executed,2);assert.equal(r.deferred,4);assert.equal(r.results[1].status,'http_429');
 assert.ok(!JSON.stringify(r).includes('fixture-'));
 calls=0;
 const bounded=await runUnitFormatProbe(input,{fetchFn:async()=>{calls++;return new Response('x'.repeat(257*1024));}});
 assert.equal(calls,6);assert.ok(bounded.results.every(x=>x.status==='response_too_large'));
 calls=0;
 const failed=await runUnitFormatProbe(input,{fetchFn:async()=>{calls++;throw Error('fixture-raw-never-output')}});
 assert.equal(calls,2);assert.equal(failed.deferred,4);
});
