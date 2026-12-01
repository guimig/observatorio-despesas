import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ANNUAL_PATH,emptyAnnual} from '../src/budget-history-store.mjs';
import {METRICS,DETAIL_LIMIT,budgetQuery} from '../src/probe-siop-budget.mjs';
import {detailQuery,normalizeDetail,reconcileDetail,probeDetail,plannedDetailYears,runDetailProbe} from '../src/probe-siop-detail.mjs';
const now=new Date('2026-11-30T18:00:00Z');
const keys=Object.keys(METRICS);
const binding=(action='20RL',program='5112',group='3',amount='12.50',items='2',date='2026-11-29')=>Object.fromEntries(Object.entries({
 data:date,rows:items,items,actionCode:action,programCode:program,groupCode:group,
 ...Object.fromEntries(keys.flatMap(k=>[['n_'+k,items],['sum_'+k,amount]]))
}).filter(([,v])=>v!==undefined).map(([k,value])=>[k,{value}]));
const payload=(...bindings)=>({results:{bindings}});
const baseline={year:2026,sourceDate:'2026-11-29',items:4,cents:Object.fromEntries(keys.map(k=>[k,2500]))};
test('detalhe apenas UO, 2024+, tuplas observadas sem rotulos ou produto de dicionarios',()=>{
 const q=detailQuery(2026,now);
 for(const [code,predicate] of [['action','temAcao'],['program','temPrograma'],['group','temGND']]){
  assert.ok(q.includes('OPTIONAL { ?i loa:'+predicate));
  assert.ok(q.includes('?'+code+'Code'));
 }
 assert.match(q,/loa:codigo "26422"/);
 assert.match(q,/GROUP BY \?data \?actionCode \?programCode \?groupCode LIMIT 513/);
 assert.match(q,/COUNT\(DISTINCT \?i\)/);
 assert.doesNotMatch(q,/rdfs:label/);
 assert.throws(()=>detailQuery(2023,now),/outside_scope/);
 assert.throws(()=>budgetQuery(2023,now,{historical:true,detail:true}),/outside_scope/);
 assert.throws(()=>detailQuery(2027,now),/outside_scope/);
 assert.deepEqual(plannedDetailYears(now),[2024,2025,2026]);
});
test('reconcilia exatamente itens e cinco metricas, sem somar dimensoes entre si',()=>{
 const result=normalizeDetail(payload(binding(),binding('20RG','5112','4')),2026,now);
 assert.equal(result.rows.length,2);assert.equal(result.rows[0].items,2);
 const audit=reconcileDetail(result,baseline);
 assert.equal(audit.status,'reconciled_same_source');assert.deepEqual(audit.dimensions,{action:2,program:1,group:2});
 assert.deepEqual(audit.mismatchedMetrics,[]);assert.equal(audit.items,4);
 assert.ok(audit.estimatedBytes>0);
 assert.equal(reconcileDetail(result,{...baseline,items:3}).status,'totals_mismatch');
 assert.deepEqual(reconcileDetail(result,{...baseline,cents:{...baseline.cents,paid:2499}}).mismatchedMetrics,['paid']);
 assert.equal(reconcileDetail(result,{...baseline,sourceDate:'2026-11-28'}).status,'different_source_date');
});
test('ausencia explicita de codigo preserva valores e nao inventa classificacao',()=>{
 const b=binding();delete b.actionCode;
 const result=normalizeDetail(payload(b,binding('20RG','5112','4')),2026,now);
 const audit=reconcileDetail(result,baseline);
 assert.equal(audit.status,'reconciled_same_source');assert.equal(audit.missingCodes.action,2);
 assert.equal(audit.dimensions.action,1);
 assert.ok(result.rows.some(r=>r.action===null));
 assert.throws(()=>normalizeDetail(payload(binding('INVALID')),2026,now),/invalid_classification/);
});
test('bloqueia duplicidade, datas misturadas, metricas ausentes e truncamento',()=>{
 assert.throws(()=>normalizeDetail(payload(binding(),binding()),2026,now),/duplicate_group/);
 const b=binding('20RG');b.data.value='2026-11-28';
 assert.throws(()=>normalizeDetail(payload(binding(),b),2026,now),/mixed_source_date/);
 const c=binding();c.rows.value='3';
 assert.throws(()=>normalizeDetail(payload(c),2026,now),/duplicate_or_empty_items/);
 const d=binding();d.n_paid.value='1';
 assert.throws(()=>normalizeDetail(payload(d),2026,now),/incomplete_metrics/);
 assert.throws(()=>normalizeDetail(payload(...Array(DETAIL_LIMIT+1).fill(binding())),2026,now),/empty_or_truncated_detail/);
 assert.throws(()=>normalizeDetail(payload(),2026,now),/empty_or_truncated_detail/);
});
test('consulta limitada sem baseline, sem payload no log e sem persistencia',async()=>{
 let calls=0;
 const success=await probeDetail(2026,baseline,{now,fetchFn:async(url,opts)=>{
  calls++;assert.match(url,/siop\.planejamento\.gov\.br\/sparql/);assert.equal(opts.redirect,'error');
  assert.match(opts.body.get('query'),/GROUP BY \?data \?actionCode/);
  return new Response(JSON.stringify(payload(binding(),binding('20RG','5112','4'))));
 }});
 assert.equal(success.status,'reconciled_same_source');
 assert.equal(success.rows,undefined);
 assert.equal((await probeDetail(2026,null,{now,fetchFn:async()=>{calls++;}})).status,'missing_baseline');
 assert.equal(calls,1);
 const denied=await probeDetail(2026,baseline,{now,fetchFn:async()=>new Response('secret',{status:429})});
 assert.equal(denied.status,'http_429');assert.ok(!JSON.stringify(denied).includes('secret'));
 const invalid=await probeDetail(2026,baseline,{now,fetchFn:async()=>new Response('x'.repeat(512*1024+1))});
 assert.equal(invalid.status,'oversized_body');
});
test('planejamento nao consulta APIs',async()=>{
 const root=await mkdtemp(join(tmpdir(),'siop-plan-'));
 try{
  await mkdir(join(root,'data','siop'),{recursive:true});
  await writeFile(join(root,ANNUAL_PATH),JSON.stringify({...emptyAnnual(),years:[{year:2026,sourceDate:'2026-11-29',items:1,cents:{initial:100,updated:100,committed:100,liquidated:100,paid:100},method:'sparql_decimal',status:'observed_not_homologated'}]}));
  const result=await runDetailProbe({root,now,dryRun:true,fetchFn:async()=>{throw Error('must not call');}});
  assert.deepEqual(result.baselineYears,[2026]);
 assert.deepEqual(result.years,[2024,2025,2026]);assert.equal(result.maxCalls,6);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('diagnostico em centavos distingue catalogo desatualizado de divergencia da consulta agrupada',async()=>{
 const groupPayload=payload(binding(),binding('20RG','5112','4'));
 const old={...baseline,cents:{...baseline.cents,paid:2499}};
 let calls=0;
 const a=await probeDetail(2026,old,{now,diagnose:true,fetchFn:async()=>{
  calls++;return new Response(JSON.stringify(calls===1?groupPayload:payload(binding('20RL','5112','3','25.00','4'))));
 }});
 assert.equal(calls,2);assert.equal(a.status,'totals_mismatch');
 assert.deepEqual(a.deltaCents,{paid:1});
 assert.equal(a.diagnostic.status,'fresh_total_matches_groups');
 assert.deepEqual(a.diagnostic.annualChangedMetrics,['paid']);
 const fresh=binding('20RL','5112','3','25.00','4');fresh.sum_paid.value='24.99';
 calls=0;
 const b=await probeDetail(2026,old,{now,diagnose:true,fetchFn:async()=>new Response(JSON.stringify(++calls===1?groupPayload:payload(fresh)))});
 assert.equal(b.diagnostic.status,'fresh_total_confirms_grouping_mismatch');
 assert.deepEqual(b.diagnostic.deltaCents,{paid:1});
 assert.deepEqual(b.diagnostic.annualChangedMetrics,[]);
 calls=0;
 const c=await probeDetail(2026,baseline,{now,diagnose:true,fetchFn:async()=>{calls++;return new Response(JSON.stringify(groupPayload));}});
 assert.equal(calls,1);assert.equal(c.status,'reconciled_same_source');assert.equal(c.diagnostic,undefined);
});
test('nova consulta anual indisponivel nao libera grupo divergente',async()=>{
 let calls=0;
 const old={...baseline,cents:{...baseline.cents,paid:2499}};
 const r=await probeDetail(2026,old,{now,diagnose:true,fetchFn:async()=>++calls===1?
  new Response(JSON.stringify(payload(binding(),binding('20RG','5112','4')))):new Response('secret',{status:429})});
 assert.equal(r.status,'totals_mismatch');assert.deepEqual(r.diagnostic,{status:'fresh_total_unavailable',reason:'http_429'});
 assert.ok(!JSON.stringify(r).includes('secret'));
});
