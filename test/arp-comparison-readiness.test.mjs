import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validNumericCnpj,auditArpComparisonReadiness} from '../src/arp-comparison-readiness.mjs';
import {planArpDocumentReview} from '../src/plan-arp-document-review.mjs';
const vendor='11222333000181',other='11444777000161',ifc='10635424000186';
const make=(n,year=2026,seq=1)=>{const id=ifc+'-1-'+String(n).padStart(6,'0')+'/'+year;
 const ata={id:id+':ata:'+seq,procurementId:id,sequence:seq};
 return {ata,docs:[{seq:1,type:11}],contract:{source:'pncp',procurementId:id,ataControl:id+'-'+String(seq).padStart(6,'0'),supplierCnpj:vendor}};};
const result=(supplierCnpj=vendor,extra={})=>({status:1,supplierType:'PJ',supplierCnpj,...extra});
const procedure=(a,rows)=>({pncpId:a.ata.procurementId,items:rows.map((r,i)=>({pncpId:a.ata.procurementId,number:i+1,...(r===undefined?{}:{results:r})}))});
const report=(xs,ps,opts={},cs=xs.map(x=>x.contract))=>auditArpComparisonReadiness(xs,cs,ps,{pendingAtas:xs.length,...opts});
test('R53 CNPJ numerico exige digitos verificadores e nao interpreta identificadores alfanumericos',()=>{
 for(const x of [vendor,other,ifc])assert.equal(validNumericCnpj(x),true);
 for(const x of [null,11222333000181,'11222333000182','11111111111111','11.222.333/0001-81','12ABC34501DE35'])assert.equal(validNumericCnpj(x),false);
});
test('R53 conserva os estados de cobertura e separa consultas vazias, parciais e completas',()=>{
 const xs=Array.from({length:6},(_,i)=>make(i+30));
 const ps=[procedure(xs[1],[]),procedure(xs[2],[undefined]),procedure(xs[3],[[result()],undefined]),
  procedure(xs[4],[[],[result(other)]]),procedure(xs[5],[[result()]])];
 const r=report(xs,ps,{pendingAtas:7});
 assert.deepEqual(r.summary,{pendingAtas:7,withoutType11:1,withType11:6,catalogMissing:1,catalogEmpty:1,catalogNonempty:4,
  resultsNotChecked:1,resultsPartiallyChecked:1,resultsAllChecked:2,linkedCorporateIdentityUnavailable:0,withLinkedCorporateIdentity:4,
  withoutMatchingActiveCorporateResult:2,withMatchingActiveCorporateResult:2,partialWithMatch:1,allCheckedWithMatch:1,
  allCheckedExcludedFocal:0,allCheckedExcludedKnownUnreadable:0,allCheckedExcludedTextInconclusive:0,alternateReviewEligible:1});
 assert.equal(r.plannedAlternatives,1);assert.equal(r.networkRequests,0);
 assert.equal(r.canonicalWriteAuthorized,false);assert.equal(r.itemSupplierAttributionAuthorized,false);
 assert.ok(!JSON.stringify(r).includes(vendor));assert.ok(!JSON.stringify(r).includes(ifc));
});
test('R53 nao aceita coincidencia por compra vizinha, contrato sem fonte ou CNPJ institucional',()=>{
 const a=make(30),b=make(31),c=make(32),d=make(33),e=make(34),xs=[a,b,c,d,e];
 const contracts=[{...a.contract,source:'other'},{...b.contract,procurementId:a.ata.procurementId},
  {...c.contract,supplierCnpj:ifc}, {...d.contract,supplierCnpj:'11222333000182'},e.contract];
 const ps=xs.map(x=>procedure(x,[[result(vendor,{status:2}),result(vendor,{cancelledAt:'2026-01-01'}),result(vendor,{supplierType:'PF'})]]));
 const r=report(xs,ps,{},contracts);
 assert.equal(r.summary.linkedCorporateIdentityUnavailable,4);
 assert.equal(r.summary.withLinkedCorporateIdentity,1);
 assert.equal(r.summary.withMatchingActiveCorporateResult,0);
});
test('R53 fila alternativa exclui a amostra focal e o arquivo sem texto, ordena por simplicidade',()=>{
 const focal=make(11),blocked=make(19),large=make(70),small=make(232,2025),xs=[focal,blocked,large,small];
 const ps=xs.map(x=>procedure(x,x===large?[[result()],[result()]]:[[result()]]));
 const r=report(xs,ps,{includeLinks:true,limit:1});
 assert.equal(r.summary.allCheckedWithMatch,4);assert.equal(r.summary.allCheckedExcludedFocal,1);
 assert.equal(r.summary.allCheckedExcludedKnownUnreadable,1);assert.equal(r.summary.allCheckedExcludedTextInconclusive,1);assert.equal(r.summary.alternateReviewEligible,1);
 assert.equal(r.plannedAlternatives,1);
 assert.deepEqual(r.review,[{year:'2026',tenderItems:2,matchedTenderItems:2,linkedCorporateIdentifiers:1,
  documents:[{url:'https://pncp.gov.br/api/pncp/v1/orgaos/'+ifc+'/compras/2026/70/atas/1/arquivos/1',type:11}]}]);
 assert.ok(!JSON.stringify(r).includes(vendor));
 const extra={...blocked,docs:[{seq:1,type:11},{seq:2,type:11}]};
 const next=report([extra],[procedure(extra,[[result()]])],{includeLinks:true});
 assert.equal(next.review[0].documents.length,1);assert.match(next.review[0].documents[0].url,/\/arquivos\/2$/);
});
test('R53 bloqueia duplicatas e identidade divergente; integracao R48 e opt-in de links',()=>{
 const a=make(40),p=procedure(a,[[result()]]);
 assert.throws(()=>report([a,a],[p]),/Referencia/);
 assert.throws(()=>report([a],[p,p]),/duplicado/);
 assert.throws(()=>report([a],[{...p,items:[{...p.items[0],pncpId:'wrong'}]}]),/Identidade/);
 assert.throws(()=>report([a],[{...p,items:[{...p.items[0],results:null}]}]),/Resultados/);
 const input={atas:[a.ata],contracts:[a.contract],details:[{ataId:a.ata.id,files:a.docs}],procedures:[p]};
 assert.equal(planArpDocumentReview(input).comparisonReadiness,undefined);
 const dry=planArpDocumentReview(input,{comparison:true});
 assert.equal(dry.comparisonReadiness.summary.alternateReviewEligible,1);
 assert.equal(dry.comparisonReadiness.review,undefined);
 assert.equal(planArpDocumentReview(input,{includeComparisonLinks:true}).comparisonReadiness.review.length,1);
});

test('R56 exclui apenas o arquivo inconclusivo R55, sem eliminar outros arquivos da ata',()=>{
 const a=make(232,2025),p=procedure(a,[[result()]]);
 const r=report([a],[p],{includeLinks:true});
 assert.equal(r.summary.allCheckedExcludedTextInconclusive,1);assert.equal(r.plannedAlternatives,0);
 const extra={...a,docs:[{seq:1,type:11},{seq:2,type:11}]};
 const next=report([extra],[p],{includeLinks:true});
 assert.equal(next.summary.alternateReviewEligible,1);assert.equal(next.review[0].documents.length,1);
 assert.match(next.review[0].documents[0].url,/\/arquivos\/2$/);
});

test('R57 exclui o arquivo inconclusivo R56 sem excluir um novo arquivo da mesma ata',()=>{
 const a=make(70,2026,3),p=procedure(a,[[result()]]);
 const r=report([a],[p],{includeLinks:true});
 assert.equal(r.summary.allCheckedExcludedTextInconclusive,1);assert.equal(r.plannedAlternatives,0);
 const extra={...a,docs:[{seq:1,type:11},{seq:2,type:11}]};
 const next=report([extra],[p],{includeLinks:true});
 assert.equal(next.summary.alternateReviewEligible,1);
 assert.equal(next.review[0].documents.length,1);assert.match(next.review[0].documents[0].url,/\/atas\/3\/arquivos\/2$/);
});
test('R57 conta compras e itens uma vez mesmo com varias atas referenciadas',()=>{
 const a=make(41,2026,1),b=make(41,2026,2),c=make(42,2026,1),d=make(42,2026,2),e=make(43),f=make(44),g=make(45),h=make(46);
 const xs=[a,b,c,d,e,f,g,h];
 const ps=[procedure(a,[[result()],undefined,[]]),procedure(e,[]),procedure(f,[[result()]]),procedure(g,[undefined]),procedure(h,[[]])];
 const r=report(xs,ps,{pendingAtas:9});
 assert.equal(r.summary.withType11,8);assert.equal(r.summary.catalogMissing,2);
 assert.deepEqual(r.purchaseCoverage,{scope:'distinct_purchases_of_pending_atas_with_type11',
  distinctPurchases:6,catalogMissingPurchases:1,catalogEmptyPurchases:1,catalogNonemptyPurchases:4,
  resultsNotCheckedPurchases:1,resultsPartiallyCheckedPurchases:1,resultsAllCheckedPurchases:2,
  distinctTenderItems:6,resultsNotCheckedItems:2,resultsCheckedEmptyItems:2,resultsCheckedNonemptyItems:2});
 assert.ok(!JSON.stringify(r.purchaseCoverage).includes(a.ata.procurementId));
});
