import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeArpItem,summarizeArpItemConflicts,scanComprasArp,scanComprasArpById,arpFailureCategory} from '../src/arp-details.mjs';
const p='10635424000186-1-000001/2026',ata={id:p+':ata:1',procurementId:p,sequence:1,starts:'2026-04-02'};
const notice={pncpId:p,unitCode:'158125',number:'90001'};
const header={numeroControlePncpAta:p+'-000001',numeroControlePncpCompra:p,codigoUnidadeGerenciadora:'158125',
 dataVigenciaInicial:ata.starts,numeroAtaRegistroPreco:'00078/2026',quantidadeItens:4};
const row=(number,niFornecedor,extra={})=>({...header,numeroItem:number,niFornecedor,quantidadeHomologadaVencedor:4321,
 valorUnitario:12.3,nomeRazaoSocialFornecedor:'fixture-name-never-output',...extra});
const env=rows=>({resultado:rows,totalRegistros:rows.length,totalPaginas:rows.length?1:0,paginasRestantes:0});
test('R45: distingue copias brutas, projecoes iguais e divergencias materiais inclusive colisao de mascara',()=>{
 const a=row(1,'11111111000111'),b=row(2,'22222222000122'),c=row(3,'00012345678'),d=row(4,'33333333000133');
 const rows=[a,{...a},b,{...b,extra:'fixture-field-never-output'},c,{...c,niFornecedor:'99912345601'},d,{...d,valorUnitario:12.4}];
 const r=summarizeArpItemConflicts(rows,rows.map(normalizeArpItem),8);
 assert.deepEqual(r,{scans:1,rows:8,distinctItemNumbers:4,supplierItemKeys:4,duplicateGroups:4,duplicateRows:4,
  identicalRawGroups:1,identicalProjectionRawDifferentGroups:2,divergentProjectionGroups:1,rawSupplierVariantGroups:1,
  headerInvalid:0,headerMatchesDistinctItems:0,headerMatchesRows:1,headerMatchesSupplierItemKeys:0,headerMatchesNone:0});
 for(const secret of [p,'11111111000111','00012345678','99912345601','fixture-','4321','12.3'])assert.ok(!JSON.stringify(r).includes(secret));
});
test('R45: contagem pode corresponder a itens distintos, chaves fornecedor-item ou nenhuma, sem mudar regra',()=>{
 const rows=[row(1,'11111111000111'),row(1,'22222222000122'),row(2,'33333333000133')],items=rows.map(normalizeArpItem);
 const a=summarizeArpItemConflicts(rows,items,2),b=summarizeArpItemConflicts(rows,items,3),c=summarizeArpItemConflicts(rows,items,7);
 assert.equal(a.headerMatchesDistinctItems,1);assert.equal(a.headerMatchesRows,0);assert.equal(a.duplicateRows,0);
 assert.equal(b.headerMatchesRows,1);assert.equal(b.headerMatchesSupplierItemKeys,1);assert.equal(b.headerMatchesDistinctItems,0);
 assert.equal(c.headerMatchesNone,1);assert.equal(summarizeArpItemConflicts(rows,items,null).headerInvalid,1);
});
test('R45: as duas rotas continuam recusando duplicatas e contagem divergente sem chamadas extras',async()=>{
 const one=row(1,'11111111000111');
 for(const scan of [scanComprasArp,scanComprasArpById]){
  let calls=0;
  const fetcher=rows=>async url=>{calls++;return env(url.includes('Item')?rows:[header]);};
  await assert.rejects(scan(ata,notice,{fetcher:fetcher([one,{...one}])}),e=>{
   assert.equal(arpFailureCategory(e),'duplicate_item');assert.equal(e.arpItemConflict.identicalRawGroups,1);
   assert.ok(!JSON.stringify(e).includes('11111111000111'));return true;
  });
  assert.equal(calls,2);
  calls=0;
  const r=await scan(ata,notice,{fetcher:fetcher([one])});
  assert.equal(r.reason,'item_count_conflict');assert.equal(r.itemConflict.headerMatchesNone,1);
  assert.equal(calls,2);
 }
});
