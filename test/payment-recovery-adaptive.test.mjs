import {test} from 'node:test';
import assert from 'node:assert/strict';
import {adaptPaymentRecovery,impactAttemptKey,summarizePaymentRelationRecovery,prioritizeRelatedImpacts,summarizeIndividualImpactProgress} from '../src/enrich-month.mjs';
const now=new Date('2026-12-01T16:00:00Z');
const pid=(year,n)=>'15845926422'+year+'OB'+String(n).padStart(6,'0');
const nid=(year,n)=>'15845926422'+year+'NE'+String(n).padStart(6,'0');
const doc=(id,phase,extra={})=>({id,phase,cents:100,date:id.slice(11,15)+'-01-10',...extra});
const month=(m,documents,relations=[])=>({month:m,documents,relations});
const task=(id,extra={})=>({kind:'payment',id,month:id.slice(11,15)+'-01',...extra});
test('R1 preserva reservas e distribui vagas comuns pelo passivo elegível, com piso anual',()=>{
 const rows=[month('2024-01',Array.from({length:2},(_,i)=>doc(pid(2024,i+1),3))),
  month('2025-01',Array.from({length:12},(_,i)=>doc(pid(2025,i+1),3))),
  month('2026-01',Array.from({length:4},(_,i)=>doc(pid(2026,i+1),3)))];
 const ns={kind:'liquidation',id:'ns'},hist={kind:'itemHistory',id:'hist'};
 const protectedTask=task(pid(2025,1)),rap=task(pid(2025,2),{rapRecovery:true}),review=task(pid(2025,3),{recheck:true});
 const tasks=[ns,protectedTask,...Array.from({length:8},(_,i)=>task(pid(2025,i+4))),hist,rap,review];
 const r=adaptPaymentRecovery(tasks,rows,{enabled:true,now,protectedIds:[protectedTask.id]});
 assert.equal(r.tasks.length,tasks.length);assert.equal(r.tasks[0],ns);assert.equal(r.tasks[1],protectedTask);
 assert.equal(r.tasks[10],hist);assert.equal(r.tasks[11],rap);assert.equal(r.tasks[12],review);
 assert.equal(new Set(r.tasks.map(t=>t.id)).size,r.tasks.length);
 assert.equal(r.summary.selected,8);assert.equal(r.summary.protected,3);
 for(const y of ['2024','2025','2026'])assert.ok(r.summary.byYear[y].selected>=1);
 assert.ok(r.summary.byYear[2025].selected>r.summary.byYear[2024].selected);
 assert.equal(r.summary.unfilledSlots,0);assert.ok(!JSON.stringify(r.summary).includes(pid(2025,4)));
});
test('R1 reserva pistas explícitas conhecidas nos dois sentidos, sem incluir origem ambígua, cooldown ou fora do recorte',()=>{
 const a=nid(2026,1),b=nid(2026,2),p=pid(2026,1),q=pid(2026,2),dup=pid(2026,3),cool=pid(2026,4);
 const rows=[month('2026-01',[doc(a,1,{relatedIds:[p]}),doc(b,1),doc(p,3),doc(q,3,{relatedIds:[b,b]}),doc(dup,3,{relatedIds:[a]}),doc(cool,3,{relatedIds:[a]}),
  ...Array.from({length:9},(_,i)=>doc(pid(2026,i+5),3)),doc('invalid-payment',3)]) ,
  month('2026-02',[doc(dup,3)])];
 const state={[impactAttemptKey(rows[0],cool,'payment')]:'2026-11-30'};
 const tasks=Array.from({length:8},(_,i)=>task(pid(2026,i+5)));
 const r=adaptPaymentRecovery(tasks,rows,{enabled:true,now,state,slot:0});
 assert.equal(r.summary.withKnownHints,2);assert.equal(r.summary.cooldown,1);assert.equal(r.summary.ambiguousOrInvalid,2);
 assert.equal(r.summary.selectedWithKnownHints,2);assert.ok(r.summary.reservedForHints<=2);
 assert.ok(!r.tasks.some(t=>[dup,cool,'invalid-payment'].includes(t.id)));
 assert.equal(r.summary.pending,r.summary.eligible+r.summary.cooldown+r.summary.ambiguousOrInvalid+r.summary.protected);
 assert.equal(adaptPaymentRecovery(tasks,rows,{enabled:false,now}).tasks,tasks);
});
test('R1 gira exercícios em lote pequeno e não inventa vagas quando o acervo elegível é insuficiente',()=>{
 const rows=[month('2024-01',[doc(pid(2024,1),3)]),month('2025-01',[doc(pid(2025,1),3)]),month('2026-01',[doc(pid(2026,1),3)])];
 const base=[task(pid(2024,1))];
 const years=[0,1,2].map(slot=>adaptPaymentRecovery(base,rows,{enabled:true,now,slot}).tasks[0].id.slice(11,15));
 assert.deepEqual(years,['2024','2025','2026']);
 const ns={kind:'liquidation',id:'ns'};
 const out=adaptPaymentRecovery([...base,task(pid(2025,2)),ns],rows.slice(0,1),{enabled:true,now});
 assert.equal(out.summary.unfilledSlots,1);assert.deepEqual(out.tasks,[base[0],ns]);
});
test('R1 mede pares únicos persistidos, perdas e origens recuperadas, sem confundir pistas com vínculos',()=>{
 const p=pid(2026,1),q=pid(2026,2),z=pid(2026,3),a=nid(2026,1),b=nid(2026,2),c=nid(2026,3);
 const checked=id=>doc(id,3,{paymentLinksChecked:true});
 const link=(from,to)=>({from,to,cents:100});
 const before=[month('2026-01',[checked(p),checked(q),doc(z,3,{relatedIds:[a]}),doc(a,1)],[link(p,a),link(p,a),link(q,b)])];
 const after=[month('2026-01',[checked(p),checked(q),checked(z),doc(a,1),doc(b,1)],[link(q,b),link(z,a),link(z,c)])];
 const r=summarizePaymentRelationRecovery(before,after,{requests:4});
 assert.equal(r.beforePairs,2);assert.equal(r.afterPairs,3);assert.equal(r.newPairs,2);assert.equal(r.lostPairs,1);
 assert.equal(r.netPairs,1);assert.equal(r.newPairsWithKnownOrigin,1);assert.equal(r.knownOriginsRecovered,1);
 assert.equal(r.newPairsPerRequest,.5);assert.equal(r.byYear['2026'].newPairs,2);
 assert.ok(!JSON.stringify(r).includes(p));assert.equal(summarizePaymentRelationRecovery(before,before).newPairsPerRequest,null);
});

test('R1 aceita espécies documentais de fase 3 reconhecidas pelo coletor canônico',()=>{
 const p='158459264222026NS000001',q=pid(2026,1),a=nid(2026,2);
 const rows=[month('2026-01',[doc(p,3),doc(q,3),doc(a,1)])];
 const r=adaptPaymentRecovery([task(q),task(p)],rows,{enabled:true,now});
 assert.equal(r.summary.eligible,2);assert.ok(r.tasks.some(t=>t.id===p));
 const after=[month('2026-01',[doc(p,3,{paymentLinksChecked:true}),doc(q,3),doc(a,1)],[{from:p,to:a,cents:100}])];
 assert.equal(summarizePaymentRelationRecovery(rows,after,{requests:1}).newPairsWithKnownOrigin,1);
});

test('R23 reserva consultas individuais na quota relacional sem deslocar contratos ou aumentar lote',()=>{
 const ns=n=>'158459264222026NS'+String(n).padStart(6,'0');
 const ne=nid(2026,1),contract=nid(2026,2),regular=nid(2026,3);
 const individual=[ns(1),ns(2),ns(3)],strong=ns(4),general=ns(5);
 const docs=[doc(ne,1,{relatedIds:individual}),doc(contract,1,{relatedIds:[strong]}),
  doc(regular,1,{relatedIds:[general]}),...individual.map(id=>doc(id,2,{date:'2026-01-11'})),
  doc(strong,2),doc(general,2),...Array.from({length:10},(_,i)=>doc(ns(i+10),2))];
 const m={...month('2026-01',docs),coverage:[{date:'2026-01-11',phase:2,complete:false,reason:'consulta_individual'}]};
 const base=Array.from({length:10},(_,i)=>({kind:'liquidation',id:ns(i+10),month:m.month}));
 const plan=prioritizeRelatedImpacts(base,[m],{now,slot:0,cguContracts:[{refs:[contract]}]});
 assert.equal(plan.tasks.length,base.length);
 assert.equal(plan.selected,4);
 assert.equal(plan.contractPriority,1);
 assert.equal(new Set(plan.tasks.map(t=>t.id)).size,base.length);
 for(const id of [...individual,strong])assert.ok(plan.protectedIds.includes(id));
 assert.deepEqual(summarizeIndividualImpactProgress(plan,plan.tasks,[m]),{
  eligible:3,prioritized:3,planned:3,inFirst120:3,priorityNotPreserved:0,
  states:{pending:3,checkedWithImpacts:0,checkedEmpty:0,missing:0,ambiguous:0},hintPairs:{expected:3,confirmed:0,unconfirmed:3},accountingReconciled:false});
 const after={...m,documents:m.documents.map(d=>individual.slice(0,2).includes(d.id)?{...d,liquidationLinksChecked:true}:d),
  relations:[{from:individual[0],to:ne,cents:100}]};
 const report=summarizeIndividualImpactProgress(plan,plan.tasks,[after]);
 assert.deepEqual(report.states,{pending:1,checkedWithImpacts:1,checkedEmpty:1,missing:0,ambiguous:0});
 assert.deepEqual(report.hintPairs,{expected:3,confirmed:1,unconfirmed:2});
 const wrong={...after,relations:[{from:individual[0],to:regular,cents:100}]};
 assert.equal(summarizeIndividualImpactProgress(plan,plan.tasks,[wrong]).hintPairs.confirmed,0);
 assert.ok(!JSON.stringify(report).includes(ne));
 const cooling={[impactAttemptKey(m,individual[0],'liquidation')]:'2026-11-30'};
 const retry=prioritizeRelatedImpacts(base,[m],{now,state:cooling,cguContracts:[{refs:[contract]}]});
 assert.ok(!retry.individualCandidateIds.includes(individual[0]));
 assert.ok(!retry.tasks.some(t=>t.id===individual[0]));
});
