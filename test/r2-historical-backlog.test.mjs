import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planAdaptiveBackfill,summarizeHistoricalBacklog} from '../src/backfill-adaptive.mjs';
const full=(date)=>[1,2,3].map(phase=>({date,phase,complete:true,invalid:0,count:0}));
const make=(month,closed,missing=[],partial={})=>({month,documents:[],coverage:Array.from({length:closed},(_,i)=>i+1).flatMap(day=>{
 const date=month+'-'+String(day).padStart(2,'0');
 return missing.includes(day)?[]:partial[day]||full(date);
})});
test('R2 contabiliza calendário encerrado, ausência e falhas de fase sem confundir valor com listagem',()=>{
 const now=new Date('2024-03-03T16:00:00Z'),date='2024-02-29';
 const feb=make('2024-02',29,[1],{29:full(date).map(c=>c.phase===2?{...c,invalid:1,count:1}:c)});
 feb.documents.push({phase:2,date,cents:null});
 const mar=make('2024-03',2,[],{1:[{date:'2024-03-01',phase:1,complete:false,invalid:0,count:0}]});
 const r=summarizeHistoricalBacklog([feb,mar],{now,earliestMonth:'2024-01'});
 assert.equal(r.closedDays,62);assert.equal(r.completeDays,28);assert.equal(r.missingDays,32);
 assert.equal(r.partialDays,2);assert.equal(r.pendingDays,34);assert.equal(r.pendingPhases,100);
 assert.equal(r.onePhasePendingDays,1);assert.equal(r.resumableLiquidationValueOnlyDays,1);
 assert.deepEqual(r.byPhase[1],{missingListing:32,partialListing:1,invalidValues:0});
 assert.deepEqual(r.byPhase[2],{missingListing:33,partialListing:0,invalidValues:1});
 assert.equal(r.byYear['2024'].pendingDays,34);
});
test('R2 prioriza passivo de 2024 sem retirar reservas recentes ou ampliar lote',async()=>{
 const now=new Date('2025-02-05T16:00:00Z');
 const rows=[make('2024-11',30,Array.from({length:25},(_,i)=>i+1)),make('2024-12',31,Array.from({length:25},(_,i)=>i+1)),
  make('2025-01',31,[1,2,3,4,5,6,7,8,9]),make('2025-02',4,[1,2])];
 const options={now,earliestMonth:'2024-11',loadExisting:async m=>rows.find(x=>x.month===m)||null,
  slot:0,maxDays:12,prioritizeCurrent:true,priorityDates:['2025-01-04']};
 const a=await planAdaptiveBackfill(options),b=await planAdaptiveBackfill({...options,balanceHistoricalBacklog:true});
 assert.equal(b.tasks.length,12);assert.equal(new Set(b.tasks.map(t=>t.date)).size,12);
 assert.deepEqual(b.tasks.slice(0,b.balance.preservedPriorityDays),a.tasks.slice(0,b.balance.preservedPriorityDays));
 assert.deepEqual(b.balance.baselineByYear,a.balance.selectedByYear);
 assert.ok(b.balance.selectedByYear['2024']>a.balance.selectedByYear['2024']);
 assert.ok(b.balance.selectedByYear['2025']>=3);assert.equal(b.backlog.pendingDays,61);
 assert.ok(b.tasks.some(t=>t.date==='04/01/2025'));
});
test('R2 mantém alternância de referências ativas e modo padrão',async()=>{
 const now=new Date('2025-02-05T16:00:00Z'),options={now,earliestMonth:'2024-12',slot:1,maxDays:12,
  priorityYears:['2025'],prioritize:true,prioritizeCurrent:true,prioritizeRapClosing:true};
 const a=await planAdaptiveBackfill(options),b=await planAdaptiveBackfill({...options,balanceHistoricalBacklog:true});
 assert.deepEqual(b.tasks,a.tasks);assert.equal(b.balance.applied,false);assert.equal(b.balance.reason,'reference_priority_preserved');
});
test('R2 completa fila pequena sem duplicar datas, respeita ano atual e lista encerrada',async()=>{
 const now=new Date('2025-01-03T16:00:00Z'),rows=[make('2024-12',31,[31]),make('2025-01',2,[2])];
 const options={now,earliestMonth:'2024-12',loadExisting:async m=>rows.find(x=>x.month===m),maxDays:63,slot:2,balanceHistoricalBacklog:true};
 const r=await planAdaptiveBackfill(options);
 assert.equal(r.backlog.pendingDays,2);assert.equal(r.tasks.length,2);
 assert.deepEqual(new Set(r.tasks.map(t=>t.date)),new Set(['31/12/2024','02/01/2025']));
 assert.equal(r.balance.selectedByYear['2024'],1);assert.equal(r.balance.selectedByYear['2025'],1);
});
