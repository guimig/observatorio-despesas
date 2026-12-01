import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ANNUAL_PATH,emptyAnnual} from '../src/budget-history-store.mjs';
import {METRICS,budgetQuery,ITEM_PROBE_LIMIT} from '../src/probe-siop-budget.mjs';
import {rawMoney,normalizeItemDetail,probePrecision,runPrecisionProbe} from '../src/probe-siop-precision.mjs';
const now=new Date('2026-11-30T18:00:00Z');
const keys=Object.keys(METRICS),XSD='http://www.w3.org/2001/XMLSchema#';
const value=v=>({value:String(v)});
const num=(v,type='decimal')=>({type:'typed-literal',datatype:XSD+type,value:String(v)});
const payload=(...bindings)=>({results:{bindings}});
function group(action='20RL',gnd='3',amount='12.50',items=2,paid=amount){
 const b={data:value('2026-11-29'),rows:value(items),items:value(items),actionCode:value(action),programCode:value('5112'),groupCode:value(gnd)};
 for(const k of keys){b['n_'+k]=value(items);b['sum_'+k]=value(k==='paid'?paid:amount);}
 return b;
}
function item(id,action='20RL',gnd='3',amount='6.25',paid=amount){
 const b={i:{type:'uri',value:'http://orcamento.dados.gov.br/2026/item/'+id},data:value('2026-11-29'),actionCode:value(action),programCode:value('5112'),groupCode:value(gnd)};
 for(const k of keys)b[k]=num(k==='paid'?paid:amount);
 return b;
}
const baseline={year:2026,sourceDate:'2026-11-29',items:4,cents:Object.fromEntries(keys.map(k=>[k,2500]))};
const groups=payload(group(),group('20RG','4'));
const annual=payload(group('20RL','3','25.00',4));
const raw=payload(item(1),item(2),item(3,'20RG','4'),item(4,'20RG','4'));
const changedGroups=payload(group('20RL','3','12.50',2,'12.49'),group('20RG','4'));
const changedAnnual=payload(group('20RL','3','25.00',4,'24.99'));
const changedRaw=payload(item(1,'20RL','3','6.25','6.24'),item(2),item(3,'20RG','4'),item(4,'20RG','4'));
function responses(...bodies){
 let calls=[];
 return {calls,fetchFn:async(_url,opts)=>{
  calls.push(opts.body.get('query'));
  if(!bodies.length)throw Error('unexpected_call');
  const b=bodies.shift();return b instanceof Response?b:new Response(JSON.stringify(b));
 }};
}
test('consultas de precisao reaproveitam recorte e predicados, com sentinela e cast antes da soma',()=>{
 const q=budgetQuery(2026,now,{detail:true,decimal:true});
 assert.match(q,/SUM\(xsd:decimal\(\?paid\)\)/);
 assert.match(q,/COUNT\(xsd:decimal\(\?paid\)\)/);
 assert.match(q,/GROUP BY \?data \?actionCode \?programCode \?groupCode LIMIT 513/);
 const r=budgetQuery(2026,now,{items:true});
 assert.match(r,/SELECT \?i \?data \?actionCode \?programCode \?groupCode/);
 assert.match(r,/LIMIT 2001$/);assert.doesNotMatch(r,/GROUP BY|DISTINCT|SUM\(/);
 assert.match(budgetQuery(2009,now,{historical:true,decimal:true}),/SUM\(xsd:decimal\(\?paid\)\)/);
 assert.throws(()=>budgetQuery(2023,now,{decimal:true}),/outside_scope/);
 for(const opts of [{items:true},{detail:true,decimal:true}]){
  assert.throws(()=>budgetQuery(2023,now,{...opts,historical:true}),/outside_scope/);
  assert.throws(()=>budgetQuery(2027,now,opts),/outside_scope/);
 }
});
test('representacao lexical exata: decimal, inteiro, cientifica, negativo, zeros e limites',()=>{
 assert.deepEqual(rawMoney(num('123.45')),{type:'decimal',cents:12345});
 assert.equal(rawMoney(num('1.234567E7','double')).cents,1234567000);
 assert.equal(rawMoney(num('-1.2e-1','float')).cents,-12);
 assert.equal(rawMoney(num('+0','integer')).cents,0);
 assert.throws(()=>rawMoney(num('0.001')),/invalid_decimal/);
 assert.throws(()=>rawMoney(num('NaN','double')),/invalid_decimal/);
 assert.throws(()=>rawMoney(num('1e100','double')),/invalid_decimal/);
 assert.throws(()=>rawMoney(num('9007199254740992')),/invalid_decimal/);
 assert.throws(()=>rawMoney(num('12','string')),/invalid_numeric_type/);
 assert.throws(()=>rawMoney(undefined),/incomplete_metrics/);
});
test('agregacao efemera conserva itens unicos, codigos e tipos sem gravar identificadores',()=>{
 const a=normalizeItemDetail(raw,2026,now);
 assert.equal(a.detail.rows.length,2);
 assert.equal(a.detail.rows.reduce((n,r)=>n+r.items,0),4);
 assert.deepEqual(a.types.paid,{decimal:4});
 assert.equal(a.detail.rows.reduce((n,r)=>n+r.cents.paid,0),2500);
 assert.ok(!JSON.stringify(a).includes('/item/'));
 const missing=item(5);delete missing.actionCode;
 assert.equal(normalizeItemDetail(payload(missing),2026,now).detail.rows[0].action,null);
 assert.throws(()=>normalizeItemDetail(payload(item(1),item(1)),2026,now),/duplicate_item/);
 const bad=item(2);bad.data=value('2026-11-28');
 assert.throws(()=>normalizeItemDetail(payload(item(1),bad),2026,now),/mixed_source_date/);
 const incomplete=item(2);delete incomplete.paid;
 assert.throws(()=>normalizeItemDetail(payload(item(1),incomplete),2026,now),/incomplete_metrics/);
 assert.throws(()=>normalizeItemDetail(payload(...Array(ITEM_PROBE_LIMIT+1).fill(item(1))),2026,now),/empty_or_truncated_items/);
});
test('decimal conciliado dispensa consulta por item',async()=>{
 const f=responses(groups,annual);
 const r=await probePrecision(2026,baseline,{now,fetchFn:f.fetchFn});
 assert.equal(r.status,'reconciled_same_source');assert.equal(r.method,'sparql_decimal');assert.equal(f.calls.length,2);
 assert.ok(f.calls.every(q=>q.includes('xsd:decimal')));
});
test('fallback confirma referencia sem tolerancia e sem payload',async()=>{
 const f=responses(changedGroups,changedAnnual,raw);
 const r=await probePrecision(2026,baseline,{now,fetchFn:f.fetchFn});
 assert.equal(r.status,'reconciled_same_source');assert.equal(r.method,'raw_lexical');
 assert.equal(f.calls.length,3);assert.match(f.calls[2],/SELECT \?i /);
 assert.equal(r.attempts[2].decimalGroupsMatch,false);
 assert.ok(!JSON.stringify(r).includes('/item/'));
});
test('duas agregacoes coerentes mas diferentes da referencia nao autorizam atualizacao',async()=>{
 const f=responses(changedGroups,changedAnnual,changedRaw);
 const r=await probePrecision(2026,baseline,{now,fetchFn:f.fetchFn});
 assert.equal(r.status,'reference_revision_candidate');assert.equal(r.method,'raw_and_decimal');
 assert.equal(r.attempts[2].decimalGroupsMatch,true);assert.deepEqual(r.attempts[2].deltaCents,{paid:-1});
});
test('cast nao suportado tenta item uma vez; restricao ou indisponibilidade nao contornada',async()=>{
 const f=responses(new Response('private',{status:400}),raw);
 const r=await probePrecision(2026,baseline,{now,fetchFn:f.fetchFn});
 assert.equal(r.status,'reconciled_same_source');assert.equal(r.method,'raw_lexical');assert.equal(f.calls.length,2);
 for(const status of [401,403,429,503]){
  const g=responses(new Response('secret',{status}));
  const result=await probePrecision(2026,baseline,{now,fetchFn:g.fetchFn});
  assert.equal(result.status,'source_unavailable');assert.equal(result.stop,'http_'+status);
  assert.equal(g.calls.length,1);assert.ok(!JSON.stringify(result).includes('secret'));
 }
});
test('resposta por item incompleta ou data divergente bloqueia conciliacao',async()=>{
 const f=responses(changedGroups,changedAnnual,payload(item(1)));
 const r=await probePrecision(2026,baseline,{now,fetchFn:f.fetchFn});
 assert.equal(r.status,'precision_unresolved');assert.equal(r.attempts[2].items,1);
 const wrongDate=JSON.parse(JSON.stringify(raw));for(const b of wrongDate.results.bindings)b.data.value='2026-11-28';
 const g=responses(changedGroups,changedAnnual,wrongDate);
 assert.equal((await probePrecision(2026,baseline,{now,fetchFn:g.fetchFn})).status,'precision_unresolved');
});
test('planejamento limitado sem API',async()=>{
 const root=await mkdtemp(join(tmpdir(),'siop-plan-'));
 try{
  await mkdir(join(root,'data','siop'),{recursive:true});
  await writeFile(join(root,ANNUAL_PATH),JSON.stringify({...emptyAnnual(),years:[{year:2026,sourceDate:'2026-11-29',items:1,cents:{initial:100,updated:100,committed:100,liquidated:100,paid:100},method:'sparql_decimal',status:'observed_not_homologated'}]}));
  const plan=await runPrecisionProbe({root,now,dryRun:true,fetchFn:async()=>{throw Error('must not call');}});
  assert.deepEqual(plan.baselineYears,[2026]);
 assert.deepEqual(plan.years,[2024,2025,2026]);assert.equal(plan.maxCalls,9);assert.equal(plan.maxRawItems,2000);
 }finally{await rm(root,{recursive:true,force:true});}
});
