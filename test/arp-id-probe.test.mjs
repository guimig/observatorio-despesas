import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planArpIdProbe,runArpIdProbe} from '../src/probe-arp-by-id.mjs';
const make=(n,year,known=false)=>{
 const p='10635424000186-1-'+String(n).padStart(6,'0')+'/'+year;
 const ata={id:p+':ata:1',procurementId:p,sequence:1,starts:year+'-04-02'};
 const notice={pncpId:p,unitCode:'158125',number:'90001'};
 const contract={ataControl:p+'-000001'};
 const header={numeroControlePncpAta:contract.ataControl,numeroControlePncpCompra:p,codigoUnidadeGerenciadora:'158125',dataVigenciaInicial:ata.starts,numeroAtaRegistroPreco:'00078/'+year,quantidadeItens:1};
 const row={...header,numeroItem:1,niFornecedor:'11111111000111',quantidadeHomologadaVencedor:4321};
 const detail=known?{ataId:ata.id,compras:{control:contract.ataControl,manager:'158125',number:header.numeroAtaRegistroPreco,items:[{number:1,supplierCnpj:row.niFornecedor,homologatedSupplier:'4321'}]}}:null;
 return {ata,notice,contract,header,row,detail};
};
const samples=[make(1,2026),make(2,2025,true),make(3,2024)];
const input={atas:samples.map(s=>s.ata),notices:samples.map(s=>s.notice),contracts:samples.map(s=>s.contract),details:samples.map(s=>s.detail).filter(Boolean)};
const env=rows=>({resultado:rows,totalRegistros:rows.length,totalPaginas:rows.length?1:0,paginasRestantes:0});
const responseFor=url=>{
 const s=samples.find(s=>s.contract.ataControl===url.searchParams.get('numeroControlePncpAta'));
 return new Response(JSON.stringify(env([url.pathname.includes('Item_Id')?s.row:s.header])));
};
test('R41: amostra referencia pendente e controle positivo sem chamada no dry-run',async()=>{
 const p=planArpIdProbe(input);
 assert.deepEqual(p.map(x=>x.kind),['pending','known_control']);
 const r=await runArpIdProbe(input,{dryRun:true,fetchFn:async()=>{throw Error('unexpected')}});
 assert.equal(r.maxCalls,4);assert.ok(!JSON.stringify(r).includes('106354'));
 assert.equal(planArpIdProbe({...input,contracts:[]}).length,0);
});
test('R41: rotas diretas reutilizam validacao canonica e confrontam controle sem expor registros',async()=>{
 let calls=0;
 const r=await runArpIdProbe(input,{fetchFn:async(url,opts)=>{
  calls++;assert.equal(url.origin,'https://dadosabertos.compras.gov.br');assert.equal(opts.redirect,'error');
  assert.ok(/\/(1\.1_consultarARP_Id|2\.1_consultarARPItem_Id)$/.test(url.pathname));
  assert.deepEqual([...url.searchParams.keys()],['numeroControlePncpAta']);
  return responseFor(url);
 }});
 assert.equal(calls,4);assert.equal(r.results[0].compatible,true);assert.equal(r.results[1].missingPriorItems,0);
 assert.equal(r.results[1].sameNumberAndManager,true);assert.equal(r.canonicalWriteAuthorized,false);
 const raw=JSON.stringify(r);for(const x of ['10635424000186','11111111000111','4321','00078/2025'])assert.ok(!raw.includes(x));
});
test('R41: rejeita identidade divergente, pagina incompleta e restricao de acesso',async()=>{
 const mismatch=await runArpIdProbe(input,{fetchFn:async()=>new Response(JSON.stringify(env([{...samples[0].header,numeroControlePncpAta:'other'}])))});
 assert.ok(mismatch.results.every(r=>r.compatible===false&&r.reason==='identity_conflict'));
 const partial=await runArpIdProbe(input,{fetchFn:async url=>{const s=samples.find(s=>s.contract.ataControl===url.searchParams.get('numeroControlePncpAta'));return new Response(JSON.stringify({...env([s.header]),totalPaginas:2,totalRegistros:2,paginasRestantes:1}));}});
 assert.ok(partial.results.every(r=>!r.compatible));assert.equal(partial.calls,2);
 const restricted=await runArpIdProbe(input,{fetchFn:async()=>new Response('',{status:429})});
 assert.equal(restricted.calls,1);assert.equal(restricted.stopReason,'http_429');
 const oversized=await runArpIdProbe(input,{fetchFn:async()=>new Response('x'.repeat(257*1024))});
 assert.ok(oversized.results.every(r=>r.stages[0].status==='response_too_large'));
});
