import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {SOURCE_URL,SOURCE_DATASET} from '../src/cgu-freshness.mjs';
import {nextFreshnessState,currentFreshness,recordFreshness,readFreshnessState,policyFromState,validateFreshnessState} from '../src/cgu-freshness-state.mjs';
import {planAvailabilityRecovery,preservePendingAvailability} from '../src/cgu-availability.mjs';
import {planHistoricalDays,chooseHistoricalMonth} from '../src/backfill.mjs';
import {planAdaptiveBackfill} from '../src/backfill-adaptive.mjs';
const date=s=>new Date(s+'T12:00:00.000Z');
const observed=(now,declaredThrough)=>({schemaVersion:1,source:SOURCE_URL,dataset:SOURCE_DATASET,status:'observed',checkedAt:now.toISOString(),declaredThrough,periodicity:'daily'});
const unknown=now=>({schemaVersion:1,source:SOURCE_URL,dataset:SOURCE_DATASET,status:'unknown',checkedAt:now.toISOString(),reason:'http_405'});
test('checkpoint preserva observacao anterior sem autorizar data quando a fonte regride ou falha',()=>{
 const d=date('2026-12-02'),n=date('2026-12-03');
 const first=nextFreshnessState(null,observed(d,'2026-11-30'),{now:d});
 const failed=nextFreshnessState(first,unknown(n),{now:n});
 assert.equal(failed.lastObserved.declaredThrough,'2026-11-30');
 assert.equal(policyFromState(failed,n).declaredThrough,null);
 const regression=nextFreshnessState(failed,observed(n,'2026-11-29'),{now:n});
 assert.equal(regression.reason,'date_regression');
 assert.equal(regression.lastObserved.declaredThrough,'2026-11-30');
 const restored=nextFreshnessState(regression,observed(n,'2026-12-02'),{now:n});
 assert.equal(policyFromState(restored,n).declaredThrough,'2026-12-02');
 assert.equal(currentFreshness(restored,{now:date('2026-12-05')}).status,'unknown');
 assert.throws(()=>validateFreshnessState({...restored,raw:'html'}));
});
test('checkpoint compacto evita commits repetidos no dia e restaura estado sem cache',async()=>{
 const root=await mkdtemp(join(tmpdir(),'cgu-freshness-'));
 try{
  const now=date('2026-12-02'),later=new Date(now.getTime()+60000);
  assert.equal(await readFreshnessState(root),null);
  assert.equal((await recordFreshness({root,now,observe:async()=>unknown(now)})).changed,true);
  assert.equal((await recordFreshness({root,now:later,observe:async()=>unknown(later)})).changed,false);
  assert.equal((await readFreshnessState(root)).reason,'http_405');
  assert.equal((await recordFreshness({root,now:later,observe:async()=>observed(later,'2026-11-30')})).changed,true);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('fila duravel nao conta pendencia como encerrada; fonte desconhecida limita sondagem antiga e fonte restaurada libera datas',()=>{
 const months=[{month:'2026-11',coverage:[1,2,3].map(phase=>({date:'2026-11-26',phase,complete:true,invalid:0,sourceThrough:'2026-11-26'}))}];
 const o={today:'2026-12-15',slot:0};
 const q=planAvailabilityRecovery(months,o),q2=planAvailabilityRecovery(months,{...o,slot:1});
 assert.equal(q.pendingDays,18);assert.equal(q.pendingPhases,54);
 assert.equal(q.probe,'2026-11-27');assert.equal(q2.probe,'2026-11-28');
 assert.equal(q.eligibleDate('2026-11-25'),true);assert.equal(q.eligibleDate(q.probe),true);
 assert.equal(q.eligibleDate('2026-12-14'),false);
 const known=planAvailabilityRecovery(months,{...o,declaredThrough:'2026-12-01'});
 assert.equal(known.eligibleDays,5);assert.equal(known.probe,null);assert.equal(known.eligibleDate('2026-12-02'),false);
});
test('seletores historicos respeitam filtro sem retirar pendencias da auditoria',async()=>{
 const now=date('2026-12-15'),eligibleDate=d=>d<'2026-11-26'||d==='2026-11-28';
 const loadExisting=async()=>null;
 const days=planHistoricalDays({month:'2026-11',now,startDay:26,batchDays:7,eligibleDate});
 assert.deepEqual(days,['28/11/2026']);
 assert.equal(await chooseHistoricalMonth({now,includeCurrent:true,earliestMonth:'2026-11',loadExisting,eligibleDate}),'2026-11');
 const plan=await planAdaptiveBackfill({now,earliestMonth:'2026-11',maxDays:7,slot:0,loadExisting,eligibleDate,priorityDates:['2026-11-28'],prioritizeCurrent:true});
 assert.ok(plan.tasks.some(t=>t.date==='28/11/2026'));
 assert.ok(plan.tasks.every(t=>eligibleDate(t.date.split('/').reverse().join('-'))));
 assert.ok(plan.backlog.pendingDays>plan.tasks.length);
});
test('revisao posterior conserva evidencia de disponibilidade sem alterar timestamp canonico a cada rodada',()=>{
 const previous={date:'2026-11-26',phase:1,complete:true,invalid:0,sourceThrough:'2026-11-30'};
 const {sourceThrough,...raw}=previous;
 assert.deepEqual(preservePendingAvailability(previous,raw,'2026-12-02'),previous);
 assert.deepEqual(preservePendingAvailability(previous,{...raw,sourceThrough:'2026-12-01'},'2026-12-02'),previous);
});
