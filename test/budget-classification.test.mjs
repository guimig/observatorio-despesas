import {test} from 'node:test';
import assert from 'node:assert/strict';
import {budgetBucket,observedCode,referenceFor,summarizeBudget,matchesBudgetFilters,budgetFacetOptions,documentNature,BUDGET_DIMENSIONS,SIOP_DIMENSIONS,toggleVisibleBudgetOptions,budgetValueMetricAllowed,itemNatureRows,itemNatureCoverage,matchingItemNatureRows,itemNatureCatalogStatus} from '../assets/budget-classification.js';
const doc={phase:1,date:'2026-11-01',cents:100,nature:{action:'20RL - Funcionamento',budgetPlan:'0000 - Plano'}};
test('PO depende de acao e exercicio; ausencia e multiplos nao viram codigo',()=>{
 assert.equal(observedCode(doc.nature.budgetPlan,'budgetPlan'),'0000');
 const b=budgetBucket(doc,'budgetPlan');
 assert.notEqual(b.key,budgetBucket({...doc,date:'2025-11-01'},'budgetPlan').key);
 assert.notEqual(b.key,budgetBucket({...doc,nature:{...doc.nature,action:'2994 - Assistencia'}},'budgetPlan').key);
 assert.equal(budgetBucket({...doc,nature:{budgetPlan:'0000'}},'budgetPlan').key,'context_missing');
 assert.equal(budgetBucket({...doc,nature:{group:'M - Múltiplo'}},'group').key,'multiple');
 assert.equal(budgetBucket({...doc,nature:{action:'-14 - Múltiplo'}},'action').key,'multiple');
 assert.equal(budgetBucket({...doc,nature:{}},'action').key,'missing');
});
test('somente PI integral confirmado, sem rateio de multiplos ou atribuir candidato',()=>{
 assert.equal(budgetBucket(doc,'pi').key,'missing');
 assert.equal(budgetBucket(doc,'pi',{confirmedPi:['A','B']}).key,'multiple');
 assert.equal(budgetBucket(doc,'pi',{confirmedPi:['A','A']}).code,'A');
 assert.equal(budgetBucket({...doc,phase:2},'pi',{confirmedPi:['A']}).key,'missing');
});
test('SIOP referencia por codigo ano e acao; nao atribui fonte ausente',()=>{
 const c={dictionaries:[{year:2026,rows:[{kind:'budgetPlan',code:'0000',action:'20RL',label:'SIOP Plano'},{kind:'budgetPlan',code:'0000',action:'2994',label:'Outro'}]}]};
 assert.equal(referenceFor(c,budgetBucket(doc,'budgetPlan'),'budgetPlan'),'SIOP Plano');
 assert.equal(referenceFor(c,budgetBucket({...doc,date:'2025-11-01'},'budgetPlan'),'budgetPlan'),null);
 assert.equal(referenceFor(c,budgetBucket({...doc,nature:{}},'budgetPlan'),'budgetPlan'),null);
});
test('agrupa cada documento uma vez e valores apenas por fase original, distinguindo desconhecido e negativo',()=>{
 const a=summarizeBudget([{doc},{doc:{...doc,phase:2,cents:null}},{doc:{...doc,cents:-20}}],'action');
 assert.equal(a.length,1);assert.equal(a[0].count,3);
 assert.deepEqual(a[0].phase[1],{count:2,known:2,unknown:0,cents:80});
 assert.deepEqual(a[0].phase[2],{count:1,known:0,unknown:1,cents:0});
});

test('filtros combinam E entre dimensoes, OU na mesma dimensao e exclusao contextual',()=>{
 const a={...doc,nature:{...doc.nature,group:'3 - ODC'}};
 const action=budgetBucket(a,'action').key,group=budgetBucket(a,'group').key;
 const filters={action:[action,'missing'],group:[group]};
 assert.equal(matchesBudgetFilters(a,filters),true);
 assert.equal(matchesBudgetFilters({...a,nature:{...a.nature,group:'4 - Investimento'}},filters),false);
 assert.equal(matchesBudgetFilters({...a,nature:{...a.nature,group:'4 - Investimento'}},filters,{except:'group'}),true);
 assert.equal(matchesBudgetFilters({...a,nature:{...a.nature,action:'2994'}},filters),false);
 assert.equal(matchesBudgetFilters(a,{}),true);
});

test('facetas mantem opcoes sem correspondencia e contagem condicionada; PI tem chave consistente',()=>{
 const a={...doc,nature:{...doc.nature,group:'3 - ODC'}},b={...doc,nature:{action:'2994',group:'4 - Investimentos'}};
 const groups=budgetFacetOptions([{doc:a},{doc:b}],'action',{group:[budgetBucket(a,'group').key]});
 assert.equal(groups.length,2);
 assert.equal(groups.find(g=>g.code==='2994').compatible,0);
 assert.equal(groups.find(g=>g.code==='20RL').compatible,1);
 assert.deepEqual(JSON.parse(budgetBucket(a,'pi',{confirmedPi:['ABC']}).key),['2026','pi',null,'ABC']);
});

const completeNd={...doc,nature:{...doc.nature,economicCategory:'3 - Corrente',group:'3 - ODC',applicationMode:'90 - Direta',element:'39 - Serviços'}};
test('ND agrupa por codigo e ano, nao rotulo, e separa estados incompletos',()=>{
 assert.equal(BUDGET_DIMENSIONS.nd,'Natureza da despesa (ND)');
 assert.equal(Object.hasOwn(SIOP_DIMENSIONS,'nd'),false);
 const b=budgetBucket(completeNd,'nd');
 assert.equal(b.code,'339039');assert.equal(b.kind,'observed');
 assert.deepEqual(JSON.parse(b.key),['2026','nd',null,'339039']);
 assert.equal(budgetBucket({...completeNd,nature:{...completeNd.nature,element:'39 - Outro rótulo'}},'nd').key,b.key);
 assert.notEqual(budgetBucket({...completeNd,date:'2025-11-01'},'nd').key,b.key);
 assert.equal(budgetBucket(doc,'nd').key,'missing');
 assert.equal(budgetBucket({...doc,nature:{group:'3'}},'nd').key,'partial');
 assert.equal(budgetBucket({...completeNd,nature:{...completeNd.nature,element:'abc'}},'nd').key,'invalid');
 assert.equal(budgetBucket({...completeNd,nature:{...completeNd.nature,element:'-4 - Múltiplo'}},'nd').key,'multiple');
 assert.equal(referenceFor({dictionaries:[{year:2026,rows:[{kind:'nd',code:b.code,label:'invalido'}]}]},b,'nd'),null);
 assert.equal(documentNature(completeNd).code,b.code);
});
test('ND combina filtros e contagens sem total monetario',()=>{
 const a=completeNd,b={...doc,nature:{...doc.nature,group:'3'}},c={...completeNd,nature:{...completeNd.nature,action:'2994',element:'30'}};
 const filters={nd:[budgetBucket(a,'nd').key,'partial'],action:[budgetBucket(a,'action').key]};
 assert.equal(matchesBudgetFilters(a,filters),true);
 assert.equal(matchesBudgetFilters(b,filters),true);
 assert.equal(matchesBudgetFilters(c,filters),false);
 const groups=budgetFacetOptions([{doc:a},{doc:b},{doc:c}],'nd',filters);
 assert.equal(groups.find(g=>g.code==='339039').compatible,1);
 assert.equal(groups.find(g=>g.code==='339030').compatible,0);
 assert.equal(groups.find(g=>g.key==='partial').compatible,1);
 for(const g of summarizeBudget([{doc:a},{doc:{...a,phase:2,cents:20}}],'nd')){
  assert.equal(g.count,2);assert.equal(g.phase[1].cents,null);assert.equal(g.phase[2].cents,null);
 }
 assert.equal(budgetValueMetricAllowed('nd',{},1),false);
 assert.equal(budgetValueMetricAllowed('action',filters,1),false);
 assert.equal(budgetValueMetricAllowed('action',{},'all'),false);
 assert.equal(budgetValueMetricAllowed('action',{},'2'),true);
});
test('selecao coletiva preserva opcoes fora da busca e nao duplica chaves',()=>{
 assert.deepEqual(toggleVisibleBudgetOptions(['hidden','a'],['a','b','b']),['hidden','a','b']);
 assert.deepEqual(toggleVisibleBudgetOptions(['hidden','a','b'],['a','b']),['hidden']);
 assert.deepEqual(toggleVisibleBudgetOptions(['hidden'],[]),['hidden']);
});

const ne={...completeNd,id:'158459000012026NE000001',itemsDetailVersion:2};
const items=[{seq:1,sub:'01',subdesc:'Primeiro',cents:10},{seq:2,sub:'01',subdesc:'Primeiro',cents:20},{seq:3,sub:'16',subdesc:'Segundo',cents:70}];
const entry=(doc,items,ambiguousIdentity=false)=>({doc,data:{itemsByDocument:{[doc.id]:items}},ambiguousIdentity});
test('NDD conta NEs distintas por grupo e itens sem replicar montantes',()=>{
 const rows=itemNatureRows(ne,{items});
 assert.equal(rows[0].ndd.code,'33903901');
 const groups=summarizeBudget([entry(ne,items)],'ndd');
 assert.equal(groups.length,2);
 assert.equal(groups.find(g=>g.code==='33903901').count,1);
 assert.equal(groups.find(g=>g.code==='33903901').itemCount,2);
 assert.equal(groups.find(g=>g.code==='33903916').itemCount,1);
 assert.ok(groups.every(g=>g.phase[1].cents===null));
 assert.deepEqual(itemNatureCoverage([entry(ne,items)],'ndd'),{documents:1,withCode:1,withoutCode:0,notApplicable:0,withPartial:0});
});
test('subelemento e NDD devem coincidir no mesmo item inclusive nas facetas',()=>{
 const rows=itemNatureRows(ne,{items});
 const filters={subelement:[rows[0].subelement.key],ndd:[rows[2].ndd.key]};
 assert.equal(matchesBudgetFilters(ne,filters,{items}),false);
 assert.equal(matchingItemNatureRows(ne,filters,{items}).length,0);
 const groups=budgetFacetOptions([entry(ne,items)],'ndd',filters);
 assert.equal(groups.find(g=>g.code==='33903901').compatibleItems,2);
 assert.equal(groups.find(g=>g.code==='33903916').compatible,0);
 assert.equal(matchesBudgetFilters(ne,{...filters,ndd:[rows[0].ndd.key]},{items}),true);
 assert.equal(budgetValueMetricAllowed('action',filters,1),false);
 assert.equal(summarizeBudget([entry(ne,items)],'action',{filters})[0].phase[1].cents,null);
});
test('ND parcial preserva subelemento, catalogo ambiguo bloqueia candidatos e outras fases nao recebem itens',()=>{
 const partial={...ne,nature:{group:'3'}};
 const r=itemNatureRows(partial,{items});
 assert.equal(r[0].subelement.code,'01');assert.equal(r[0].ndd.key,'parent_nd_unavailable');
 assert.equal(itemNatureCatalogStatus(ne,items,{ambiguousIdentity:true}),'ambiguous_identity');
 assert.equal(itemNatureCatalogStatus(ne,[items[0],items[0]]),'ambiguous_sequence');
 assert.equal(itemNatureCatalogStatus({...ne,itemsDetailVersion:1},items),'legacy_catalog');
 assert.equal(itemNatureCatalogStatus(ne,undefined),'not_collected');
 assert.equal(itemNatureCatalogStatus(ne,[]),'empty_catalog');
 assert.equal(itemNatureRows({...ne,phase:2},{items}).length,0);
 assert.equal(itemNatureRows({...ne,id:'158459000012023NE000001'},{items}).length,0);
 assert.equal(matchesBudgetFilters({...ne,phase:2},{ndd:['not_collected']},{items}),false);
 assert.equal(itemNatureRows(ne,{items:[{seq:1,sub:'00'}]})[0].ndd.key,'zero_unspecified');
 assert.equal(itemNatureRows(ne,{items:[{seq:1,sub:'1'}]})[0].ndd.key,'unsupported_format');
 assert.equal(Object.hasOwn(SIOP_DIMENSIONS,'ndd'),false);
});
