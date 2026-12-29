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

/** Datas com NE presente e ainda sem descrição publicável, sem armazenar fila extra. */
export function planCommitmentNarratives(months,{now=new Date(),batch=2}={}){
  if(!Array.isArray(months)||!Number.isSafeInteger(batch)||batch<1||batch>7)
    throw Error('Plano de descrições CGU inválido');
  const days=new Set();
  for(const month of months){
    for(const doc of month.documents||[]){
      if(doc.phase===1&&!doc.description&&reviewDue(doc.descriptionCheckedAt,now))
        days.add(doc.date);
    }
  }
  return [...days].sort().reverse().slice(0,batch);
}

/** Seleciona dias/fases CGU com documentos financeiros sem descricao segura. */
export function planOtherDocumentNarratives(months,{now=new Date(),batch=1}={}){
 if(!Array.isArray(months)||!Number.isSafeInteger(batch)||batch<1||batch>5)
   throw Error('Plano de documentos financeiros invalido');
 const keys=new Set();
 for(const month of months){
   for(const doc of month.documents||[]){
     if([2,3].includes(doc.phase)&&!doc.description&&reviewDue(doc.descriptionCheckedAt,now))
       keys.add(doc.date+'/'+doc.phase);
   }
 }
 return [...keys].sort().reverse().slice(0,batch).map(value=>{
   const [date,phase]=value.split('/');
   return {date,phase:Number(phase)};
 });
}

/** A06.2: revisao exclusivamente textual. A cobertura da resposta e um gate
 * de processamento, nao uma declaracao de nova cobertura canonica. */
export function narrativeOwnerCounts(months){
 const counts=new Map();
 for(const month of months)for(const doc of month.documents||[])
  counts.set(doc.id,(counts.get(doc.id)||0)+1);
 return counts;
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
  const row=incoming.get(doc.id);
  if(!row){stats.notObserved++;continue;}
  if(!Number.isSafeInteger(doc.cents)||row.cents!==doc.cents){stats.amountConflict++;continue;}
  const party=row.beneficiary;
  if((row.process&&doc.process&&row.process!==doc.process)||
     (party?.type==='pj'&&(doc.cpfMasked||(doc.partyRef&&party.id!==doc.partyRef)))||
     (party?.type==='pf'&&(doc.partyRef||(doc.cpfMasked&&party.id!==doc.cpfMasked)))){
    stats.contextConflict++;continue;
  }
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
