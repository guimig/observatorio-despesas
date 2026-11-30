import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planOriginProbe,originQuery,normalizeOriginCandidates,runOriginProbe} from '../src/probe-siop-origin.mjs';
const now=new Date('2026-11-30T12:00:00Z');
const codes={action:'20RL',program:'5012',group:'3'},other={action:'00PI',program:'5111',group:'3'};
const row=(codes,documents)=>({codes,documents,originStatuses:{impacts_pending:documents},originTemporal:{unknown:documents}});
const audit={budgetCrosswalk:{unmatchedDiagnostics:{buckets:[
 {year:2024,phase:2,omittedDocuments:0,rows:[row(codes,83)]},
 {year:2024,phase:3,omittedDocuments:0,rows:[row(codes,92),row(other,3)]},
 {year:2026,phase:1,omittedDocuments:0,rows:[row(other,5)]}
]}}};
const payload=(rows)=>({results:{bindings:rows.map(([c,u])=>Object.fromEntries(Object.entries({...c,uo:u}).map(([k,v])=>[k+'Code',{value:v}])) )}});
test('deduplica tuplas por exercicio e soma contagens sem mesclar fases',()=>{
 const p=planOriginProbe(audit,now);
 assert.equal(p.targets.length,3);
 assert.equal(p.targets[0].documents,175);
 assert.deepEqual(p.targets[0].phases,{2:83,3:92});
 assert.equal(p.targets[0].originStatuses.impacts_pending,175);
 const q=originQuery(2024,p.targets.filter(t=>t.year===2024),now);
 assert.match(q,/20RL.*5012.*3/);assert.match(q,/00PI.*5111.*3/);
 assert.doesNotMatch(q,/valorEmpenhado|SUM|26422/);
 assert.throws(()=>originQuery(2023,[{year:2023,codes}],now));
 assert.throws(()=>originQuery(2024,[{year:2024,codes:{...codes,action:'"; DROP'}}],now));
});
test('candidatos exatos, vazio distinto de erro, duplicacao e tupla inesperada bloqueadas',()=>{
 const targets=planOriginProbe(audit,now).targets.filter(t=>t.year===2024);
 const r=normalizeOriginCandidates(payload([[codes,'26101'],[codes,'26422']]),2024,targets);
 assert.deepEqual(r[0].uoCandidates,['26101','26422']);
 assert.equal(r[0].ifcObserved,true);assert.equal(r[0].otherUoCount,1);
 assert.equal(r[1].status,'not_observed');
 assert.throws(()=>normalizeOriginCandidates(payload([[codes,'26101'],[codes,'26101']]),2024,targets));
 assert.throws(()=>normalizeOriginCandidates(payload([[{...codes,group:'4'},'26101']]),2024,targets));
 assert.throws(()=>normalizeOriginCandidates(payload([[codes,'123']]),2024,targets));
 assert.throws(()=>normalizeOriginCandidates({results:{bindings:Array(2001).fill({})}},2024,targets));
});
test('dry run nao consulta e HTTP 429 interrompe sem autorizar atribuicao',async()=>{
 let calls=0;const fetchFn=async()=>{calls++;return new Response('',{status:429});};
 const p=await runOriginProbe({audit,now,fetchFn,dryRun:true});
 assert.equal(p.maxCalls,2);assert.equal(calls,0);
 const r=await runOriginProbe({audit,now,fetchFn});
 assert.equal(calls,1);assert.equal(r.results[0].status,'http_429');
 assert.equal(r.complete,false);assert.equal(r.attributionAuthorized,false);
});
test('resposta real simulada por ano usa o transporte comum sem persistir',async()=>{
 let calls=0;
 const fetchFn=async(_url,{body})=>{
  calls++;const q=body.get('query');
  const data=q.includes('/2024/')?payload([[codes,'26101']]):payload([[other,'26101']]);
  return new Response(JSON.stringify(data));
 };
 const r=await runOriginProbe({audit,now,fetchFn});
 assert.equal(r.complete,true);assert.equal(calls,2);assert.equal(r.monetaryComparisonAuthorized,false);
 assert.equal(r.results[0].targets[0].uoCandidates[0],'26101');
});

test('modo prioritario consulta apenas classificacoes comprovadas de NE no exercicio de origem',async()=>{
 const candidate={year:2025,codes:other,documents:2,phases:{1:1,3:1},originStatuses:{code_not_in_catalog:1,origin_code_not_in_catalog:1},originTemporal:{self:1,prior_exercise:1}};
 const a={budgetCrosswalk:{unmatchedDiagnostics:{...audit.budgetCrosswalk.unmatchedDiagnostics,originCandidates:{scope:'verified_ne_identity_year',rows:[candidate],omittedTargets:0,omittedDocuments:0}}}};
 const p=await runOriginProbe({audit:a,now,priority:true,dryRun:true});
 assert.equal(p.maxCalls,1);assert.deepEqual(p.targets,[candidate]);
 assert.throws(()=>planOriginProbe(audit,now,{priority:true}));
 const r=await runOriginProbe({audit:a,now,priority:true,fetchFn:async(_,{body})=>{
  assert.match(body.get('query'),/\/2025\//);
  assert.doesNotMatch(body.get('query'),/20RL/);
  return new Response(JSON.stringify(payload([[other,'26101']])));
 }});
 assert.equal(r.complete,true);assert.equal(r.attributionAuthorized,false);
});
