import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compareChangedData} from '../src/check-data-regression.mjs';
const change=(path,oldData,newData)=>({path,status:'M',oldData,newData});
const monthly=(docs,relations=[])=>({documents:docs.map(id=>({id})),relations});
test('B5 compara identidades na uniao dos meses alterados, permite realocacao',()=>{
 const a=change('data/months/2024-01.json',monthly(['a','b']),monthly(['a']));
 const b={path:'data/months/2024-02.json',status:'A',newData:monthly(['b','c'])};
 const report=compareChangedData([a,b]);assert.equal(report.ok,true);
 assert.deepEqual(report.counts.documents,{before:2,after:3,added:1,removed:0});
});
test('B5 contabiliza retificacao de pares sem confundir com perda documental',()=>{
 const a=change('data/months/2024-01.json',monthly(['a','b'],[{from:'a',to:'b'}]),monthly(['a','b']));
 const report=compareChangedData([a]);assert.equal(report.ok,true);assert.equal(report.counts.financialPairs.removed,1);
});
test('B5 bloqueia perdas de resultados e vinculos oficiais positivos mesmo com contagem igual',()=>{
 const tender=results=>({procedures:[{pncpId:'p',items:[{number:1,results}]}]});
 const a=change('data/procurement/tender-items.json',tender([{sequence:1}]),tender([{sequence:2}]));
 const b=change('data/procurement/cgu-contract-links.json',{contracts:[{id:1,refs:['a']}]},{contracts:[{id:1,refs:['b']}]});
 const report=compareChangedData([a,b]);assert.equal(report.ok,false);
 assert.deepEqual(report.blocked,['tenderResults','cguContractRefs']);
 assert.equal(report.counts.tenderResults.removed,1);
});
test('B5 protege contratos, editais, atas e verificacoes de participacao',()=>{
 const files=[['contracts','contracts','contracts','id'],['notices','notices','notices','id'],['atas','atas','atas','id'],['ata-participants','checks','ataChecks','ataId']];
 for(const [file,key,group,id] of files){
  const c=change('data/procurement/'+file+'.json',{[key]:[{[id]:'x'}]},{[key]:[]});
  assert.deepEqual(compareChangedData([c]).blocked,[group]);
 }
});
test('B5 falha fechado para exclusao de arquivo ou colecao invalida',()=>{
 assert.throws(()=>compareChangedData([{path:'data/months/2024-01.json',status:'D'}]));
 assert.throws(()=>compareChangedData([change('data/months/2024-01.json',monthly(['a']),{})]));
 assert.throws(()=>compareChangedData([]));
});

test('A8/B5: uniao de IDs nao esconde perda de uma ocorrencia legada entre dois meses alterados',()=>{
 const a=change('data/months/2024-01.json',monthly(['a','b']),monthly(['a','b','c']));
 const b=change('data/months/2024-02.json',monthly(['a','d']),monthly(['d']));
 const report=compareChangedData([a,b]);
 assert.equal(report.counts.documents.removed,0);
 assert.equal(report.counts.documents.added,1);
 assert.deepEqual(report.counts.duplicateDocumentCopies,{before:1,after:0,added:0,removed:1});
 assert.deepEqual(report.blocked,['duplicateDocumentCopies']);
 assert.equal(report.ok,false);
});
test('A8/B5: preserva multiplicidade por identidade, realocacao e ganho valido sem bloquear retificacao',()=>{
 const a=change('data/months/2024-01.json',monthly(['a','b']),monthly(['a']));
 const b=change('data/months/2024-02.json',monthly(['a','d']),monthly(['a','b','d']));
 const report=compareChangedData([a,b]);
 assert.equal(report.ok,true);
 assert.equal(report.counts.duplicateDocumentCopies.before,1);
 assert.equal(report.counts.duplicateDocumentCopies.after,1);
 const a2=change('data/months/2024-01.json',monthly(['a','b']),monthly(['b']));
 const b2=change('data/months/2024-02.json',monthly(['a','b']),monthly(['a','b','b']));
 assert.deepEqual(compareChangedData([a2,b2]).blocked,['duplicateDocumentCopies']);
});

test('B6 protege referência documental direcional sem bloquear retificação financeira',()=>{
 const m=(refs,relations=[])=>({documents:[{id:'a',relatedIds:refs},{id:'b'}],relations});
 const r=compareChangedData([change('data/months/2024-01.json',m(['b'],[{from:'b',to:'a'}]),m(['c']))]);
 assert.deepEqual(r.blocked,['cguRelatedRefs']);
 assert.deepEqual(r.counts.cguRelatedRefs,{before:1,after:1,added:1,removed:1});
 assert.equal(r.counts.financialPairs.removed,1);
 const reversed=compareChangedData([change('data/months/2024-01.json',m(['b']),{documents:[{id:'a'},{id:'b',relatedIds:['a']}],relations:[]})]);
 assert.deepEqual(reversed.blocked,['cguRelatedRefs']);
 assert.ok(!JSON.stringify(r).includes('["a","b"]'));
});
test('B6 preserva referências positivas quando a origem é realocada com ganho de evidência',()=>{
 const a=change('data/months/2024-01.json',{documents:[{id:'a',relatedIds:['b']}],relations:[]},monthly([]));
 const b={path:'data/months/2024-02.json',status:'A',newData:{documents:[{id:'a',relatedIds:['b','c']}],relations:[]}};
 const r=compareChangedData([a,b]);assert.equal(r.ok,true);
 assert.deepEqual(r.counts.cguRelatedRefs,{before:1,after:2,added:1,removed:0});
});
test('B6 protege instrumentos arquivos e itens ARP por identidade, não por contagem',()=>{
 const data=(instrument,file,supplier)=>({checks:[{ataId:'ata'}],details:[{ataId:'ata',
  instruments:[{pncpId:instrument}],files:[{seq:file}],compras:{items:[{number:1,supplierCnpj:supplier}]}}]});
 const r=compareChangedData([change('data/procurement/ata-participants.json',data('inst1',1,'11111111000111'),data('inst2',2,'22222222000122'))]);
 assert.deepEqual(r.blocked,['arpInstrumentRefs','arpFileRefs','arpItemRefs']);
 for(const k of r.blocked)assert.deepEqual(r.counts[k],{before:1,after:1,added:1,removed:1});
 assert.ok(!JSON.stringify(r).includes('11111111000111'));
});
test('B6 admite novas evidências, mudanças de atributos e consulta anteriormente vazia',()=>{
 const old={checks:[{ataId:'ata'}],details:[{ataId:'ata',instruments:[],files:[{seq:1,type:1}],compras:{items:[{number:1,supplierCpfMasked:'***.123.456-**',quantity:1}]}}]};
 const fresh=structuredClone(old);fresh.details[0].instruments.push({pncpId:'inst'});
 fresh.details[0].files[0].type=2;fresh.details[0].compras.items[0].quantity=2;
 const r=compareChangedData([change('data/procurement/ata-participants.json',old,fresh)]);
 assert.equal(r.ok,true);assert.equal(r.counts.arpInstrumentRefs.added,1);assert.equal(r.counts.arpFileRefs.removed,0);assert.equal(r.counts.arpItemRefs.removed,0);
});
