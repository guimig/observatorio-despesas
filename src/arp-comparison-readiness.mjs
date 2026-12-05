/** R53: prontidao de confronto documental, nao inferencia de fornecedor/quantidade.
 * Apenas acervo canonico. Uma correspondencia de CNPJ nao prova registro na ata.
 */
import {ataUrl} from './pncp-atas.mjs';
import {officialAtaId} from './arp-details.mjs';
import {R51_PURCHASE} from './r51-focal-tender.mjs';
const FOCAL=R51_PURCHASE+':ata:1';
// R49: apenas o arquivo efetivamente sem texto extraivel, nao toda a compra.
const NO_EXTRACTABLE_TEXT='10635424000186-1-000019/2026:ata:1';
// R55/R56: arquivo com texto, mas sem sequencia discriminante. Revisao humana continua possivel.
const TEXT_INCONCLUSIVE=new Set(['10635424000186-1-000232/2025:ata:1','10635424000186-1-000070/2026:ata:3']);
const IFC_ROOT='10635424';
export function validNumericCnpj(value){
 if(typeof value!=='string'||!/^\d{14}$/.test(value)||new Set(value).size===1)return false;
 const digit=weights=>{
  const remainder=weights.reduce((sum,w,i)=>sum+w*Number(value[i]),0)%11;
  return remainder<2?0:11-remainder;
 };
 return digit([5,4,3,2,9,8,7,6,5,4,3,2])===Number(value[12])&&
  digit([6,5,4,3,2,9,8,7,6,5,4,3,2])===Number(value[13]);
}
function countResults(p){
 if(!Array.isArray(p.items))throw Error('Catalogo de confronto invalido');
 const seen=new Set();
 let checked=0;
 for(const i of p.items){
  if(i.pncpId!==p.pncpId||!Number.isSafeInteger(i.number)||i.number<1||seen.has(i.number))
   throw Error('Identidade de item de confronto invalida');
  seen.add(i.number);
  if(Object.hasOwn(i,'results')){
   if(!Array.isArray(i.results))throw Error('Resultados de confronto invalidos');
   checked++;
  }
 }
 return checked;
}
export function auditArpComparisonReadiness(candidates,contracts,procedures,{pendingAtas,limit=10,includeLinks=false}={}){
 if(!Number.isSafeInteger(limit)||limit<1||limit>20||!Number.isSafeInteger(pendingAtas)||pendingAtas<candidates.length)
  throw Error('Limites de confronto invalidos');
 const byProcedure=new Map(procedures.map(p=>[p.pncpId,p]));
 if(byProcedure.size!==procedures.length)throw Error('Procedimento de confronto duplicado');
 const linked=new Map();
 for(const c of contracts){
  if(c.source!=='pncp'||!validNumericCnpj(c.supplierCnpj)||c.supplierCnpj.startsWith(IFC_ROOT))continue;
  const key=JSON.stringify([c.procurementId,c.ataControl]),ids=linked.get(key)||new Set();
  ids.add(c.supplierCnpj);linked.set(key,ids);
 }
 const r={pendingAtas,withoutType11:pendingAtas-candidates.length,withType11:candidates.length,
  catalogMissing:0,catalogEmpty:0,catalogNonempty:0,resultsNotChecked:0,resultsPartiallyChecked:0,resultsAllChecked:0,
  linkedCorporateIdentityUnavailable:0,withLinkedCorporateIdentity:0,withoutMatchingActiveCorporateResult:0,
  withMatchingActiveCorporateResult:0,partialWithMatch:0,allCheckedWithMatch:0,
  allCheckedExcludedFocal:0,allCheckedExcludedKnownUnreadable:0,allCheckedExcludedTextInconclusive:0,alternateReviewEligible:0};
 // R57: denominador por compra, sem multiplicar itens ou consultas pelo numero de atas.
 const purchaseCoverage={scope:'distinct_purchases_of_pending_atas_with_type11',
  distinctPurchases:0,catalogMissingPurchases:0,catalogEmptyPurchases:0,catalogNonemptyPurchases:0,
  resultsNotCheckedPurchases:0,resultsPartiallyCheckedPurchases:0,resultsAllCheckedPurchases:0,
  distinctTenderItems:0,resultsNotCheckedItems:0,resultsCheckedEmptyItems:0,resultsCheckedNonemptyItems:0};
 const countedPurchases=new Map(),ready=[],seenAtas=new Set();
 for(const {ata,docs} of candidates){
  const control=officialAtaId(ata);
  if(seenAtas.has(ata.id)||!Array.isArray(docs)||!docs.length||
   docs.some(f=>f.type!==11||!Number.isSafeInteger(f.seq)||f.seq<1||f.seq>999999)||
   new Set(docs.map(f=>f.seq)).size!==docs.length)throw Error('Referencia de confronto invalida');
  seenAtas.add(ata.id);
  const p=byProcedure.get(ata.procurementId);
  if(!countedPurchases.has(ata.procurementId)){
   const checked=p?countResults(p):0;
   countedPurchases.set(ata.procurementId,checked);
   purchaseCoverage.distinctPurchases++;
   if(!p)purchaseCoverage.catalogMissingPurchases++;
   else if(!p.items.length)purchaseCoverage.catalogEmptyPurchases++;
   else{
    purchaseCoverage.catalogNonemptyPurchases++;
    purchaseCoverage[checked===p.items.length?'resultsAllCheckedPurchases':checked?'resultsPartiallyCheckedPurchases':'resultsNotCheckedPurchases']++;
    purchaseCoverage.distinctTenderItems+=p.items.length;
    for(const i of p.items)purchaseCoverage[!Object.hasOwn(i,'results')?'resultsNotCheckedItems':i.results.length?'resultsCheckedNonemptyItems':'resultsCheckedEmptyItems']++;
   }
  }
  if(!p){r.catalogMissing++;continue;}
  const checked=countedPurchases.get(ata.procurementId);
  if(!p.items.length){r.catalogEmpty++;continue;}
  r.catalogNonempty++;
  const complete=checked===p.items.length;
  r[complete?'resultsAllChecked':checked?'resultsPartiallyChecked':'resultsNotChecked']++;
  const ids=linked.get(JSON.stringify([ata.procurementId,control]));
  if(!ids?.size){r.linkedCorporateIdentityUnavailable++;continue;}
  r.withLinkedCorporateIdentity++;
  const matched=p.items.filter(i=>i.results?.some(x=>x.status===1&&!x.cancelledAt&&
   x.supplierType==='PJ'&&ids.has(x.supplierCnpj))).length;
  if(!matched){r.withoutMatchingActiveCorporateResult++;continue;}
  r.withMatchingActiveCorporateResult++;
  if(!complete){r.partialWithMatch++;continue;}
  r.allCheckedWithMatch++;
  if(ata.id===FOCAL){r.allCheckedExcludedFocal++;continue;}
  const readableDocs=docs.filter(f=>ata.id!==NO_EXTRACTABLE_TEXT||f.seq!==1);
  if(!readableDocs.length){r.allCheckedExcludedKnownUnreadable++;continue;}
  const eligibleDocs=readableDocs.filter(f=>!TEXT_INCONCLUSIVE.has(ata.id)||f.seq!==1);
  if(!eligibleDocs.length){r.allCheckedExcludedTextInconclusive++;continue;}
  r.alternateReviewEligible++;
  ready.push({ata,docs:eligibleDocs,items:p.items.length,matched,corporateIdentifiers:ids.size});
 }
 if(r.pendingAtas!==r.withoutType11+r.withType11||
  r.withType11!==r.catalogMissing+r.catalogEmpty+r.catalogNonempty||
  r.catalogNonempty!==r.resultsNotChecked+r.resultsPartiallyChecked+r.resultsAllChecked||
  r.catalogNonempty!==r.linkedCorporateIdentityUnavailable+r.withLinkedCorporateIdentity||
  r.withLinkedCorporateIdentity!==r.withoutMatchingActiveCorporateResult+r.withMatchingActiveCorporateResult||
  r.withMatchingActiveCorporateResult!==r.partialWithMatch+r.allCheckedWithMatch||
  r.allCheckedWithMatch!==r.allCheckedExcludedFocal+r.allCheckedExcludedKnownUnreadable+r.allCheckedExcludedTextInconclusive+r.alternateReviewEligible)
  throw Error('Conservacao de prontidao documental ARP divergente');
 const pc=purchaseCoverage;
 if(pc.distinctPurchases!==pc.catalogMissingPurchases+pc.catalogEmptyPurchases+pc.catalogNonemptyPurchases||
  pc.catalogNonemptyPurchases!==pc.resultsNotCheckedPurchases+pc.resultsPartiallyCheckedPurchases+pc.resultsAllCheckedPurchases||
  pc.distinctTenderItems!==pc.resultsNotCheckedItems+pc.resultsCheckedEmptyItems+pc.resultsCheckedNonemptyItems||
  pc.distinctPurchases>r.withType11)
  throw Error('Conservacao de compras e itens da prontidao ARP divergente');
 // A fila alternativa privilegia uma identidade, poucos itens e poucos arquivos:
 // amostra de viabilidade, nao amostra representativa nem substituicao do alvo R51.
 ready.sort((a,b)=>a.corporateIdentifiers-b.corporateIdentifiers||a.items-b.items||
  a.docs.length-b.docs.length||b.ata.procurementId.slice(-4).localeCompare(a.ata.procurementId.slice(-4))||
  a.ata.id.localeCompare(b.ata.id));
 const selected=ready.slice(0,limit);
 return {scope:'referenced_atas_without_accepted_items',summary:r,purchaseCoverage,plannedAlternatives:selected.length,
  networkRequests:0,canonicalWriteAuthorized:false,itemSupplierAttributionAuthorized:false,
  ...(includeLinks?{review:selected.map(c=>({year:c.ata.procurementId.slice(-4),
   tenderItems:c.items,matchedTenderItems:c.matched,linkedCorporateIdentifiers:c.corporateIdentifiers,
   documents:c.docs.slice().sort((a,b)=>a.seq-b.seq).map(f=>({
    url:ataUrl(c.ata.procurementId)+'/'+c.ata.sequence+'/arquivos/'+f.seq,type:11}))}))}:{}),
  caution:'Prontidao para revisao, nao prova de papel, item, valor, assinatura ou quantitativo registrado; CNPJ numerico apenas. Compras e itens deduplicados somente nas atas pendentes com referencia tipo 11. Consultas de resultado vazias e ausencia de coincidencia nao provam ausencia de fornecedor.'};
}
