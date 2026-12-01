/** Critérios compartilhados de elegibilidade monetária, sem inferência contábil. */
import {documentNature,itemNatureCatalogStatus,candidateDetailedNature} from './budget-classification.js';
import {commitmentValueEvidence} from './siafi-movement-reconciliation.js';
const DAY=/^20\d{2}-\d{2}-\d{2}$/;
const validDay=d=>typeof d==='string'&&DAY.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
const amount=n=>Number.isSafeInteger(n)&&n>=0;
export function natureMonetaryEligibility(doc,items,{today,observations=[],uniqueIdentity=true}={}){
 const nd=documentNature(doc);
 const status=itemNatureCatalogStatus(doc,items,{ambiguousIdentity:!uniqueIdentity});
 const unavailable=reason=>({nd,evidence:null,classification:null,ndBlockers:[reason],nddBlockers:[reason]});
 if(status!=='observed_catalog')return unavailable(status);
 if(!validDay(today))return unavailable('audit_date_unavailable');
 // Validar observações antes de chamar a reconstrução cronológica.
 if(!Array.isArray(observations)||observations.some(r=>r?.id!==doc.id||!validDay(r.date)))return unavailable('ambiguous_or_invalid_reference');
 const evidence=commitmentValueEvidence(doc,items,observations,{today,uniqueIdentity});
 const candidates=items.filter(i=>candidateDetailedNature(nd,i).code).length;
 const classification=candidates===items.length?'all_items_candidate':candidates?'partial_candidates':'no_candidates';
  const common=[];
  const refs=[{date:doc.date,cents:doc.cents,amountKnown:doc.amountKnown},...observations];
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
 return {nd,evidence,classification,ndBlockers,nddBlockers};
}

/** Coorte operacional exclusiva, sem alterar os critérios de elegibilidade.
 * A classificação candidata não garante que uma reconsulta recupere ND. */
export function ndRecoveryCohort({nd,ndBlockers}){
 const b=new Set(ndBlockers);
 if(!b.size)return 'eligible';
 if(b.has('ambiguous_identity'))return 'ambiguous_identity';
 if(['not_collected','legacy_catalog','empty_catalog','ambiguous_sequence','not_applicable'].some(k=>b.has(k)))return 'catalog_unavailable';
 if(b.has('audit_date_unavailable'))return 'audit_date_unavailable';
 if(b.has('classification_incomplete')){
  if(b.size>1)return 'classification_with_other_blockers';
  return ['missing','partial'].includes(nd?.status)?'classification_only_missing_or_partial':'classification_only_other';
 }
 return 'history_or_reference';
}

/** Diagnóstico de referência: nenhum outro gate ND está pendente. */
export function ndReferenceOnly(gate){
 return gate.nd?.status==='complete'&&gate.ndBlockers.length===1&&gate.ndBlockers[0]==='reference_not_confirmed';
}
