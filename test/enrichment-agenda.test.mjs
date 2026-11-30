import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {enrichmentWindow,enrichmentAgenda,COLLECTION_STEP} from '../src/enrichment-agenda.mjs';
const now=new Date('2026-11-30T10:40:00Z');
const run=(id=1,extra={})=>({id,created_at:'2026-11-30T10:18:00Z',updated_at:'2026-11-30T10:30:00Z',status:'completed',conclusion:'success',...extra});
const job=(time,extra={})=>({name:'atualizar',status:'completed',conclusion:'success',steps:[{name:COLLECTION_STEP,status:'completed',conclusion:'success',started_at:time,...extra}]});
const fixture=(runs,jobs={})=>{
 const calls=[];
 return {calls,fetcher:async(url,opts)=>{
  assert.ok(url.startsWith('https://api.github.com/repos/guimig/observatorio-despesas/actions/'));
  assert.equal(opts.redirect,'error');assert.equal(opts.headers.Authorization,'Bearer test');
  calls.push(url);
  const rows=url.includes('/workflows/')?runs:jobs[/\/runs\/(\d+)\/jobs/.exec(url)?.[1]];
  if(!rows)return {ok:false,status:403};
  return {ok:true,json:async()=>({total_count:rows.length,[url.includes('/workflows/')?'workflow_runs':'jobs']:rows})};
 }};
};
const evaluate=(f,extra={})=>enrichmentAgenda({token:'test',now,fetcher:f.fetcher,...extra});
test('janelas fixas UTC atravessam meia-noite, seis ao dia',()=>{
 const iso=t=>new Date(t).toISOString();
 assert.equal(iso(enrichmentWindow(now).start),'2026-11-30T10:17:00.000Z');
 assert.equal(iso(enrichmentWindow(now).end),'2026-11-30T14:17:00.000Z');
 assert.equal(iso(enrichmentWindow(new Date('2026-12-01T00:00:00Z')).start),'2026-11-30T22:17:00.000Z');
 const slots=new Set(Array.from({length:144},(_,i)=>enrichmentWindow(new Date(Date.parse('2026-11-30T02:17:00Z')+i*600000)).start));
 assert.equal(slots.size,6);
});
test('cron externo ou nativo nao repete uma etapa ja iniciada mesmo se falhou',async()=>{
 const f=fixture([run(1,{conclusion:'failure'})],{1:[job('2026-11-30T10:21:00Z',{conclusion:'failure'})]});
 const r=await evaluate(f);
 assert.equal(r.eligible,false);assert.equal(r.reason,'window_already_attempted');
 assert.equal(r.lastAttempt,'2026-11-30T10:21:00.000Z');
 assert.equal(f.calls.length,2);
});
test('intervalo minimo protege fronteira da janela contra duas rodadas proximas',async()=>{
 const f=fixture([run(1,{created_at:'2026-11-30T09:55:00Z'})],{1:[job('2026-11-30T10:00:00Z')]});
 assert.equal((await evaluate(f)).reason,'minimum_interval');
 const later=new Date('2026-11-30T13:00:00Z');
 assert.equal((await evaluate(f,{now:later})).eligible,true);
});
test('coleta ignorada ou sem etapa real nao consome janela',async()=>{
 const f=fixture([run(1),run(2,{conclusion:'cancelled'})],{1:[job('2026-11-30T10:21:00Z',{conclusion:'skipped'})],2:[]});
 assert.equal((await evaluate(f)).reason,'window_due');
});
test('monitor evita fila ativa; coletor ignora proprio run e outros ainda enfileirados',async()=>{
 const f=fixture([run(1,{status:'in_progress',conclusion:null}),run(2,{status:'queued',conclusion:null})]);
 assert.equal((await evaluate(f)).reason,'active');
 assert.equal((await evaluate(f,{currentRunId:1})).eligible,true);
});
test('reexecucao automatica inspeciona tentativas anteriores do proprio run',async()=>{
 const f=fixture([run(1,{status:'in_progress',conclusion:null})],{1:[job('2026-11-30T10:21:00Z',{conclusion:'failure'}),{name:'atualizar',status:'in_progress',steps:[{name:COLLECTION_STEP,status:'queued',conclusion:null,started_at:null}]}]});
 assert.equal((await evaluate(f,{currentRunId:1,runAttempt:2})).reason,'window_already_attempted');
});
test('metadados incompletos, timestamps ausentes ou falha de permissao bloqueiam coleta',async()=>{
 await assert.rejects(evaluate(fixture([run(1)],{})));
 await assert.rejects(evaluate(fixture([run(1)],{1:[job(null)]})),/metadata_incomplete/);
 await assert.rejects(enrichmentAgenda({token:'test',now,fetcher:async()=>({ok:true,json:async()=>({total_count:2,workflow_runs:[run()]})})}),/metadata_incomplete/);
});
test('workflows preservam cron e grupo, tratam recuperacao como automatica e verificam antes de consultar a CGU',async()=>{
 const e=await readFile('.github/workflows/enriquecer-cgu.yml','utf8');
 const w=await readFile('.github/workflows/monitorar-agenda.yml','utf8');
 assert.match(e,/cron: '37 2,6,10,14,18,22 \* \* \*'/);
 assert.match(e,/group: observatorio-coleta-cgu/);
 assert.match(e,/queue: max/);
 assert.match(e,/actions: read/);
 assert.ok(e.indexOf('id: agenda')<e.indexOf('id: credential'));
 assert.match(e,/if: steps\.agenda\.outputs\.enabled == 'true'/);
 for(const key of ['ENRICH_INTENSIVE','ENRICH_PAYMENT_BACKLOG_PRIORITY','ENRICH_LIQUIDATIONS','ENRICH_PAYMENTS','ENRICH_ITEMS','ENRICH_HISTORY_ITEMS','ENRICH_DIVERGENCE_CADENCE'])
  assert.ok(e.split('\n').find(l=>l.includes(key+':')).includes('inputs.scheduled_recovery'),key);
 assert.match(w,/scope:/);assert.match(w,/WATCHDOG_SCOPE:/);
 assert.match(w,/cron: '49 \* \* \* \*'/);
});
