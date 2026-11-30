import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createBudgetComparisonPreflight} from '../src/budget-comparison-preflight.mjs';
import {buildIntegratedIndex} from '../assets/integrated-trajectory.js';
import {auditBudgetCrosswalk} from '../assets/budget-crosswalk.js';
const today='2026-01-04';
const id=(year,type,n)=>'15845900001'+year+type+String(n).padStart(6,'0');
const metrics=['initial','updated','committed','liquidated','paid'];
const money=n=>Object.fromEntries(metrics.map(k=>[k,n]));
const nature={action:'20RL - Acao',program:'5112 - Programa',group:'3 - Grupo'};
const ne={id:id(2026,'NE',1),date:'2026-01-01',phase:1,cents:100,nature,itemsDetailVersion:2};
const ns={id:id(2026,'NS',1),date:'2026-01-02',phase:2,cents:100,nature,liquidationLinksChecked:true};
const ob={id:id(2026,'OB',1),date:'2026-01-03',phase:3,cents:100,nature,paymentLinksChecked:true};
const annual={source:'SIOP',uo:'26422',years:[{year:2026,sourceDate:'2026-01-03',method:'sparql_decimal',items:1,cents:money(100)}]};
const details={source:'SIOP',uo:'26422',method:'sparql_decimal',years:[{year:2026,sourceDate:'2026-01-03',rows:[{action:'20RL',program:'5112',group:'3',items:1,cents:money(100)}]}]};
const item={seq:1,cents:100,historyChecked:true,historyCheckedAt:'2026-01-03',movements:[{type:'original',date:'2026-01-01',cents:100}]};
const components={liquidatedCents:100,paidCents:100,rpInscribedCents:0,rpCancelledCents:0,rpPaidCents:0,rowCount:1,repeatedRows:0};
const edge=(doc,fields=components)=>({from:doc.id,to:ne.id,cents:100,impactComponents:fields});
const coverage=Array.from({length:3},(_,i)=>[1,2,3].map(phase=>({date:'2026-01-0'+(i+1),phase,complete:true,invalid:0}))).flat();
function run({docs=[ne,ns,ob],relations=[edge(ns),edge(ob)],items=[item],checks=coverage,observations=[],reference=annual,detail=details,now=today}={}){
 const months=[{month:'2026-01',unit:'158459',documents:docs,relations,coverage:checks,itemsByDocument:{[ne.id]:items},phaseObservations:observations}];
 const index=buildIntegratedIndex({months,today:now});
 const coverageByYear={2026:{closedDays:3,completeDays:3,partialDays:0,missingDays:0}};
 return auditBudgetCrosswalk({index,annual:reference,details:detail,coverageByYear,
  createObserver:crosswalk=>createBudgetComparisonPreflight({months,index,crosswalk,coverageByYear,today:now})}).comparisonPreflight;
}
test('janela alinhada e evidencia interna nunca autorizam comparacao contabil',()=>{
 const r=run(),y=r.years[0];
 assert.equal(y.windowEnd,'2026-01-03');assert.equal(y.expectedDays,3);
 for(const p of Object.values(y.phases)){
  assert.equal(p.days.complete,3);assert.equal(p.observed,1);
  assert.equal(p.allTechnicalGates,1);
  assert.deepEqual(p.blocking,['budget_origin_not_proven','accounting_semantics_not_homologated']);
  assert.equal(p.monetaryComparisonAuthorized,false);
 }
 assert.equal(r.monetaryComparisonAuthorized,false);
 assert.ok(!JSON.stringify(r).includes(ne.id));
 assert.ok(!JSON.stringify(r).includes('cents'));
});
test('cobertura ambigua, componentes RAP e diferenca de valor bloqueiam independentemente',()=>{
 const r=run({checks:coverage.filter(c=>c.date!=='2026-01-02'),observations:[{id:ob.id,date:ob.date,phase:2}],
  relations:[edge(ns,{...components,liquidatedCents:99}),edge(ob,{...components,rpPaidCents:1})]});
 const p=r.years[0].phases;
 assert.equal(p[2].days.missing,1);assert.equal(p[2].days.overlap,1);
 assert.equal(p[2].valueEvidence.impact_component_mismatch,1);
 assert.equal(p[3].valueEvidence.rap_components_observed,1);
 assert.equal(p[3].blockers.identity_or_observation_ambiguous,1);
 assert.equal(p[2].allTechnicalGates,0);
 assert.equal(p[3].allTechnicalGates,0);
});
test('data atual e posterior a referencia nao entram na janela; catalogo ausente nao vira zero',()=>{
 const r=run({now:'2026-01-03'}),y=r.years[0];
 assert.equal(y.windowEnd,'2026-01-02');assert.equal(y.sourceDayClosed,false);
 assert.equal(y.phases[3].outsideWindow,1);assert.equal(y.phases[3].inWindow,0);
 assert.ok(y.phases[3].blocking.includes('source_date_not_aligned'));
 const missing=run({reference:null,detail:null}).years[0];
 assert.equal(missing.windowEnd,null);assert.equal(missing.expectedDays,0);
 assert.equal(missing.phases[1].outsideWindow,1);
 assert.ok(missing.phases[1].blocking.includes('calendar_incomplete_or_ambiguous'));
});
test('historico antigo e impactos sem componentes nao passam gates',()=>{
 const r=run({items:[{...item,historyCheckedAt:'2026-01-02'}],relations:[{from:ns.id,to:ne.id,cents:100},edge(ob)]});
 assert.equal(r.years[0].phases[1].valueEvidence.history_window_unverified,1);
 assert.equal(r.years[0].phases[2].valueEvidence.components_unavailable,1);
});
