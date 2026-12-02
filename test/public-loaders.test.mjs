import {test} from 'node:test';
import assert from 'node:assert/strict';
import {singleFlight,settleInBatches,summarizeObservationOwners} from '../assets/public-loaders.js';
test('F1 chamadas concorrentes aguardam o mesmo carregamento e revisão posterior é possível',async()=>{
 let calls=0,finish;
 const load=singleFlight(()=>{calls++;return new Promise(resolve=>{finish=resolve;});});
 const first=load(),second=load();assert.equal(first,second);
 await Promise.resolve();assert.equal(calls,1);finish('catalogo');
 assert.deepEqual(await Promise.all([first,second]),['catalogo','catalogo']);
 const again=load();await Promise.resolve();assert.equal(calls,2);finish('revisado');assert.equal(await again,'revisado');
});
test('F1 carregamento malsucedido libera nova tentativa sem sucesso fictício',async()=>{
 let calls=0;const load=singleFlight(()=>{if(++calls===1)throw Error('indisponível');return 2;});
 const a=load(),b=load();assert.equal(a,b);await assert.rejects(a);await assert.rejects(b);
 assert.equal(await load(),2);assert.equal(calls,2);
});
test('F1 lotes mantêm ordem, limitam concorrência e preservam falhas',async()=>{
 let active=0,peak=0;
 const results=await settleInBatches([0,1,2,3,4,5,6,7,8],async i=>{
  peak=Math.max(peak,++active);await Promise.resolve();active--;
  if(i===2||i===7)throw Error('indisponível');return i;
 },4);
 assert.equal(peak,4);assert.equal(results.length,9);
 assert.deepEqual(results.map(x=>x.status),['fulfilled','fulfilled','rejected','fulfilled','fulfilled','fulfilled','fulfilled','rejected','fulfilled']);
 assert.deepEqual(results.filter(x=>x.status==='fulfilled').map(x=>x.value),[0,1,3,4,5,6,8]);
 assert.deepEqual(await settleInBatches([],()=>{throw Error('não chamar');}),[]);
 await assert.rejects(settleInBatches([1],()=>1,0));
});


test('G3 distingue origens ausentes, fora do manifesto, documento incompatível e recuperação posterior',()=>{
 const id='158459000012026NE000001';
 const obs=(ownerDate)=>({id,ownerDate});
 const month={commitmentObservations:[obs('2026-01-01'),obs('2026-01-01'),obs('2026-02-01'),obs('2026-03-01'),obs('2026-04-01')]};
 const source=date=>({documents:[{id,date,phase:1}]});
 const cache=new Map([['2026-03',source('2026-03-02')],['2026-04',source('2026-04-01')]]);
 const manifest=['2026-01','2026-03','2026-04','2026-05'];
 assert.deepEqual(summarizeObservationOwners([month],cache,manifest),{unresolved:4,missingPublishedMonths:1,unpublishedMonths:1,missingDocument:1});
 cache.set('2026-01',source('2026-01-01'));
 assert.deepEqual(summarizeObservationOwners([month],cache,manifest),{unresolved:2,missingPublishedMonths:0,unpublishedMonths:1,missingDocument:1});
 assert.deepEqual(summarizeObservationOwners([{documents:[]}],cache,manifest),{unresolved:0,missingPublishedMonths:0,unpublishedMonths:0,missingDocument:0});
});
