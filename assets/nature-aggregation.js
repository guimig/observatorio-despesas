/** Agregação compartilhada de evidências reconstruídas, em centavos exatos.
 * NDD permanece experimental e restrita à auditoria. ND pode subsidiar
 * consulta parcial explicitamente identificada; não representa saldo contábil. */
import {candidateDetailedNature} from './budget-classification.js';

const FIELDS=Object.freeze(['initial','issueYearReinforcement','issueYearAnnulment',
 'priorYearReinforcement','priorYearAnnulment','priorYearCancellation']);
const empty=()=>Object.fromEntries(FIELDS.map(k=>[k,0n]));
const add=(a,b)=>{for(const k of FIELDS)a[k]+=b[k];};
const equal=(a,b)=>FIELDS.every(k=>a[k]===b[k]);
const amount=n=>Number.isSafeInteger(n)&&n>=0;
const requireInvariant=ok=>{if(!ok)throw Error('Nature aggregation invariant failed');};
const measures=v=>{
 const issueYearNet=v.initial+v.issueYearReinforcement-v.issueYearAnnulment;
 const netBeforeCancellations=issueYearNet+v.priorYearReinforcement-v.priorYearAnnulment;
 return {initial:v.initial,issueYearNet,netBeforeCancellations,updated:netBeforeCancellations-v.priorYearCancellation};
};
const MEASURES=Object.freeze(['initial','issueYearNet','netBeforeCancellations','updated']);
const emptyReference=()=>Object.fromEntries(MEASURES.map(k=>[k,0n]));
function reference(evidence){
 const values={initial:evidence.initialCents,issueYearNet:evidence.issueYearNetCents,
  netBeforeCancellations:evidence.netBeforeCancellationsCents,updated:evidence.updatedCents};
 requireInvariant(Object.values(values).every(amount)&&amount(evidence.referenceCents)&&
  evidence.referenceCents===values.updated&&evidence.itemsStatus==='internally_reconciled'&&evidence.comparison==='matching');
 return Object.fromEntries(MEASURES.map(k=>[k,BigInt(values[k])]));
}
const matchesReference=(v,ref)=>{
 const m=measures(v);return MEASURES.every(k=>m[k]===ref[k]);
};
const key=(code,month)=>JSON.stringify([code,month]);
const table=()=>({codes:new Map(),months:new Map(),commitments:0,items:0,reference:emptyReference()});
function yearTables(){return {nd:table(),ndCommon:table(),ndd:table()};}
function addRow(map,k,v){
 const row=map.get(k)||empty();add(row,v);map.set(k,row);
}
function sumRows(map){
 const total=empty();for(const v of map.values())add(total,v);return total;
}
function movementRows(map){
 return [...map].sort(([a],[b])=>a.localeCompare(b)).map(([month,v])=>({month,...v,netMovement:measures(v).updated}));
}
/** Combina somente movimentos de grupos ND já elegíveis, sem preencher meses ausentes. */
export function rollupNdMovementMonths(groups){
 const monthly=new Map();
 for(const g of groups)for(const m of g.months)addRow(monthly,m.month,m);
 return movementRows(monthly);
}
function movementField(event,year){
 const same=event.date.slice(0,4)===year;
 if(event.type==='original'&&same)return 'initial';
 if(event.type==='reinforcement')return same?'issueYearReinforcement':'priorYearReinforcement';
 if(event.type==='annulment')return same?'issueYearAnnulment':'priorYearAnnulment';
 if(event.type==='cancellation'&&!same)return 'priorYearCancellation';
 throw Error('Nature aggregation movement type not eligible');
}
function itemVectors(item,year){
 const total=empty(),months=new Map();
 requireInvariant(amount(item.cents)&&Array.isArray(item.movements)&&item.movements.length>0);
 for(const event of item.movements){
  requireInvariant(amount(event.cents)&&typeof event.date==='string'&&event.date.slice(0,4)>=year);
  const field=movementField(event,year),v=empty();v[field]=BigInt(event.cents);
  add(total,v);addRow(months,event.date.slice(0,7),v);
 }
 requireInvariant(measures(total).updated===BigInt(item.cents));
 return {total,months};
}
function recordItem(t,code,v){
 addRow(t.codes,code,v.total);
 for(const [month,values] of v.months)addRow(t.months,key(code,month),values);
 t.items++;
}
function recordCommitment(t,ref){
 t.commitments++;
 for(const k of MEASURES)t.reference[k]+=ref[k];
}
function equalMaps(a,b){
 return a.size===b.size&&[...a].every(([k,v])=>b.has(k)&&equal(v,b.get(k)));
}
function rollupMonths(t){
 const byCode=new Map();
 for(const [k,v] of t.months){const [code]=JSON.parse(k);addRow(byCode,code,v);}
 return byCode;
}
function parentCodes(t){
 const map=new Map();for(const [code,v] of t.codes)addRow(map,code.slice(0,6),v);return map;
}
function parentMonths(t){
 const map=new Map();
 for(const [k,v] of t.months){const [code,month]=JSON.parse(k);addRow(map,key(code.slice(0,6),month),v);}
 return map;
}
function summarize(t){
 const populated=t.commitments>0;
 const monthly=equalMaps(t.codes,rollupMonths(t));
 const referenceMatch=matchesReference(sumRows(t.codes),t.reference);
 requireInvariant(monthly&&referenceMatch);
 return {commitments:t.commitments,items:t.items,codes:t.codes.size,codeMonths:t.months.size,
  monthlyConservation:populated?monthly:null,referenceConservation:populated?referenceMatch:null};
}

export function createNatureAggregationExperiment(){
 const years=new Map(),seen=new Set();
 /** A chamada ocorre no mesmo percurso e com os mesmos gates do preflight.
  * ND comum é a população elegível para NDD, não todo o conjunto de ND. */
 function observeEligible({doc,nd,items,evidence,nddEligible=false}){
  requireInvariant(doc?.phase===1&&/^158459\d{5}20\d{2}NE\d{6}$/.test(doc.id)&&
   !seen.has(doc.id)&&nd?.status==='complete'&&/^\d{6}$/.test(nd.code)&&
   Array.isArray(items)&&items.length>0&&items.every(i=>Number.isSafeInteger(i.seq)&&i.seq>0)&&
   new Set(items.map(i=>i.seq)).size===items.length);
  const year=doc.id.slice(11,15),ref=reference(evidence);
  const records=items.map(item=>({candidate:candidateDetailedNature(nd,item).code,v:itemVectors(item,year)}));
  const total=empty();for(const r of records)add(total,r.v.total);
  requireInvariant(matchesReference(total,ref)&&(!nddEligible||records.every(r=>r.candidate?.slice(0,6)===nd.code)));
  const y=years.get(year)||yearTables();years.set(year,y);seen.add(doc.id);
  recordCommitment(y.nd,ref);
  if(nddEligible){recordCommitment(y.ndCommon,ref);recordCommitment(y.ndd,ref);}
  for(const {candidate,v} of records){
   recordItem(y.nd,nd.code,v);
   if(nddEligible){recordItem(y.ndCommon,nd.code,v);recordItem(y.ndd,candidate,v);}
  }
 }
 /** Leitura interna, com BigInt (não serializável diretamente em JSON).
  * Nenhuma série ou montante é incluído no relatório CI. */
 function readGroup(year,dimension,code,month=null){
  const t=years.get(String(year))?.[dimension];
  const v=month===null?t?.codes.get(code):t?.months.get(key(code,month));
  return v?{...v,...measures(v)}:null;
 }
 function summarizeYear(year){
  const y=years.get(String(year))||yearTables();
  const nd=summarize(y.nd),ndCommon=summarize(y.ndCommon),ndd=summarize(y.ndd);
  const hierarchy=equalMaps(y.ndCommon.codes,parentCodes(y.ndd))&&equalMaps(y.ndCommon.months,parentMonths(y.ndd))&&
   ndCommon.commitments===ndd.commitments&&ndCommon.items===ndd.items;
  requireInvariant(hierarchy&&ndCommon.commitments<=nd.commitments&&ndCommon.items<=nd.items);
  return {status:nd.commitments?'experimental_checked':'no_eligible_commitments',nd,ndCommon,ndd,
   samePopulationHierarchyConservation:ndd.commitments?hierarchy:null,
   publicMonetaryAggregationAuthorized:false};
 }
 // A interface só recebe ND estrutural, nunca montantes NDD.
 function readNdRows(){
  const groups=[],monthly=new Map();
  for(const [year,y] of years){
   summarizeYear(year);
   const byCode=new Map();
   for(const [k,v] of y.nd.months){
    const [code,month]=JSON.parse(k);
    const groupMonths=byCode.get(code)||new Map();
    groupMonths.set(month,v);byCode.set(code,groupMonths);
    addRow(monthly,month,v);
   }
   for(const [code,v] of y.nd.codes)
    groups.push({year,code,...v,...measures(v),months:movementRows(byCode.get(code)||new Map())});
  }
  return {groups:groups.sort((a,b)=>a.year.localeCompare(b.year)||a.code.localeCompare(b.code)),
   months:movementRows(monthly)};
 }
 return {observeEligible,readGroup,summarizeYear,readNdRows};
}
