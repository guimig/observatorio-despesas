import {test} from 'node:test';
import assert from 'node:assert/strict';
import {documentNature,itemSubelement,candidateDetailedNature,mergeNatureNdFields} from '../assets/expense-nature.js';
import {auditExpenseNature} from '../src/audit-expense-nature.mjs';
const nature={economicCategory:'3 - Corrente',group:'3 - ODC',applicationMode:'90 - Direta',element:'39 - Serviços'};
const doc=(n,phase=1,fields={})=>({id:'158459000012026'+(phase===1?'NE':phase===2?'NS':'OB')+String(n).padStart(6,'0'),date:'2026-01-02',phase,nature,cents:100,itemsDetailVersion:2,...fields});
test('ND estrutural preserva zeros e distingue ausencia, multiplicidade e formato',()=>{
 const nd=documentNature(doc(1));assert.equal(nd.code,'339039');
 assert.equal(documentNature(doc(2,1,{nature:{...nature,element:'-4 - Múltiplo'}})).status,'multiple');
 assert.equal(documentNature(doc(3,1,{nature:{...nature,element:'abc'}})).status,'invalid');
 assert.equal(documentNature(doc(4,1,{nature:{group:'3'}})).status,'partial');
 assert.equal(documentNature(doc(5,1,{nature:{}})).status,'missing');
 assert.equal(candidateDetailedNature(nd,{sub:'01'}).code,'33903901');
 assert.equal(itemSubelement({sub:'00'}).status,'zero_unspecified');
 assert.equal(itemSubelement({sub:'1'}).status,'unsupported_format');
 assert.equal(itemSubelement({code:'16',purchaseItem:'16'}).status,'missing');
 assert.equal(candidateDetailedNature({status:'partial'},{sub:'16'}).status,'parent_nd_unavailable');
});
test('contagens por identidade e item sem replicar valores nem atribuir NDD a outras fases',()=>{
 const a=doc(1),b=doc(2,1,{nature:{group:'3'}}),c=doc(3,2),d=doc(4);
 const docs=[a,b,c,d];
 const index={docs:new Map(docs.map(d=>[d.id,d])),owners:new Map(docs.map(x=>[x.id,x===d?['a','b']:['a']])),
 byNe:new Map([[a.id,{items:[{seq:1,sub:'01',cents:40},{seq:2,sub:'16',cents:60,subdesc:'private_marker'}]}],
 [b.id,{items:[{seq:1,sub:'16',cents:50}]}]])};
 const r=auditExpenseNature({index,years:[2026]});const y=r.years[0];
 assert.equal(y.phases[1].documents,3);assert.equal(y.phases[1].nd.complete,1);
 assert.equal(y.phases[1].nd.ambiguous_identity,1);assert.equal(y.phases[2].nd.complete,1);
 assert.equal(y.ndd.commitments,3);assert.equal(y.ndd.items,3);
 assert.equal(y.ndd.nddByCommitment.all_items_multiple_candidates,1);
 assert.equal(y.ndd.candidate.parent_nd_unavailable,1);
 assert.equal(y.ndd.distinctCandidateCodes,2);
 assert.equal(y.ndd.catalogValueEvidence.item_sum_matches_document,1);
 assert.equal(y.ndd.catalogValueEvidence.item_sum_differs,1);
 assert.equal(r.monetaryAggregationAuthorized,false);
 assert.ok(!JSON.stringify(r).includes(a.id));assert.ok(!JSON.stringify(r).includes('private_marker'));
});
test('catalogo legado e sequencias repetidas nao geram candidatos',()=>{
 const a=doc(1,1,{itemsDetailVersion:1}),b=doc(2);
 const index={docs:new Map([[a.id,a],[b.id,b]]),owners:new Map([[a.id,['a']],[b.id,['a']]]),
 byNe:new Map([[a.id,{items:[{seq:1,sub:'01'}]}],[b.id,{items:[{seq:1,sub:'01'},{seq:1,sub:'02'}]}]])};
 const r=auditExpenseNature({index,dictionaries:[{source:'SIOP',uo:'26422',year:2026,rows:[{kind:'element',code:'39'}]}]});
 assert.equal(r.years[0].ndd.items,0);assert.deepEqual(r.years[0].ndd.catalog,{legacy_catalog:1,ambiguous_sequence:1});
 assert.equal(r.years[0].siop.dimensions.element,1);assert.equal(r.institutionalJointNdValidated,false);
});

test('bloco ND não combina observações parciais nem altera conflito em revisão',()=>{
 const date='2026-01-02',old={economicCategory:'3',group:'3'},fresh={applicationMode:'90',element:'39'};
 const merged=mergeNatureNdFields(old,fresh,{...old,...fresh},{date});
 assert.equal(documentNature({date,nature:merged.nature}).status,'partial');
 const complete={...old,...fresh};
 assert.equal(mergeNatureNdFields(old,complete,complete,{date,review:true}).status,'complete_recovered');
 const conflict={...complete,group:'4'};
 assert.equal(mergeNatureNdFields(complete,conflict,conflict,{date,review:true}).nature.group,'3');
 assert.equal(mergeNatureNdFields(complete,{group:'4'},{...complete,group:'4'},{date}).nature.element,undefined);
 assert.deepEqual(mergeNatureNdFields(complete,{},complete,{date}).nature,complete);
});
