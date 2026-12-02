/** Trajetória exclusivamente documental CGU. Nunca produz saldo de RAP. */
import {validRelatedPair} from './trajectory.js';
const NE=/^158459\d{5}20\d{2}NE\d{6}$/;
const DOCUMENT=/^158459\d{5}20\d{2}[A-Z]{2}\d{6}$/;
const year=id=>Number(id.slice(11,15));
const validNe=id=>typeof id==='string'&&NE.test(id)&&year(id)>=2024;
const validDocument=id=>typeof id==='string'&&DOCUMENT.test(id)&&year(id)>=2024;
const validDate=s=>typeof s==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(s)&&
 Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
export const RAP_IMPACT_KEYS=Object.freeze(['liquidatedCents','paidCents','rpInscribedCents','rpCancelledCents','rpPaidCents']);
const rapKeys=RAP_IMPACT_KEYS.slice(2);
const safeMoney=n=>Number.isSafeInteger(n)?n:null;
const fields=()=>Object.fromEntries(RAP_IMPACT_KEYS.map(k=>[k,null]));
const hasRap=c=>rapKeys.some(k=>Number.isSafeInteger(c?.[k])&&c[k]!==0);
const canonical=value=>typeof value==='string'?value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim():'';
export function qualifiedRapInscription(operation){
 return /^(inscricao (de|em) restos? a pagar|inscricao (de |em )?rp)$/.test(canonical(operation));
}
const append=(map,key,value)=>{if(!map.has(key))map.set(key,[]);map.get(key).push(value);};
function catalogEvidence(owner){
 const unavailable={status:'unavailable',totalItems:null,checkedItems:0,groups:[],observations:0,repeated:0,unresolvedOperations:0};
 if(!owner||owner.doc.itemsDetailVersion!==2)return unavailable;
 const items=owner.month.itemsByDocument?.[owner.doc.id];
 if(!Array.isArray(items))return unavailable;
 if(new Set(items.map(i=>i.seq)).size!==items.length||items.some(i=>!Number.isSafeInteger(i.seq)||i.seq<1))
  return {...unavailable,status:'ambiguous'};
 const groups=new Map();let checkedItems=0,observations=0,repeated=0,unresolvedOperations=0;
 for(const item of items){
  if(item.historyChecked!==true||!Array.isArray(item.movements))continue;
  checkedItems++;
  for(const e of item.movements){
   if(!qualifiedRapInscription(e?.operation)){
    if(!['original','reinforcement','annulment'].includes(e?.type))unresolvedOperations++;
    continue;
   }
   // Identidade observacional, não chave de lançamento SIAFI. Não une itens
   // distintos nem converte multiplicidade em valor contabilizado.
   const sig=JSON.stringify([item.seq,e.date,e.operation,e.quantity,e.unitPrice,e.cents]);
   observations++;
   if(groups.has(sig)){groups.get(sig).occurrences++;repeated++;continue;}
   groups.set(sig,{seq:item.seq,date:validDate(e.date)?e.date:null,operation:e.operation,
    observedCents:safeMoney(e.cents),occurrences:1});
  }
 }
 const sorted=[...groups.values()].sort((a,b)=>(a.date||'').localeCompare(b.date||'')||a.seq-b.seq);
 return {status:!items.length?'empty_catalog':checkedItems===items.length?'checked_catalog':'partial_catalog',
  totalItems:items.length,checkedItems,groups:sorted,observations,repeated,unresolvedOperations};
}
function impactEvidence(pair,owners){
 const sources=owners.get(pair.from)||[],owner=sources.length===1?sources[0]:null;
 const phase=owner?.doc.phase??(pair.from.slice(15,17)==='NS'?2:3);
 const date=validDate(owner?.doc.date)?owner.doc.date:null;
 const row={id:pair.from,phase,date,year:year(pair.from),month:owner?.month.month||null,
  interannual:year(pair.from)>year(pair.to),status:'unavailable',components:fields(),
  rowCount:null,repeatedRows:null,relatedOnly:pair.edges.length===0};
 if(sources.length>1||pair.edges.length>1||(owner&&![2,3].includes(owner.doc.phase))){
  row.status='ambiguous_identity';return row;
 }
 if(!owner||!pair.edges.length)return row;
 const {edge,month}=pair.edges[0];
 // Nunca atribuir valor por outra competência, por simples relatedIds ou
 // por endpoint ainda não verificado para a espécie do documento.
 if(month!==owner.month||!(phase===2?owner.doc.liquidationLinksChecked===true:owner.doc.paymentLinksChecked===true))
  return row;
 const c=edge.impactComponents;
 if(!c)return row;
 if(!Number.isSafeInteger(c.rowCount)||c.rowCount<1||!Number.isSafeInteger(c.repeatedRows)||
  c.repeatedRows<0||c.repeatedRows>=c.rowCount){row.status='ambiguous_impact';return row;}
 row.rowCount=c.rowCount;row.repeatedRows=c.repeatedRows;
 if(c.repeatedRows){row.status='ambiguous_impact';return row;}
 for(const k of RAP_IMPACT_KEYS)row.components[k]=safeMoney(c[k]);
 const {liquidatedCents,paidCents,rpPaidCents}=row.components;
 if((phase===2&&liquidatedCents!==null&&liquidatedCents!==edge.cents)||
    (phase===3&&paidCents!==null&&rpPaidCents!==null&&
     (!Number.isSafeInteger(paidCents+rpPaidCents)||paidCents+rpPaidCents!==edge.cents))){
  row.status='ambiguous_impact';row.components=fields();return row;
 }
 row.status=RAP_IMPACT_KEYS.every(k=>row.components[k]!==null)?'complete_fields':'partial_fields';
 return row;
}
/** Um mapa derivado por NE, sem duplicar o acervo. Escopo 2024+. Inclui
 * candidatos por inscrição, impacto RP explícito ou vínculo interanual.
 * A referência temporal isolada jamais é promovida a inscrição.
 * A ausência de evidência não prova inexistência nem completude contábil. */
export function buildRapTrajectories(months,{totalMonths=months.length,today=null}={}){
 const owners=new Map(),pairs=new Map(),candidates=new Set(),pairsByNe=new Map();
 for(const month of months){
  if(!month||month.unit!=='158459'||!Array.isArray(month.documents)||!Array.isArray(month.relations))
   throw Error('Competência incompatível com trajetória RAP');
  for(const doc of month.documents)if(validDocument(doc.id))append(owners,doc.id,{doc,month});
 }
 const coverage=listingCoverage(months,today);
 const pairFor=(from,to)=>{
  const key=from+'>'+to;
  if(!pairs.has(key)){const pair={from,to,edges:[]};pairs.set(key,pair);append(pairsByNe,to,pair);}
  return pairs.get(key);
 };
 for(const month of months){
  for(const edge of month.relations){
   if(!validNe(edge.to)||!validDocument(edge.from)||NE.test(edge.from))continue;
   const pair=pairFor(edge.from,edge.to);pair.edges.push({edge,month});
   if(year(edge.from)>year(edge.to)||hasRap(edge.impactComponents))candidates.add(edge.to);
  }
  for(const doc of month.documents)for(const other of doc.relatedIds||[]){
   if(!validRelatedPair(doc.id,other))continue;
   const to=NE.test(doc.id)?doc.id:other,from=NE.test(doc.id)?other:doc.id;
   pairFor(from,to);if(year(from)>year(to))candidates.add(to);
  }
  for(const [id,items] of Object.entries(month.itemsByDocument||{})){
   if(validNe(id)&&Array.isArray(items)&&items.some(i=>Array.isArray(i.movements)&&
    i.movements.some(e=>qualifiedRapInscription(e?.operation))))candidates.add(id);
  }
 }
 const entries=new Map(),loadedMonths=new Set(months.map(m=>m.month)).size;
 for(const id of candidates){
  const sources=owners.get(id)||[],owner=sources.length===1&&sources[0].doc.phase===1?sources[0]:null;
  const history=catalogEvidence(owner);
  if(sources.length>1)history.status='ambiguous';
  const all=pairsByNe.get(id)||[];
  const relevant=p=>year(p.from)>year(id)||p.edges.some(x=>hasRap(x.edge.impactComponents));
  const other=all.filter(p=>!relevant(p)).map(p=>impactEvidence(p,owners));
  const impacts=all.filter(relevant).map(p=>impactEvidence(p,owners)).sort((a,b)=>a.year-b.year||
   (a.date||'').localeCompare(b.date||'')||a.id.localeCompare(b.id));
  const counts={interannual:impacts.filter(x=>x.interannual).length,complete:impacts.filter(x=>x.status==='complete_fields').length,
   partial:impacts.filter(x=>x.status==='partial_fields').length,ambiguous:impacts.filter(x=>x.status.startsWith('ambiguous')).length,
   unavailable:impacts.filter(x=>x.status==='unavailable').length};
  const entry={id,originYear:year(id),originStatus:owner?'collected':sources.length?'ambiguous':'unavailable',
   history,impacts,counts,paymentEvidence:impacts.some(x=>x.phase===3&&Number.isSafeInteger(x.components.rpPaidCents)&&x.components.rpPaidCents!==0),
   explicitRapEvidence:history.observations>0||impacts.some(x=>hasRap(x.components)),
   loadedMonths,totalMonths,allMonthsLoaded:totalMonths>0&&loadedMonths===totalMonths,
   balanceCents:null,balanceStatus:'not_homologated'};
  entry.readiness=assessReadiness(entry,other,coverage(year(id)),today);
  entry.pending=entry.readiness.status!=='reviewable';
  entries.set(id,entry);
 }
 return entries;
}
export function matchesRapTrajectory(entry,{mode='all',originYear='all'}={}){
 if(mode==='all'&&originYear==='all')return true;
 if(!entry||originYear!=='all'&&String(entry.originYear)!==String(originYear))return false;
 return mode==='all'||mode==='candidate'||mode==='explicit'&&entry.explicitRapEvidence||
  mode==='inscription'&&entry.history.observations>0||mode==='repeated'&&entry.history.repeated>0||
  mode==='payment'&&entry.paymentEvidence||mode==='pending'&&entry.pending||
  mode==='reference_only'&&entry.readiness.status==='reference_only'||mode==='reviewable'&&entry.readiness.status==='reviewable';
}


export const RAP_STATUS_LABELS=Object.freeze({reference_only:'Referência a investigar',gaps:'Evidência com pendências',reviewable:'Documentação apta à revisão'});
export const RAP_REASON_LABELS=Object.freeze({
 origin_missing:'NE de origem não localizada',origin_ambiguous:'Identidade da NE ambígua',
 history_incomplete:'Catálogo ou históricos incompletos',inscription_missing:'Inscrição não observada',
 inscription_repeated:'Inscrições repetidas sem identidade contábil',inscription_review:'Data ou valor de inscrição a revisar',
 other_operations:'Outras operações a revisar',impacts_missing:'Impactos RAP não observados',
 impacts_ambiguous:'Impactos ambíguos',impacts_incomplete:'Impactos incompletos',
 impact_date:'Data de impacto a revisar',months_missing:'Competências publicadas não carregadas',
 listing_unknown:'Cobertura diária indisponível',listing_partial:'Lacunas de consulta diária das três fases'
});
/** Conta pares dia/fase completos, sem confundir arquivos com cobertura. */
function listingCoverage(months,today){
 const unknown={from:null,before:null,expected:null,complete:null};
 if(!validDate(today)||today<'2024-01-01')return ()=>unknown;
 const byKey=new Map(),byYear=new Map(),memo=new Map();
 for(const m of months)for(const c of m.coverage||[]){
  if(!validDate(c.date)||c.date<'2024-01-01'||c.date>=today||
   !c.date.startsWith(m.month+'-')||![1,2,3].includes(c.phase))continue;
  const k=c.date+'/'+c.phase;
  byKey.set(k,!byKey.has(k)&&c.complete===true&&c.invalid===0);
 }
 for(const [k,ok] of byKey)if(ok){
  const y=Number(k.slice(0,4));byYear.set(y,(byYear.get(y)||0)+1);
 }
 return y=>{
  if(memo.has(y))return memo.get(y);
  const from=y+'-01-01';
  const expected=3*(Date.parse(today+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000;
  if(!Number.isSafeInteger(expected)||expected<=0)return unknown;
  const complete=[...byYear].reduce((n,[year,count])=>n+(year>=y?count:0),0);
  const row={from,before:today,expected,complete};memo.set(y,row);return row;
 };
}
const GLOBAL_RAP_REASONS=new Set(['months_missing','listing_unknown','listing_partial']);
function assessReadiness(e,other,listing,today){
 const reasons=[],h=e.history,all=[...e.impacts,...other];
 if(e.originStatus!=='collected')reasons.push(e.originStatus==='ambiguous'?'origin_ambiguous':'origin_missing');
 if(h.status!=='checked_catalog')reasons.push('history_incomplete');
 if(!h.observations)reasons.push('inscription_missing');
 if(h.repeated)reasons.push('inscription_repeated');
 if(h.groups.some(g=>!g.date||g.date.slice(0,4)<String(e.originYear)||
  (today&&g.date>=today)||!Number.isSafeInteger(g.observedCents)||g.observedCents<=0))reasons.push('inscription_review');
 if(h.unresolvedOperations)reasons.push('other_operations');
 if(!e.impacts.length)reasons.push('impacts_missing');
 if(all.some(i=>i.status.startsWith('ambiguous')))reasons.push('impacts_ambiguous');
 if(all.some(i=>i.status==='unavailable'||i.status==='partial_fields'))reasons.push('impacts_incomplete');
 if(all.some(i=>!i.date||i.year<e.originYear||i.date.slice(0,4)!==String(i.year)||(today&&i.date>=today)))reasons.push('impact_date');
 if(!e.allMonthsLoaded)reasons.push('months_missing');
 if(listing.expected===null)reasons.push('listing_unknown');
 else if(listing.complete!==listing.expected)reasons.push('listing_partial');
 const localReasons=reasons.filter(r=>!GLOBAL_RAP_REASONS.has(r));
 const missing=all.filter(i=>['unavailable','partial_fields'].includes(i.status));
 const gap=e.explicitRapEvidence&&localReasons.length===1&&localReasons[0]==='impacts_incomplete'&&
  missing.length===1&&!missing[0].relatedOnly&&missing[0].month&&[2,3].includes(missing[0].phase)?missing[0]:null;
 // Única lacuna observada no acervo local; não comprova universo completo.
 // Identidade transitória utilizada apenas para selecionar a consulta existente.
 const lastImpactGap=gap?{id:gap.id,phase:gap.phase,status:gap.status,relevant:e.impacts.includes(gap)}:null;
 return {status:!e.explicitRapEvidence?'reference_only':reasons.length?'gaps':'reviewable',
  reasons,listing:{...listing},otherIncomplete:other.filter(i=>i.status!=='complete_fields').length,
  localReasons,lastImpactGap,accountingReady:false};
}
export function summarizeRapReadiness(entries){
 const empty=()=>({candidates:0,reference_only:0,gaps:0,reviewable:0,accountingReady:0});
 const result={...empty(),byYear:[],reasons:{}},years=new Map();
 for(const e of entries.values()){
  if(!years.has(e.originYear))years.set(e.originYear,{year:e.originYear,...empty()});
  for(const row of [result,years.get(e.originYear)]){row.candidates++;row[e.readiness.status]++;}
  for(const k of e.readiness.reasons)result.reasons[k]=(result.reasons[k]||0)+1;
 }
 result.byYear=[...years.values()].sort((a,b)=>a.year-b.year);
 return result;
}

/** R7: diagnóstico exclusivo das lacunas locais sem esconder a cobertura
 * global. Nem mesmo uma trajetória localmente completa autoriza saldo. */
export function summarizeRapLocalReadiness(entries){
 const counts=()=>({candidates:0,explicit:0,withGlobalCoverageGap:0,localStatus:{},localReasons:{},
  relevantImpacts:{},lastGapPhase:{},lastGapStatus:{}});
 const report={...counts(),byOriginYear:{},accountingReady:false};
 const inc=(o,k)=>{o[k]=(o[k]||0)+1;};
 for(const e of entries.values()){
  const local=e.readiness.localReasons??e.readiness.reasons.filter(r=>!GLOBAL_RAP_REASONS.has(r));
  const gap=e.readiness.lastImpactGap;
  const status=!e.explicitRapEvidence?'reference_only':!local.length?'local_complete':
   gap?gap.relevant?'last_relevant_impact_gap':'last_other_impact_gap':
   local.length===1&&local[0]==='history_incomplete'?'history_only':
   local.length===1&&local[0]==='inscription_missing'?'inscription_only':
   local.some(k=>['origin_ambiguous','origin_missing','impacts_ambiguous'].includes(k))?'ambiguous_or_missing_identity':'multiple_or_other_gaps';
  const y=report.byOriginYear[e.originYear]||=counts();
  for(const b of [report,y]){
   b.candidates++;if(e.explicitRapEvidence)b.explicit++;
   if(e.readiness.reasons.some(k=>GLOBAL_RAP_REASONS.has(k)))b.withGlobalCoverageGap++;
   inc(b.localStatus,status);for(const k of local)inc(b.localReasons,k);
   for(const i of e.impacts)inc(b.relevantImpacts,i.status);
   if(gap){inc(b.lastGapPhase,String(gap.phase));inc(b.lastGapStatus,gap.status);}
  }
 }
 return report;
}
