import {test} from 'node:test';
import assert from 'node:assert/strict';
import {METRICS,budgetQuery,normalizeBudget,probeBudget} from '../src/probe-siop-budget.mjs';
const now=new Date('2026-11-30T15:00:00Z');
const binding=()=>Object.fromEntries(Object.entries({
 data:'2026-11-29',rows:'2',items:'2',
 ...Object.fromEntries(Object.keys(METRICS).flatMap(k=>[['n_'+k,'2'],['sum_'+k,'120.50']]))
}).map(([k,value])=>[k,{value}]));
const payload=(b=binding())=>({results:{bindings:[b]}});
test('consulta somente UO e exercicio autorizados, agrega sem baixar linhas',()=>{
 const q=budgetQuery(2024,now);
 assert.match(q,/GRAPH <http:\/\/orcamento\.dados\.gov\.br\/2024\/>/);
 assert.match(q,/loa:codigo "26422"/);
 assert.match(q,/COUNT\(DISTINCT \?i\)/);
 assert.match(q,/GROUP BY \?data LIMIT 2/);
 assert.throws(()=>budgetQuery(2023,now),/outside_scope/);
 assert.throws(()=>budgetQuery(2027,now),/outside_scope/);
});
test('resultado agregado exato, com data-base e cinco metricas',()=>{
 const result=normalizeBudget(payload(),2026,now);
 assert.equal(result.uo,'26422');assert.equal(result.items,2);
 assert.equal(result.sourceDate,'2026-11-29');
 assert.equal(result.status,'observed_not_homologated');
 assert.deepEqual(result.cents,{initial:12050,updated:12050,committed:12050,liquidated:12050,paid:12050});
});
test('metrica explicita zero e negativo nao viram dado ausente',()=>{
 const b=binding();b.sum_initial.value='0';b.sum_paid.value='-1.2300';
 const r=normalizeBudget(payload(b),2026,now);
 assert.equal(r.cents.initial,0);assert.equal(r.cents.paid,-123);
});
test('multiplicidade, incompletude, data invalida e precisao bloqueiam totais',()=>{
 const b=binding();b.rows.value='3';
 assert.throws(()=>normalizeBudget(payload(b),2026,now),/duplicate_or_empty_items/);
 const c=binding();c.n_paid.value='1';
 assert.throws(()=>normalizeBudget(payload(c),2026,now),/incomplete_metrics/);
 const d=binding();d.sum_initial.value='1.001';
 assert.throws(()=>normalizeBudget(payload(d),2026,now),/invalid_decimal/);
 const e=binding();e.data.value='2026-02-30';
 assert.throws(()=>normalizeBudget(payload(e),2026,now),/invalid_date/);
 assert.throws(()=>normalizeBudget({results:{bindings:[]}},2026,now),/empty_or_ambiguous/);
 assert.throws(()=>normalizeBudget({results:{bindings:[binding(),binding()]}},2026,now),/empty_or_ambiguous/);
});
test('sondagem HTTP limitada e erros nao incluem payload ou valores falsos',async()=>{
 const ok=await probeBudget(2026,{now,fetchFn:async(url,options)=>{
  assert.match(url,/siop\.planejamento\.gov\.br\/sparql/);
  assert.equal(options.method,'POST');assert.equal(options.redirect,'error');
  assert.match(options.body.get('query'),/"26422"/);
  return new Response(JSON.stringify(payload()));}});
 assert.equal(ok.status,'observed_not_homologated');
 const fail=await probeBudget(2026,{now,fetchFn:async()=>new Response('secret',{status:503})});
 assert.equal(fail.status,'http_503');assert.equal(fail.cents,undefined);
 const bad=await probeBudget(2026,{now,fetchFn:async()=>new Response('x'.repeat(65537))});
 assert.equal(bad.status,'oversized_body');
 const error=await probeBudget(2026,{now,fetchFn:async()=>{throw Error('secret');}});
 assert.equal(error.status,'network_or_unavailable');assert.ok(!JSON.stringify(error).includes('secret'));
});

test('excecao historica explicita sem relaxar recorte documental',()=>{
 assert.match(budgetQuery(2009,now,{historical:true}),/2009\/>/);
 assert.throws(()=>budgetQuery(2008,now,{historical:true}),/outside_scope/);
 assert.throws(()=>budgetQuery(2027,now,{historical:true}),/outside_scope/);
 const b=binding();b.n_paid.value='1';
 const r=normalizeBudget(payload(b),2010,now,{historical:true});
 assert.equal(r.cents.paid,null);assert.equal(r.cents.committed,12050);
 assert.throws(()=>normalizeBudget(payload(b),2024,now,{historical:true}),/incomplete_metrics/);
});
