import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planArpDocumentReview} from '../src/plan-arp-document-review.mjs';
const make=(n,year=2026)=>{
 const p='10635424000186-1-'+String(n).padStart(6,'0')+'/'+year;
 return {ata:{id:p+':ata:1',procurementId:p,sequence:1},contract:{ataControl:p+'-000001'}};
};
const [a,b,c,d,e,f,g,h]=[make(1),make(2),make(3),make(4),make(5),make(6),make(7,2023),make(8,2025)];
const detail=(s,extra)=>({ataId:s.ata.id,...extra});
const input={atas:[a,b,c,d,e,f,g,h].map(s=>s.ata),contracts:[a,b,c,d,e,g,h].map(s=>s.contract),
 details:[detail(a,{files:[{seq:1,type:11},{seq:2,type:11}]}),detail(b,{files:[]}),
 detail(c,{files:[{seq:1,type:99}]}),detail(d,{compras:{},files:[{seq:1,type:11}]}),
 detail(f,{files:[{seq:1,type:11}]}),detail(g,{files:[{seq:1,type:11}]}),
 detail(h,{files:[{seq:3,type:11,published:'2025-07-01'}]})],
 procedures:[{pncpId:h.ata.procurementId,items:[{results:[{supplierCnpj:'11111111000111'}]}]},
 {pncpId:a.ata.procurementId,items:[{results:[]},{}]}]};
test('R48: coorte conserva pendentes e distingue ausencia de consulta, vazio e documento da ata',()=>{
 const r=planArpDocumentReview(input);
 assert.equal(r.priorityAtas,6);
 assert.deepEqual(r.summary,{pending:5,fileNotCollected:1,fileEmpty:1,onlyOtherTypes:1,
  withAtaDocument:2,ataDocumentRefs:3,withTenderResults:1,allTenderResultsChecked:1});
 assert.equal(r.byYear['2025'].pending,1);assert.equal(r.byYear['2026'].pending,4);
 assert.equal(r.plannedAtas,2);assert.equal(r.plannedDocuments,3);
 assert.equal(r.networkRequests,0);assert.equal(r.canonicalWriteAuthorized,false);
 assert.ok(!JSON.stringify(r).includes('10635424000186'));
});
test('R48: links oficiais opt-in, somente tipo 11 da ata referenciada e sem dados de fornecedor',()=>{
 const r=planArpDocumentReview(input,{includeLinks:true,limit:1});
 assert.equal(r.plannedAtas,1);
 assert.deepEqual(r.review,[{year:'2025',tenderResultsObserved:true,tenderResultsChecked:true,
  documents:[{url:'https://pncp.gov.br/api/pncp/v1/orgaos/10635424000186/compras/2025/8/atas/1/arquivos/3',
   published:'2025-07-01',type:11}]}]);
 assert.ok(!JSON.stringify(r).includes('11111111000111'));
 assert.equal(planArpDocumentReview({...input,contracts:[]},{includeLinks:true}).review.length,0);
});
test('R48: bloqueia limites, sequenciais invalidos e duplicatas de referencia',()=>{
 assert.throws(()=>planArpDocumentReview(input,{limit:21}));
 for(const files of [[{seq:0,type:11}],[{seq:1,type:11},{seq:1,type:11}]]){
  assert.throws(()=>planArpDocumentReview({...input,details:[detail(a,{files})]}),/Referencia documental/);
 }
});
