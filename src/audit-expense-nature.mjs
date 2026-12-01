/** ND/NDD: cobertura do acervo, somente contagens. Nenhuma atribuição ou valor publicado. */
import {ND_COMPONENTS,documentNature,itemSubelement,candidateDetailedNature} from '../assets/expense-nature.js';
import {observedCode,itemNatureCatalogStatus} from '../assets/budget-classification.js';
import {createNatureAggregationExperiment} from './expense-nature-aggregation-experiment.mjs';
import {commitmentValueEvidence} from '../assets/siafi-movement-reconciliation.js';
import {FIRST_YEAR,inScopeNe} from './collection-scope.mjs';

const DOC=/^158459\d{5}(20\d{2})[A-Z]{2}\d{6}$/;
const DAY=/^20\d{2}-\d{2}-\d{2}$/;
const validDay=d=>typeof d==='string'&&DAY.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
const PHASES=[1,2,3];
const inc=(o,k)=>{o[k]=(o[k]||0)+1;};
const amount=n=>Number.isSafeInteger(n)&&n>=0;
const emptyPhase=()=>({documents:0,listedYearDiffers:0,nd:{},
 components:Object.fromEntries(ND_COMPONENTS.map(d=>[d,{}]))});
const emptyItems=()=>({commitments:0,catalog:{},nddByCommitment:{},items:0,subelement:{},candidate:{},
 subelementLabelPresent:0,itemValues:{},catalogValueEvidence:{},distinctCandidateCodes:0,monetaryPreflight:{commitments:0,historyStatus:{},referenceComparison:{},classificationStatus:{},technicalCandidates:0,technicalCandidateItems:0,ndTechnicalCandidates:0,ndTechnicalCandidateItems:0,operationCounts:{},ndOperationCounts:{},excludedReasons:{},ndExcludedReasons:{}}});

export function auditExpenseNature({index,dictionaries=[],years=[],today}){
 const experiment=createNatureAggregationExperiment();
 const byYear=new Map(),excluded={invalid_identity:0,before_cutoff:0,invalid_listing:0};
 function get(year){
  if(!byYear.has(year))byYear.set(year,{year,phases:Object.fromEntries(PHASES.map(p=>[p,emptyPhase()])),
   ndd:emptyItems(),_codes:new Set(),siop:null});
  return byYear.get(year);
 }
 for(const year of years.map(Number))if(Number.isInteger(year)&&year>=FIRST_YEAR)get(year);
 for(const d of dictionaries){
  if(d?.source!=='SIOP'||d.uo!=='26422'||!Number.isInteger(d.year)||d.year<FIRST_YEAR||!Array.isArray(d.rows))continue;
  const y=get(d.year);
  if(y.siop!==null){y.siop={status:'ambiguous_dictionary'};continue;}
  y.siop={status:'independent_dimension_codes',dimensions:Object.fromEntries(ND_COMPONENTS.map(k=>[k,
   new Set(d.rows.filter(r=>r?.kind===k&&observedCode(r.code,k)===r.code).map(r=>r.code)).size]))};
 }
 for(const doc of index.docs.values()){
  const year=Number(DOC.exec(doc.id||'')?.[1]);
  if(!year||!PHASES.includes(doc.phase)){excluded.invalid_identity++;continue;}
  if(year<FIRST_YEAR){excluded.before_cutoff++;continue;}
  if(!validDay(doc.date)||doc.date.slice(0,4)<String(FIRST_YEAR)){
   excluded.invalid_listing++;continue;
  }
  const y=get(year),p=y.phases[doc.phase];
  p.documents++;
  if(Number(doc.date.slice(0,4))!==year)p.listedYearDiffers++;
  const unique=index.owners.get(doc.id)?.length===1;
  if(!unique){
   inc(p.nd,'ambiguous_identity');
   for(const k of ND_COMPONENTS)inc(p.components[k],'ambiguous_identity');
   if(doc.phase===1&&inScopeNe(doc.id)){
    y.ndd.commitments++;y.ndd.monetaryPreflight.commitments++;inc(y.ndd.monetaryPreflight.excludedReasons,'ambiguous_identity');inc(y.ndd.monetaryPreflight.ndExcludedReasons,'ambiguous_identity');inc(y.ndd.catalog,'ambiguous_identity');inc(y.ndd.nddByCommitment,'catalog_unavailable');
   }
   continue;
  }
  const nd=documentNature(doc);
  inc(p.nd,nd.status);
  for(const k of ND_COMPONENTS)inc(p.components[k],nd.states[k]);
  // Não atribuir itens de empenho ao valor documental da NL/NP.
  if(doc.phase!==1||!inScopeNe(doc.id))continue;
  const n=y.ndd;n.commitments++;
  const items=index.byNe.get(doc.id)?.items;
  const status=itemNatureCatalogStatus(doc,items);
  inc(n.catalog,status);
  const preflight=n.monetaryPreflight;preflight.commitments++;
  if(status!=='observed_catalog'){inc(preflight.excludedReasons,status);inc(preflight.ndExcludedReasons,status);}
  if(status!=='observed_catalog'){
   inc(n.nddByCommitment,'catalog_unavailable');continue;
  }
  const codes=new Set();let candidates=0;
  for(const item of items){
   n.items++;
   const sub=itemSubelement(item),candidate=candidateDetailedNature(nd,item);
   inc(n.subelement,sub.status);inc(n.candidate,candidate.status);
   if(typeof item.subdesc==='string'&&item.subdesc.trim())n.subelementLabelPresent++;
   inc(n.itemValues,amount(item.cents)?'known':'unavailable');
   if(candidate.code){candidates++;codes.add(candidate.code);y._codes.add(candidate.code);}
  }
  inc(n.nddByCommitment,candidates===0?'no_candidates':candidates!==items.length?'partial_candidates':
   codes.size===1?'all_items_single_candidate':'all_items_multiple_candidates');
  const valueStatus=items.some(i=>!amount(i.cents))?'item_amount_unavailable':
   !amount(doc.cents)||doc.amountKnown===false?'document_amount_unavailable':
   items.reduce((n,i)=>n+BigInt(i.cents),0n)===BigInt(doc.cents)?'item_sum_matches_document':'item_sum_differs';
  inc(n.catalogValueEvidence,valueStatus);
  if(!validDay(today)){inc(preflight.excludedReasons,'audit_date_unavailable');inc(preflight.ndExcludedReasons,'audit_date_unavailable');continue;}
  const observations=index.observations?.get(doc.id)||[];
  const evidence=commitmentValueEvidence(doc,items,observations,{today,uniqueIdentity:true});
  inc(preflight.historyStatus,evidence.itemsStatus);
  inc(preflight.referenceComparison,evidence.comparison);
  const classification=candidates===items.length?'all_items_candidate':candidates?'partial_candidates':'no_candidates';
  inc(preflight.classificationStatus,classification);
  // Gate comum: reconstrução integral da NE, referência documental inequívoca
  // e datas conferidas. ND não depende de todos os subelementos disponíveis.
  const common=[];
  const refs=[{date:doc.date,cents:doc.cents},...observations];
  const latest=refs.filter(r=>r.date===evidence.referenceDate);
  if(!latest.length||latest.some(r=>!validDay(r.date)||!amount(r.cents)||r.cents!==evidence.referenceCents||r.amountKnown===false)||
    refs.some(r=>!validDay(r.date)||r.date>today))common.push('ambiguous_or_invalid_reference');
  if(evidence.itemsStatus!=='internally_reconciled')common.push('history_'+evidence.itemsStatus);
  if(evidence.comparison!=='matching'||doc.amountKnown===false)common.push('reference_not_confirmed');
  if(items.some(i=>!validDay(i.historyCheckedAt)||i.historyCheckedAt<evidence.referenceDate||i.historyCheckedAt>today))
   common.push('history_reference_date_unverified');
  if(items.some(i=>!Array.isArray(i.movements)||i.movements.some(m=>!validDay(m?.date)||m.date>=today||m.date>i.historyCheckedAt)))
   common.push('movement_window_unverified');
  const ndBlockers=[...common],nddBlockers=[...common];
  if(nd.status!=='complete')ndBlockers.push('classification_incomplete');
  if(classification!=='all_items_candidate')nddBlockers.push('classification_incomplete');
  for(const b of ndBlockers)inc(preflight.ndExcludedReasons,b);
  for(const b of nddBlockers)inc(preflight.excludedReasons,b);
  if(!ndBlockers.length){
   preflight.ndTechnicalCandidates++;
   preflight.ndTechnicalCandidateItems+=items.length;
  }
  if(!nddBlockers.length){
   preflight.technicalCandidates++;
   preflight.technicalCandidateItems+=items.length;
  }
  if(!ndBlockers.length)experiment.observeEligible({doc,nd,items,evidence,nddEligible:!nddBlockers.length});
  // Tipos e aritmética já conferidos por commitmentValueEvidence.
  if(!ndBlockers.length||!nddBlockers.length)for(const item of items)for(const m of item.movements){
   const key=m.type==='original'?'initial':(m.date.slice(0,4)===String(year)?'issue_year_':'prior_year_')+m.type;
   if(!ndBlockers.length)inc(preflight.ndOperationCounts,key);
   if(!nddBlockers.length)inc(preflight.operationCounts,key);
  }
 }
 const rows=[...byYear.values()].sort((a,b)=>a.year-b.year).map(({_codes,...row})=>{
  row.ndd.distinctCandidateCodes=_codes.size;
  row.ndd.aggregationExperiment=experiment.summarizeYear(row.year);
  const e=row.ndd.aggregationExperiment,p=row.ndd.monetaryPreflight;
  if(e.nd.commitments!==p.ndTechnicalCandidates||e.nd.items!==p.ndTechnicalCandidateItems||e.ndd.commitments!==p.technicalCandidates||e.ndd.items!==p.technicalCandidateItems)throw Error('Nature aggregation coverage mismatch');
  row.siop??={status:'dictionary_unavailable'};
  return row;
 });
 return {schemaVersion:1,scope:'siafi_identity_year',years:rows,excluded,
  nddProvenance:'candidate_from_document_nd_and_item_subelement',institutionalJointNdValidated:false,
  monetaryAggregationAuthorized:false,
  monetaryPreflightScope:'counts_only_closed_movement_days_structural_candidates',
  caution:'Contagens de classificacao estrutural; subelemento nao comprova ND individual do item. Dicionario SIOP possui dimensoes independentes. Nao atribui NDD a liquidacoes/pagamentos nem rateia valores.'};
}
