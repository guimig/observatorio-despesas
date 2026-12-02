import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,symlink,rm,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {validateNddReference,readExternalNddReference,compareNddReferenceGroups,auditNddReference} from '../src/check-ndd-reference.mjs';
const asOf='2026-12-02';
const entry=(year,scope='partial',rows=[{code:'33903916',description:'Manutenção técnica'}])=>({year,referenceDate:year+'-01-01',extractedOn:asOf,scope,rows});
const snapshot=(...years)=>({schemaVersion:1,source:'SIAFI_CONNATSOF',years});
const g=(year,code,labels=['manutencao tecnica'],items=1,technicalItems=1,describedItems=items)=>({year,code,labels,items,technicalItems,describedItems});
test('R15 compara código integral somente no mesmo exercício, separando cobertura declarada e descrição',()=>{
 const ref=validateNddReference(snapshot(entry(2024),entry(2025,'complete_declared')),asOf);
 const report=compareNddReferenceGroups([
  g(2024,'33903916'),g(2024,'33903917'),g(2025,'33903917'),g(2026,'33903916'),
  g(2024,'33900001'),g(2025,'33903916',['divergente'],2,1)
 ],ref);
 assert.equal(report.yearCodes,6);assert.equal(report.items,7);assert.equal(report.technicalItems,6);
 for(const s of ['code_observed_description_agrees','code_not_observed_partial','code_not_observed_declared_complete','reference_year_missing','parent_element_unspecified','code_observed_description_differs'])assert.equal(report.statuses[s].yearCodes,1);
 for(const field of ['sourceAuthenticated','independentReferenceValidated','classificationHomologated','monetaryAggregationAuthorized','publishEligible'])assert.equal(report[field],false);
 assert.ok(!JSON.stringify(report).includes('33903916'));assert.ok(!JSON.stringify(report).includes('divergente'));
});
test('R15 não converte formatos, não aceita duplicação nem dados alheios ao esquema',()=>{
 for(const bad of [
  snapshot(entry(2023)),snapshot(entry(2024),entry(2024)),snapshot({...entry(2024),referenceDate:'2025-01-01'}),
  snapshot({...entry(2024),extractedOn:'2026-12-03'}),snapshot(entry(2024,'partial',[{code:'339039',description:'x'}])),
  snapshot(entry(2024,'partial',[{code:'33903916',description:'x'},{code:'33903916',description:'y'}])),
  snapshot(entry(2024,'partial',[{code:'33903916',description:'x',value:10}])),
  snapshot(entry(2024,'partial',[{code:'33903916',description:' '}]))
 ])assert.throws(()=>validateNddReference(bad,asOf));
 assert.throws(()=>validateNddReference(snapshot(entry(2024)),'2026-02-30'));
 assert.throws(()=>compareNddReferenceGroups([g(2024,'33903916'),g(2024,'33903916')]));
});
test('R15 distingue descrição ausente e parcial mesmo com código observado',()=>{
 const ref=validateNddReference(snapshot(entry(2024),entry(2025)),asOf);
 const report=compareNddReferenceGroups([g(2024,'33903916',[],2,0,0),g(2025,'33903916',['manutencao tecnica'],3,1,1)],ref);
 assert.equal(report.statuses.code_observed_description_missing.items,2);
 assert.equal(report.statuses.code_observed_description_partial.items,3);
});
test('R15 usa a mesma população canônica e não transforma subelemento solto em NDD',()=>{
 const id='158459000012026NE000001',doc={id,date:'2026-01-02',phase:1,cents:100,itemsDetailVersion:2,nature:{economicCategory:'3',group:'3',applicationMode:'90',element:'39'}};
 const index={docs:new Map([[id,doc]]),owners:new Map([[id,['a']]]),byNe:new Map([[id,{items:[{seq:1,sub:'16',subdesc:'Manutenção técnica',cents:50},{seq:2,sub:'00',cents:50}]}]])};
 const r=auditNddReference({index,asOf,reference:validateNddReference(snapshot(entry(2026)),asOf)});
 assert.equal(r.items,1);assert.equal(r.yearCodes,1);assert.equal(r.statuses.code_observed_description_agrees.items,1);
 assert.equal(r.technicalItems,0);assert.ok(!JSON.stringify(r).includes(id));
});
test('R15 somente lê referência fora do repositório, inclusive caminho real de symlink',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'ndd-reference-'));
 try{
  const root=join(dir,'repo');await mkdir(root);
  const outside=join(dir,'reference.json'),inside=join(root,'reference.json');
  const content=JSON.stringify(snapshot(entry(2026)));await writeFile(outside,content);await writeFile(inside,content);
  assert.equal((await readExternalNddReference(outside,root,asOf)).size,1);
  await assert.rejects(readExternalNddReference(inside,root,asOf),/inside_repository/);
  const link=join(dir,'link.json');await symlink(inside,link);await assert.rejects(readExternalNddReference(link,root,asOf),/inside_repository/);
 }finally{await rm(dir,{recursive:true,force:true});}
});
