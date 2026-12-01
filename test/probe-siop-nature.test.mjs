import {test} from 'node:test';
import assert from 'node:assert/strict';
import {METRICS,NATURE_DETAIL_LIMIT,budgetQuery} from '../src/probe-siop-budget.mjs';
import {normalizeDetail} from '../src/probe-siop-detail.mjs';
import {compareNatureDetail,probeNatureDetail,runNatureDetailProbe} from '../src/probe-siop-nature.mjs';
const now=new Date('2026-12-01T15:00:00Z'),year=2026,sourceDate='2026-11-29';
const keys=Object.keys(METRICS);
const amounts=n=>Object.fromEntries(keys.map(k=>[k,n]));
function binding(action,element,amount='10.00',items='2',category='3',group='3',mode='90'){
 const fields={data:sourceDate,actionCode:action,programCode:'5112',groupCode:group,
  economicCategoryCode:category,applicationModeCode:mode,elementCode:element,rows:items,items,
  ...Object.fromEntries(keys.flatMap(k=>[['n_'+k,items],['sum_'+k,amount]]))};
 return Object.fromEntries(Object.entries(fields).filter(([,v])=>v!==undefined).map(([k,value])=>[k,{value}]));
}
const payload=(...bindings)=>({results:{bindings}});
const rows=()=>payload(binding('20RL','30'),binding('20RL','39','20.00'),binding('20RG','52','40.00','2','4','4','90'));
const annual={year,sourceDate,items:6,cents:amounts(7000)};
const coarse={year,sourceDate,rows:[
 {action:'20RL',program:'5112',group:'3',items:4,cents:amounts(3000)},
 {action:'20RG',program:'5112',group:'4',items:2,cents:amounts(4000)}]};
test('consulta ND institucional preserva tuplas reais e recorte, sem mudar query canonica',()=>{
 const q=budgetQuery(year,now,{natureDetail:true,decimal:true});
 for(const predicate of ['temCategoriaEconomica','temGND','temModalidadeAplicacao','temElementoDespesa'])assert.ok(q.includes('loa:'+predicate));
 assert.match(q,/loa:codigo "26422"/);assert.match(q,/COUNT\(DISTINCT \?i\)/);
 assert.match(q,/GROUP BY \?data \?actionCode \?programCode \?groupCode \?economicCategoryCode \?applicationModeCode \?elementCode LIMIT 1025/);
 assert.doesNotMatch(q,/rdfs:label/);assert.doesNotMatch(budgetQuery(year,now,{detail:true,decimal:true}),/temElementoDespesa/);
 assert.throws(()=>budgetQuery(2023,now,{natureDetail:true,historical:true}),/outside_scope/);
 assert.throws(()=>budgetQuery(year,now,{natureDetail:true,items:true}),/outside_scope/);
});
test('confere conservação de valores e itens anuais e dos grupos anteriores',()=>{
 const detail=normalizeDetail(rows(),year,now,{natureDetail:true});
 const r=compareNatureDetail(detail,annual,coarse);
 assert.equal(r.status,'reconciled_same_source');assert.equal(r.distinctNd,3);assert.equal(r.completeItems,6);
 assert.equal(r.annualConservation,true);assert.equal(r.coarseConservation,true);
 assert.equal(r.publicationAuthorized,false);assert.equal(r.nddValidated,false);assert.equal(r.rows,undefined);
 const redistributed={...coarse,rows:[{...coarse.rows[0],cents:amounts(3100)},{...coarse.rows[1],cents:amounts(3900)}]};
 const different=compareNatureDetail(detail,annual,redistributed);
 assert.equal(different.status,'totals_or_groups_mismatch');assert.equal(different.annualConservation,true);assert.equal(different.coarseConservation,false);
 assert.equal(compareNatureDetail(detail,{...annual,sourceDate:'2026-11-28'},coarse).status,'different_source_date');
});
test('classificacao incompleta nao vira natureza inventada; bloqueia truncamento e duplicidade',()=>{
 const p=rows();delete p.results.bindings[0].elementCode;
 const r=compareNatureDetail(normalizeDetail(p,year,now,{natureDetail:true}),annual,coarse);
 assert.equal(r.status,'reconciled_same_source');assert.equal(r.completeItems,4);assert.equal(r.missingCodes.element,2);
 assert.equal(r.distinctNd,2);assert.equal(r.publicationAuthorized,false);
 assert.throws(()=>normalizeDetail(payload(binding('20RL','30'),binding('20RL','30')),year,now,{natureDetail:true}),/duplicate_group/);
 assert.throws(()=>normalizeDetail(payload(...Array(NATURE_DETAIL_LIMIT+1).fill(binding('20RL','30'))),year,now,{natureDetail:true}),/empty_or_truncated_detail/);
 const bad=rows();bad.results.bindings[0].elementCode.value='abc';
 assert.throws(()=>normalizeDetail(bad,year,now,{natureDetail:true}),/invalid_classification/);
});
test('sondagem limitada a uma consulta por ano e plano sem API',async()=>{
 let calls=0;
 const fetchFn=async(url,opts)=>{calls++;assert.match(url,/siop\.planejamento\.gov\.br\/sparql/);
  assert.match(opts.body.get('query'),/xsd:decimal/);return new Response(JSON.stringify(rows()));};
 assert.equal((await probeNatureDetail(year,annual,coarse,{now,fetchFn})).status,'reconciled_same_source');
 assert.equal((await probeNatureDetail(year,null,coarse,{now,fetchFn})).status,'missing_baseline');assert.equal(calls,1);
 const denied=await probeNatureDetail(year,annual,coarse,{now,fetchFn:async()=>new Response('secret',{status:429})});
 assert.equal(denied.status,'http_429');assert.ok(!JSON.stringify(denied).includes('secret'));
 const plan=await runNatureDetailProbe({now,dryRun:true,fetchFn:async()=>{throw Error('unexpected API');}});
 assert.deepEqual(plan.years,[2024,2025,2026]);assert.equal(plan.maxCalls,3);
});
