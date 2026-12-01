/** Reconsulta restrita de classificacao: nunca altera cobertura, valor, data,
 * relacoes, favorecido, itens ou a identidade do documento. */
import {documentNature,mergeNatureNdFields} from '../assets/expense-nature.js';
import {inScopeDate,inScopeMonth,inScopeNe} from './collection-scope.mjs';
import {currentDateInBrazil} from './backfill.mjs';
import {validateMonth} from './store.mjs';
import {effectiveDay,stateKey} from './operational-state.mjs';
export const classificationKey=doc=>stateKey(['classification-v1',doc.id,doc.date,doc.phase,doc.cents,doc.nature||{},doc.natureCheckedAt||null]);
const TARGET=['function','subfunction','economicCategory','applicationMode','locator','subtitle','budgetPlan'];
const DAY=86400000;
export function needsClassification(doc){
 return TARGET.some(key=>!doc.nature?.[key])||['missing','partial'].includes(documentNature(doc).status);
}
export function planClassificationReview(months,{now=new Date(),batch=6,exclude=[],state={}}={}){
 if(!Array.isArray(months)||!Number.isSafeInteger(batch)||batch<0||batch>12)throw Error('Lote classificacao invalido');
 if(!batch)return [];
 const today=currentDateInBrazil(now),excluded=new Set(exclude),keys=new Set(),priority=new Set();
 for(const month of months){
  if(!inScopeMonth(month.month))continue;
  for(const doc of month.documents||[]){
   const key=doc.date+'/'+doc.phase;
   if(!inScopeDate(doc.date)||doc.date>=today||![1,2,3].includes(doc.phase)||excluded.has(key)||!needsClassification(doc))continue;
   const stamp=effectiveDay(doc.natureCheckedAt,state[classificationKey(doc)],now);
   if(stamp&&now.getTime()-Date.parse(stamp+'T00:00:00Z')<90*DAY)continue;
   keys.add(key);
   if(doc.phase===1&&inScopeNe(doc.id)&&doc.itemsDetailVersion===2&&
     Array.isArray(month.itemsByDocument?.[doc.id])&&month.itemsByDocument[doc.id].length&&
     ['missing','partial'].includes(documentNature(doc).status))priority.add(key);
  }
 }
 const slot=Math.floor(now.getTime()/(12*3600000));
 const rotate=(set,n)=>{const all=[...set].sort(),offset=all.length?(slot*Math.max(1,n))%all.length:0;return all.slice(offset).concat(all.slice(0,offset));};
 const reserved=Math.floor(batch/2);
 const preferred=rotate(priority,reserved).slice(0,reserved);
 const general=new Set([...keys].filter(k=>!priority.has(k)));
 const rest=[...rotate(general,batch-reserved),...rotate(priority,batch).filter(k=>!preferred.includes(k))];
 return [...preferred,...rest].slice(0,batch).map(key=>{
  const [date,phase]=key.split('/');return {date,phase:Number(phase)};
 });
}
export function mergeObservedNature(previous,incoming){
 const old={...(previous||{})};
 if(['action','program','function','subfunction'].some(k=>incoming?.[k]!==undefined&&incoming[k]!==old[k])){
  for(const k of ['budgetPlan','locator','subtitle'])delete old[k];
 }
 return {...old,...incoming};
}
export function applyClassificationPatch(month,patch,{now=new Date(),state}={}){
 validateMonth(month);
 const c=patch?.coverage;
 if(!c||c.complete!==true||!inScopeDate(c.date)||!c.date.startsWith(month.month)||
  c.date>=currentDateInBrazil(now)||![1,2,3].includes(c.phase)||
  !Array.isArray(patch.documents)||patch.documents.length!==c.count)
  throw Error('Reconsulta classificacao incompleta ou fora do escopo');
 const incoming=new Map();
 for(const row of patch.documents){
  if(row.date!==c.date||row.phase!==c.phase||typeof row.id!=='string'||incoming.has(row.id))
   throw Error('Identidade da listagem divergente');
  incoming.set(row.id,row);
 }
 const next=structuredClone(month),checkpoints={};let matched=0,updated=0,skipped=0,ndRecovered=0,ndConflicts=0;
 const today=currentDateInBrazil(now);
 for(const doc of next.documents){
  if(doc.date!==c.date||doc.phase!==c.phase)continue;
  const row=incoming.get(doc.id);
  if(!row||(Number.isSafeInteger(row.cents)&&Number.isSafeInteger(doc.cents)&&row.cents!==doc.cents)){skipped++;continue;}
  matched++;
  const before=JSON.stringify(doc.nature||{});
  const {nature:merged,status}=mergeNatureNdFields(doc.nature,row.nature,mergeObservedNature(doc.nature,row.nature),{date:doc.date,review:true});
  if(status==='complete_recovered')ndRecovered++;
  if(status==='conflict_preserved')ndConflicts++;
  if(Object.keys(merged).length)doc.nature=merged;
  else delete doc.nature;
  const material=before!==JSON.stringify(doc.nature||{});
  if(needsClassification(doc)){
   if(!state||material||!doc.natureCheckedAt)doc.natureCheckedAt=today;
   checkpoints[classificationKey(doc)]=today;
  }else delete doc.natureCheckedAt;
  if(material)updated++;
 }
 validateMonth(next);
 if(state)Object.assign(state,checkpoints);
 if(JSON.stringify(next)===JSON.stringify(month))return {changed:false,data:month,matched,updated,skipped,ndRecovered,ndConflicts};
 next.updated_at=now.toISOString();
 return {changed:true,data:next,matched,updated,skipped,ndRecovered,ndConflicts};
}
