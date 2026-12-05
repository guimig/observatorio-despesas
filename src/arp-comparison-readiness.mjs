/** R53: prontidao de confronto documental, nao inferencia de fornecedor/quantidade.
 * Apenas acervo canonico. Uma correspondencia de CNPJ nao prova registro na ata.
 */
import {ataUrl} from './pncp-atas.mjs';
import {officialAtaId} from './arp-details.mjs';
import {R51_PURCHASE} from './r51-focal-tender.mjs';
const FOCAL=R51_PURCHASE+':ata:1';
// R49: apenas o arquivo efetivamente sem texto extraivel, nao toda a compra.
const NO_EXTRACTABLE_TEXT='10635424000186-1-000019/2026:ata:1';
// R55: arquivo com texto, mas sem sequencia discriminante. Revisao humana continua possivel.
const TEXT_INCONCLUSIVE='10635424000186-1-000232/2025:ata:1';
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
 const ready=[],seenAtas=new Set();
 for(const {ata,docs} of candidates){
  const control=officialAtaId(ata);
  if(seenAtas.has(ata.id)||!Array.isArray(docs)||!docs.length||
   docs.some(f=>f.type!==11||!Number.isSafeInteger(f.seq)||f.seq<1||f.seq>999999)||
   new Set(docs.map(f=>f.seq)).size!==docs.length)throw Error('Referencia de confronto invalida');
  seenAtas.add(ata.id);
  const p=byProcedure.get(ata.procurementId);
  if(!p){r.catalogMissing++;continue;}
  const checked=countResults(p);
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
  const eligibleDocs=readableDocs.filter(f=>ata.id!==TEXT_INCONCLUSIVE||f.seq!==1);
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
 // A fila alternativa privilegia uma identidade, poucos itens e poucos arquivos:
 // amostra de viabilidade, nao amostra representativa nem substituicao do alvo R51.
 ready.sort((a,b)=>a.corporateIdentifiers-b.corporateIdentifiers||a.items-b.items||
  a.docs.length-b.docs.length||b.ata.procurementId.slice(-4).localeCompare(a.ata.procurementId.slice(-4))||
  a.ata.id.localeCompare(b.ata.id));
 const selected=ready.slice(0,limit);
 return {scope:'referenced_atas_without_accepted_items',summary:r,plannedAlternatives:selected.length,
  networkRequests:0,canonicalWriteAuthorized:false,itemSupplierAttributionAuthorized:false,
  ...(includeLinks?{review:selected.map(c=>({year:c.ata.procurementId.slice(-4),
   tenderItems:c.items,matchedTenderItems:c.matched,linkedCorporateIdentifiers:c.corporateIdentifiers,
   documents:c.docs.slice().sort((a,b)=>a.seq-b.seq).map(f=>({
    url:ataUrl(c.ata.procurementId)+'/'+c.ata.sequence+'/arquivos/'+f.seq,type:11}))}))}:{}),
  caution:'Prontidao para revisao, nao prova de papel, item, valor, assinatura ou quantitativo registrado; CNPJ numerico apenas. Consultas de resultado vazias e ausencia de coincidencia nao provam ausencia de fornecedor.'};
}
