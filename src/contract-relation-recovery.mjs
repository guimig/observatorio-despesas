/** R6: medir identidade contratual e orientar consultas já existentes.
 * Contratos formais e instrumentos substitutivos permanecem separados. */
import {classifyPncpInstrument,isFormalContract} from '../assets/instrument-types.js';
import {inScopeNe,inScopePurchaseId} from './collection-scope.mjs';
import {itemReferenceContext} from '../assets/integrated-trajectory.js';
import {tenderResultTarget} from './item-relation-recovery.mjs';
import {ataUrl} from './pncp-atas.mjs';
import {planAtas} from './collect-pncp-atas.mjs';
const inc=(o,k)=>{o[k]=(o[k]||0)+1;};
const counts=()=>({instruments:0,queries:{},formats:{},withExplicitFullRef:0,withLocalFullRef:0,
 withContextCandidate:0,withLocalProcessCreditor:0,withCguSignatureTarget:0});
const PROC=/^\d{5}\.\d{6}\/20\d{2}-\d{2}$/;
const CNPJ=/^\d{14}$/;
const IFC_PURCHASE=/^(10635424000186|10635424000348)-1-\d{6}\/20\d{2}$/;
const SHORT=/^20\d{2}NE\d{6}$/;
const explicitItem=i=>/^\d{1,8}$/.test(String(i.purchaseItem??''))&&Number(i.purchaseItem)>0;
const qualifiedPurchase=c=>IFC_PURCHASE.test(c.procurementId||'')&&inScopePurchaseId(c.procurementId);
const key=(process,party)=>process+'|'+party;
function append(map,k,c){if(!map.has(k))map.set(k,[]);map.get(k).push(c);}
const absent=value=>value===undefined||value===null||typeof value==='string'&&!value.trim();
/** Pessoa fisica mascarada nao e CNPJ ausente. */
export function localAdministrativeContext(doc){
 const p=doc?.process,party=doc?.partyRef;
 const process=PROC.test(p||'')?'formatted':absent(p)?'missing':
  /^\d{11}20\d{4}$/.test(p)?'unformatted':'other_format';
 const creditor=doc?.cpfMasked?'masked_person':CNPJ.test(party||'')?'corporate':
  absent(party)?'missing':'other_format';
 const eligible=['formatted','missing','unformatted'].includes(process)&&
  ['corporate','missing'].includes(creditor)&&(process!=='formatted'||creditor!=='corporate');
 return {process,creditor,eligible};
}

/** Forma sintatica somente: nunca normaliza, corrige ou revela o processo. */
export function alternativeProcessShape(value){
 const p=String(value??'').trim();
 if(/^\d+$/.test(p))return p.length===15?'digits_15':'digits_other_length';
 if(/^[0-9./ -]+$/.test(p)){
  const digits=p.replace(/[./ -]/g,'');
  if(/^\d{15}$/.test(digits))return 'separated_15_digits';
  if(/^\d{17}$/.test(digits))return 'separated_17_digits';
  return 'numeric_with_separators';
 }
 return /[a-zA-Z]/.test(p)?'alphanumeric':'other';
}
// A06.4: comparison key only, never persisted or used to create an edge.
export function processComparisonKey(value){
 if(typeof value!=='string'||!/^[0-9./ -]+$/.test(value))return null;
 const digits=value.replace(/[./ -]/g,'');
 return /^\d{5}\d{6}20\d{2}\d{2}$/.test(digits)?digits:null;
}
function distinctCount(rows){return new Set(rows.map(r=>r.id||r.pncpId)).size;}
function cardinality(n){return n===0?'none':n===1?'unique':'multiple';}

function gapCounts(){return {notes:0,items:0,byReason:{},itemsByReason:{}};}
function markGap(report,reason,items){report.notes++;report.items+=items;inc(report.byReason,reason);report.itemsByReason[reason]=(report.itemsByReason[reason]||0)+items;}
function nonSrpItemReason(tender,purchase,item,creditor){
 if(!Array.isArray(tender?.procedures))return 'catalog_not_supplied';
 const rows=tender.procedures.filter(p=>p.pncpId===purchase);
 if(rows.length!==1)return rows.length?'competing_catalogs':'catalog_not_observed';
 const matches=(rows[0].items||[]).filter(i=>Number(i.number)===Number(item.purchaseItem));
 if(matches.length!==1)return matches.length?'competing_items':'item_not_observed';
 const results=matches[0].results;
 if(!Array.isArray(results))return 'results_not_collected';
 if(!results.length)return 'results_checked_empty';
 if(results.some(r=>r.supplierCnpj===creditor))return 'creditor_observed';
 return results.some(r=>CNPJ.test(r.supplierCnpj||''))?'other_corporate_observed':'corporate_not_observed';
}
function sumCounts(o){return Object.values(o).reduce((a,b)=>a+b,0);}
/** D1: triagem de NEs com itens explícitos, ainda sem instrumento qualificado.
 * Coincidência identifica somente alvo de consulta, nunca uma nova aresta. */
export function planBlockedItemInstruments(index,contracts,{notices,atas,arpDetails,ataChecks,tender,cguContracts,now=new Date()}={}){
 const byContext=new Map(),byShort=new Map(),priority=new Map(),byId=new Map();
 const allByProcess=new Map(),allByShort=new Map(),allByContext=new Map();
 const contextPriority=new Map(),hintPriority=new Map(),focalCatalogPurchases=new Set(),focalResultTargets=new Set(),syntacticQueryTargets=new Set();
 const noticesByProcess=new Map(),rawInstrumentProcesses=new Map(),instrumentsByPurchase=new Map();
 if(Array.isArray(notices))for(const n of notices)if(n.source==='pncp'&&n.id&&PROC.test(n.process||''))append(noticesByProcess,n.process,n);
 const knownInstrumentIds=new Set(contracts.map(c=>c.pncpId));
 const checkedPurchases=new Set((ataChecks||[]).map(c=>c.procurementId));
 const atasByPurchase=new Map(),detailsByAta=new Map(),syntacticNotices=new Map(),syntacticInstruments=new Map();
 for(const a of atas||[])append(atasByPurchase,a.procurementId,a);
 for(const d of arpDetails||[])append(detailsByAta,d.ataId,d);
 for(const n of notices||[])if(n.source==='pncp'&&n.id&&processComparisonKey(n.process))append(syntacticNotices,processComparisonKey(n.process),n);
 const report={notes:0,items:0,byReason:{},itemsByReason:{},targets:0,byQueryStatus:{},
  localContextGaps:{...gapCounts(),requeryEligibleNotes:0,requeryEligibleItems:0},
  catalogTargetGaps:{...gapCounts(),shortHints:gapCounts(),hintTargets:0},
  processDiagnostics:{syntacticComparison:gapCounts(),syntacticCompetition:gapCounts(),officialReferences:gapCounts(),missingAtaCoverage:gapCounts(),nonSrpItemCoverage:{items:0,byReason:{}},nonSrpCreditorReferences:{items:0,byReason:{}},syntacticUniqueCreditor:gapCounts(),syntacticInstrumentQuery:gapCounts(),focalCatalogPurchases:0,focalResultTargets:0,syntacticQueryTargets:0,otherFormatCorporate:gapCounts(),missingInstrumentProcess:{...gapCounts(),noticeCatalogAvailable:Array.isArray(notices),noticeMatches:gapCounts()}}};
 for(const c of contracts){
  if(c.source!=='pncp'||!c.id)continue;
  if(!absent(c.process))append(rawInstrumentProcesses,c.process,c);
  if(processComparisonKey(c.process))append(syntacticInstruments,processComparisonKey(c.process),c);
  if(qualifiedPurchase(c))append(instrumentsByPurchase,c.procurementId,c);
  if(PROC.test(c.process||''))append(allByProcess,c.process,c);
  if(SHORT.test(c.number||''))append(allByShort,c.number,c);
  if(!PROC.test(c.process||'')||!CNPJ.test(c.supplierCnpj||''))continue;
  append(allByContext,key(c.process,c.supplierCnpj),c);
  byId.set(c.id,c);
  const context=key(c.process,c.supplierCnpj),kind=classifyPncpInstrument(c);
  if(kind==='formal_contract')append(byContext,context,c);
  else if(kind==='commitment_substitute'&&SHORT.test(c.number||''))append(byShort,context+'|'+c.number,c);
 }
 for(const entry of index.entries){
  if(!inScopeNe(entry.id))continue;
  const explicitItems=(entry.items||[]).filter(explicitItem),items=explicitItems.length;
  if(!items||itemReferenceContext(index,entry).status!=='no_qualified_instrument')continue;
  report.notes++;report.items+=items;
  const mark=reason=>{
   inc(report.byReason,reason);
   report.itemsByReason[reason]=(report.itemsByReason[reason]||0)+items;
  };
  const d=entry.document;
  if(!PROC.test(d?.process||'')||!CNPJ.test(d?.partyRef||'')){
   mark('local_context_missing');
   const status=localAdministrativeContext(d);
   markGap(report.localContextGaps,status.process+'+'+status.creditor,items);
   if(status.process==='other_format'&&status.creditor==='corporate'){
    const exact=distinctCount(rawInstrumentProcesses.get(d.process)||[]);
    const shape=alternativeProcessShape(d.process);
    if(shape==='separated_15_digits'||shape==='separated_17_digits'){
     const k=processComparisonKey(d.process),ns=k?syntacticNotices.get(k)||[]:[],cs=k?syntacticInstruments.get(k)||[]:[];
     const reason=shape==='separated_15_digits'?'invalid_digit_length':!k?'invalid_year_structure': 'notice_'+(Array.isArray(notices)?cardinality(distinctCount(ns)):'not_supplied')+'_instrument_'+cardinality(distinctCount(cs))+(cs.length?(cs.some(c=>c.supplierCnpj===d.partyRef)?'_creditor_observed':'_creditor_not_observed'):'');
     markGap(report.processDiagnostics.syntacticComparison,reason,items);
     if(distinctCount(cs)>1){
      const creditor=cs.filter(c=>c.supplierCnpj===d.partyRef);
      const short=creditor.filter(c=>classifyPncpInstrument(c)==='commitment_substitute'&&c.number===entry.id.slice(-12));
      const full=creditor.filter(c=>(c.commitmentRefs||[]).includes(entry.id));
      const scope=creditor.filter(qualifiedPurchase);
      markGap(report.processDiagnostics.syntacticCompetition,'creditor_'+cardinality(distinctCount(creditor))+'_short_'+cardinality(distinctCount(short))+'_full_'+cardinality(distinctCount(full))+'_purchase_'+cardinality(distinctCount(scope)),items);
     if(distinctCount(creditor)===1&&!short.length&&!full.length){
      const c=creditor[0],kind=classifyPncpInstrument(c);
      const reference=creditor.some(c=>(c.commitmentRefs||[]).length)?'other_refs_observed':'no_refs_observed';
      markGap(report.processDiagnostics.syntacticUniqueCreditor,(scope.length?'purchase_qualified':'purchase_not_qualified')+'_'+kind+'_'+reference,items);
      const query=['complete','unavailable','partial'].includes(c.commitmentStatus)?c.commitmentStatus:c.commitmentStatus?'other':'not_collected';
      markGap(report.processDiagnostics.syntacticInstrumentQuery,(scope.length?'purchase_qualified':'purchase_not_qualified')+'_'+kind+'_'+query,items);
      // A06.10: consulta independente por ID oficial local, não ligação à NE.
      // Nunca priorizar a concorrência de credores, referência já observada,
      // instrumento fora do IFC, ano fora do recorte ou identidade divergente.
      if(creditor.length===1&&index.owners.get(entry.id)?.length===1&&reference==='no_refs_observed'&&
         ['formal_contract','commitment_substitute'].includes(kind)&&['not_collected','unavailable','partial'].includes(query)&&
         /^(10635424000186|10635424000348)-2-\d{6}\/20\d{2}$/.test(c.pncpId||'')&&
         Number(c.pncpId.slice(-4))>=2024&&c.id==='pncp:'+c.pncpId)
       syntacticQueryTargets.add(c.id);
     }
     }
    }
    markGap(report.processDiagnostics.otherFormatCorporate,shape+'_raw_instrument_'+cardinality(exact),items);
   }
   if(status.eligible){
    contextPriority.set(entry.id,items);
    report.localContextGaps.requeryEligibleNotes++;report.localContextGaps.requeryEligibleItems+=items;
   }
   continue;
  }
  const context=key(d.process,d.partyRef),short=byShort.get(context+'|'+entry.id.slice(-12))||[],formal=byContext.get(context)||[];
  // Não preferir um formal a um substitutivo concorrente.
  const candidates=[...short,...formal];
  if(!candidates.length){
   mark('no_administrative_target');
   const sameProcess=allByProcess.get(d.process)||[],sameContext=allByContext.get(context)||[];
   const gap=sameContext.length?sameContext.some(c=>classifyPncpInstrument(c)==='commitment_substitute')?
    'substitute_number_missing_or_different':'nonqualifying_instrument_kind':
    !sameProcess.length?'process_not_observed':
    sameProcess.some(c=>CNPJ.test(c.supplierCnpj||''))?'different_or_missing_supplier_for_process':'supplier_not_observed_for_process';
   markGap(report.catalogTargetGaps,gap,items);
   if(gap==='process_not_observed'){
    const diagnostic=report.processDiagnostics.missingInstrumentProcess;
    const matches=noticesByProcess.get(d.process)||[];
    const n=distinctCount(matches);
    markGap(diagnostic,Array.isArray(notices)?cardinality(n):'catalog_not_supplied',items);
    if(Array.isArray(notices)&&n){
     const linked=matches.flatMap(x=>instrumentsByPurchase.get(x.pncpId)||[]);
     const count=distinctCount(linked);
     const creditor=linked.some(x=>x.supplierCnpj===d.partyRef);
     if(n===1&&!count){
      const a=atasByPurchase.get(matches[0].pncpId)||[];
      const ds=a.flatMap(row=>detailsByAta.get(row.id)||[]);
      const refs=new Set(ds.flatMap(row=>(row.instruments||[]).map(i=>i.pncpId)).filter(id=>/^\d{14}-2-\d{6}\/20\d{2}$/.test(id||'')));
      const eligible=[...refs].filter(id=>/^(10635424000186|10635424000348)-2-\d{6}\/20\d{2}$/.test(id)&&Number(id.slice(-4))>=2024&&!knownInstrumentIds.has(id));
      const reason=!Array.isArray(atas)?'ata_catalog_not_supplied':!a.length?'no_ata_observed':!Array.isArray(arpDetails)?'detail_catalog_not_supplied':!ds.length?'no_detail_observed':!refs.size?'no_explicit_reference':eligible.length?'missing_eligible_'+cardinality(eligible.length):'known_or_outside_scope';
      markGap(report.processDiagnostics.officialReferences,reason,items);
      if(reason==='no_ata_observed'){
       const notice=matches[0];
       let supported=false;
       try{ataUrl(notice.pncpId);supported=inScopePurchaseId(notice.pncpId);}catch{}
       const coverage=!supported?'outside_ata_route':notice.srp===false?'non_srp':notice.srp!==true?'srp_not_observed':!Array.isArray(ataChecks)?'checks_not_supplied':!checkedPurchases.has(notice.pncpId)?'srp_unchecked':planAtas([notice],ataChecks,now,1).length?'srp_checked_no_ata_due':'srp_checked_no_ata_recent';
       markGap(report.processDiagnostics.missingAtaCoverage,coverage,items);
       if(coverage==='non_srp')for(const item of explicitItems){
        const group=report.processDiagnostics.nonSrpItemCoverage;
        const itemReason=nonSrpItemReason(tender,notice.pncpId,item,d.partyRef);
        group.items++;inc(group.byReason,itemReason);
        if(IFC_PURCHASE.test(notice.pncpId||'')&&inScopePurchaseId(notice.pncpId)){
         if(itemReason==='catalog_not_observed')focalCatalogPurchases.add(notice.pncpId);
         if(itemReason==='results_not_collected')focalResultTargets.add(tenderResultTarget(notice.pncpId,Number(item.purchaseItem)));
        }
        if(itemReason==='creditor_observed'){
         const direct=contracts.filter(c=>c.source==='pncp'&&(c.commitmentRefs||[]).includes(entry.id));
         const cgu=index.cguEvidence.byNe.get(entry.id)||[];
         const refGroup=report.processDiagnostics.nonSrpCreditorReferences;
         const cguReason=!Array.isArray(cguContracts)?'not_supplied':cardinality(distinctCount(cgu));
         refGroup.items++;inc(refGroup.byReason,'pncp_full_'+cardinality(distinctCount(direct))+'_cgu_direct_'+cguReason);
        }
       }
      }
     }
     markGap(diagnostic.noticeMatches,cardinality(n)+'_instrument_'+cardinality(count)+(count?(creditor?'_creditor_observed':'_creditor_not_observed'):''),items);
    }
   }
   // NE curta exata, instrumento unico, um campo coincidente e outro
   // realmente ausente. Pista de consulta, nao aresta ou atribuicao.
   const shortRows=allByShort.get(entry.id.slice(-12))||[];
   const c=shortRows.length===1?shortRows[0]:null;
   const compatible=c&&classifyPncpInstrument(c)==='commitment_substitute'&&qualifiedPurchase(c)&&
    ((c.process===d.process&&absent(c.supplierCnpj))||(c.supplierCnpj===d.partyRef&&absent(c.process)));
   const hint=compatible?'unique_short_partial_context':!shortRows.length?'short_not_observed':
    shortRows.length>1?'competing_short_instruments':'short_context_incompatible';
   markGap(report.catalogTargetGaps.shortHints,hint,items);
   if(compatible)hintPriority.set(c.id,(hintPriority.get(c.id)||0)+items);
   continue;
  }
  if(candidates.length!==1){mark('competing_targets');continue;}
  const c=candidates[0];
  if(!qualifiedPurchase(c)){mark('purchase_outside_scope_or_missing');continue;}
  mark('unique_query_target');
  priority.set(c.id,(priority.get(c.id)||0)+items);
 }
 for(const id of priority.keys())inc(report.byQueryStatus,byId.get(id).commitmentStatus||'not_collected');
 report.targets=priority.size;report.catalogTargetGaps.hintTargets=hintPriority.size;
 for(const [reason,gap] of [['local_context_missing',report.localContextGaps],['no_administrative_target',report.catalogTargetGaps]]){
  if(gap.notes!==(report.byReason[reason]||0)||gap.items!==(report.itemsByReason[reason]||0)||
     sumCounts(gap.byReason)!==gap.notes||sumCounts(gap.itemsByReason)!==gap.items)
   throw Error('Administrative gap conservation failure');
 }
 const {otherFormatCorporate:formats,missingInstrumentProcess:missing}=report.processDiagnostics;
 const local=report.localContextGaps,catalog=report.catalogTargetGaps;
 for(const [group,notes,items] of [[formats,local.byReason['other_format+corporate']||0,local.itemsByReason['other_format+corporate']||0],[missing,catalog.byReason.process_not_observed||0,catalog.itemsByReason.process_not_observed||0],[missing.noticeMatches,(missing.byReason.unique||0)+(missing.byReason.multiple||0),(missing.itemsByReason.unique||0)+(missing.itemsByReason.multiple||0)]]){
  if(group.notes!==notes||group.items!==items||sumCounts(group.byReason)!==notes||sumCounts(group.itemsByReason)!==items)throw Error('Process diagnostic conservation failure');
 }
 const syn=report.processDiagnostics.syntacticComparison,official=report.processDiagnostics.officialReferences;
 const shapeKeys=Object.keys(formats.byReason).filter(k=>k.startsWith('separated_15_digits_')||k.startsWith('separated_17_digits_'));
 for(const [group,notes,items] of [[syn,shapeKeys.reduce((n,k)=>n+formats.byReason[k],0),shapeKeys.reduce((n,k)=>n+formats.itemsByReason[k],0)],[official,missing.noticeMatches.byReason.unique_instrument_none||0,missing.noticeMatches.itemsByReason.unique_instrument_none||0]]){
  if(group.notes!==notes||group.items!==items||sumCounts(group.byReason)!==notes||sumCounts(group.itemsByReason)!==items)throw Error('Focal diagnostic conservation failure');
 }
 const competition=report.processDiagnostics.syntacticCompetition,ataCoverage=report.processDiagnostics.missingAtaCoverage;
 const competitionKeys=Object.keys(syn.byReason).filter(k=>k.includes('_instrument_multiple_'));
 for(const [group,notes,items] of [[competition,competitionKeys.reduce((n,k)=>n+syn.byReason[k],0),competitionKeys.reduce((n,k)=>n+syn.itemsByReason[k],0)],[ataCoverage,official.byReason.no_ata_observed||0,official.itemsByReason.no_ata_observed||0]]){
  if(group.notes!==notes||group.items!==items||sumCounts(group.byReason)!==notes||sumCounts(group.itemsByReason)!==items)throw Error('A06.5/A06.6 conservation failure');
 }
 const focal=report.processDiagnostics.nonSrpItemCoverage,unique=report.processDiagnostics.syntacticUniqueCreditor;
 const uniqueKeys=Object.keys(competition.byReason).filter(k=>k.startsWith('creditor_unique_short_none_full_none_'));
 if(focal.items!==(ataCoverage.itemsByReason.non_srp||0)||sumCounts(focal.byReason)!==focal.items||
    unique.notes!==uniqueKeys.reduce((n,k)=>n+competition.byReason[k],0)||unique.items!==uniqueKeys.reduce((n,k)=>n+competition.itemsByReason[k],0)||sumCounts(unique.byReason)!==unique.notes||sumCounts(unique.itemsByReason)!==unique.items)throw Error('A06.7/A06.8 conservation failure');
 report.processDiagnostics.focalCatalogPurchases=focalCatalogPurchases.size;
 report.processDiagnostics.focalResultTargets=focalResultTargets.size;
 report.processDiagnostics.syntacticQueryTargets=syntacticQueryTargets.size;
 const query=report.processDiagnostics.syntacticInstrumentQuery;
 if(query.notes!==unique.notes||query.items!==unique.items||sumCounts(query.byReason)!==query.notes||sumCounts(query.itemsByReason)!==query.items||focalCatalogPurchases.size>(focal.byReason.catalog_not_observed||0)||focalResultTargets.size>(focal.byReason.results_not_collected||0)||syntacticQueryTargets.size>unique.notes)throw Error('A06.10 focal conservation failure');
 const refs=report.processDiagnostics.nonSrpCreditorReferences;
 if(refs.items!==(focal.byReason.creditor_observed||0)||sumCounts(refs.byReason)!==refs.items)throw Error('A06.9 conservation failure');
 const hints=report.catalogTargetGaps.shortHints;
 if(hints.notes!==report.catalogTargetGaps.notes||hints.items!==report.catalogTargetGaps.items||
   sumCounts(hints.byReason)!==hints.notes||sumCounts(hints.itemsByReason)!==hints.items)
  throw Error('Administrative short hint coverage failure');
 if(Object.values(report.byReason).reduce((a,b)=>a+b,0)!==report.notes||
    Object.values(report.itemsByReason).reduce((a,b)=>a+b,0)!==report.items)throw Error('Blocked item instrument coverage failure');
 return {priority,contextPriority,hintPriority,focalCatalogPurchases,focalResultTargets,syntacticQueryTargets,report};
}
export function buildContractRelationRecovery(index,contracts,options={}){
 const report={byKind:{},cgu:index.cguEvidence.diagnostics,priorityFormalContracts:0,priorityCguSignature:0};
 const priority=new Map(),contexts=new Set();
 for(const doc of index.docs.values())if(doc.phase===1&&inScopeNe(doc.id)&&index.owners.get(doc.id)?.length===1&&
  PROC.test(doc.process||'')&&CNPJ.test(doc.partyRef||''))contexts.add(doc.process+'|'+doc.partyRef);
 for(const c of contracts){
  if(c.source!=='pncp')continue;
  const k=classifyPncpInstrument(c),b=report.byKind[k]||=counts(),id=c.id||c.pncpId;
  b.instruments++;inc(b.queries,c.commitmentStatus||'not_collected');
  for(const [key,n] of Object.entries(c.commitmentAudit?.formats||{}))b.formats[key]=(b.formats[key]||0)+n;
  const full=(c.commitmentRefs||[]).filter(inScopeNe);
  if(full.length)b.withExplicitFullRef++;
  if(full.some(ne=>index.owners.get(ne)?.length===1&&index.docs.get(ne)?.phase===1))b.withLocalFullRef++;
  if((index.byInstrument.get(id)||[]).some(e=>['contextual_candidate','high_confidence'].includes(e.level)))b.withContextCandidate++;
  const local=contexts.has(c.process+'|'+c.supplierCnpj),signature=index.cguEvidence.signatureTargets.has(id);
  if(local)b.withLocalProcessCreditor++;
  if(signature)b.withCguSignatureTarget++;
  if(isFormalContract(c)&&!full.length&&(signature||local)){
   priority.set(c.id,signature?2:1);
   if(signature)report.priorityCguSignature++;
  }
 }
 report.priorityFormalContracts=priority.size;
 for(const b of Object.values(report.byKind))
  if(Object.values(b.queries).reduce((n,v)=>n+v,0)!==b.instruments)throw Error('Contract relation coverage failure');
 const itemTargets=planBlockedItemInstruments(index,contracts,options);
 report.blockedItemInstruments=itemTargets.report;
 return {priority,itemPriority:itemTargets.priority,contextPriority:itemTargets.contextPriority,itemHintPriority:itemTargets.hintPriority,focalCatalogPurchases:itemTargets.focalCatalogPurchases,focalResultTargets:itemTargets.focalResultTargets,syntacticQueryTargets:itemTargets.syntacticQueryTargets,report};
}
