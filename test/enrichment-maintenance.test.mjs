import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planEnrichmentAcrossMonths,planDetailRechecks,detailKey,historyExecutionEvidence,summarizeHistoryExecution,summarizeImpactBacklog,prioritizePaymentBacklog,summarizeEnrichmentProductivity} from '../src/enrich-month.mjs';
import {mergeMonth,emptyMonth,applyDocumentEnrichment} from '../src/store.mjs';
import {planAdaptiveBackfill} from '../src/backfill-adaptive.mjs';
import {resolvePaymentLinks} from '../src/enrich-cgu.mjs';
const now=new Date('2026-11-24T15:00:00Z');
const m=(month,phase,id,cents=100)=>mergeMonth(emptyMonth(month),month,[{documents:[{id,date:month+'-01',phase,cents}],links:[],coverage:{date:month+'-01',phase,complete:true,count:1,invalid:0}}],now).data;
const ns='158459264222024NS000001',ob='158459264222025OB000001',ne='158459264222024NE000001';
test('distribui cotas globais entre meses e alterna tipos de enriquecimento',()=>{
 const a=m('2024-01',2,ns),b=m('2025-01',3,ob),c=m('2024-02',1,ne);
 const plan=planEnrichmentAcrossMonths([a,b,c],{now,slot:0,maxLiquidations:1,maxPayments:1,maxItems:1});
 assert.deepEqual(plan.map(x=>x.kind),['liquidation','payment','items']);
 assert.equal(new Set(plan.map(x=>x.month)).size,3);
});
test('vinculos confirmados retornam a fila apos 30 dias, cache depende dos centavos',()=>{
 const a=m('2024-01',2,ns);
 const checked=applyDocumentEnrichment(a,ns,{kind:'liquidation',links:[{from:ns,to:ne,cents:100}]},now).data;
 const key=detailKey(checked,ns,'liquidation');
 assert.equal(planDetailRechecks(checked,{now}).liquidation.length,1);
 assert.equal(planDetailRechecks(checked,{now,state:{[key]:'2026-11-23'}}).liquidation.length,0);
 assert.equal(planDetailRechecks(checked,{now,state:{[key]:'2026-10-01'}}).liquidation.length,1);
 assert.equal(planEnrichmentAcrossMonths([checked],{now,historyState:{[key]:'2026-11-23'}},{review:true}).length,0);
 assert.equal(applyDocumentEnrichment(checked,ns,{kind:'liquidation',links:[{from:ns,to:ne,cents:100}]},now).changed,false);
 const b=structuredClone(checked);b.documents[0].cents++;
 assert.notEqual(detailKey(b,ns,'liquidation'),key);
});
test('pagamento confirmado nao perde relacoes por resposta vazia e item nao perde sequencial por reconsulta',()=>{
 const b=m('2025-01',3,ob);
 const checked=applyDocumentEnrichment(b,ob,{kind:'payment',links:[{from:ob,to:ne,cents:100}]},now).data;
 assert.throws(()=>applyDocumentEnrichment(checked,ob,{kind:'payment',links:[]},now));
 const a=m('2024-01',1,ne);
 const detail=applyDocumentEnrichment(a,ne,{kind:'items',items:[{seq:1,cents:100}]},now).data;
 assert.throws(()=>applyDocumentEnrichment(detail,ne,{kind:'items',items:[],recheck:true},now));
 assert.equal(applyDocumentEnrichment(detail,ne,{kind:'items',items:[{seq:1,cents:101}],recheck:true},now).data.itemsByDocument[ne][0].cents,101);
});
test('orcamento e repassado a paginacao dos impactos',async()=>{
 const budget={};let calls=0;
 const r=await resolvePaymentLinks(ob,{token:'test',budget,request:async(id,page,opts)=>{calls++;assert.equal(opts.budget,budget);return []}});
 assert.equal(r.ok,true);assert.equal(calls,1);
});
test('backfill prioriza lacunas da issue, ignora dia completo e nao duplica tarefas',async()=>{
 const complete={month:'2026-10',coverage:[1,2,3].map(phase=>({date:'2026-10-14',phase,complete:true,invalid:0}))};
 const plan=await planAdaptiveBackfill({now,slot:0,maxDays:5,priorityDates:['2026-10-14','2026-10-15','2026-10-16','2023-12-31'],loadExisting:async m=>m==='2026-10'?complete:null});
 assert.deepEqual(plan.tasks.slice(0,3).map(t=>t.date),['01/01/2024','15/10/2026','16/10/2026']);
 assert.equal(new Set(plan.tasks.map(t=>t.date)).size,plan.tasks.length);
 assert.ok(!plan.tasks.some(t=>t.date==='14/10/2026'||t.date==='31/12/2023'));
});


test('execucao de historicos RAP distingue reserva, origem e resultados sem identificadores',()=>{
 const h=(n,year=2025,priority='rap_history')=>({kind:'itemHistory',id:'15845926422'+year+'NE'+String(n).padStart(6,'0'),seq:1,chronologyPriority:priority});
 const tasks=[h(1),h(2),h(3),h(4,2024),h(5,2025,'finish_group'),h(6,2024,'catalog_followup'),
  {kind:'payment',id:ob}];
 const event={operation:'INSCRIÇÃO EM RP',date:'2026-01-10',quantity:'1',unitPrice:'100',cents:10000};
 const checked={historyChecked:true,movements:[event]};
 const outcomes=new Map([[tasks[0],historyExecutionEvidence({},checked)],
  [tasks[1],{status:'failed'}],[tasks[2],{status:'skipped'}],
  [tasks[4],historyExecutionEvidence(checked,checked)],
  [tasks[5],historyExecutionEvidence({}, {historyChecked:true,movements:[]})]]);
 const r=summarizeHistoryExecution(tasks,outcomes);
 assert.equal(r.priority.planned,4);assert.equal(r.priority.attempted,2);
 assert.equal(r.priority.completed,1);assert.equal(r.priority.failed,1);
 assert.equal(r.priority.skipped,1);assert.equal(r.priority.notAttempted,1);
 assert.equal(r.priority.newlyChecked,1);assert.equal(r.priority.withInscription,1);
 assert.equal(r.priority.firstItemInscription,1);
 assert.equal(r.priority.byYear['2025'].planned,3);
 assert.equal(r.priority.byYear['2024'].notAttempted,1);
 assert.equal(r.other.completed,2);assert.equal(r.other.withInscription,1);
 assert.equal(r.other.firstItemInscription,0);assert.equal(r.other.newlyChecked,1);
 assert.ok(!JSON.stringify(r).includes(tasks[0].id));
 assert.ok(!JSON.stringify(r).includes(event.operation));
 assert.ok(!JSON.stringify(r).includes('10000'));
});
test('primeira observacao qualificada no item exige checkpoint e nao conta repeticoes como inscricoes novas',()=>{
 const event={operation:'INSCRIÇÃO EM RP',date:'2026-01-10',quantity:'1',unitPrice:'100',cents:10000};
 const checked={historyChecked:true,movements:[event,event]};
 assert.deepEqual(historyExecutionEvidence({},checked),{status:'completed',newlyChecked:true,withInscription:true,firstItemInscription:true});
 assert.equal(historyExecutionEvidence(checked,checked).firstItemInscription,false);
 assert.equal(historyExecutionEvidence({}, {historyChecked:false,movements:[event]}).withInscription,false);
 assert.equal(historyExecutionEvidence({}, {historyChecked:true,movements:[{operation:'INSCRIÇÃO'}]}).withInscription,false);
 const empty=summarizeHistoryExecution([],new Map());
 assert.equal(empty.priority.planned,0);assert.deepEqual(empty.other.byYear,{});
});

test('passivo de impactos conta identidade uma vez e nao confunde consulta concluida com vinculo existente',()=>{
 const a=m('2024-01',2,ns),b=m('2025-01',3,ob);
 const checked=applyDocumentEnrichment(b,ob,{kind:'payment',links:[]},now).data;
 assert.deepEqual(summarizeImpactBacklog([a,b,b]),{liquidation:{documents:1,pending:1},payment:{documents:1,pending:1}});
 assert.equal(summarizeImpactBacklog([a,checked]).payment.pending,0);
});
test('passivo desproporcional prioriza pagamento sem alterar vagas NE, reservas ou cotas',()=>{
 const task=(kind,i,extra={})=>({kind,id:kind+i,month:'2026-11',...extra});
 const tasks=[];
 for(let i=0;i<52;i++){
  if(i<20)tasks.push(task('items',i));
  if(i<32)tasks.push(task('itemHistory',i));
  if(i<42)tasks.push(task('liquidation',i,i===25?{rapRecovery:true}:i===41?{recheck:true}:{}));
  tasks.push(task('payment',i,i===51?{recheck:true}:{}));
 }
 const before=tasks.slice(),backlog={payment:{pending:6046},liquidation:{pending:612}};
 const result=prioritizePaymentBacklog(tasks,backlog,{enabled:true,maxLiquidations:40,protectedIds:['liquidation30','payment49']});
 assert.ok(result.summary.shiftedPayments>0);
 assert.equal(result.summary.liquidationReserve,20);
 assert.ok(result.summary.previewFirst120.after.payment>result.summary.previewFirst120.before.payment);
 assert.equal(result.tasks.length,tasks.length);assert.equal(new Set(result.tasks).size,tasks.length);
 assert.deepEqual(tasks,before);
 assert.ok(tasks.every(t=>result.tasks.includes(t)));
 let liq=0;
 for(let i=0;i<tasks.length;i++){
  const t=tasks[i];if(t.kind==='liquidation')liq++;
  if(t.kind==='items'||t.kind==='itemHistory'||t.kind==='liquidation'&&liq<=20||t.recheck||t.rapRecovery||['liquidation30','payment49'].includes(t.id))
   assert.equal(result.tasks[i],t);
 }
 // O rodizio das tarefas comuns permanece dentro de cada fase; os
 // protegidos conservam a sua posicao original, não a ordem relativa
 // aos comuns que puderam ser adiantados.
 const ordinary=t=>!t.recheck&&!t.rapRecovery&&!['liquidation30','payment49'].includes(t.id);
 for(const k of ['payment','liquidation'])
  assert.deepEqual(result.tasks.filter(t=>t.kind===k&&ordinary(t)),tasks.filter(t=>t.kind===k&&ordinary(t)));
});
test('modo manual, passivo pequeno ou equilibrado preserva a fila original',()=>{
 const tasks=[{kind:'liquidation',id:'l'},{kind:'payment',id:'p'}];
 for(const [enabled,payment,liquidation] of [[false,6000,600],[true,99,1],[true,399,100],[true,0,0]]){
  const result=prioritizePaymentBacklog(tasks,{payment:{pending:payment},liquidation:{pending:liquidation}},{enabled});
  assert.equal(result.tasks,tasks);assert.equal(result.summary.eligible,false);
 }
 const r=prioritizePaymentBacklog(tasks,{payment:{pending:100},liquidation:{pending:0}},{enabled:true,maxLiquidations:1});
 assert.equal(r.summary.eligible,true);assert.deepEqual(r.tasks,tasks);
});

const productivityFixture=()=>({
 phaseResults:{
  payment:{attempted:48,successes:48,errors:0,requests:96,changed:48,newlyChecked:46,newlyCheckedWithOrigin:46},
  liquidation:{attempted:20,successes:20,errors:0,requests:40,changed:20,newlyChecked:10,newlyCheckedWithOrigin:10},
  items:{attempted:20,successes:20,errors:0,requests:40,changed:20},
  itemHistory:{attempted:32,successes:32,errors:0,requests:64,changed:30}
 },
 snapshot:{requests:240,elapsedMs:359094,stopReason:'request_budget'},
 beforeImpacts:{payment:{pending:6588},liquidation:{pending:618}},
 afterImpacts:{payment:{pending:6542},liquidation:{pending:608}},
 catalogRecovery:{recovered:20,empty:0},historyRecovery:{newlyChecked:30,empty:0}
});
test('C1 reproduz produtividade da rodada real por tipo sem confundir evidencias',()=>{
 const r=summarizeEnrichmentProductivity(productivityFixture());
 assert.equal(r.requests,240);assert.equal(r.phaseRequests,240);assert.equal(r.otherRequests,0);
 assert.equal(r.requestAccountingConsistent,true);
 assert.equal(r.phases.payment.newlyCheckedPer100Requests,47.9);
 assert.equal(r.phases.payment.netPendingReduction,46);
 assert.equal(r.phases.liquidation.newlyCheckedPer100Requests,25);
 assert.equal(r.phases.items.firstCatalogsWithItemsPer100Requests,50);
 assert.equal(r.phases.itemHistory.newlyCheckedPer100Requests,46.9);
 assert.equal(r.frequencyIncreaseAuthorized,false);
});
test('C1 distingue reconsulta, vazio confirmado, passivo crescente e sondagem',()=>{
 const f=productivityFixture();
 f.phaseResults={payment:{attempted:3,successes:3,requests:8,newlyChecked:2,newlyCheckedWithOrigin:1,newlyCheckedNoOrigin:1}};
 f.snapshot.requests=10;f.afterImpacts.payment.pending=6590;
 f.catalogRecovery={recovered:0,empty:0};f.historyRecovery={newlyChecked:0,empty:0};
 const r=summarizeEnrichmentProductivity(f);
 assert.equal(r.otherRequests,2);assert.equal(r.phases.payment.newlyCheckedWithoutLinks,1);
 assert.equal(r.phases.payment.newlyCheckedPer100Requests,25);
 assert.equal(r.phases.payment.newlyCheckedWithLinksPer100Requests,12.5);
 assert.equal(r.phases.payment.netPendingReduction,-2);
 assert.equal(r.phases.liquidation.newlyCheckedPer100Requests,null);
 assert.equal(r.phases.items.firstCatalogsWithItemsPer100Requests,null);
 f.snapshot.requests=7;
 const invalid=summarizeEnrichmentProductivity(f);
 assert.equal(invalid.requestAccountingConsistent,false);assert.equal(invalid.otherRequests,null);
});

test('C2: ajuste extremo preserva reservas RAP/contratos, revisoes, cotas e ordem intrafase',()=>{
 const tasks=[];
 for(let i=0;i<52;i++){
  if(i<20)tasks.push({kind:'items',id:'i'+i});
  if(i<32)tasks.push({kind:'itemHistory',id:'h'+i});
  if(i<42)tasks.push({kind:'liquidation',id:'l'+i,...(i<8?{recheck:true,rapRecovery:true}:i===10?{recheck:true}:{})});
  tasks.push({kind:'payment',id:'p'+i,...(i===51?{recheck:true}:{})});
 }
 const backlog={payment:{pending:6578},liquidation:{pending:483}};
 const options={enabled:true,maxLiquidations:40,protectedIds:['p4','l25']};
 const baseline=prioritizePaymentBacklog(tasks,backlog,options);
 const shifted=prioritizePaymentBacklog(tasks,backlog,{...options,allowExtremeShift:true});
 const proof=shifted.summary.extremeAdjustment;
 assert.equal(proof.eligible,true);assert.equal(proof.applied,true);
 assert.ok(proof.extraPaymentsInPrefix>0&&proof.extraPaymentsInPrefix<=4);
 assert.ok(shifted.summary.previewFirst120.after.liquidation>=16);
 assert.ok(proof.ordinaryLiquidationsAfter>=Math.min(8,proof.ordinaryLiquidationsBefore));
 assert.equal(proof.frequencyIncreaseAuthorized,false);
 assert.equal(shifted.tasks.length,tasks.length);
 assert.equal(new Set(shifted.tasks).size,tasks.length);
 assert.ok(tasks.every(t=>shifted.tasks.includes(t)));
 const fixed=t=>t.kind==='items'||t.kind==='itemHistory'||t.recheck||t.rapRecovery||options.protectedIds.includes(t.id);
 for(let i=0;i<tasks.length;i++)if(fixed(tasks[i]))assert.equal(shifted.tasks[i],tasks[i]);
 for(const kind of ['liquidation','payment'])
  assert.deepEqual(shifted.tasks.filter(t=>t.kind===kind&&!fixed(t)),baseline.tasks.filter(t=>t.kind===kind&&!fixed(t)));
});
test('C2: sem desproporcao extrema, com fila pequena ou sem ativacao, conserva planejamento anterior',()=>{
 const tasks=Array.from({length:40},(_,i)=>[{kind:'liquidation',id:'l'+i},{kind:'payment',id:'p'+i}]).flat();
 for(const [p,l,allow,max] of [[900,10,true,40],[6000,601,true,40],[6000,100,false,40],[6000,100,true,20]]){
  const backlog={payment:{pending:p},liquidation:{pending:l}};
  const options={enabled:true,maxLiquidations:max};
  const base=prioritizePaymentBacklog(tasks,backlog,options);
  const result=prioritizePaymentBacklog(tasks,backlog,{...options,allowExtremeShift:allow});
  assert.deepEqual(result.tasks,base.tasks);
  assert.equal(result.summary.extremeAdjustment.applied,false);
 }
});
test('C2: sem pagamentos adicionais no prefixo de 120, nao reduzir reserva',()=>{
 const tasks=Array.from({length:40},(_,i)=>[{kind:'liquidation',id:'l'+i},{kind:'payment',id:'p'+i}]).flat();
 const result=prioritizePaymentBacklog(tasks,{payment:{pending:6578},liquidation:{pending:483}},{enabled:true,allowExtremeShift:true});
 assert.equal(result.summary.extremeAdjustment.eligible,true);
 assert.equal(result.summary.extremeAdjustment.applied,false);
 assert.equal(result.summary.liquidationReserve,20);
});
