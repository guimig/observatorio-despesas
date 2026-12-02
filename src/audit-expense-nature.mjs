/** ND/NDD: cobertura do acervo, somente contagens. Nenhuma atribuição ou valor publicado. */
import {ND_COMPONENTS,documentNature,itemSubelement,candidateDetailedNature} from '../assets/expense-nature.js';
import {observedCode,itemNatureCatalogStatus} from '../assets/budget-classification.js';
import {createNatureAggregationExperiment} from './expense-nature-aggregation-experiment.mjs';
import {natureMonetaryEligibility,ndRecoveryCohort,ndReferenceOnly} from '../assets/nature-monetary-eligibility.js';
import {FIRST_YEAR,inScopeNe} from './collection-scope.mjs';

const DOC=/^158459\d{5}(20\d{2})[A-Z]{2}\d{6}$/;
const DAY=/^20\d{2}-\d{2}-\d{2}$/;
const validDay=d=>typeof d==='string'&&DAY.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
const PHASES=[1,2,3];
const inc=(o,k)=>{o[k]=(o[k]||0)+1;};
const amount=n=>Number.isSafeInteger(n)&&n>=0;
const emptyPhase=()=>({documents:0,listedYearDiffers:0,nd:{},
 components:Object.fromEntries(ND_COMPONENTS.map(d=>[d,{}]))});
// Coerência interna de descrições, não uma tabela oficial CONNATSOF.
// Normalizar somente acentos, caixa e espaços; não inferir sinônimos.
export const normalizedDescription=value=>typeof value==='string'?
 value.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('pt-BR').trim().replace(/\s+/g,' '):'';
function describeCandidate(groups,code,item){
 let g=groups.get(code);
 if(!g){g={items:0,commitments:0,describedItems:0,technicalItems:0,labels:new Set()};groups.set(code,g);}
 g.items++;
 const label=normalizedDescription(item.subdesc);
 if(label){g.labels.add(label);g.describedItems++;}
}
function summarizeDescriptionEvidence(groups){
 const statuses={},review=[];
 let items=0,technicalItems=0;
 for(const [code,g] of groups){
  const status=code.slice(4,6)==='00'?'parent_element_unspecified':
   g.labels.size>1?'description_variants':!g.labels.size?'missing_description':
   g.describedItems<g.items?'partial_description':g.commitments<2?'single_commitment_description':'repeated_description';
  const bucket=statuses[status]??={codes:0,items:0,technicalItems:0};
  bucket.codes++;bucket.items+=g.items;bucket.technicalItems+=g.technicalItems;
  items+=g.items;technicalItems+=g.technicalItems;
  if(['parent_element_unspecified','description_variants','missing_description','partial_description'].includes(status))
   review.push({code,status,items:g.items,commitments:g.commitments,describedItems:g.describedItems,descriptionVariants:g.labels.size,technicalItems:g.technicalItems});
 }
 review.sort((a,b)=>b.technicalItems-a.technicalItems||b.items-a.items||a.code.localeCompare(b.code));
 return {scope:'identity_year_and_full_candidate_code',codes:groups.size,items,technicalItems,statuses,
  reviewCodes:review.slice(0,20),omittedReviewCodes:Math.max(0,review.length-20),
  independentReferenceValidated:false,monetaryAggregationAuthorized:false};
}
// Planejamento de sondagem externa: códigos completos observados, não uma
// validação de classificação. Deduplicar consultas sem misturar exercícios.
function planIndependentReference(byYear){
 const codes=new Map();let excludedCodes=0,excludedItems=0,excludedTechnicalItems=0;
 for(const {year,_descriptions} of byYear.values())for(const [code,g] of _descriptions){
  if(code.slice(4,6)==='00'){
   excludedCodes++;excludedItems+=g.items;excludedTechnicalItems+=g.technicalItems;continue;
  }
  let entry=codes.get(code);
  if(!entry){entry={code,items:0,technicalItems:0,years:[]};codes.set(code,entry);}
  entry.items+=g.items;entry.technicalItems+=g.technicalItems;
  entry.years.push({year,items:g.items,technicalItems:g.technicalItems});
 }
 const ordered=[...codes.values()].sort((a,b)=>b.technicalItems-a.technicalItems||b.items-a.items||a.code.localeCompare(b.code));
 const selected=ordered.slice(0,6).map(r=>({...r,years:r.years.sort((a,b)=>a.year-b.year)}));
 const sum=(rows,key)=>rows.reduce((n,r)=>n+r[key],0);
 return {scope:'candidate_codes_across_identity_years',distinctCodes:ordered.length,
  items:sum(ordered,'items'),technicalItems:sum(ordered,'technicalItems'),
  excludedParent00:{yearCodes:excludedCodes,items:excludedItems,technicalItems:excludedTechnicalItems},
  selected,omittedCodes:ordered.length-selected.length,
  omittedItems:sum(ordered.slice(6),'items'),omittedTechnicalItems:sum(ordered.slice(6),'technicalItems'),
  independentReferenceValidated:false,monetaryAggregationAuthorized:false};
}
function recordNdRecovery(preflight,nd,ndBlockers){
 const r=preflight.ndRecovery;
 inc(r.cohorts,ndRecoveryCohort({nd,ndBlockers}));
 inc(r.blockerCombinations,[...new Set(ndBlockers)].sort().join('+')||'none');
}
const emptyItems=()=>({commitments:0,catalog:{},nddByCommitment:{},items:0,subelement:{},candidate:{},
 subelementLabelPresent:0,itemValues:{},catalogValueEvidence:{},distinctCandidateCodes:0,monetaryPreflight:{commitments:0,historyStatus:{},referenceComparison:{},classificationStatus:{},technicalCandidates:0,technicalCandidateItems:0,ndTechnicalCandidates:0,ndTechnicalCandidateItems:0,operationCounts:{},ndOperationCounts:{},excludedReasons:{},ndExcludedReasons:{},ndRecovery:{cohorts:{},blockerCombinations:{},referenceOnly:{commitments:0,comparison:{},meaning:{},chronologyReason:{}}}}});

export function auditExpenseNature({index,dictionaries=[],years=[],today,onCandidateGroup=()=>{}}){
 const experiment=createNatureAggregationExperiment();
 const byYear=new Map(),excluded={invalid_identity:0,before_cutoff:0,invalid_listing:0};
 function get(year){
  if(!byYear.has(year))byYear.set(year,{year,phases:Object.fromEntries(PHASES.map(p=>[p,emptyPhase()])),
   ndd:emptyItems(),_descriptions:new Map(),siop:null});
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
    recordNdRecovery(y.ndd.monetaryPreflight,null,['ambiguous_identity']);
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
   inc(n.nddByCommitment,'catalog_unavailable');recordNdRecovery(preflight,nd,[status]);continue;
  }
  const candidateCounts=new Map();let candidates=0;
  for(const item of items){
   n.items++;
   const sub=itemSubelement(item),candidate=candidateDetailedNature(nd,item);
   inc(n.subelement,sub.status);inc(n.candidate,candidate.status);
   if(typeof item.subdesc==='string'&&item.subdesc.trim())n.subelementLabelPresent++;
   inc(n.itemValues,amount(item.cents)?'known':'unavailable');
   if(candidate.code){
    candidates++;
    describeCandidate(y._descriptions,candidate.code,item);
    candidateCounts.set(candidate.code,(candidateCounts.get(candidate.code)||0)+1);
   }
  }
  for(const code of candidateCounts.keys())y._descriptions.get(code).commitments++;
  inc(n.nddByCommitment,candidates===0?'no_candidates':candidates!==items.length?'partial_candidates':
   candidateCounts.size===1?'all_items_single_candidate':'all_items_multiple_candidates');
  const valueStatus=items.some(i=>!amount(i.cents))?'item_amount_unavailable':
   !amount(doc.cents)||doc.amountKnown===false?'document_amount_unavailable':
   items.reduce((n,i)=>n+BigInt(i.cents),0n)===BigInt(doc.cents)?'item_sum_matches_document':'item_sum_differs';
  inc(n.catalogValueEvidence,valueStatus);
  if(!validDay(today)){inc(preflight.excludedReasons,'audit_date_unavailable');inc(preflight.ndExcludedReasons,'audit_date_unavailable');recordNdRecovery(preflight,nd,['audit_date_unavailable']);continue;}
  const observations=index.observations?.get(doc.id)||[];
  const {evidence,classification,ndBlockers,nddBlockers}=natureMonetaryEligibility(doc,items,{today,observations,uniqueIdentity:true});
  if(evidence){
   inc(preflight.historyStatus,evidence.itemsStatus);
   inc(preflight.referenceComparison,evidence.comparison);
   inc(preflight.classificationStatus,classification);
  }
  recordNdRecovery(preflight,nd,ndBlockers);
  if(ndReferenceOnly({nd,ndBlockers})){
   const r=preflight.ndRecovery.referenceOnly;
   r.commitments++;
   inc(r.comparison,evidence.comparison);
   inc(r.meaning,evidence.meaning);
   inc(r.chronologyReason,evidence.chronologyReason);
  }
  for(const b of ndBlockers)inc(preflight.ndExcludedReasons,b);
  for(const b of nddBlockers)inc(preflight.excludedReasons,b);
  if(!ndBlockers.length){
   preflight.ndTechnicalCandidates++;
   preflight.ndTechnicalCandidateItems+=items.length;
  }
  if(!nddBlockers.length){
   preflight.technicalCandidates++;
   preflight.technicalCandidateItems+=items.length;
   for(const [code,count] of candidateCounts)y._descriptions.get(code).technicalItems+=count;
  }
  if(!ndBlockers.length)experiment.observeEligible({doc,nd,items,evidence,nddEligible:!nddBlockers.length});
  // Tipos e aritmética já conferidos por commitmentValueEvidence.
  if(!ndBlockers.length||!nddBlockers.length)for(const item of items)for(const m of item.movements){
   const key=m.type==='original'?'initial':(m.date.slice(0,4)===String(year)?'issue_year_':'prior_year_')+m.type;
   if(!ndBlockers.length)inc(preflight.ndOperationCounts,key);
   if(!nddBlockers.length)inc(preflight.operationCounts,key);
  }
 }
 const rows=[...byYear.values()].sort((a,b)=>a.year-b.year).map(({_descriptions,...row})=>{
  row.ndd.distinctCandidateCodes=_descriptions.size;
  const descriptionEvidence=summarizeDescriptionEvidence(_descriptions);
  if(descriptionEvidence.codes!==row.ndd.distinctCandidateCodes||descriptionEvidence.items!==(row.ndd.candidate.derived_candidate||0)||descriptionEvidence.technicalItems!==row.ndd.monetaryPreflight.technicalCandidateItems)throw Error('NDD description evidence coverage mismatch');
  for(const [code,g] of _descriptions)onCandidateGroup({year:row.year,code,items:g.items,technicalItems:g.technicalItems,describedItems:g.describedItems,labels:[...g.labels]});
  row.ndd.descriptionEvidence=descriptionEvidence;
  row.ndd.aggregationExperiment=experiment.summarizeYear(row.year);
  const e=row.ndd.aggregationExperiment,p=row.ndd.monetaryPreflight;
  if(e.nd.commitments!==p.ndTechnicalCandidates||e.nd.items!==p.ndTechnicalCandidateItems||e.ndd.commitments!==p.technicalCandidates||e.ndd.items!==p.technicalCandidateItems)throw Error('Nature aggregation coverage mismatch');
  const recovery=p.ndRecovery;
  const total=o=>Object.values(o).reduce((n,v)=>n+v,0);
  if(total(recovery.cohorts)!==p.commitments||total(recovery.blockerCombinations)!==p.commitments||
     (recovery.cohorts.eligible||0)!==p.ndTechnicalCandidates||
     (recovery.blockerCombinations.none||0)!==p.ndTechnicalCandidates||
     recovery.referenceOnly.commitments!==(recovery.blockerCombinations.reference_not_confirmed||0)||
     ['comparison','meaning','chronologyReason'].some(k=>total(recovery.referenceOnly[k])!==recovery.referenceOnly.commitments))
   throw Error('ND recovery cohort coverage mismatch');
  row.siop??={status:'dictionary_unavailable'};
  return row;
 });
 return {schemaVersion:1,scope:'siafi_identity_year',years:rows,excluded,referenceProbePlan:planIndependentReference(byYear),
  nddProvenance:'candidate_from_document_nd_and_item_subelement',institutionalJointNdValidated:false,
  monetaryAggregationAuthorized:false,
  monetaryPreflightScope:'counts_only_closed_movement_days_structural_candidates',
  caution:'Contagens de classificacao estrutural; subelemento nao comprova ND individual do item. Dicionario SIOP possui dimensoes independentes. Nao atribui NDD a liquidacoes/pagamentos nem rateia valores.'};
}
