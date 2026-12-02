/** Compara o mesmo mecanismo do navegador com o preflight sobre dados canônicos.
 * Somente contagens, tamanho aproximado e tempos locais; nunca valores ou IDs. */
import {performance} from 'node:perf_hooks';
import {createNdPilotSession,selectNdMovementScope,buildNdComparison,ND_COMPARISON_METRICS} from '../assets/nd-pilot.js';
import {inScopeNe} from './collection-scope.mjs';

const fields=['initial','issueYearReinforcement','issueYearAnnulment','priorYearReinforcement','priorYearAnnulment','priorYearCancellation'];
const sum=(rows,field)=>rows.reduce((n,r)=>n+r[field],0n);
const assertInvariant=ok=>{if(!ok)throw Error('ND pilot audit invariant failed');};
const millis=t=>Math.round((performance.now()-t)*100)/100;
function summary(result){
 return {commitments:result.commitments,eligible:result.eligible,items:result.items,groups:result.groups.length,movementMonths:result.months.length};
}
function checkComparison(result){
 assertInvariant(result.coverageByYear.reduce((n,y)=>n+y.commitments,0)===result.commitments&&
  result.coverageByYear.reduce((n,y)=>n+y.eligible,0)===result.eligible);
 if(result.status!=='available')return;
 for(const metric of Object.keys(ND_COMPARISON_METRICS)){
  const comparison=buildNdComparison(result,metric);
  assertInvariant(comparison.status==='available'&&sum(comparison.rows,'total')===sum(result.groups,metric));
  assertInvariant(comparison.maxCents===result.groups.reduce((max,g)=>g[metric]>max?g[metric]:max,0n));
  const cells=comparison.rows.flatMap(r=>r.cells.filter(c=>c.value!==null));
  assertInvariant(cells.length===result.groups.length&&cells.reduce((n,c)=>n+c.commitments,0)===result.eligible);
  for(const y of comparison.years){
   const expected=result.groups.filter(g=>g.year===y.year),actual=cells.filter(c=>c.year===y.year);
   const total=expected.length?sum(expected,metric):null;
   assertInvariant(y.value===total&&y.eligible===expected.reduce((n,g)=>n+g.members.length,0)&&
    y.eligible===actual.reduce((n,c)=>n+c.commitments,0));
   for(const row of comparison.rows){
    const g=expected.find(g=>g.code===row.code),c=row.cells.find(c=>c.year===y.year);
    assertInvariant(c.value===(g?g[metric]:null)&&c.commitments===(g?g.members.length:0)&&
     c.shareBasisPoints===(g&&total>0n?Number(g[metric]*10000n/total):null));
   }
  }
 }
}
function checkConservation(result){
 checkComparison(result);
 const members=result.groups.flatMap(g=>g.members);
 assertInvariant(new Set(members.map(m=>m.doc.id)).size===members.length&&members.length===result.eligible);
 for(const g of result.groups){
  assertInvariant(g.members.reduce((n,m)=>n+BigInt(m.referenceCents),0n)===g.updated);
  assertInvariant(fields.every(f=>sum(g.months,f)===g[f])&&sum(g.months,'netMovement')===g.updated);
  const scoped=selectNdMovementScope(result,{year:g.year,code:g.code});
  assertInvariant(scoped.status==='available'&&scoped.commitments===g.members.length&&scoped.groups===1&&
   scoped.months.length===g.months.length&&scoped.months.every((m,i)=>m.month===g.months[i].month&&
    [...fields,'netMovement'].every(f=>m[f]===g.months[i][f])));
 }
 assertInvariant(fields.every(f=>sum(result.groups,f)===sum(result.months,f))&&
  sum(result.groups,'updated')===sum(result.months,'netMovement'));
 if(result.status==='available'){
  const all=selectNdMovementScope(result);
  assertInvariant(all.commitments===result.eligible&&all.groups===result.groups.length&&all.months.length===result.months.length&&
   all.months.every((m,i)=>m.month===result.months[i].month&&[...fields,'netMovement'].every(f=>m[f]===result.months[i][f])));
  for(const code of new Set(result.groups.map(g=>g.code))){
   const expected=result.groups.filter(g=>g.code===code),scope=selectNdMovementScope(result,{code});
   assertInvariant(scope.groups===expected.length&&scope.commitments===expected.reduce((n,g)=>n+g.members.length,0)&&
    fields.every(f=>sum(scope.months,f)===sum(expected,f))&&sum(scope.months,'netMovement')===sum(expected,'updated'));
  }
 }
}
export function auditNdPilot({months,natureAudit,today,onEligible=()=>{}}){
 if(!months.length)return {status:'no_published_months',parity:null};
 // Reproduz a seleção de todos os documentos do recorte, sem filtros adicionais.
 const entries=months.flatMap(data=>data.documents.filter(doc=>doc.phase===1&&inScopeNe(doc.id)).map(doc=>({doc,data})));
 const compactJsonBytes=months.reduce((n,m)=>n+Buffer.byteLength(JSON.stringify(m),'utf8'),0);
 const start=performance.now();
 const session=createNdPilotSession({months,expectedMonths:months.map(m=>m.month),today});
 const cold=session.run({entries,phase:'1'}),coldMs=millis(start);
 assertInvariant(['available','no_eligible_commitments'].includes(cold.status));
 checkConservation(cold);
 for(const group of cold.groups)for(const member of group.members)onEligible(member.doc.id);
 const checked=session.stats().evaluatedIdentities;
 const canonical=natureAudit.years.map(y=>({year:String(y.year),total:y.ndd.commitments,eligible:y.ndd.monetaryPreflight.ndTechnicalCandidates,
  items:y.ndd.monetaryPreflight.ndTechnicalCandidateItems,codes:y.ndd.aggregationExperiment.nd.codes}));
 const total=k=>canonical.reduce((n,y)=>n+y[k],0);
 assertInvariant(cold.commitments===total('total')&&cold.eligible===total('eligible')&&cold.items===total('items')&&cold.groups.length===total('codes'));
 for(const y of canonical){
  const coverage=cold.coverageByYear.find(c=>c.year===y.year);
  assertInvariant((coverage?.commitments??0)===y.total&&(coverage?.eligible??0)===y.eligible);
 }
 // Consultas por exercício de identidade, com todas as observações carregadas.
 const warmStart=performance.now(),years=[];
 for(const y of canonical){
  const r=session.run({entries:entries.filter(e=>e.doc.id.slice(11,15)===y.year),phase:'1'});
  checkConservation(r);
  assertInvariant(r.commitments===y.total&&r.eligible===y.eligible&&r.items===y.items&&r.groups.length===y.codes);
  const groups=cold.groups.filter(g=>g.year===y.year);
  assertInvariant(groups.length===r.groups.length&&groups.every(g=>{
   const x=r.groups.find(k=>k.code===g.code);
   return x&&[...fields,'updated'].every(f=>g[f]===x[f]);
  }));
  years.push({year:Number(y.year),...summary(r)});
 }
 const warmYearQueriesMs=millis(warmStart);
 assertInvariant(session.stats().evaluatedIdentities===checked);
 return {status:'verified',parity:true,conservation:true,scopedMovementConservation:true,comparisonConservation:true,publishedMonths:months.length,compactJsonBytes,
  ...summary(cold),years,evaluatedIdentities:checked,newEligibilityChecksOnYearQueries:0,
  timing:{coldMs,warmYearQueriesMs,yearQueries:years.length,environment:'node_ci_not_browser'}};
}
