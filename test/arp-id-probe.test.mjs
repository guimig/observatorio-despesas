import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planArpIdProbe,runArpIdProbe,summarizeArpFieldDifferences} from '../src/probe-arp-by-id.mjs';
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

import {scanComprasArpById,planArpDirectIds,arpDirectAttemptKey,arpFailureCategory,applyArpDetail} from '../src/arp-details.mjs';
test('R42: rota direta usa duas chamadas e os mesmos criterios canonicos sem fallback',async()=>{
 const s=samples[0],calls=[];
 const r=await scanComprasArpById(s.ata,s.notice,{fetcher:async raw=>{
  const url=new URL(raw);calls.push(url.pathname);
  assert.equal(url.origin,'https://dadosabertos.compras.gov.br');
  assert.equal(url.searchParams.get('numeroControlePncpAta'),s.contract.ataControl);
  assert.deepEqual([...url.searchParams.keys()],['numeroControlePncpAta']);
  return env([url.pathname.includes('Item_Id')?s.row:s.header]);
 }});
 assert.deepEqual(calls,['/modulo-arp/1.1_consultarARP_Id','/modulo-arp/2.1_consultarARPItem_Id']);
 assert.equal(r.ok,true);assert.equal(r.data.items.length,1);
 const d=applyArpDetail(null,s.ata,'compras',r.data);
 assert.equal(d.compras.items[0].supplierCnpj,s.row.niFornecedor);
});
test('R42: rejeita fornecedor ausente, controle divergente e paginacao incompleta sem novas consultas',async()=>{
 const s=samples[0];let calls=0;
 await assert.rejects(scanComprasArpById(s.ata,s.notice,{fetcher:async url=>{
  calls++;return env([url.includes('Item_Id')?{...s.row,niFornecedor:null}:s.header]);
 }}),e=>arpFailureCategory(e)==='item_supplier_missing');
 assert.equal(calls,2);
 calls=0;
 await assert.rejects(scanComprasArpById(s.ata,s.notice,{fetcher:async()=>{
  calls++;return env([s.header,{...s.header,numeroControlePncpAta:'other'}]);
 }}),e=>arpFailureCategory(e)==='direct_identity_conflict');
 assert.equal(calls,1);
 calls=0;
 await assert.rejects(scanComprasArpById(s.ata,s.notice,{fetcher:async()=>{
  calls++;return {...env([s.header]),totalRegistros:2,totalPaginas:2,paginasRestantes:1};
 }}),e=>arpFailureCategory(e)==='page_limit');
 assert.equal(calls,1);
 calls=0;
 await assert.rejects(scanComprasArpById(s.ata,s.notice,{fetcher:async()=>{
  calls++;throw Object.assign(Error('restricted'),{status:429});
 }}),e=>e.status===429);
 assert.equal(calls,1);
});
test('R42: substitui ate duas vagas ordinarias apenas em atas prioritarias pendentes',()=>{
 const rows=Array.from({length:10},(_,i)=>make(i+10,2026));
 const plan=rows.map(s=>s.ata),priorityIds=new Set(plan.slice(0,6).map(a=>a.id));
 const now=new Date('2026-12-03T12:00:00Z');
 const details=[{ataId:plan[0].id,compras:{}}];
 const state={[arpDirectAttemptKey(plan[1])]:'2026-12-02'};
 const direct=planArpDirectIds(plan,details,{priorityIds,state,now});
 assert.deepEqual([...direct],[plan[2].id,plan[3].id]);
 assert.equal(plan.length,10);assert.equal(plan.filter(a=>!direct.has(a.id)).length,8);
 assert.equal(planArpDirectIds(plan.slice(0,2),[],{priorityIds,now}).size,0);
 assert.deepEqual([...planArpDirectIds(plan.slice(0,3),[],{priorityIds,now})],[plan[0].id]);
 assert.deepEqual([...planArpDirectIds(plan,details,{priorityIds,state,now:new Date('2027-01-02T00:00:00Z')})],[plan[1].id,plan[2].id]);
 assert.equal(planArpDirectIds(plan,[],{now}).size,0);
});

import {auditArpSupplierEvidence} from '../src/arp-supplier-audit.mjs';
test('R43: classifica identidade ausente ou formatada e distingue evidencia licitatoria sem imputar fornecedor',()=>{
 const s=samples[0],header={...s.header,quantidadeItens:6};
 const row=(numeroItem,niFornecedor,extra={})=>({...s.row,numeroItem,niFornecedor,valorUnitario:'12.30',...extra});
 const result=(supplierCnpj,extra={})=>({status:1,supplierType:'PJ',supplierCnpj,quantity:'4321',unitPrice:'12.3',...extra});
 const items=[
  {pncpId:s.ata.procurementId,number:1,results:[result('11111111000111'),result('11111111000111'),result('22222222000122',{status:2})]},
  {pncpId:s.ata.procurementId,number:2,results:[result('11111111000111'),result('22222222000122')]},
  {pncpId:s.ata.procurementId,number:3,results:[result('11111111000111',{cancelledAt:'2026-05-01'})]},
  {pncpId:s.ata.procurementId,number:4,results:[]},
  {pncpId:s.ata.procurementId,number:5}
 ];
 const rows=[row(1,null),row(2,'  '),row(3,'11.111.111/0001-11',{itemExcluido:true}),row(4,undefined),row(5,'123.456.789-01'),row(6,'***.456.789-**')];
 const r=auditArpSupplierEvidence({ata:s.ata,notice:s.notice,headers:[header],rows,procedure:{pncpId:s.ata.procurementId,items}});
 assert.equal(r.status,'diagnostic_only');assert.equal(r.counts.unrecognizedSupplierRows,5);
 assert.equal(r.counts.unrecognizedExcludedRows,1);assert.equal(r.counts.supplierFormats.cnpj_formatted,1);
 assert.equal(r.counts.supplierFormats.cpf_formatted,1);assert.equal(r.counts.supplierFormats.cpf_masked,1);
 assert.equal(r.counts.uniqueMatchingStatus1CorporateResult,1);assert.equal(r.counts.multipleMatchingStatus1CorporateResults,1);
 assert.equal(r.counts.noMatchingStatus1CorporateResult,1);assert.equal(r.counts.tenderResultsEmpty,1);assert.equal(r.counts.tenderResultsPending,1);
 assert.equal(r.canonicalWriteAuthorized,false);
 for(const secret of ['11111111000111','22222222000122','123.456.789-01','***.456.789-**',s.contract.ataControl,'4321','12.30'])assert.ok(!JSON.stringify(r).includes(secret));
});
test('R43: somente identidade completa permite diagnostico; falta de catalogo nao e ausencia de fornecedor',()=>{
 const s=samples[0],args={ata:s.ata,notice:s.notice,headers:[s.header],rows:[{...s.row,niFornecedor:null}]};
 const r=auditArpSupplierEvidence(args);
 assert.equal(r.tenderCatalogObserved,false);assert.equal(r.counts.tenderItemMissing,1);
 assert.equal(r.counts.uniqueMatchingStatus1CorporateResult,0);
 assert.equal(auditArpSupplierEvidence({...args,rows:[{...args.rows[0],codigoUnidadeGerenciadora:'158459'}]}).status,'item_identity_unavailable');
 assert.equal(auditArpSupplierEvidence({...args,headers:[{...s.header,quantidadeItens:2}]}).status,'item_count_conflict');
 assert.equal(auditArpSupplierEvidence({...args,headers:[s.header,s.header]}).status,'header_identity_unavailable');
 const procedure={pncpId:s.ata.procurementId,items:[{pncpId:s.ata.procurementId,number:1,results:[{status:1,supplierType:'PJ',supplierCnpj:'11111111000111',quantity:'4321',unitPrice:'12'}]}]};
 assert.equal(auditArpSupplierEvidence({...args,procedure}).counts.missingComparableQuantityOrPrice,1);
});
test('R43: modo de sondagem reusa quatro GETs e prioriza segundo pendente com resultado existente',async()=>{
 const third=samples[2],p={pncpId:third.ata.procurementId,items:[{pncpId:third.ata.procurementId,number:1,
  results:[{status:1,supplierType:'PJ',supplierCnpj:'11111111000111',quantity:'4321',unitPrice:'12'}]}]};
 const data={...input,procedures:[p]};
 const dry=await runArpIdProbe(data,{supplierDiagnostics:true,dryRun:true,fetchFn:async()=>{throw Error('unexpected')}});
 assert.equal(dry.maxCalls,4);assert.deepEqual(dry.samples.map(x=>x.kind),['pending','pending_with_tender_results']);
 let calls=0;
 const r=await runArpIdProbe(data,{supplierDiagnostics:true,fetchFn:async url=>{
  calls++;const s=samples.find(s=>s.contract.ataControl===url.searchParams.get('numeroControlePncpAta'));
  return new Response(JSON.stringify(env([url.pathname.includes('Item_Id')?{...s.row,niFornecedor:null,valorUnitario:'12'}:s.header])));
 }});
 assert.equal(calls,4);assert.equal(r.results[0].reason,'item_supplier_missing');
 assert.equal(r.results[0].supplierAudit.counts.tenderItemMissing,1);
 assert.equal(r.results[1].supplierAudit.counts.uniqueMatchingStatus1CorporateResult,1);
 assert.ok(r.results.every(x=>!x.compatible&&x.supplierAudit.canonicalWriteAuthorized===false));
 assert.ok(!JSON.stringify(r).includes('11111111000111'));
});

test('R46: sondagem focal utiliza somente a segunda amostra R43 e relata duplicidade sem valores',async()=>{
 const s=samples[2],procedure={pncpId:s.ata.procurementId,items:[{pncpId:s.ata.procurementId,number:1,results:[{status:1}]}]};
 const data={...input,procedures:[procedure]};
 const plan=planArpIdProbe(data,{conflictDiagnostics:true});
 assert.equal(plan.length,1);
 assert.equal(plan[0].ata.id,s.ata.id);
 const dry=await runArpIdProbe(data,{conflictDiagnostics:true,dryRun:true,fetchFn:async()=>{throw Error('unexpected')}});
 assert.equal(dry.maxCalls,2);
 let calls=0;
 const r=await runArpIdProbe(data,{conflictDiagnostics:true,fetchFn:async url=>{
  calls++;assert.equal(url.searchParams.get('numeroControlePncpAta'),s.contract.ataControl);
  return new Response(JSON.stringify(env(url.pathname.includes('Item_Id')?[s.row,{...s.row}]:[s.header])));
 }});
 assert.equal(calls,2);
 assert.equal(r.results[0].reason,'duplicate_item');
 assert.equal(r.results[0].itemConflict.identicalRawGroups,1);
 assert.equal(r.results[0].itemConflict.headerMatchesDistinctItems,1);
 assert.equal(r.canonicalWriteAuthorized,false);
 assert.ok(!JSON.stringify(r).includes(s.row.niFornecedor));
 assert.equal((await runArpIdProbe(input,{conflictDiagnostics:true,fetchFn:async()=>{throw Error('unexpected')}})).calls,0);
});
test('R46: a sondagem aplica exatamente as protecoes contextuais da rota produtiva',async()=>{
 const r=await runArpIdProbe(input,{fetchFn:async url=>{
  const s=samples.find(s=>s.contract.ataControl===url.searchParams.get('numeroControlePncpAta'));
  return new Response(JSON.stringify(env(url.pathname.includes('Item_Id')?[s.row,{...s.row,numeroAtaRegistroPreco:'00079/2026'}]:[s.header])));
 }});
 assert.equal(r.calls,4);
 assert.ok(r.results.every(x=>x.reason==='direct_identity_conflict'&&!x.compatible&&!x.itemConflict));
});

test('R47: contadores fechados distinguem variacao de valor, tipo, ausencia e campo desconhecido sem expor conteudo',()=>{
 const s=samples[0],raw={...s.row,valorUnitario:12,descricaoItem:'texto confidencial',classificacaoFornecedor:'1'};
 const other={...raw,valorUnitario:'12.0',descricaoItem:'outro texto confidencial',dataHoraAtualizacao:'2026-04-01T00:00:00',
  'campo_00012345678':'11111111000111'};
 const rows=[raw,other,{...raw,numeroItem:2},{...raw,numeroItem:2}];
 const r=summarizeArpFieldDifferences(rows);
 assert.equal(r.status,'observed');assert.equal(r.duplicateGroups,2);
 assert.equal(r.groupsWithDifferences,1);assert.equal(r.groupsWithUnknownDifferences,1);
 assert.equal(r.unknownDifferingFields,1);
 assert.deepEqual(r.documentedFields,{
  valorUnitario:{groups:1,missingGroups:0,typeGroups:1},
  descricaoItem:{groups:1,missingGroups:0,typeGroups:0},
  dataHoraAtualizacao:{groups:1,missingGroups:1,typeGroups:0}
 });
 for(const secret of ['00012345678','11111111000111','texto confidencial','2026-04-01T00:00:00',s.contract.ataControl])
  assert.ok(!JSON.stringify(r).includes(secret));
 assert.equal(summarizeArpFieldDifferences([raw]).duplicateGroups,0);
});

test('R47: sondagem conserva rejeicao de quatro linhas para dois itens e relata apenas diferencas documentadas',async()=>{
 const s=samples[2],procedure={pncpId:s.ata.procurementId,items:[{number:1,results:[{status:1}]},{number:2,results:[{status:1}]}]};
 let calls=0;
 const r=await runArpIdProbe({...input,procedures:[procedure]},{conflictDiagnostics:true,fetchFn:async url=>{
  calls++;const header={...s.header,quantidadeItens:4};
  const row={...s.row,classificacaoFornecedor:'1',dataHoraAtualizacao:'2026-01-01T00:00:00'};
  return new Response(JSON.stringify(env(url.pathname.includes('Item_Id')?
   [row,{...row,classificacaoFornecedor:'2'},{...row,numeroItem:2},{...row,numeroItem:2,dataHoraAtualizacao:'2026-01-02T00:00:00'}]:[header])));
 }});
 assert.equal(calls,2);assert.equal(r.results[0].compatible,false);
 assert.equal(r.results[0].reason,'duplicate_item');
 assert.equal(r.results[0].itemConflict.headerMatchesRows,1);
 assert.equal(r.results[0].itemConflict.identicalProjectionRawDifferentGroups,2);
 assert.deepEqual(r.results[0].fieldDifferences.documentedFields,{
  classificacaoFornecedor:{groups:1,missingGroups:0,typeGroups:0},
  dataHoraAtualizacao:{groups:1,missingGroups:0,typeGroups:0}
 });
 assert.equal(r.canonicalWriteAuthorized,false);
 assert.ok(!JSON.stringify(r).includes('2026-01-01T00:00:00'));
});

test('R47: nenhum diagnostico de campos antes da validacao de identidade e completude',async()=>{
 const s=samples[2],procedure={pncpId:s.ata.procurementId,items:[{number:1,results:[{status:1}]}]};
 for(const failure of ['identity','pagination']){
  const r=await runArpIdProbe({...input,procedures:[procedure]},{conflictDiagnostics:true,fetchFn:async url=>{
   const item=url.pathname.includes('Item_Id');
   if(!item)return new Response(JSON.stringify(env([s.header])));
   const body=env([s.row,{...s.row,...(failure==='identity'?{numeroAtaRegistroPreco:'00079/2024'}:{dataHoraAtualizacao:'2026-01-02'})}]);
   if(failure==='pagination')body.totalRegistros=3;
   return new Response(JSON.stringify(body));
  }});
  assert.equal(r.calls,2);assert.equal(r.results[0].compatible,false);
  assert.ok(!r.results[0].fieldDifferences);
  assert.ok(!r.results[0].itemConflict);
 }
});
