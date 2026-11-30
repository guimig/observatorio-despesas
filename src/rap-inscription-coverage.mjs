import {rapOperationEvidence} from './rap-inscription-review.mjs';
import {buildRapTrajectories,RAP_IMPACT_KEYS} from '../assets/rap-trajectory.js';

const stages=['origin_unavailable','origin_ambiguous','catalog_unavailable','catalog_ambiguous',
 'empty_catalog','partial_catalog','checked_catalog'];
const empty=()=>({notes:0,stages:Object.fromEntries(stages.map(k=>[k,0])),
 withQualifiedInscription:0,withRepeatedInscription:0,checkedWithoutQualified:0,
 checkedWithoutQualifiedEmptyMovements:0,checkedWithoutQualifiedUnqualifiedLabel:0,
 checkedWithoutQualifiedLaterMovement:0,checkedWithoutQualifiedNoLaterMovement:0});
const nonzero=n=>Number.isSafeInteger(n)&&n!==0;
const validDate=s=>typeof s==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(s)&&
 Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
function add(row,entry,items){
 row.notes++;
 const stage=entry.originStatus==='unavailable'?'origin_unavailable':
  entry.originStatus!=='collected'?'origin_ambiguous':
  entry.history.status==='unavailable'?'catalog_unavailable':
  entry.history.status==='ambiguous'?'catalog_ambiguous':entry.history.status;
 if(!stages.includes(stage))throw Error('Estado documental RAP desconhecido');
 row.stages[stage]++;
 if(entry.history.observations>0)row.withQualifiedInscription++;
 if(entry.history.repeated>0)row.withRepeatedInscription++;
 if(stage!=='checked_catalog'||entry.history.observations>0)return;
 row.checkedWithoutQualified++;
 const movements=items.flatMap(item=>item.historyChecked===true&&Array.isArray(item.movements)?item.movements:[]);
 if(!movements.length)row.checkedWithoutQualifiedEmptyMovements++;
 if(movements.some(e=>rapOperationEvidence(e.operation)==='unqualified_inscription'))
  row.checkedWithoutQualifiedUnqualifiedLabel++;
 const later=movements.some(e=>validDate(e.date)&&Number(e.date.slice(0,4))>entry.originYear);
 row[later?'checkedWithoutQualifiedLaterMovement':'checkedWithoutQualifiedNoLaterMovement']++;
}

/** Contagens de NEs únicas por exercício, sem IDs, datas individuais, valores ou texto.
 * Coortes sobrepostas: referência interanual e componente RAP não zero, não modalidades.
 * Histórico consultado sem rótulo qualificado não prova ausência de inscrição. */
export function summarizeRapInscriptionCoverage(months,{entries=buildRapTrajectories(months)}={}){
 const owners=new Map(),years=new Map();
 for(const month of months)for(const doc of month.documents){
  if(doc.phase!==1)continue;
  if(owners.has(doc.id))owners.set(doc.id,null);
  else owners.set(doc.id,month.itemsByDocument?.[doc.id]??null);
 }
 for(const entry of entries.values()){
  if(!years.has(entry.originYear))years.set(entry.originYear,{year:entry.originYear,
   all:empty(),interannual:empty(),explicitRapImpact:empty()});
  const row=years.get(entry.originYear),items=owners.get(entry.id)??[];
  add(row.all,entry,items);
  if(entry.counts.interannual>0)add(row.interannual,entry,items);
  if(entry.impacts.some(i=>RAP_IMPACT_KEYS.slice(2).some(k=>nonzero(i.components[k]))))
   add(row.explicitRapImpact,entry,items);
 }
 return {byYear:[...years.values()].sort((a,b)=>a.year-b.year)};
}
