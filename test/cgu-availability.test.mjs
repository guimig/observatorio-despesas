import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {availabilityPolicy,qualifyListing,reopenUnverifiedMonth,isAvailabilityPending} from '../src/cgu-availability.mjs';
import {mergeMonth,persistWindow,persistAvailabilityRecheck,validatePublishedData} from '../src/store.mjs';
import {runIncremental} from '../src/collect-cgu.mjs';
import {planHistoricalDays} from '../src/backfill.mjs';
const now=new Date('2026-12-02T14:00:00Z'),today='2026-12-02',unknown=availabilityPolicy({today});
const id='158459000012026NE000001';
const patch=(date,phase=1,doc=false)=>({documents:doc?[{id,date,phase,cents:100}]:[],links:[],coverage:{date,phase,complete:true,count:doc?1:0,invalid:0}});
test('paginacao completa nao encerra periodo ainda nao disponibilizado ou dia aberto',()=>{
 for(const [date,policy,expected] of [['2026-11-25',unknown,undefined],['2026-11-26',unknown,'fonte_nao_confirmada'],['2026-11-27',availabilityPolicy({today,declaredThrough:'2026-11-26'}),'aguardando_fonte'],[today,availabilityPolicy({today,declaredThrough:today}),'dia_em_aberto']]){
   const out=qualifyListing(patch(date),policy);
   assert.equal(out.coverage.reason,expected);assert.equal(out.coverage.complete,!expected);
 }
 const verified=qualifyListing(patch('2026-11-26'),availabilityPolicy({today,declaredThrough:'2026-11-26'}));
 assert.equal(verified.coverage.complete,true);assert.equal(verified.coverage.sourceThrough,'2026-11-26');
 const partial={...patch('2026-11-26'),coverage:{...patch('2026-11-26').coverage,complete:false,reason:'limite_paginas'}};
 assert.equal(qualifyListing(partial,unknown),partial);
});
test('reclassificacao pontual preserva documentos e nao invalida legado ou data ja confirmada',()=>{
 const data=mergeMonth(null,'2026-11',[patch('2026-11-25',2),patch('2026-11-26',1,true),qualifyListing(patch('2026-11-27',2),availabilityPolicy({today,declaredThrough:'2026-11-27'}))],now).data;
 const out=reopenUnverifiedMonth(data,unknown);
 assert.equal(out.changed,true);assert.deepEqual(out.data.documents,data.documents);assert.deepEqual(out.data.relations,data.relations);
 assert.equal(out.data.coverage.find(c=>c.date==='2026-11-25').complete,true);
 assert.equal(out.data.coverage.find(c=>c.date==='2026-11-27').complete,true);
 assert.equal(isAvailabilityPending(out.data.coverage.find(c=>c.date==='2026-11-26')),true);
 assert.equal(reopenUnverifiedMonth(out.data,unknown).changed,false);
});
test('escritor legado nao fecha pendencia; confirmacao posterior apos pagina completa fecha',()=>{
 const date='2026-11-26',p=patch(date,1,true);
 const first=mergeMonth(null,'2026-11',[qualifyListing(p,unknown)],now).data;
 const legacy=mergeMonth(first,'2026-11',[p],now);
 assert.equal(legacy.changed,false);
 const verified=qualifyListing(p,availabilityPolicy({today,declaredThrough:date}));
 const result=mergeMonth(first,'2026-11',[verified],now);
 assert.equal(result.data.coverage[0].complete,true);assert.equal(result.data.coverage[0].sourceThrough,date);
 assert.equal(reopenUnverifiedMonth(result.data,unknown).changed,false);
});
test('migracao duravel e idempotente deixa dias elegiveis apos janela de 7 dias',async()=>{
 const root=await mkdtemp(join(tmpdir(),'cgu-availability-'));
 try{
  const date='2026-11-26';await persistWindow(root,[patch(date),patch(date,2),patch(date,3)],now);
  assert.deepEqual(await persistAvailabilityRecheck(root,unknown,now),['2026-11']);
  assert.deepEqual(await persistAvailabilityRecheck(root,unknown,now),[]);
  const {months}=await validatePublishedData(root);
  assert.ok(months[0].coverage.every(isAvailabilityPending));
  assert.ok(planHistoricalDays({month:'2026-11',existing:months[0],now:new Date('2026-12-20T14:00:00Z'),startDay:26,batchDays:5}).includes('26/11/2026'));
 }finally{await rm(root,{recursive:true,force:true})}
});
test('incremental conserva acervo e distingue fonte nao confirmada de falha de consulta',async()=>{
 const root=await mkdtemp(join(tmpdir(),'cgu-availability-'));
 try{
  await persistWindow(root,[patch('2026-11-26')],now);
  const options={root,now,token:'fake',availability:unknown,logger:{log(){},warn(){}},collect:async()=>[patch('2026-11-26'),patch(today,1,true)]};
  const result=await runIncremental(options);
  assert.equal(result.status,'awaiting_source');assert.equal(result.provisional,2);assert.equal(result.partial,0);
  const {months}=await validatePublishedData(root);
  assert.equal(months.flatMap(m=>m.documents).length,1);
  assert.ok(months.flatMap(m=>m.coverage).every(isAvailabilityPending));
  assert.deepEqual((await runIncremental(options)).updatedMonths,[]);
 }finally{await rm(root,{recursive:true,force:true})}
});
