/** Indice agregado derivado no build, nao uma segunda base de dados. */
import {buildIntegratedIndex,summarizeIntegratedCoverage} from '../assets/integrated-trajectory.js';
import {auditBudgetCrosswalk} from '../assets/budget-crosswalk.js';
import {isIfcAdhesion} from '../assets/procurement-structured-filters.js';
import {scopeMonths,brazilMonth,FIRST_DATE,inScopeNe,inScopePurchaseId,closedCatalogCoverage} from './collection-scope.mjs';
import {currentDateInBrazil} from './backfill.mjs';
import {INCIDENT_START,reopenUnverifiedMonth,isAvailabilityPending,planAvailabilityRecovery} from './cgu-availability.mjs';
import {currentFreshness} from './cgu-freshness-state.mjs';
import {auditMonth,closedDaysInMonth} from '../assets/quality.js';
import {buildCommitmentChronology,summarizeCommitmentValues} from '../assets/siafi-movement-reconciliation.js';
import {MODALITIES} from '../assets/pncp-modalities.js';
import {buildRapTrajectories,summarizeRapReadiness} from '../assets/rap-trajectory.js';
import {comprasAtaUrls} from './arp-details.mjs';
import {summarizePncpReferenceGaps} from './pncp-reference-coverage.mjs';
import {auditCguOriginRecovery} from './cgu-origin-recovery-audit.mjs';
const ratio=(n,d)=>d?Number((100*n/d).toFixed(2)):null;
const latest=values=>values.filter(Boolean).sort().at(-1)||null;
const checked=(items,field)=>items.filter(x=>Boolean(x[field])).length;
// The detail planner only queries purchases from 2024 onward. Preserve older
// catalogue entries without treating them as an actionable backlog. Empty
// denotes a completed source query, not the absence of spending.
function arpInstrumentCoverage(atas,details){
 let withLinks=0,empty=0,links=0,outsideScope=0;
 for(const ata of atas){
  if(!inScopePurchaseId(ata.procurementId)){outsideScope++;continue}
  const list=details.get(ata.id)?.instruments;
  if(!Array.isArray(list))continue;
  if(list.length){withLinks++;links+=list.length}
  else empty++;
 }
 const eligible=atas.length-outsideScope;
 return {eligible,outsideScope,checked:withLinks+empty,withLinks,empty,unchecked:eligible-withLinks-empty,links};
}
// I8: structural eligibility, not cooldown, API availability or a new data source.
function arpDetailCoverage(atas,details,participationIds,noticeById){
 const coverage={eligible:0,outsideScope:0,
  participation:{checked:0,pending:0,preservedOutsideScope:0},
  files:{checked:0,withFiles:0,empty:0,pending:0,preservedOutsideScope:0},
  items:{eligible:0,matched:0,pending:0,preservedOutsideEligible:0,
   blocked:{missingStart:0,missingNotice:0,missingBoth:0,invalidParameters:0}}};
 const {participation,files,items}=coverage;
 for(const ata of atas){
  const detail=details.get(ata.id),hasParticipation=participationIds.has(ata.id);
  const hasFiles=Array.isArray(detail?.files),matched=Boolean(detail?.compras);
  if(!inScopePurchaseId(ata.procurementId)){
   coverage.outsideScope++;
   participation.preservedOutsideScope+=Number(hasParticipation);
   files.preservedOutsideScope+=Number(hasFiles);
   items.preservedOutsideEligible+=Number(matched);
   continue;
  }
  coverage.eligible++;
  participation[hasParticipation?'checked':'pending']++;
  if(hasFiles){files.checked++;files[detail.files.length?'withFiles':'empty']++;}
  else files.pending++;
  const notice=noticeById.get(ata.procurementId);
  let reason=!ata.starts&&!notice?'missingBoth':!ata.starts?'missingStart':!notice?'missingNotice':null;
  // Use the same pure parameter validation as the collector; no requests.
  if(!reason){try{comprasAtaUrls(ata,notice);}catch{reason='invalidParameters';}}
  if(reason){items.blocked[reason]++;items.preservedOutsideEligible+=Number(matched);}
  else{items.eligible++;items[matched?'matched':'pending']++;}
 }
 return coverage;
}
function status(c,closed){
 if(!c)return 'missing';
 if(c.status!=='complete')return c.status;
 return closed&&!closedCatalogCoverage(c)?'unsealed':closed?'complete':'open';
}
export function buildCoverageIndex({months,manifest,procurement,notices,atas,tender,participants,cguContracts=[],budgetHistory=null,freshnessState=null,now=new Date()}){
 const today=currentDateInBrazil(now);
 // Se o build anteceder a migracao do coletor, a visao publica ja e conservadora.
 months=months.map(m=>reopenUnverifiedMonth(m,{today}).data);
 const observation=currentFreshness(freshnessState,{now});
 const queue=planAvailabilityRecovery(months,{today,declaredThrough:observation.declaredThrough});
 const checkpoints=months.flatMap(m=>m.coverage);
 const completeByDay=new Map();
 for(const c of checkpoints)if(c.date<today&&c.complete&&c.invalid===0)
  completeByDay.set(c.date,(completeByDay.get(c.date)||0)|(1<<(c.phase-1)));
 const provisional=checkpoints.filter(c=>c.date<today&&isAvailabilityPending(c));
 const freshness={status:observation.status,reason:observation.reason||null,checkedAt:freshnessState?.checkedAt||null,
  declaredThrough:observation.declaredThrough,lastDeclaredThrough:freshnessState?.lastObserved?.declaredThrough||null,
  lastObservedAt:freshnessState?.lastObserved?.checkedAt||null,delayDays:observation.delayDays,
  nextPlannedDate:freshnessState?.lastObserved?.nextPlannedDate||null,processingThrough:freshnessState?.lastObserved?.processingThrough||null,
  incidentStart:INCIDENT_START,pendingDays:queue.pendingDays,pendingPhases:queue.pendingPhases,eligibleDays:queue.eligibleDays,deferredDays:queue.deferredDays,
  provisionalPhases:provisional.length,openPhases:checkpoints.filter(c=>c.date===today&&isAvailabilityPending(c)).length};
 const calendar=scopeMonths(now),current=brazilMonth(now),known=new Map(months.map(m=>[m.month,m]));
 const origin=new Set(),refs=new Set();
 const all=months.flatMap(m=>m.documents);
 for(const d of all)if(d.phase===1)origin.add(d.id);
 for(const m of months)for(const r of m.relations)refs.add(r.to);
 const missing=[...refs].filter(id=>!origin.has(id));
 const contracts=procurement?.contracts||[],publications=notices?.notices||[];
 const originRecovery=auditCguOriginRecovery({months,financialMissingIds:missing.filter(inScopeNe),contracts,cguContracts});
 const srp=publications.filter(n=>n.srp===true);
 const tenderItems=(tender?.procedures||[]).flatMap(p=>p.items);
 const ataIds=new Set((atas?.checks||[]).map(c=>c.procurementId));
 const tenderIds=new Set((tender?.procedures||[]).map(c=>c.pncpId));
 const participationIds=new Set((participants?.checks||[]).map(c=>c.ataId));
 const arpDetails=new Map((participants?.details||[]).map(d=>[d.ataId,d]));
 const allAtas=atas?.atas||[];
 const instrumentCoverage=arpInstrumentCoverage(allAtas,arpDetails);
 const noticeById=new Map(publications.map(n=>[n.pncpId,n]));
 const detailCoverage=arpDetailCoverage(allAtas,arpDetails,participationIds,noticeById);
 const arpByYear=[...new Set(allAtas.map(a=>a.procurementId.slice(-4)))].sort().map(year=>{
  const rows=allAtas.filter(a=>a.procurementId.endsWith('/'+year));
  const ds=rows.map(a=>arpDetails.get(a.id)).filter(Boolean);
  const instrument=arpInstrumentCoverage(rows,arpDetails);
  return {year,atas:rows.length,participants:rows.filter(a=>participationIds.has(a.id)).length,
   items:ds.filter(d=>d.compras).length,instruments:instrument.checked,
   instrumentsWithLinks:instrument.withLinks,instrumentsEmpty:instrument.empty,instrumentsUnchecked:instrument.unchecked,
   instrumentsEligible:instrument.eligible,instrumentsOutsideScope:instrument.outsideScope,
   files:ds.filter(d=>Object.hasOwn(d,'files')).length,fileLinks:ds.reduce((n,d)=>n+(d.files?.length||0),0),
   detailCoverage:arpDetailCoverage(rows,arpDetails,participationIds,noticeById)};
 });
 const contractCoverage=new Map((procurement?.coverage||[]).map(c=>[c.month+'/'+c.source,c]));
 const noticeCoverage=new Map((notices?.coverage||[]).map(c=>[c.month+'/'+c.modality,c]));
 const rows=calendar.map(month=>{
  const m=known.get(month),days=closedDaysInMonth(month,now),closed=month<current;
  const a=m?auditMonth(m,{now}):null;
  const completePhases=[1,2,3].map(phase=>(m?.coverage||[]).filter(c=>c.phase===phase&&c.complete&&c.invalid===0&&c.date<currentDateInBrazil(now)).length);
  const docs=m?.documents||[],items=Object.values(m?.itemsByDocument||{}).flat();
  const modalities=Object.keys(MODALITIES).map(k=>status(noticeCoverage.get(month+'/'+k),closed));
  return {month,days,completeDays:a?.coverage.completeDays||0,partialDays:a?.coverage.partialDays||0,
   missingDays:a?.coverage.missingDays??days,completePhases,documents:docs.length,
   pendingLiquidations:a?.enrichment.liquidations.pending||0,pendingPayments:a?.enrichment.payments.pending||0,
   pendingItems:docs.filter(d=>d.phase===1&&(!Object.hasOwn(m.itemsByDocument||{},d.id)||d.itemsDetailVersion!==2)).length,
   itemHistories:items.length,checkedHistories:items.filter(i=>i.historyChecked===true).length,
   missingDescriptions:docs.filter(d=>!d.description).length,phaseObservations:a?.phaseObservations.total||0,
   liquidationReviews:a?.links.liquidationValueReviews||0,updatedAt:m?.updated_at||null,
   pncp:status(contractCoverage.get(month+'/pncp'),closed),
   compras:status(contractCoverage.get(month+'/compras'),closed),
   modalities:Object.fromEntries(['complete','open','unsealed','partial','unavailable','missing'].map(k=>[k,modalities.filter(s=>s===k).length]))};
 });
 const sum=(key,list=rows)=>list.reduce((n,r)=>n+r[key],0);
 const byYear=[...new Set(rows.map(r=>r.month.slice(0,4)))].map(year=>{
  const list=rows.filter(r=>r.month.startsWith(year));
  return {year,days:sum('days',list),completeDays:sum('completeDays',list),partialDays:sum('partialDays',list),missingDays:sum('missingDays',list),
   completePhases:[0,1,2].map(i=>list.reduce((n,r)=>n+r.completePhases[i],0)),
   documents:sum('documents',list),pending:sum('pendingLiquidations',list)+sum('pendingPayments',list)+sum('pendingItems',list)};
 });
 const closed=rows.filter(r=>r.month<current);
 const integratedIndex=buildIntegratedIndex({months,contracts,notices:publications,atas:atas?.atas||[],arpDetails:participants?.details||[],tender,cguContracts,totalMonths:manifest?.months?.length??months.length,today:currentDateInBrazil(now)});
 const coverageByYear=Object.fromEntries(byYear.map(y=>[y.year,{closedDays:y.days,completeDays:y.completeDays,partialDays:y.partialDays,missingDays:y.missingDays}]));
 const budgetCrosswalk=budgetHistory?.details?.years?.length?auditBudgetCrosswalk({index:integratedIndex,annual:budgetHistory.annual,details:budgetHistory.details,coverageByYear}):null;
 return {schemaVersion:1,unit:'158459',from:FIRST_DATE,asOf:currentDateInBrazil(now),
  source:'Indicadores derivados dos arquivos canonicos validados no build',
  revision:process.env.GITHUB_SHA||null,
  cgu:{months:rows.length,monthsWithFile:rows.filter(r=>known.has(r.month)).length,days:sum('days'),completeDays:sum('completeDays'),partialDays:sum('partialDays'),missingDays:sum('missingDays'),
   completePercent:ratio(sum('completeDays'),sum('days')),documents:sum('documents'),completePhases:[0,1,2].map(i=>rows.reduce((n,r)=>n+r.completePhases[i],0)),
   missingOrigins:originRecovery.financialMissing,originsBeforeCutoff:missing.filter(id=>!inScopeNe(id)).length,originRecovery,
   pendingLiquidations:sum('pendingLiquidations'),pendingPayments:sum('pendingPayments'),pendingItems:sum('pendingItems'),
   pendingHistories:sum('itemHistories')-sum('checkedHistories'),missingDescriptions:sum('missingDescriptions'),phaseObservations:sum('phaseObservations'),liquidationReviews:sum('liquidationReviews'),
   lastCoveredDate:latest(checkpoints.filter(c=>c.date<today&&c.complete&&c.invalid===0).map(c=>c.date)),
   lastFullyCoveredDate:latest([...completeByDay].filter(([,mask])=>mask===7).map(([date])=>date)),lastDocumentDate:latest(all.filter(d=>d.date<=today).map(d=>d.date)),freshness,
   lastDataWrite:latest(months.map(m=>m.updated_at)),manifestWrite:manifest?.updated_at||null},
  procurement:{closedMonths:closed.length,pncpMonths:closed.filter(r=>r.pncp==='complete').length,comprasMonths:closed.filter(r=>r.compras==='complete').length,
   modalitiesTotal:closed.length*Object.keys(MODALITIES).length,modalitiesComplete:closed.reduce((n,r)=>n+r.modalities.complete,0),
   contracts:contracts.length,notices:publications.length,contractsRechecked:checked(contracts,'recheckedAt'),noticesRechecked:checked(publications,'recheckedAt'),
   lastContractRevisionRecorded:latest(contracts.map(c=>c.recheckedAt)),lastNoticeRevisionRecorded:latest(publications.map(c=>c.recheckedAt)),
   lastContractsWrite:procurement?.updated_at||null,lastNoticesWrite:notices?.updated_at||null,deltaThrough:procurement?.pncpDelta?.through||null,
   pendingPublications:procurement?.pncpDelta?.pendingPublications?.length||0,
   commitmentLinksPending:contracts.filter(c=>c.source==='pncp'&&c.commitmentStatus!=='complete').length,
   purchaseLinksPending:contracts.filter(c=>c.source==='pncp'&&!c.procurementId).length,
   srp:srp.length,srpAtasChecked:srp.filter(n=>ataIds.has(n.pncpId)).length,srpItemsChecked:srp.filter(n=>tenderIds.has(n.pncpId)).length,
   tenderItems:tenderItems.length,itemResultsChecked:tenderItems.filter(i=>Object.hasOwn(i,'results')).length,
   itemResults:tenderItems.reduce((n,i)=>n+(i.results?.length||0),0),
   ifcAdhesionInstruments:contracts.filter(isIfcAdhesion).length,
   adhesionUnknown:contracts.filter(c=>c.source==='pncp'&&c.adhesion===undefined).length,
   arpUnitItems:(participants?.details||[]).reduce((n,d)=>n+(d.unitItems?.length||0),0),
   arpCampusUnitItems:(participants?.details||[]).reduce((n,d)=>n+(d.unitItems||[]).filter(i=>i.units.some(u=>u.unitCode==='158459')).length,0),
   arpItemsMatched:(participants?.details||[]).filter(d=>d.compras).length,
   arpItemRows:(participants?.details||[]).reduce((n,d)=>n+(d.compras?.items.length||0),0),
   arpInstrumentChecks:instrumentCoverage.checked,
   arpInstrumentWithLinks:instrumentCoverage.withLinks,arpInstrumentEmpty:instrumentCoverage.empty,
   arpInstrumentUnchecked:instrumentCoverage.unchecked,arpInstrumentLinks:instrumentCoverage.links,
   arpInstrumentEligible:instrumentCoverage.eligible,arpInstrumentOutsideScope:instrumentCoverage.outsideScope,
   arpFilesChecked:(participants?.details||[]).filter(d=>Object.hasOwn(d,'files')).length,
   arpFilesAvailable:(participants?.details||[]).filter(d=>d.files?.length).length,
   arpFileLinks:(participants?.details||[]).reduce((n,d)=>n+(d.files?.length||0),0),
   arpByYear,arpDetailCoverage:detailCoverage,
   referenceRecovery:summarizePncpReferenceGaps({contracts,notices:publications,atas:allAtas,details:participants?.details||[]}),
   lastAtaCheck:latest((atas?.checks||[]).map(c=>c.checkedAt)),lastParticipationCheck:latest((participants?.checks||[]).map(c=>c.checkedAt)),
   atas:atas?.atas?.length||0,ataParticipationChecked:(atas?.atas||[]).filter(a=>participationIds.has(a.id)).length},
  integrated:summarizeIntegratedCoverage(integratedIndex),
  ...(budgetCrosswalk?{budgetCrosswalk}:{}),
  commitmentChronology:buildCommitmentChronology(months,{today:currentDateInBrazil(now)}),
  commitmentValues:summarizeCommitmentValues(months,{today:currentDateInBrazil(now)}),
  rapReadiness:summarizeRapReadiness(buildRapTrajectories(months,{totalMonths:manifest?.months?.length??months.length,today:currentDateInBrazil(now)})),
  years:byYear,months:rows};
}
