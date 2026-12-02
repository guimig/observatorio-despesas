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
