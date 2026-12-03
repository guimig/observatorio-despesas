/** Diagnostico do mesmo grafo da interface, sem API ou dados pessoais nos logs. */
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {diagnoseCoverage,auditBaseline} from './diagnose-coverage.mjs';
import {buildIntegratedIndex,summarizeIntegratedCoverage} from '../assets/integrated-trajectory.js';
import {inScopeMonth,inScopeNe} from './collection-scope.mjs';
import {missingReferencedNe} from './recover-cgu-originals.mjs';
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
/** R26: reconcilia o universo observado de impactos com as fontes aceitas
 * pelo recuperador. Elegibilidade canônica não inclui cache, cota ou HTTP.
 * As identidades são usadas apenas em memória; nenhuma aparece no relatório.
 */
export function auditCguOriginRecovery({months,financialMissingIds,contracts=[],cguContracts=[]}){
 const financial=new Set(financialMissingIds);
 if(financial.size!==financialMissingIds.length||[...financial].some(id=>!inScopeNe(id)))
  throw Error('Universo de lacunas financeiras invalido');
 const withoutRelated=months.map(m=>({...m,documents:m.documents.map(d=>d.relatedIds?{...d,relatedIds:[]}:d)}));
 const withoutImpacts=months.map(m=>({...m,relations:[]}));
 const originalsOnly=withoutRelated.map(m=>({...m,relations:[]}));
 const select=(data,extra={})=>new Set(missingReferencedNe(data,{scope:'all',...extra}));
 const planned=select(months,{contracts,cguContracts});
 const evidence={
  impacts:select(withoutRelated),
  relatedDocuments:select(withoutImpacts),
  pncp:select(originalsOnly,{contracts}),
  cguContracts:select(originalsOnly,{cguContracts})
 };
 const union=new Set(Object.values(evidence).flatMap(s=>[...s]));
 if(union.size!==planned.size||[...union].some(id=>!planned.has(id)))
  throw Error('Fontes de recuperacao de NE nao conservadas');
 const report={scope:'canonical_eligibility_without_operational_cache',financialMissing:financial.size,
  eligibleDistinct:planned.size,financialEligibleByImpact:0,financialEligibleByOtherEvidence:0,
  financialNotEligible:0,eligibleOutsideFinancialBaseline:0,
  byEvidence:Object.fromEntries(Object.entries(evidence).map(([k,s])=>[k,s.size])),
  evidenceCombinations:{},byYear:{},missingImpactPairs:0,
  caveat:'Lacunas do acervo, nao inexistencia de NE. Elegibilidade nao prova disponibilidade, tentativa, recuperacao ou conciliacao; outras fontes podem referenciar a mesma identidade.'};
 const year=id=>report.byYear[id.slice(11,15)]||={financialMissing:0,eligibleDistinct:0,
  financialEligibleByImpact:0,financialEligibleByOtherEvidence:0,financialNotEligible:0,eligibleOutsideFinancialBaseline:0};
 const count=(id,key)=>{report[key]++;year(id)[key]++;};
 for(const id of financial){
  year(id).financialMissing++;
  if(evidence.impacts.has(id))count(id,'financialEligibleByImpact');
  else if(planned.has(id))count(id,'financialEligibleByOtherEvidence');
  else count(id,'financialNotEligible');
 }
 for(const id of planned){
  year(id).eligibleDistinct++;
  if(!financial.has(id))count(id,'eligibleOutsideFinancialBaseline');
  const mask=Object.keys(evidence).filter(k=>evidence[k].has(id)).join('+');
  report.evidenceCombinations[mask]=(report.evidenceCombinations[mask]||0)+1;
 }
 const pairs=new Set();
 for(const m of months)for(const row of m.relations)if(financial.has(row.to))pairs.add(row.from+'/'+row.to);
 report.missingImpactPairs=pairs.size;
 for(const r of [report,...Object.values(report.byYear)]){
  if(r.financialMissing!==r.financialEligibleByImpact+r.financialEligibleByOtherEvidence+r.financialNotEligible||
     r.eligibleDistinct!==r.financialEligibleByImpact+r.financialEligibleByOtherEvidence+r.eligibleOutsideFinancialBaseline)
   throw Error('Paridade do universo de recuperacao de NE divergente');
 }
 if(Object.values(report.evidenceCombinations).reduce((n,x)=>n+x,0)!==planned.size)
  throw Error('Conservacao das combinacoes de evidencia divergente');
 return report;
}
export function auditFourFronts({months,contracts,notices,atas,arpDetails,ataChecks,tender,cguContracts,dictionaries,budgetHistory={},now=new Date(),onNdEligible=()=>{}}){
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
  atas:atas.atas,ataChecks:atas.checks,arpDetails:arp.details,tender,cguContracts:cgu.contracts,dictionaries:siop.dictionaries,budgetHistory,now};
}
export async function readFourFrontsAudit(root=process.cwd(),now=new Date()){
 return auditFourFronts(await readFourFrontsInputs(root,now));
}
async function main(){
 console.log(JSON.stringify(await readFourFrontsAudit(),null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 main().catch(()=>{console.error('Auditoria das quatro frentes indisponivel.');process.exitCode=1;});
