/** Diagnostico do mesmo grafo da interface, sem API ou dados pessoais nos logs. */
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {diagnoseCoverage,auditBaseline} from './diagnose-coverage.mjs';
import {buildIntegratedIndex,summarizeIntegratedCoverage} from '../assets/integrated-trajectory.js';
import {inScopeMonth} from './collection-scope.mjs';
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
import {buildRapTrajectories,summarizeRapLocalReadiness,summarizeRapReadiness} from '../assets/rap-trajectory.js';
/** I10: confronta o índice de lacunas com o planejamento padrão, sem HTTP.
 * Paridade de contagens no lote não prova igualdade de todas as identidades,
 * principalmente quando o limite está saturado. A divergência é diagnóstica.
 */
export function auditPncpRecoveryPlan({contracts,notices,atas,arpDetails,relationTargets=new Map(),now=new Date()}){
 const gaps=summarizePncpReferenceGaps({contracts,notices,atas,details:arpDetails});
 const slot=Math.floor(now.getTime()/86400000),batch=30,reverseLimit=Math.floor(batch/4);
 const reverse=planLinkedInstruments({contracts},arpDetails,{limit:reverseLimit,slot});
 const noticeLimit=Math.max(1,batch-reverse.length);
 const purchases=planMissingNotices({contracts},{notices},{count:noticeLimit,slot,relationTargets});
 const compare=(eligible,limit,planned)=>({eligible,limit,planned,
  expectedWithinLimit:Math.min(eligible,limit),countMatches:planned===Math.min(eligible,limit),
  limited:eligible>limit});
 return {gaps,planning:{scope:'default_dry_run_count_comparison',batch,
  purchases:compare(gaps.purchases.eligible,noticeLimit,purchases.length),
  instruments:compare(gaps.instruments.eligible,reverseLimit,reverse.length)},
  caveat:'Simulacao por contagem, sem API; nao prova identidade integral do conjunto, disponibilidade remota ou recuperacao. Atas dependem da contratacao SRP catalogada.'};
}
export function auditFourFronts({months,contracts,notices,atas,arpDetails,tender,cguContracts,dictionaries,budgetHistory={},now=new Date(),onNdEligible=()=>{}}){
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
   referenceRecovery:auditPncpRecoveryPlan({contracts,notices,atas,arpDetails,relationTargets:itemRelationRecovery.priorityNotices,now})},
  budget:{uo:'26422',dictionaryYears:dictionaries.map(d=>({year:d.year,rows:d.rows.length})),
   monetaryCatalogIntegrated:!!(budgetHistory.annual?.years?.length&&budgetHistory.indices&&budgetHistory.legacy),
   annualYears:budgetHistory.annual?.years?.length||0,
   decimalYears:budgetHistory.annual?.years?.filter(r=>r.method==='sparql_decimal').length||0,
   detailYears:budgetHistory.details?.years?.length||0,
   detailGroups:budgetHistory.details?.years?.reduce((n,y)=>n+y.rows.length,0)||0,
   annualYearsUnderReview:budgetHistory.annual?.years?.filter(r=>r.status==='review_zero').length||0,
   legacyMonths:budgetHistory.legacy?.months?.length||0,
   indexReference:commonReference(budgetHistory.indices?.series),accountingReconciled:false},
  integration,financialRelations:auditFinancialRelations(months,index),itemRelationRecovery:itemRelationRecovery.report,contractRelationRecovery:buildContractRelationRecovery(index,contracts).report,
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
  atas:atas.atas,arpDetails:arp.details,tender,cguContracts:cgu.contracts,dictionaries:siop.dictionaries,budgetHistory,now};
}
export async function readFourFrontsAudit(root=process.cwd(),now=new Date()){
 return auditFourFronts(await readFourFrontsInputs(root,now));
}
async function main(){
 console.log(JSON.stringify(await readFourFrontsAudit(),null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 main().catch(()=>{console.error('Auditoria das quatro frentes indisponivel.');process.exitCode=1;});
