import {test} from 'node:test';
import assert from 'node:assert/strict';
import {collectTenderEvidence,planTenderItems} from '../src/collect-pncp-tender-items.mjs';
import {planItemResults,resultKey} from '../src/pncp-item-results.mjs';
import {recoverMissingNotices} from '../src/backfill-pncp-linked-notices.mjs';
import {pncpAttemptKey,pncpAttemptCooling} from '../src/pncp-recovery-control.mjs';
import {HttpFailure} from '../src/procurement.mjs';
const now=new Date('2026-12-02T12:00:00Z'),clock=()=>now.getTime(),id=n=>'10635424000186-1-'+String(n).padStart(6,'0')+'/2026';
const notice=n=>({pncpId:id(n)});
const item=(n,number=1)=>({pncpId:id(n),number,description:'Material',quantity:8,scope:'ifc_tendered'});
const procedure=(n,items=[item(n)])=>({pncpId:id(n),checkedAt:'2026-12-01',items});
const catalog=(...procedures)=>({schema_version:1,procedures});
test('R13 restrição global durante catálogo interrompe resultados e preserva sucessos',async()=>{
 for(const status of [401,403,429]){
  const data=catalog(procedure(1)),state={},calls=[];
  const r=await collectTenderEvidence(data,[notice(2),notice(3),notice(4)],{state,clock,warn:()=>{},
   fetchTender:async key=>{calls.push(key);if(key===id(3))throw new HttpFailure(status);return [item(2)];},
   planResults:()=>{throw Error('restrição ignorada');}});
  assert.deepEqual(calls,[id(2),id(3)]);assert.equal(r.success,1);assert.equal(r.failed,1);
  assert.equal(r.stopReason,'http_'+status);assert.equal(r.resultsDeferred,true);
  assert.equal(data.procedures.length,2);assert.deepEqual(state,{});
 }
});
test('R13 falha individual de catálogo e resultado entra em cooldown sem marcar ausência',async()=>{
 const data=catalog(procedure(1)),state={};
 const r=await collectTenderEvidence(data,[notice(2),notice(3)],{state,clock,warn:()=>{},
  fetchTender:async key=>{if(key===id(2))throw new HttpFailure(404);return [item(3)];},
  planResults:()=>data.procedures.flatMap(p=>p.items),
  fetchResults:async i=>{if(i.pncpId===id(1))throw Error('incompleto');return [];}});
 assert.equal(r.catalogFailedAttempts,1);assert.equal(r.resultFailedAttempts,1);assert.equal(r.resultSuccess,1);
 assert.equal(data.procedures[0].items[0].results,undefined);assert.deepEqual(data.procedures[1].items[0].results,[]);
 assert.equal(state[resultKey(data.procedures[1].items[0])],'2026-12-02');
 let report;const planned=planTenderItems([notice(2),notice(4)],data.procedures,2,0,new Set([id(2)]),new Set([id(2)]),{state,now,report:r=>report=r});
 assert.deepEqual(planned,[notice(4)]);assert.equal(report.cooling,1);
 const pending=planItemResults(data.procedures,{state,now,slot:0,report:r=>report=r});
 assert.deepEqual(pending,[]);assert.equal(report.cooling,1);
 const later=new Date('2026-12-04T12:00:00Z');
 assert.equal(pncpAttemptCooling(state,pncpAttemptKey('catalog',id(2)),later),false);
 assert.equal(planItemResults(data.procedures,{state,now:later,slot:0}).length,1);
 assert.ok(!JSON.stringify(state).includes(id(1)));
});
test('R13 restrição de resultado não altera evidência anterior nem tenta os seguintes',async()=>{
 const a=item(1),b=item(1,2),data=catalog(procedure(1,[a,b])),state={},seen=[];
 const r=await collectTenderEvidence(data,[],{state,clock,warn:()=>{},planResults:()=>[a,b],
  fetchResults:async i=>{seen.push(i.number);throw new HttpFailure(429);}});
 assert.deepEqual(seen,[1]);assert.equal(r.stopReason,'http_429');assert.equal(r.resultFailed,1);
 assert.deepEqual(state,{});assert.deepEqual(data.procedures[0].items,[a,b]);
});
test('R13 recuperação de edital não continua após restrição persistente; 404 não é ausência',async()=>{
 const calls=[],writes=[],delays=[];
 const r=await recoverMissingNotices([id(1),id(2),id(3),id(4)],{
  fetchDetail:async key=>{calls.push(key);if(key===id(1))throw new HttpFailure(404);if(key===id(3))throw new HttpFailure(429);return {published:'2026-01-01'};},
  write:async row=>writes.push(row),pause:async ms=>delays.push(ms)});
 assert.deepEqual(calls,[id(1),id(2),id(3)]);assert.equal(writes.length,1);
 assert.deepEqual(delays,[5500,5500]);assert.equal(r.attempted,3);assert.equal(r.recovered,1);
 assert.equal(r.stopReason,'http_429');assert.equal(r.unavailable,2);
});
