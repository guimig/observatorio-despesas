/** Diagnostico do mesmo grafo da interface, sem API ou dados pessoais nos logs. */
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {diagnoseCoverage,auditBaseline} from './diagnose-coverage.mjs';
import {buildIntegratedIndex,summarizeIntegratedCoverage} from '../assets/integrated-trajectory.js';
import {inScopeMonth,inScopePurchaseId} from './collection-scope.mjs';
import {referencedAtaIds} from './collect-pncp-ata-participants.mjs';
import {auditCguOriginRecovery} from './cgu-origin-recovery-audit.mjs';
export {auditCguOriginRecovery} from './cgu-origin-recovery-audit.mjs';
import {validateManifest,validateMonth} from './store.mjs';
import {validateBudgetHistory} from './budget-history-store.mjs';
import {commonReference} from '../assets/budget-history.js';
import {createBudgetComparisonPreflight} from './budget-comparison-preflight.mjs';
import {auditNdPilot} from './audit-nd-pilot.mjs';
import {auditExpenseNature} from './audit-expense-nature.mjs';
import {planClassificationReview} from './cgu-classification-review.mjs';
import {auditBudgetCrosswalk} from '../assets/budget-crosswalk.js';
import {auditFinancialRelations} from './financial-relation-audit.mjs';
import {buildItemRelationRecovery} from './item-relation-recovery.mjs';
import {buildContractRelationRecovery} from './contract-relation-recovery.mjs';
import {createJointEvidenceAudit} from './joint-evidence-audit.mjs';
import {summarizePncpReferenceGaps} from './pncp-reference-coverage.mjs';
import {planMissingNotices} from './pncp-notices-detail.mjs';
import {planLinkedInstruments} from './recover-pncp-linked-instruments.mjs';
import {planAtas,prioritizeMissingAtas} from './collect-pncp-atas.mjs';
import {buildRapTrajectories,summarizeRapLocalReadiness,summarizeRapReadiness} from '../assets/rap-trajectory.js';
/** I13: simula a seleção das compras SRP para consulta de atas.
 * Usa checkpoints canônicos, sem cache de execução. A quota do workflow
 * regular é 24 compras; várias atas podem depender de uma só compra.
 */
function auditAtaRecoveryPlan({contracts,notices,atas,ataChecks,eligibleParents,now}){
 if(!Array.isArray(ataChecks))return {available:false};
 const limit=24,day=Math.floor(now.getTime()/86400000);
 const ordinary=planAtas(notices,ataChecks,now,limit,day*limit);
 const {plan,missing}=prioritizeMissingAtas(ordinary,notices,atas,contracts,limit,day);
 const ordinaryIds=new Set(ordinary.map(n=>n.pncpId)),selected=new Set(plan.map(n=>n.pncpId));
 const targeted=[...eligibleParents].filter(([id])=>selected.has(id));
 const refs=entries=>entries.reduce((n,[,count])=>n+count,0);
 const totalReferences=refs([...eligibleParents]),selectedReferences=refs(targeted);
 const recent=new Map(ataChecks.map(c=>[c.procurementId,c.checkedAt]));
 const recentTargeted=targeted.filter(([id])=>recent.has(id)&&
  now.getTime()-Date.parse(recent.get(id)+'T00:00:00Z')<30*86400000).length;
 const unexpected=[...selected].filter(id=>missing.has(id)&&!eligibleParents.has(id)).length;
 return {available:true,scope:'canonical_simulation_without_operational_cache',limit,
  reservedPriorityLimit:Math.floor(limit/2),ordinaryPlanned:ordinary.length,planned:plan.length,
  eligiblePurchases:eligibleParents.size,eligibleAtaReferences:totalReferences,
  selectedPurchases:targeted.length,selectedAtaReferences:selectedReferences,
  unselectedPurchases:eligibleParents.size-targeted.length,unselectedAtaReferences:totalReferences-selectedReferences,
  selectedOutsideOrdinaryPlan:targeted.filter(([id])=>!ordinaryIds.has(id)).length,
  selectedWithRecentCanonicalCheck:recentTargeted,
  unexpectedTargetedPurchases:unexpected,duplicateSelections:plan.length-selected.size,
  caveat:'Simulacao de selecao, nao consulta ou recuperacao. O cache operacional pode alterar o plano ordinario; a prioridade por ata ausente pode selecionar compra recentemente consultada.'};
}
/** I10/I11: confronta lacunas com planejamento padrão, sem HTTP.
 * Identidades são usadas apenas em memória; o relatório contém contagens.
 * Um sublote saturado não significa seleção de toda a fila.
 */
export function auditPncpRecoveryPlan({contracts,notices,atas,arpDetails,ataChecks,relationTargets=new Map(),now=new Date()}){
 const eligible={purchases:new Set(),instruments:new Set()},ataDependencies=new Map();
 const gaps=summarizePncpReferenceGaps({contracts,notices,atas,details:arpDetails},{onGap:gap=>{
  if(gap.status==='eligible'&&eligible[gap.kind])eligible[gap.kind].add(gap.id);
  if(gap.kind==='atas'){
   const parents=ataDependencies.get(gap.status)||new Map();
   parents.set(gap.purchaseId,(parents.get(gap.purchaseId)||0)+1);
   ataDependencies.set(gap.status,parents);
  }
 }});
 const slot=Math.floor(now.getTime()/86400000),batch=30,reverseLimit=Math.floor(batch/4);
 const reverse=planLinkedInstruments({contracts},arpDetails,{limit:reverseLimit,slot});
 const noticeLimit=Math.max(1,batch-reverse.length);
 const purchases=planMissingNotices({contracts},{notices},{count:noticeLimit,slot,relationTargets});
 const compare=(ids,limit,plannedIds)=>{
  const planned=new Set(plannedIds),unexpected=[...planned].filter(id=>!ids.has(id)).length;
  const countMatches=plannedIds.length===Math.min(ids.size,limit),duplicates=plannedIds.length-planned.size;
  return {eligible:ids.size,limit,planned:plannedIds.length,expectedWithinLimit:Math.min(ids.size,limit),countMatches,
   limited:ids.size>limit,unexpectedSelected:unexpected,duplicateSelections:duplicates,
   eligibleNotSelected:[...ids].filter(id=>!planned.has(id)).length,
   selectionMatches:countMatches&&unexpected===0&&duplicates===0};
 };
 const selectedPurchases=new Set(purchases);
 const dependencies=Object.fromEntries(['eligible','beforeCutoff','outsideOrg','blockedNotice','blockedSrp'].map(status=>{
  const parents=ataDependencies.get(status)||new Map();
  const selected=[...parents].filter(([id])=>selectedPurchases.has(id));
  return [status,{distinctPurchases:parents.size,selectedForNoticeRecovery:selected.length,
   ataReferencesOnSelectedPurchases:selected.reduce((n,[,count])=>n+count,0)}];
 }));
 return {gaps,planning:{scope:'default_dry_run_count_comparison',batch,
  purchases:compare(eligible.purchases,noticeLimit,purchases),
  instruments:compare(eligible.instruments,reverseLimit,reverse)},
  ataDependencies:dependencies,
  ataPlanning:auditAtaRecoveryPlan({contracts,notices,atas,ataChecks,eligibleParents:ataDependencies.get('eligible')||new Map(),now}),
  caveat:'Simulacao sem API; paridade verifica identidades selecionadas, nao disponibilidade remota ou recuperacao. Atas dependem da contratacao SRP catalogada; selecionar a compra nao comprova sua recuperacao.'};
}
/** R33: fotografia canônica das atas catalogadas no recorte, sem API ou cache.
 * Consulta vazia é observada, não prova inexistência de participação ou contratação.
 * A referência integral em instrumento não comprova papel do Campus.
 */
export function auditReferencedArpCoverage({atas,contracts,arpDetails,arpChecks}){
 const priority=referencedAtaIds(atas,contracts);
 const eligible=atas.filter(a=>inScopePurchaseId(a.procurementId));
 const details=new Map(arpDetails.map(d=>[d.ataId,d]));
 const checks=Array.isArray(arpChecks)?new Map(arpChecks.map(c=>[c.ataId,c])):null;
 const summarize=rows=>{
  const evidence=kind=>{
   const r={pending:0,observedEmpty:0,observedPositive:0};
   for(const a of rows){
    const d=details.get(a.id);
    if(!d||!Object.hasOwn(d,kind))r.pending++;
    else if(kind==='compras'?d.compras.items.length>0:d[kind].length>0)r.observedPositive++;
    else r.observedEmpty++;
   }
   return r;
  };
  const participation=checks?{pending:0,confirmedRole:0,candidateOnly:0,noObservedRole:0,candidateEvidenceUnavailable:0}:null;
  if(participation)for(const a of rows){
   const c=checks.get(a.id);
   if(!c){participation.pending++;continue;}
   if(!Array.isArray(c.candidateRoles))participation.candidateEvidenceUnavailable++;
   if(c.campusRoles.length)participation.confirmedRole++;
   else if(c.candidateRoles?.length)participation.candidateOnly++;
   else participation.noObservedRole++;
  }
  return {atas:rows.length,participation,compras:evidence('compras'),instruments:evidence('instruments'),
   files:evidence('files'),unitItemsObserved:rows.filter(a=>details.get(a.id)?.unitItems?.length>0).length};
 };
 const referenced=summarize(eligible.filter(a=>priority.has(a.id)));
 const other=summarize(eligible.filter(a=>!priority.has(a.id)));
 const all=summarize(eligible);
 if(referenced.atas!==priority.size||all.atas!==referenced.atas+other.atas)
  throw Error('Universo de cobertura ARP divergente');
 for(const group of [all,referenced,other]){
  for(const kind of ['compras','instruments','files']){
   const e=group[kind];
   if(e.pending+e.observedEmpty+e.observedPositive!==group.atas)throw Error('Cobertura ARP divergente');
  }
  const p=group.participation;
  if(p&&p.pending+p.confirmedRole+p.candidateOnly+p.noObservedRole!==group.atas)
   throw Error('Cobertura de participacao ARP divergente');
 }
 return {scope:'catalogued_in_scope_canonical_only',outsideScope:atas.length-eligible.length,all,referenced,other,
  caveat:'Evidencia observada nao comprova ausencia, saldo, despesa ou atribuicao ao Campus. Unidades: somente registros positivos persistidos; ausencia nao significa consulta vazia.'};
}

export function auditFourFronts({months,contracts,notices,atas,arpDetails,ataChecks,arpChecks,tender,cguContracts,dictionaries,budgetHistory={},now=new Date(),onNdEligible=()=>{}}){
 const financial=diagnoseCoverage(months,{now});
 const index=buildIntegratedIndex({months,contracts,notices,atas,arpDetails,tender,cguContracts,totalMonths:months.length});
 const integration=summarizeIntegratedCoverage(index);
 const itemRelationRecovery=buildItemRelationRecovery(index);
 const coverageByYear={};
 for(const m of auditBaseline(financial).months){
  const year=m.month.slice(0,4),c=coverageByYear[year]??={closedDays:0,completeDays:0,partialDays:0,missingDays:0};
  c.closedDays+=m.expectedDays;c.completeDays+=m.fullyCoveredDays;c.partialDays+=m.partialDays;c.missingDays+=m.missingDays;
 }
 const items=tender.procedures.flatMap(p=>p.items);
 const expenseNature=auditExpenseNature({index,dictionaries,years:Object.keys(coverageByYear),today:financial.asOf});
 const ndEligible=new Set();
 const ndPilot=auditNdPilot({months,natureAudit:expenseNature,today:financial.asOf,onEligible:id=>{ndEligible.add(id);onNdEligible(id);}});
 const joint=createJointEvidenceAudit({months,index,ndEligible});
 const budgetCrosswalk=auditBudgetCrosswalk({index,annual:budgetHistory.annual,details:budgetHistory.details,coverageByYear,diagnoseUnmatched:true,dictionaries,
  createObserver:crosswalk=>{
   const preflight=createBudgetComparisonPreflight({months,index,crosswalk,coverageByYear,today:financial.asOf});
   return {observe:r=>{preflight.observe(r);joint.observe(r);},report:()=>preflight.report()};
  }});
 const jointEvidence=joint.report();
 if(ndPilot.status==='verified'&&(jointEvidence.total.commitments!==ndPilot.commitments||
    jointEvidence.total.ndEligible!==ndPilot.eligible))throw Error('Joint evidence audit population mismatch');
 const rapTrajectories=buildRapTrajectories(months,{today:financial.asOf,totalMonths:months.length});
 // Simulação sobre checkpoints canônicos, sem cache operacional ou exclusões
 // das filas textuais. Não é previsão de chamadas nem resultado da coleta.
 let classificationRecoveryPlan;
 planClassificationReview(months,{now,batch:8,report:r=>{classificationRecoveryPlan=r;}});
 classificationRecoveryPlan={scope:'canonical_simulation_without_operational_cache_or_narrative_exclusions',batch:8,...classificationRecoveryPlan};
 return {schemaVersion:1,asOf:financial.asOf,
  financial:{unit:'158459',documents:financial.documents,relations:financial.relations,
   completeDays:financial.history.completeDays,closedDays:financial.history.closedDays,
   pendingEnrichment:financial.pendingEnrichment,missingOrigins:financial.commitmentsMissing},
  contractual:{instruments:contracts.length,notices:notices.length,atas:atas.length,
   commitmentQueriesComplete:contracts.filter(c=>c.commitmentStatus==='complete').length,
   commitmentQueriesUnavailable:contracts.filter(c=>c.commitmentStatus==='unavailable').length,
   tenderItems:items.length,tenderItemsWithResults:items.filter(i=>Array.isArray(i.results)&&i.results.length>0).length,
   arpWithCompras:arpDetails.filter(a=>a.compras).length,
   arpWithUnitItems:arpDetails.filter(a=>a.unitItems?.length).length,
   arpCoverage:auditReferencedArpCoverage({atas,contracts,arpDetails,arpChecks}),
   referenceRecovery:auditPncpRecoveryPlan({contracts,notices,atas,arpDetails,ataChecks,relationTargets:itemRelationRecovery.priorityNotices,now})},
  budget:{uo:'26422',dictionaryYears:dictionaries.map(d=>({year:d.year,rows:d.rows.length})),
   monetaryCatalogIntegrated:!!(budgetHistory.annual?.years?.length&&budgetHistory.indices&&budgetHistory.legacy),
   annualYears:budgetHistory.annual?.years?.length||0,
   decimalYears:budgetHistory.annual?.years?.filter(r=>r.method==='sparql_decimal').length||0,
   detailYears:budgetHistory.details?.years?.length||0,
   detailGroups:budgetHistory.details?.years?.reduce((n,y)=>n+y.rows.length,0)||0,
   annualYearsUnderReview:budgetHistory.annual?.years?.filter(r=>r.status==='review_zero').length||0,
   legacyMonths:budgetHistory.legacy?.months?.length||0,
   indexReference:commonReference(budgetHistory.indices?.series),accountingReconciled:false},
  integration,originRecovery:auditCguOriginRecovery({months,financialMissingIds:financial.missingCommitmentIds,contracts,cguContracts}),financialRelations:auditFinancialRelations(months,index),itemRelationRecovery:itemRelationRecovery.report,contractRelationRecovery:buildContractRelationRecovery(index,contracts).report,
  rapReadiness:summarizeRapReadiness(rapTrajectories),rapLocalReadiness:summarizeRapLocalReadiness(rapTrajectories),budgetCrosswalk,expenseNature,ndPilot,jointEvidence,classificationRecoveryPlan,
  caveat:'Contagens do acervo examinado; nao representam cobertura total, atribuicao de campus ou saldos homologados.'};
}
export async function readFourFrontsInputs(root=process.cwd(),now=new Date(),{
 read=path=>readFile(join(root,'data',path),'utf8').then(JSON.parse),budget=()=>validateBudgetHistory(root,now)
}={}){
 const manifest=validateManifest(await read('manifest.json'));
 if(!Array.isArray(manifest.months)||new Set(manifest.months).size!==manifest.months.length||
  !manifest.months.every(inScopeMonth))throw Error('Manifesto invalido');
 const [months,contracts,notices,atas,arp,tender,cgu,siop,budgetHistory]=await Promise.all([
  Promise.all(manifest.months.map(async m=>{
   const data=validateMonth(await read('months/'+m+'.json'));
   if(data.month!==m)throw Error('Competencia divergente');return data;
  })),
  read('procurement/contracts.json'),read('procurement/notices.json'),
  read('procurement/atas.json'),read('procurement/ata-participants.json'),
  read('procurement/tender-items.json'),read('procurement/cgu-contract-links.json'),
  read('siop/dictionaries.json'),budget()]);
 return {months,contracts:contracts.contracts,notices:notices.notices,
  contractCoverage:contracts.coverage,noticeCoverage:notices.coverage,
  atas:atas.atas,ataChecks:atas.checks,arpDetails:arp.details||[],arpChecks:arp.checks,tender,cguContracts:cgu.contracts,dictionaries:siop.dictionaries,budgetHistory,now};
}
export async function readFourFrontsAudit(root=process.cwd(),now=new Date()){
 return auditFourFronts(await readFourFrontsInputs(root,now));
}
async function main(){
 console.log(JSON.stringify(await readFourFrontsAudit(),null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 main().catch(()=>{console.error('Auditoria das quatro frentes indisponivel.');process.exitCode=1;});
