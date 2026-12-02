/** A8: confronto diagnostico de proprietarios legados de NE.
 * Nenhuma identidade e eliminada, nenhum valor ou data exata sai em log.
 * A inclusao de item e a listagem nao comprovam isoladamente a data de emissao.
 */
import {indexCommitmentChronology,reconcileSiafiCommitment} from '../assets/siafi-movement-reconciliation.js';
import {validDay,stateKey} from './operational-state.mjs';
import {currentDateInBrazil} from './backfill.mjs';
import {fetchCguOriginal,normalizeOriginalDetail,summarizeOriginalIssueFields} from './recover-cgu-originals.mjs';
import {readFreshListingValue} from './cgu-value-semantics.mjs';
import {createDivergenceProbeBudget} from './cgu-divergence-probe.mjs';
const DAY=86400000;
const ordered=record=>[...record.owners].sort((a,b)=>a.doc.date.localeCompare(b.doc.date));
const signature=items=>JSON.stringify(items.map(i=>[i.seq,i.cents,
 (i.movements||[]).map(m=>[m.date,m.type,m.cents]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))]).sort((a,b)=>a[0]-b[0]));
const amount=x=>Number.isSafeInteger(x)&&x>=0;
export function storedLegacyIdentityEvidence(record,{today}={}){
 if(record?.owners?.length!==2||!validDay(today))return {status:'unsupported_identity'};
 const [earlier,later]=ordered(record);
 if(earlier.month===later.month||earlier.doc.date>=later.doc.date||
    ![earlier,later].every(o=>validDay(o.doc.date)&&o.doc.date<today&&o.doc.date.slice(0,4)===record.id.slice(11,15)&&amount(o.doc.cents)))
  return {status:'unsupported_dates'};
 const usable=o=>o.doc.itemsDetailVersion===2&&Array.isArray(o.items)&&o.items.length>0&&
  new Set(o.items.map(i=>i.seq)).size===o.items.length&&o.items.every(i=>Number.isSafeInteger(i.seq)&&i.seq>0&&
    i.historyChecked===true&&validDay(i.historyCheckedAt)&&i.historyCheckedAt>=later.doc.date&&i.historyCheckedAt<today);
 if(!usable(earlier)||!usable(later))return {status:'history_pending'};
 if(signature(earlier.items)!==signature(later.items))return {status:'history_copies_differ'};
 const result=reconcileSiafiCommitment(earlier.items,{commitmentYear:record.id.slice(11,15)});
 if(result.status!=='reconciled')return {status:'history_unreconciled'};
 const events=earlier.items.flatMap(i=>i.movements||[]);
 if(events.some(m=>m.date<'2024-01-01'||m.date>=today))return {status:'outside_window'};
 const at=d=>events.filter(m=>m.date<=d).reduce((n,m)=>n+(m.type==='original'||m.type==='reinforcement'?1n:-1n)*BigInt(m.cents),0n);
 const originalMatchesEarlier=result.distinctOriginalDates===1&&result.originalDate===earlier.doc.date;
 const earlierMatchesTimeline=at(earlier.doc.date)===BigInt(earlier.doc.cents);
 const laterMatchesTimeline=at(later.doc.date)===BigInt(later.doc.cents);
 const movementOnLaterDate=events.some(m=>m.date===later.doc.date&&m.type!=='original');
 const initialMatchesEarlier=result.initialCents===earlier.doc.cents;
 const updatedMatchesLater=result.reportedCents===later.doc.cents;
 const supported=originalMatchesEarlier&&earlierMatchesTimeline&&laterMatchesTimeline&&movementOnLaterDate&&initialMatchesEarlier&&updatedMatchesLater;
 return {status:supported?'temporal_pattern_supported':'pattern_unresolved',originalMatchesEarlier,earlierMatchesTimeline,laterMatchesTimeline,movementOnLaterDate,initialMatchesEarlier,updatedMatchesLater};
}
function classifyDetailDate(record,doc){
 const [earlier,later]=ordered(record);
 return doc.date===earlier.doc.date?'earlier_owner':doc.date===later.doc.date?'later_owner':'other_date';
}
const listingSummary=(listing,owner)=>({status:listing.status,amountMatchesStored:listing.status==='verified'?listing.cents===owner.doc.cents:null});
export async function inspectLegacyIdentity(record,{token,budget,now=new Date(),requestDetail=fetchCguOriginal,requestDay}={}){
 const today=currentDateInBrazil(now),stored=storedLegacyIdentityEvidence(record,{today});
 const result={stored,detail:{status:'not_checked'},earlierListing:{status:'not_checked'},laterListing:{status:'not_checked'},complete:false};
 if(record?.owners?.length!==2||['unsupported_identity','unsupported_dates'].includes(stored.status))return result;
 const [earlier,later]=ordered(record);
 if(budget?.stopped())return result;
 try{
  const raw=await requestDetail(record.id,{token,budget});
  const checked=summarizeOriginalIssueFields(record.id,raw,{now});
  if(!checked.identityConfirmed||!checked.phaseConfirmed)result.detail={status:'identity_unverified'};
  else{
   try{
    const doc=normalizeOriginalDetail(record.id,raw,{now});
    result.detail={status:'verified',dateMatches:classifyDetailDate(record,doc),
     amountMatchesEarlier:amount(doc.cents)?doc.cents===earlier.doc.cents:null,
     amountMatchesLater:amount(doc.cents)?doc.cents===later.doc.cents:null};
   }catch{result.detail={status:'date_or_normalization_unverified',dateClasses:checked.dateClasses};}
  }
 }catch{result.detail={status:'unavailable'};}
 if(result.detail.status==='identity_unverified'||budget?.stopped())return result;
 for(const [name,owner] of [['earlierListing',earlier],['laterListing',later]]){
  if(budget?.stopped())break;
  // O leitor exige uma unica identidade por data e fim real da paginacao.
  const listing=await readFreshListingValue({id:record.id,owners:[owner],observations:[]},
   {token,budget,now,today,requestDay,maxPages:3});
  result[name]=listingSummary(listing,owner);
 }
 result.complete=result.detail.status==='verified'&&[result.earlierListing,result.laterListing].every(x=>['verified','complete_no_match'].includes(x.status));
 return result;
}
const key=(record,kind)=>stateKey(['cgu-legacy-identity-v1',kind,record.id,ordered(record).map(o=>[o.doc.date,o.doc.cents,o.doc.itemsDetailVersion,o.items||[]])]);
function recent(stamp,today,days){return validDay(stamp)&&stamp<=today&&Date.parse(today)-Date.parse(stamp)<days*DAY;}
/** Uma identidade por lote, apos as revisoes regulares, com suborcamento
 * compartilhado e cache descartavel. Nunca usa o cache para homologar dados. */
export async function auditLegacyIdentities(months,{token,parent,state={},now=new Date(),requestDetail,requestDay}={}){
 const today=currentDateInBrazil(now),cacheDay=now.toISOString().slice(0,10);
 const all=indexCommitmentChronology(months).entries.filter(r=>r.owners.length>1);
 const eligible=all.filter(r=>r.owners.length===2&&!recent(state[key(r,'complete')],cacheDay,7)&&!recent(state[key(r,'attempt')],cacheDay,2))
  .sort((a,b)=>(state[key(a,'attempt')]||'').localeCompare(state[key(b,'attempt')]||'')||a.id.localeCompare(b.id));
 const summary={identities:all.length,eligible:eligible.length,deferred:all.length-eligible.length,attempted:0};
 if(!eligible.length||parent.stopped())return summary;
 const budget=createDivergenceProbeBudget(parent,{requests:10,durationMs:60000});
 const selected=eligible[0],result=await inspectLegacyIdentity(selected,{token,budget,now,requestDetail,requestDay});
 const snapshot=budget.snapshot();
 if(snapshot.requests>0){
  summary.attempted=1;
  if(!['http_401','http_403','http_429','source_unstable'].includes(parent.stopped())){
   state[key(selected,'attempt')]=cacheDay;
   if(result.complete)state[key(selected,'complete')]=cacheDay;
  }
 }
 return {...summary,result,...snapshot};
}
