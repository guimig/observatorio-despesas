import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildRapTrajectories,summarizeRapLocalReadiness} from '../assets/rap-trajectory.js';
import {prioritizeRapComponentRecovery,consistentRapRecovery} from '../src/enrich-month.mjs';
const ne='158459264222025NE000001',ns='158459264222025NS000001',ob='158459264222026OB000001',now=new Date('2026-12-02T15:00:00Z');
const c={rowCount:1,repeatedRows:0,liquidatedCents:0,paidCents:0,rpInscribedCents:0,rpCancelledCents:0,rpPaidCents:100};
const regular={...c,liquidatedCents:100,rpPaidCents:0};
const owner={id:ne,phase:1,date:'2025-12-01',itemsDetailVersion:2,cents:100};
const liq={id:ns,phase:2,date:'2025-12-03',liquidationLinksChecked:true,cents:100};
const payment={id:ob,phase:3,date:'2026-01-03',paymentLinksChecked:true,cents:100};
const history=[{seq:1,historyChecked:true,movements:[{date:'2025-12-31',operation:'INSCRICAO EM RP',type:'other',cents:100}]}];
const month=(month,documents,relations,itemsByDocument={})=>({month,unit:'158459',documents,relations,itemsByDocument,coverage:[]});
const fixture=(component=null)=>[month('2025-12',[owner,liq],[{from:ns,to:ne,cents:100,...(component?{impactComponents:component}:{})}],{[ne]:history}),
 month('2026-01',[payment],[{from:ob,to:ne,cents:100,impactComponents:c}])];
const build=months=>buildRapTrajectories(months,{today:'2026-12-02'});
test('R7 distingue última lacuna de impacto regular e completude local da cobertura global',()=>{
 const a=fixture(),r=build(a).get(ne);
 assert.deepEqual(r.readiness.localReasons,['impacts_incomplete']);assert.deepEqual(r.readiness.lastImpactGap,{id:ns,phase:2,status:'unavailable',relevant:false});
 const report=summarizeRapLocalReadiness(build(a));
 assert.equal(report.localStatus.last_other_impact_gap,1);assert.equal(report.withGlobalCoverageGap,1);
 const full=summarizeRapLocalReadiness(build(fixture(regular)));
 assert.equal(full.localStatus.local_complete,1);assert.equal(full.withGlobalCoverageGap,1);
 assert.equal(full.accountingReady,false);assert.ok(!JSON.stringify(report).includes(ne));
});
test('R7 não declara última lacuna quando há repetição, origem ambígua ou só identidade relacionada',()=>{
 const a=fixture();a[0].itemsByDocument[ne]=[{seq:1,historyChecked:true,movements:[...history[0].movements,...history[0].movements]}];
 assert.equal(build(a).get(ne).readiness.lastImpactGap,null);
 const b=fixture();b[0].relations=[];b[0].documents[1]={...liq,relatedIds:[ne]};
 assert.equal(build(b).get(ne).readiness.lastImpactGap,null);
 const d=fixture();d[1].documents.push(owner);
 assert.equal(build(d).get(ne).readiness.lastImpactGap,null);
});
test('R7 reutiliza reserva RAP para fechar impacto no exercício da NE, preservando proteções',()=>{
 const a=fixture(),entries=build(a),tasks=Array.from({length:5},(_,i)=>({kind:'liquidation',id:'other'+i,month:'2026-01'}));
 const r=prioritizeRapComponentRecovery(tasks,a,{now,slot:0,rapTrajectories:entries,protectedIds:['other4']});
 assert.equal(r.tasks.length,tasks.length);assert.ok(r.tasks.some(t=>t.id===ns&&t.rapRecovery));assert.ok(r.tasks.some(t=>t.id==='other4'));
 assert.equal(r.summary.eligibleAdditionalSameExercisePairs,1);assert.equal(r.summary.selectedPotentialOtherImpactGap,1);
 assert.equal(r.summary.selectedPotentialLastImpactGap,1);
 assert.ok(!JSON.stringify(r.summary).includes(ns));
 const off=prioritizeRapComponentRecovery(tasks,a,{now,slot:0,rapTrajectories:entries,protectedIds:[ns]});
 assert.ok(!off.tasks.some(t=>t.id===ns));
 assert.equal(consistentRapRecovery(a[0].relations,[{...a[0].relations[0],cents:99,impactComponents:regular}]),false);
});
test('R7 prioriza componente explícito parcial do mesmo exercício sem inferir saldo',()=>{
 const same='158459264222025OB000002',a=fixture(regular);
 a[0].documents.push({id:same,phase:3,date:'2025-12-30',paymentLinksChecked:true,cents:100});
 a[0].relations.push({from:same,to:ne,cents:100,impactComponents:{...c,rpCancelledCents:null}});
 const entries=build(a),row=entries.get(ne);
 assert.equal(row.readiness.lastImpactGap?.id,same);assert.equal(row.balanceCents,null);
 const tasks=Array.from({length:5},(_,i)=>({kind:'payment',id:'p'+i,month:'2026-01'}));
 const r=prioritizeRapComponentRecovery(tasks,a,{now,slot:0,rapTrajectories:entries});
 assert.equal(r.summary.eligibleAdditionalSameExercisePairs,1);assert.ok(r.tasks.some(t=>t.id===same));
});
