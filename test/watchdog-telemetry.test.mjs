import {test} from 'node:test';
import assert from 'node:assert/strict';
import {overdueStatus,describeCguSource,monitorAgenda,WATCHED} from '../src/watchdog-agenda.mjs';
test('distingue atraso de agenda e espera de runner sem alterar cooldown',()=>{
 const now=new Date('2026-11-27T16:00:00Z');
 const rows=[{status:'completed',event:'push',conclusion:'failure',created_at:'2026-11-27T13:00:00Z',run_started_at:'2026-11-27T13:30:00Z'},
 {status:'completed',event:'schedule',conclusion:'success',created_at:'2026-11-27T06:00:00Z'}];
 const r=overdueStatus(rows,8,now,{retryHours:2});
 assert.equal(r.lastScheduledAgeHours,10);assert.equal(r.lastQueueDelayMinutes,30);
 assert.equal(r.reason,'retry_failed');
});

const stateBase={schemaVersion:1,dataset:'tesouro_gerencial_despesas_diarias',source:'https://portaldatransparencia.gov.br/origem-dos-dados'};
const now=new Date('2026-12-02T16:00:00.000Z'),checkedAt='2026-12-02T15:03:54.375Z';
const unavailable={...stateBase,status:'unknown',reason:'http_405',checkedAt};
const observed={...stateBase,status:'observed',checkedAt,lastObserved:{checkedAt,declaredThrough:'2026-11-26',nextPlannedDate:'2026-11-28'}};
test('A5 watchdog distingue fonte desconhecida de atraso declarado e validade do checkpoint',()=>{
 const a=describeCguSource(unavailable,{now});
 assert.equal(a.status,'metadata_unavailable');assert.equal(a.reason,'http_405');assert.equal(a.declaredThrough,null);
 assert.equal(a.checkpointStale,false);assert.equal(a.checkpointAgeHours,.9);
 const b=describeCguSource(observed,{now});
 assert.equal(b.status,'declared_update_overdue');assert.equal(b.declaredDelayDays,6);
 const c=describeCguSource(observed,{now:new Date('2026-12-04T16:00:00Z')});
 assert.equal(c.status,'metadata_unavailable');assert.equal(c.lastDeclaredThrough,'2026-11-26');assert.equal(c.declaredThrough,null);assert.equal(c.checkpointStale,true);
 assert.equal(describeCguSource(null,{now}).checkpointStale,true);
 assert.throws(()=>describeCguSource({...unavailable,checkedAt:'2026-12-03T15:00:00.000Z'},{now}));
});
test('A5 fonte desconhecida nao gera disparos extras nem falha de agenda; piloto externo nao le checkpoint',async()=>{
 let reads=0,posts=0;
 const fetcher=async(_url,opts)=>{
  if(opts.method==='POST'){posts++;return {status:204};}
  return {ok:true,json:async()=>({total_count:0,workflow_runs:[]})};
 };
 const readSourceState=async()=>{reads++;return unavailable;};
 const a=await monitorAgenda({token:'test',now,fetcher,readSourceState,dryRun:true});
 assert.equal(a.checked,WATCHED.length);assert.equal(a.failed,0);assert.equal(a.cguSource.status,'metadata_unavailable');assert.equal(posts,0);assert.equal(reads,1);
 const b=await monitorAgenda({token:'test',now,fetcher,readSourceState:async()=>{throw Error('raw sensitive detail')},dryRun:true});
 assert.equal(b.failed,0);assert.equal(b.cguSource.reason,'checkpoint_invalid_or_unreadable');assert.ok(!JSON.stringify(b).includes('raw sensitive detail'));
 const c=await monitorAgenda({token:'test',now,fetcher,readSourceState,scope:'enrichment',dryRun:true});
 assert.equal(c.checked,1);assert.equal(reads,1);assert.equal(c.cguSource,undefined);
});
