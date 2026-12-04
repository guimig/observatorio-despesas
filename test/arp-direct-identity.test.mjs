import {test} from 'node:test';
import assert from 'node:assert/strict';
import {scanComprasArp,scanComprasArpById,arpFailureCategory} from '../src/arp-details.mjs';
const p='10635424000186-1-000001/2026';
const ata={id:p+':ata:1',procurementId:p,sequence:1,starts:'2026-04-02'};
const notice={pncpId:p,unitCode:'158125',number:'90001'};
const header={numeroControlePncpAta:p+'-000001',numeroControlePncpCompra:p,codigoUnidadeGerenciadora:'158125',
 dataVigenciaInicial:ata.starts,numeroAtaRegistroPreco:'00078/2026',quantidadeItens:1};
const item={...header,numeroItem:1,niFornecedor:'11111111000111',quantidadeHomologadaVencedor:10,valorUnitario:2};
const env=rows=>({resultado:rows,totalRegistros:rows.length,totalPaginas:rows.length?1:0,paginasRestantes:0});
test('R44: rejeita linhas contraditorias do mesmo controle que o filtro ordinario poderia omitir',async()=>{
 for(const patch of [{numeroControlePncpCompra:p.replace('000001','000002')},
  {codigoUnidadeGerenciadora:'158459'},{dataVigenciaInicial:'2026-04-03'},{numeroAtaRegistroPreco:'00079/2026'}]){
  let calls=0;
  const rows=[item,{...item,...patch,numeroItem:2}];
  const fetcher=async url=>{calls++;return env([...(url.includes('Item_Id')||url.includes('2_consultarARPItem')?rows:[header])]);};
  await assert.rejects(scanComprasArpById(ata,notice,{fetcher}),e=>arpFailureCategory(e)==='direct_identity_conflict');
  assert.equal(calls,2);
  const ordinary=await scanComprasArp(ata,notice,{fetcher});
  assert.equal(ordinary.ok,true);assert.equal(ordinary.data.items.length,1);
 }
});
test('R44: cabecalho direto contraditorio interrompe antes dos itens',async()=>{
 for(const patch of [{numeroControlePncpCompra:p.replace('000001','000002')},{codigoUnidadeGerenciadora:'158459'},
  {dataVigenciaInicial:'2026-04-03'}]){
  let calls=0;
  await assert.rejects(scanComprasArpById(ata,notice,{fetcher:async()=>{
   calls++;return env([header,{...header,...patch}]);
  }}),e=>arpFailureCategory(e)==='direct_identity_conflict');
  assert.equal(calls,1);
 }
});
test('R44: rota direta preserva aceitação integral e tratamento de lista vazia',async()=>{
 let calls=0;
 const positive=await scanComprasArpById(ata,notice,{fetcher:async url=>{calls++;return env([url.includes('Item_Id')?item:header]);}});
 assert.equal(positive.ok,true);assert.equal(calls,2);assert.equal(positive.data.items.length,1);
 calls=0;
 const empty=await scanComprasArpById(ata,notice,{fetcher:async()=>{calls++;return env([]);}});
 assert.equal(empty.reason,'unmatched_header');assert.equal(calls,1);
 calls=0;
 const emptyItems=await scanComprasArpById(ata,notice,{fetcher:async url=>{calls++;return env(url.includes('Item_Id')?[]:[header]);}});
 assert.equal(emptyItems.reason,'unmatched_items');assert.equal(calls,2);
});
