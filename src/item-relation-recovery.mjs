/** R5: diagnosticar lacunas de itens da compra, sem criar novas arestas.
 * Reutiliza integralmente os gates e candidatos do grafo publicado. */
import {itemReferenceContext,itemReferenceCandidates} from '../assets/integrated-trajectory.js';
import {inScopeNe,inScopePurchaseId} from './collection-scope.mjs';
const IFC=/^(10635424000186|10635424000348)-1-\d{6}\/20\d{2}$/;
const validItem=i=>/^\d{1,8}$/.test(String(i.purchaseItem??''))&&Number(i.purchaseItem)>0;
const inc=(o,k)=>{o[k]=(o[k]||0)+1;};
export const tenderResultTarget=(purchase,number)=>purchase+'/'+number;
/** Sets são usados só pelo planejador, nunca serializados; report só contagens. */
export function buildItemRelationRecovery(index){
 const priorityPurchases=new Set(),priorityResults=new Set(),priorityNotices=new Map(),catalogReviews=new Map(),missingByPurchase=new Map();
 const report={commitmentsWithExplicitItems:0,explicitItems:0,qualifiedItems:0,blocked:{},tenderState:{},
  candidateReferences:0,confirmedInstrumentReferences:0,candidateInstrumentReferences:0,
  withTender:0,withAtaItem:0,resultState:{},supplierComparison:{},ataContext:{},priorityPurchases:0,priorityResults:0,priorityNotices:0,
  missingItemPurchases:0,missingDistinctItemNumbers:0,missingItemContext:{},missingDistinctItemContext:{}};
 for(const entry of index.entries){
  if(!inScopeNe(entry.id))continue;
  const items=(entry.items||[]).filter(validItem);
  if(!items.length)continue;
  report.commitmentsWithExplicitItems++;report.explicitItems+=items.length;
  const context=itemReferenceContext(index,entry);
  if(context.status!=='qualified'){
   report.blocked[context.status]=(report.blocked[context.status]||0)+items.length;continue;
  }
  const {purchase,tender,ata,arp}=context;
  const candidates=new Map(itemReferenceCandidates(index,entry).map(r=>[r.seq,r]));
  const eligiblePurchase=IFC.test(purchase)&&inScopePurchaseId(purchase)&&index.noticeMap.has(purchase);
  for(const item of items){
   report.qualifiedItems++;
   const number=Number(item.purchaseItem),matches=(tender?.items||[]).filter(i=>Number(i.number)===number);
   if(!index.noticeMap.has(purchase)){
    inc(report.tenderState,'notice_missing');
    if(IFC.test(purchase)&&inScopePurchaseId(purchase))priorityNotices.set(purchase,(priorityNotices.get(purchase)||0)+1);
   }
   else if(!tender){
    inc(report.tenderState,'catalog_missing');if(eligiblePurchase)priorityPurchases.add(purchase);
   }else if(matches.length!==1){
    inc(report.tenderState,matches.length?'item_ambiguous':'item_not_in_collected_catalog');
    if(!matches.length&&eligiblePurchase){
     const numbers=tender.items.map(i=>Number(i.number));
     const max=numbers.reduce((n,v)=>Math.max(n,v),0);
     const reason=!numbers.length?'empty_catalog':number>max?'beyond_catalog_max':'within_catalog_range';
     inc(report.missingItemContext,reason);
     if(!missingByPurchase.has(purchase))missingByPurchase.set(purchase,{references:0,numbers:new Map()});
     const gap=missingByPurchase.get(purchase);
     gap.references++;gap.numbers.set(number,reason);
    }
   }else inc(report.tenderState,'item_found');
   inc(report.ataContext,!ata?'no_specific_ata_collected':ata.procurementId!==purchase?'different_purchase':
    !arp?.compras?'ata_items_missing':'ata_items_collected');
   const ref=candidates.get(item.seq);
   if(!ref)continue;
   report.candidateReferences++;
   report[ref.evidence==='confirmed'?'confirmedInstrumentReferences':'candidateInstrumentReferences']++;
   if(ref.ataItem)report.withAtaItem++;
   if(!ref.tender)continue;
   report.withTender++;
   const results=ref.tender.results;
   if(!Object.hasOwn(ref.tender,'results')){
    inc(report.resultState,'not_collected');
    if(eligiblePurchase)priorityResults.add(tenderResultTarget(purchase,number));
   }else if(!results.length)inc(report.resultState,'checked_empty');
   else{
    inc(report.resultState,'results_observed');
    const party=entry.document.partyRef,supplier=context.instrument.supplierCnpj;
    // CNPJ coincidente é corroboração documental, não vencedor atual,
    // quantidade executada, reserva de ata ou vínculo financeiro.
    const comparable=/^\d{14}$/.test(party||'')&&party===supplier&&results.some(r=>r.supplierCnpj);
    inc(report.supplierComparison,!comparable?'not_comparable':
      results.some(r=>r.supplierCnpj===party)?'same_cnpj_observed':'same_cnpj_not_observed');
   }
  }
 }
 const sum=o=>Object.values(o).reduce((n,v)=>n+v,0);
 if(sum(report.blocked)+report.qualifiedItems!==report.explicitItems||
  sum(report.tenderState)!==report.qualifiedItems||sum(report.ataContext)!==report.qualifiedItems||
  sum(report.resultState)!==report.withTender||
  report.candidateInstrumentReferences+report.confirmedInstrumentReferences!==report.candidateReferences)
  throw Error('Item relation recovery conservation failure');
 report.priorityPurchases=priorityPurchases.size;report.priorityResults=priorityResults.size;
 report.priorityNotices=priorityNotices.size;
 for(const [purchase,gap] of missingByPurchase){
  const byReason={};for(const reason of gap.numbers.values()){inc(byReason,reason);inc(report.missingDistinctItemContext,reason);}
  catalogReviews.set(purchase,{references:gap.references,distinct:gap.numbers.size,byReason});
  report.missingDistinctItemNumbers+=gap.numbers.size;
 }
 report.missingItemPurchases=catalogReviews.size;
 return {priorityPurchases,priorityResults,priorityNotices,catalogReviews,report};
}
