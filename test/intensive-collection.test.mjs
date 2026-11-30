import {test} from 'node:test';
import assert from 'node:assert/strict';
import {collectionLimits,createCguBudget,BACKFILL_LIMITS,INTENSIVE_LIMITS,HISTORICAL_INTENSIVE_LIMITS} from '../src/cgu-budget.mjs';
import {planAdaptiveBackfill} from '../src/backfill-adaptive.mjs';
import {chooseNeBatch,fetchCguOriginal} from '../src/recover-cgu-originals.mjs';
import {planItemResults} from '../src/pncp-item-results.mjs';
test('passivo alto amplia orcamento, passivo baixo ou manual usa limite normal',()=>{
 assert.equal(collectionLimits({intensive:true,backlog:22}).requests,240);
 assert.equal(collectionLimits({intensive:true,backlog:21}).requests,120);
 assert.equal(collectionLimits({intensive:false,backlog:100}).requests,120);
 assert.equal(INTENSIVE_LIMITS.spacingMs,BACKFILL_LIMITS.spacingMs);
 assert.equal(INTENSIVE_LIMITS.durationMs,BACKFILL_LIMITS.durationMs);
 assert.throws(()=>createCguBudget({requests:361}));
 assert.doesNotThrow(()=>createCguBudget(INTENSIVE_LIMITS));
});
test('rodada histórica intensiva planeja 63 dias distintos dentro do recorte',async()=>{
 const p=await planAdaptiveBackfill({now:new Date('2025-01-01T12:00:00Z'),slot:0,maxDays:HISTORICAL_INTENSIVE_LIMITS.days});
 assert.equal(p.tasks.length,63);
 assert.equal(new Set(p.tasks.map(t=>t.date)).size,63);
 assert.ok(p.tasks.every(t=>t.month>='2024-01'));
});
test('orçamento histórico ampliado mantém intervalo e bloqueio imediato',async()=>{
 let now=0;
 const limits=HISTORICAL_INTENSIVE_LIMITS;
 assert.equal(limits.spacingMs,1500);
 const options={...limits,clock:()=>now,sleep:async ms=>{now+=ms}};
 const budget=createCguBudget(options);
 for(let n=0;n<360;n++){await budget.beforeRequest();budget.observe(200);}
 assert.equal(now,359*1500);
 await assert.rejects(budget.beforeRequest(),{code:'CGU_BUDGET_STOP'});
 assert.equal(budget.snapshot().stopReason,'request_budget');
 const blocked=createCguBudget(options);
 await blocked.beforeRequest();
 blocked.observe(429);
 await assert.rejects(blocked.beforeRequest(),{code:'CGU_BUDGET_STOP'});
 assert.equal(blocked.snapshot().requests,1);
});
test('origens ate quinze e parada imediata de 429 na consulta individual',async()=>{
 const ids=Array.from({length:16},(_,i)=>'158459264222024NE'+String(i+1).padStart(6,'0'));
 assert.equal(chooseNeBatch(ids,{limit:15}).length,15);
 let calls=0;
 const budget=createCguBudget({requests:30,spacingMs:0});
 await assert.rejects(fetchCguOriginal(ids[0],{token:'test',budget,fetchFn:async()=>{calls++;return new Response('',{status:429})},wait:async()=>{throw Error('nao repetir')}}),{status:429});
 assert.equal(calls,1);assert.equal(budget.snapshot().stopReason,'http_429');
});
test('resultados PNCP aceitam sessenta consultas sem duplicar item',()=>{
 const pncpId='10635424000186-1-000001/2026';
 const items=Array.from({length:100},(_,i)=>({pncpId,number:i+1,quantity:1,description:'item'}));
 const plan=planItemResults([{pncpId,items}],{limit:60,slot:0});
 assert.equal(plan.length,60);assert.equal(new Set(plan.map(i=>i.number)).size,60);
 assert.throws(()=>planItemResults([{pncpId,items}],{limit:61,slot:0}));
});


test('backfill intensivo reserva tres retomadas adicionais de dias com duas fases completas',async()=>{
 const now=new Date('2026-07-10T12:00:00Z'),months=new Map();
 const cov=(date,phase,complete=true,invalid=0)=>({date,phase,complete,invalid,count:invalid});
 for(let n=1;n<=5;n++){
  const month='2026-'+String(n).padStart(2,'0');
  months.set(month,{month,coverage:[
   ...[1,2,3].map(p=>cov(month+'-01',p)),
   cov(month+'-02',1),cov(month+'-02',3),
   cov(month+'-03',1)
  ]});
 }
 const args={now,earliestMonth:'2026-01',slot:0,loadExisting:async m=>months.get(m)||null,
  priorityDates:['2026-05-05'],prioritizeCurrent:true};
 const p=await planAdaptiveBackfill({...args,maxDays:63});
 assert.equal(p.nearCompleteEligibleMonths,5);
 assert.equal(p.nearCompleteReserved,3);
 // Sete competências, amostra de sete dias por competência; 63 é teto,
 // não obrigação de preencher o lote. As reservas já estão nessa amostra.
 assert.equal(p.tasks.length,49);
 assert.equal(new Set(p.tasks.map(t=>t.date)).size,p.tasks.length);
 assert.deepEqual(p.tasks.slice(0,3).map(t=>t.month),['2026-07','2026-07','2026-07']);
 assert.ok(p.tasks.slice(0,7).some(t=>t.month==='2026-06'));
 assert.ok(p.tasks.slice(0,7).some(t=>t.date==='05/05/2026'));
 // As seis prioridades anteriores sao seguidas pelas tres retomadas extras.
 // A decima data pertence a fila geral e pode tambem ser uma retomada.
 assert.deepEqual(p.tasks.slice(0,9).map(t=>t.date),[
  '01/07/2026','02/07/2026','03/07/2026','02/01/2026','01/06/2026','05/05/2026',
  '02/02/2026','02/03/2026','02/04/2026'
 ]);
 assert.equal(p.tasks[9].date,'02/05/2026');
 assert.ok(!p.tasks.some(t=>t.date.startsWith('01/')&&Number(t.month.slice(5))<=5));
 assert.ok(p.tasks.every(t=>t.date!=='10/07/2026'));
 const rotated=await planAdaptiveBackfill({...args,slot:2,maxDays:63});
 assert.equal(rotated.nearCompleteReserved,3);
 assert.notDeepEqual(rotated.tasks.slice(3,10),p.tasks.slice(3,10));
});

test('retomada adicional respeita lote pequeno e nao trata fase invalida como completa',async()=>{
 const now=new Date('2026-04-05T12:00:00Z');
 const cov=(date,phase,complete=true,invalid=0)=>({date,phase,complete,invalid,count:invalid});
 const months=new Map(['2026-01','2026-02','2026-03'].map(month=>[month,{month,coverage:[
  cov(month+'-01',1),cov(month+'-01',2,true,1),cov(month+'-01',3,false),
  cov(month+'-02',1),cov(month+'-02',2),cov(month+'-02',3)
 ]}]));
 const args={now,earliestMonth:'2026-01',slot:0,loadExisting:async m=>months.get(m)||null};
 const p=await planAdaptiveBackfill({...args,maxDays:63});
 assert.equal(p.nearCompleteEligibleMonths,0);assert.equal(p.nearCompleteReserved,0);
 assert.ok(p.tasks.some(t=>t.date==='01/01/2026'));
 assert.ok(!p.tasks.some(t=>t.date==='02/01/2026'));
 months.get('2026-02').coverage[1].invalid=0;
 months.get('2026-02').coverage[1].count=0;
 months.get('2026-03').coverage[1].invalid=0;
 months.get('2026-03').coverage[1].count=0;
 const small=await planAdaptiveBackfill({...args,maxDays:3});
 assert.equal(small.nearCompleteEligibleMonths,2);assert.equal(small.nearCompleteReserved,0);
 assert.equal(small.tasks.length,3);
 assert.equal(new Set(small.tasks.map(t=>t.date)).size,3);
 const regular=await planAdaptiveBackfill({...args,maxDays:21});
 assert.equal(regular.nearCompleteReserved,1);
 assert.equal(regular.tasks.length,21);
});


function historicalValueGap(month,invalid,{actual=invalid,complete=true}={}){
 const date=month+'-02';
 const phase=(date,phase,complete=true,invalid=0)=>({date,phase,complete,count:invalid,invalid});
 return {month,coverage:[
  ...[1,2,3].map(p=>phase(month+'-01',p)),
  phase(date,1),phase(date,2,complete,invalid),phase(date,3)
 ],documents:Array.from({length:actual},()=>({date,phase:2,cents:null}))};
}

test('uma das tres vagas adicionais favorece passivo de valores que cabe no teto diario',async()=>{
 const now=new Date('2026-07-10T12:00:00Z');
 const months=new Map([157,78,3,2,40,25].map((n,i)=>{
  const month='2026-'+String(i+1).padStart(2,'0');return [month,historicalValueGap(month,n)];
 }));
 const args={now,earliestMonth:'2026-01',slot:0,loadExisting:async month=>months.get(month)||null};
 const p=await planAdaptiveBackfill({...args,maxDays:63});
 assert.equal(p.nearCompleteEligibleMonths,6);
 assert.equal(p.nearCompleteValueEligibleMonths,2);
 assert.equal(p.nearCompleteValueReserved,1);
 assert.equal(p.nearCompleteReserved,3);
 assert.deepEqual(p.tasks.slice(0,5).map(x=>x.date),[
  '02/01/2026','01/07/2026','02/04/2026','02/02/2026','02/03/2026'
 ]);
 assert.equal(new Set(p.tasks.map(x=>x.date)).size,p.tasks.length);
 assert.ok(p.tasks.length<=63);
 assert.ok(p.tasks.every(x=>Object.keys(x).length===2));
 const small=await planAdaptiveBackfill({...args,maxDays:3});
 assert.equal(small.nearCompleteValueReserved,0);
 assert.equal(small.nearCompleteReserved,0);
});

test('reserva de menor passivo exige listagem concluida e contagem exata e nao duplica mes',async()=>{
 const now=new Date('2026-05-10T12:00:00Z');
 const months=new Map([
  ['2026-01',historicalValueGap('2026-01',24)],
  ['2026-02',historicalValueGap('2026-02',25)],
  ['2026-03',historicalValueGap('2026-03',2,{actual:1})],
  ['2026-04',historicalValueGap('2026-04',1,{complete:false})]
 ]);
 const p=await planAdaptiveBackfill({now,earliestMonth:'2026-01',slot:0,maxDays:63,
  loadExisting:async month=>months.get(month)||null});
 assert.equal(p.nearCompleteEligibleMonths,4);
 assert.equal(p.nearCompleteValueEligibleMonths,1);
 assert.equal(p.nearCompleteValueReserved,0);
 assert.equal(p.nearCompleteReserved,3);
 assert.deepEqual(p.tasks.slice(0,5).map(x=>x.date),[
  '02/01/2026','01/05/2026','02/02/2026','02/03/2026','02/04/2026'
 ]);
 assert.equal(new Set(p.tasks.map(x=>x.date)).size,p.tasks.length);
});


test('reserva temporaria de encerramento distribui quatro datas, sai apos listagem e preserva lote',async()=>{
 const now=new Date('2026-11-30T15:00:00Z'),data=new Map();
 const dates=(y)=>Array.from({length:20},(_,i)=>new Date(Date.UTC(y,11,27+i)).toISOString().slice(0,10));
 const pending=new Set(['2025-01-02','2025-01-04','2025-01-14','2026-01-01','2026-01-02','2026-01-09','2026-01-15']);
 for(const y of [2024,2025])for(const date of dates(y)){
  const month=date.slice(0,7),m=data.get(month)||{month,documents:[],coverage:[]};
  if(!pending.has(date))m.coverage.push({date,phase:2,complete:true,invalid:0,count:0});
  data.set(month,m);
 }
 const args={now,slot:0,maxDays:63,loadExisting:async m=>data.get(m)||null,prioritizeRapClosing:true};
 const first=await planAdaptiveBackfill(args);
 assert.equal(first.closingEligibleDates,7);assert.equal(first.closingReserved,4);
 assert.ok(first.tasks.length<=63);assert.equal(new Set(first.tasks.map(t=>t.date)).size,first.tasks.length);
 assert.ok(first.tasks.slice(0,8).some(t=>t.date==='02/01/2025'));
 assert.ok(first.tasks.slice(0,8).some(t=>t.date==='01/01/2026'));
 const recovered='2025-01-04';
 data.get(recovered.slice(0,7)).coverage.push({date:recovered,phase:2,complete:true,invalid:0,count:0});pending.delete(recovered);
 const final=await planAdaptiveBackfill(args);
 assert.equal(final.closingEligibleDates,6);assert.equal(final.closingReserved,6);
 assert.ok(final.tasks.length<=63);assert.equal(new Set(final.tasks.map(t=>t.date)).size,final.tasks.length);
 const ordinary=await planAdaptiveBackfill({...args,maxDays:21});
 assert.equal(ordinary.closingEligibleDates,6);assert.equal(ordinary.closingReserved,1);
 for(const date of pending)data.get(date.slice(0,7)).coverage.push({date,phase:2,complete:true,invalid:1,count:1});
 const next=await planAdaptiveBackfill(args);
 assert.equal(next.closingEligibleDates,0);assert.equal(next.closingReserved,0);
 const small=await planAdaptiveBackfill({...args,maxDays:3});
 assert.equal(small.closingReserved,0);
});
