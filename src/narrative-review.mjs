/** Planejamento e atualizacao incremental de campos narrativos ja publicados. */
import {publicNarrativeText} from './public-narrative.mjs';
import {effectiveDay,stateKey} from './operational-state.mjs';
export const narrativeKey=(kind,record)=>stateKey(['narrative-v1',kind,record.id,record.object??null,record.objectCheckedAt??null,record.sourceUpdatedAt??null]);
import {validateNotices} from './pncp-notices-store.mjs';
import {validateProcurement} from './procurement-store.mjs';
import {validateMonth} from './store.mjs';
import {inScopeDate} from './collection-scope.mjs';

const DAYS=86400000;
export function reviewDue(value,now=new Date(),interval=30){
  if(!value)return true;
  const stamp=new Date(value+'T00:00:00Z').getTime();
  return !Number.isFinite(stamp)||now.getTime()-stamp>=interval*DAYS;
}
export function planNarrativeReviews(catalog,{kind,now=new Date(),batch=5,state={}}={}){
  if(!['notice','contract'].includes(kind)||
     !Number.isSafeInteger(batch)||batch<1||batch>20)throw Error('Plano narrativo invalido');
  const records=kind==='notice'?catalog?.notices:catalog?.contracts;
  if(!Array.isArray(records))throw Error('Catalogo narrativo indisponivel');
  return records.filter(record=>!record.object&&
    (kind==='notice'||record.source==='pncp')&&
    reviewDue(effectiveDay(record.objectCheckedAt,state[narrativeKey(kind,record)],now),now)).sort((a,b)=>
      Number(Boolean(b.process?.startsWith('23349.')))-
      Number(Boolean(a.process?.startsWith('23349.')))||
      String(b.month||b.publishedMonth).localeCompare(String(a.month||a.publishedMonth))||
      a.id.localeCompare(b.id)).slice(0,batch).map(item=>({id:item.id,pncpId:item.pncpId}));
}

export function applyNarrativeReview(catalog,id,raw,{kind,now=new Date(),operational=false}={}){
  if(!['notice','contract'].includes(kind)||!(now instanceof Date)||!Number.isFinite(now.getTime()))
    throw Error('Revisao narrativa invalida');
  const validate=kind==='notice'?validateNotices:validateProcurement;
  const original=validate(structuredClone(catalog));
  const next=structuredClone(original);
  const records=kind==='notice'?next.notices:next.contracts;
  const target=records.find(item=>item.id===id&&(kind==='notice'||item.source==='pncp'));
  if(!target)throw Error('Registro oficial nao localizado');
  const text=publicNarrativeText(raw);
  if(operational&&target.objectCheckedAt&&(!text||text===target.object))return {changed:false,data:original};
  if(text)target.object=text;
  target.objectCheckedAt=now.toISOString().slice(0,10);
  validate(next);
  const previous=JSON.stringify(original);
  if(JSON.stringify({...next,updated_at:undefined})===
    JSON.stringify({...original,updated_at:undefined}))return {changed:false,data:original};
  next.updated_at=now.toISOString();
  return {changed:JSON.stringify(next)!==previous,data:next};
}

// A06.2.3: checkpoints descartaveis, apenas hash e data. Nao marcam
// consulta canonica nem comprovam ausencia. Intervalo curto e reversivel.
export const narrativeDayKey=(date,phase)=>stateKey(['cgu-narrative-day-v1',date,phase]);
export const narrativeDetailKey=doc=>stateKey(['cgu-narrative-detail-v1',doc.id,doc.date,doc.phase,doc.cents]);
export const NARRATIVE_RETRY_DAYS=7;
const cooling=(state,key,now)=>!reviewDue(effectiveDay(undefined,state[key],now),now,NARRATIVE_RETRY_DAYS);
export function planCguNarrativeWork(months,{now=new Date(),batch=2,phases=[1],state={},owners=narrativeOwnerCounts(months),allowDetail=false}={}){
 if(!Array.isArray(months)||!Number.isSafeInteger(batch)||batch<1||batch>(phases.length===1&&phases[0]===1?7:5))
  throw Error('Plano narrativo CGU invalido');
 const days=new Map();let ambiguous=0,amountUnavailable=0;
 for(const month of months)for(const doc of month.documents||[]){
  if(!phases.includes(doc.phase)||doc.description||!reviewDue(doc.descriptionCheckedAt,now))continue;
  if(owners.get(doc.id)!==1){ambiguous++;continue;}
  if(!Number.isSafeInteger(doc.cents)){amountUnavailable++;continue;}
  const key=doc.date+'/'+doc.phase;
  if(!days.has(key))days.set(key,[]);
  days.get(key).push(doc);
 }
 const ordered=[...days.keys()].sort().reverse(),eligible=[],deferred=[];
 for(const key of ordered){
  const [date,phase]=key.split('/');
  (cooling(state,narrativeDayKey(date,Number(phase)),now)?deferred:eligible).push(key);
 }
 // No maximo um detalhe por grupo; ocupa uma vaga da mesma fila, nunca
 // abre outro lote. Somente NE/NS/OB/DF do proprio exercicio e proprietario unico.
 // Primeiro o checkpoint de data mais antigo; dentro dele, a data mais antiga.
 // A proxima rodada percorre outros documentos, pois detalhe tentado descansa.
 const deferredDocs=deferred.slice().sort((a,b)=>{
  const stamp=k=>{const [date,phase]=k.split('/');return state[narrativeDayKey(date,Number(phase))]||'';};
  return stamp(a).localeCompare(stamp(b))||a.localeCompare(b);
 }).flatMap(key=>days.get(key).slice().sort((a,b)=>a.id.localeCompare(b.id)));
 const supported=deferredDocs.filter(d=>({NE:1,NS:2,OB:3,DF:3}[d.id.slice(15,17)]===d.phase)&&d.id.slice(11,15)===d.date.slice(0,4));
 const detailEligible=supported.filter(d=>!cooling(state,narrativeDetailKey(d),now));
 const direct=allowDetail?detailEligible.slice(0,1):[];
 const dates=eligible.slice(0,batch-direct.length).map(key=>{const [date,phase]=key.split('/');return {date,phase:Number(phase)};});
 return {dates,details:direct,report:{eligibleDates:eligible.length,coolingDates:deferred.length,ambiguous,amountUnavailable,selectedDates:dates.length,selectedDetails:direct.length,
  detailCandidates:deferredDocs.length,detailUnsupported:deferredDocs.length-supported.length,detailCooling:supported.length-detailEligible.length,detailEligible:detailEligible.length}};
}
export function planCommitmentNarratives(months,{now=new Date(),batch=2,state={}}={}){
 return planCguNarrativeWork(months,{now,batch,state}).dates.map(x=>x.date);
}
export function planOtherDocumentNarratives(months,{now=new Date(),batch=1,state={}}={}){
 return planCguNarrativeWork(months,{now,batch,state,phases:[2,3]}).dates;
}

/** A06.2: revisao exclusivamente textual. A cobertura da resposta e um gate
 * de processamento, nao uma declaracao de nova cobertura canonica. */
export function narrativeOwnerCounts(months){
 const counts=new Map();
 for(const month of months)for(const doc of month.documents||[])
  counts.set(doc.id,(counts.get(doc.id)||0)+1);
 return counts;
}
function narrativeMatch(doc,row){
 if(!row)return 'notObserved';
 if(!Number.isSafeInteger(doc.cents)||row.cents!==doc.cents)return 'amountConflict';
 const party=row.beneficiary;
 if((row.process&&doc.process&&row.process!==doc.process)||
    (party?.type==='pj'&&(doc.cpfMasked||(doc.partyRef&&party.id!==doc.partyRef)))||
    (party?.type==='pf'&&(doc.partyRef||(doc.cpfMasked&&party.id!==doc.cpfMasked))))return 'contextConflict';
 return 'matched';
}
/** Detalhe oficial individual previamente normalizado. Nunca declara
 * cobertura de uma listagem nem aplica valores/impactos de outra fonte. */
export function applyIndividualNarrative(month,row,{target,now=new Date(),owners}={}){
 validateMonth(month);
 const doc=month.documents.find(d=>d.id===target?.id);
 const reason=!doc?'local_missing':owners?.get(doc.id)!==1?'owner_unverified':doc.date!==target.date?'local_date_mismatch':
  doc.phase!==target.phase?'local_phase_mismatch':!row?'detail_missing':row.id!==doc.id?'detail_identity_mismatch':
  row.date!==doc.date?'detail_date_mismatch':row.phase!==doc.phase?'detail_phase_mismatch':
  doc.description?'text_present':!reviewDue(doc.descriptionCheckedAt,now)?'review_not_due':null;
 if(reason)return {changed:false,data:month,status:'identity_unverified',reason,
  ...(reason==='detail_date_mismatch'?{comparison:typeof row.date!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(row.date)?'date_unavailable':row.date.slice(0,7)===doc.date.slice(0,7)?'date_same_month':row.date.slice(0,4)===doc.date.slice(0,4)?'date_other_month_same_year':'date_other_year'}:{})};
 const status=narrativeMatch(doc,row);
 if(status!=='matched')return {changed:false,data:month,status,
  ...(status==='amountConflict'?{comparison:!Number.isSafeInteger(doc.cents)||!Number.isSafeInteger(row.cents)?'amount_unavailable':doc.cents===0||row.cents===0?'amount_zero_vs_nonzero':Math.sign(doc.cents)!==Math.sign(row.cents)?(doc.cents===-row.cents?'amount_opposite_same_magnitude':'amount_opposite_different_magnitude'):'amount_same_sign_different_magnitude'}:{})};
 const next=structuredClone(month),d=next.documents.find(d=>d.id===doc.id),text=publicNarrativeText(row.description);
 if(text)d.description=text;
 d.descriptionCheckedAt=now.toISOString().slice(0,10);next.updated_at=now.toISOString();
 validateMonth(next);
 return {changed:true,data:next,status:text?'recovered':'checked_without_text'};
}
export function applyDocumentNarrativePatch(month,patch,{date,phase,now=new Date(),owners}={}){
 validateMonth(month);
 const c=patch?.coverage;
 const reject=code=>{throw Object.assign(Error('Revisao textual recusada'),{code});};
 if(!(now instanceof Date)||!Number.isFinite(now.getTime())||
    !c||c.complete!==true||c.invalid!==0||c.reason||c.date!==date||c.phase!==phase||
    !inScopeDate(date)||!date.startsWith(month.month)||![1,2,3].includes(phase)||
    !Array.isArray(patch.documents)||patch.documents.length!==c.count||!(owners instanceof Map))
   reject('NARRATIVE_COVERAGE');
 const incoming=new Map();
 for(const row of patch.documents){
  if(!row||row.date!==date||row.phase!==phase||!/^158459\d{5}20\d{2}[A-Z]{2}\d{6}$/.test(row.id||'')||
     incoming.has(row.id)||!Number.isSafeInteger(row.cents))reject('NARRATIVE_IDENTITY');
  incoming.set(row.id,row);
 }
 const expected=new Set([
  ...month.documents.filter(d=>d.date===date&&d.phase===phase).map(d=>d.id),
  ...(month.phaseObservations||[]).filter(d=>d.date===date&&d.phase===phase).map(d=>d.id),
  ...(phase===1?(month.commitmentObservations||[]).filter(d=>d.date===date).map(d=>d.id):[])
 ]);
 const stats={targeted:0,matched:0,recovered:0,checkedWithoutText:0,notObserved:0,
  amountConflict:0,contextConflict:0,ambiguousOwner:0,knownOmitted:0,sourceOnly:0};
 for(const id of expected)if(!incoming.has(id))stats.knownOmitted++;
 for(const id of incoming.keys())if(!expected.has(id))stats.sourceOnly++;
 const next=structuredClone(month),today=now.toISOString().slice(0,10);
 for(const doc of next.documents){
  if(doc.date!==date||doc.phase!==phase||doc.description||!reviewDue(doc.descriptionCheckedAt,now))continue;
  stats.targeted++;
  if(owners.get(doc.id)!==1){stats.ambiguousOwner++;continue;}
  const row=incoming.get(doc.id),status=narrativeMatch(doc,row);
  if(status!=='matched'){stats[status]++;continue;}
  stats.matched++;
  const text=publicNarrativeText(row.description);
  if(text){doc.description=text;stats.recovered++;}
  else stats.checkedWithoutText++;
  doc.descriptionCheckedAt=today;
 }
 if(stats.targeted!==stats.matched+stats.notObserved+stats.amountConflict+stats.contextConflict+stats.ambiguousOwner||
    stats.matched!==stats.recovered+stats.checkedWithoutText)reject('NARRATIVE_CONSERVATION');
 if(!stats.matched)return {changed:false,data:month,stats};
 next.updated_at=now.toISOString();
 validateMonth(next);
 return {changed:true,data:next,stats};
}
