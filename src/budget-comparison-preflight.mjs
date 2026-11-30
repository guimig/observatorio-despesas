/** C4: preflight técnico de comparabilidade, apenas contagens. Não homologa valores. */
import {FIRST_YEAR} from './collection-scope.mjs';
import {commitmentValueEvidence} from '../assets/siafi-movement-reconciliation.js';
import {RAP_IMPACT_KEYS} from '../assets/rap-trajectory.js';

const PHASES=[1,2,3];
const DAY=86400000;
const date=s=>typeof s==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const increment=(o,k)=>{o[k]=(o[k]||0)+1;};
const append=(map,k,v)=>{if(!map.has(k))map.set(k,[]);map.get(k).push(v);};
const slot=(day,phase)=>day+'/'+phase;
const amount=n=>Number.isSafeInteger(n);
const emptyPhase=()=>({observed:0,inWindow:0,outsideWindow:0,days:{},blockers:{},valueEvidence:{},allTechnicalGates:0});
const iso=n=>new Date(n).toISOString().slice(0,10);

function impactEvidence(doc,links,index){
 if(!(doc.phase===2?doc.liquidationLinksChecked===true:doc.paymentLinksChecked===true))return 'impacts_pending';
 if(!links.length)return 'impacts_not_observed';
 if(links.length!==(index.originsByDoc.get(doc.id)||[]).length||
    new Set(links.map(r=>r.edge.to)).size!==links.length||
    links.some(r=>r.month!==doc.date.slice(0,7)||!amount(r.edge.cents)))return 'ambiguous_impacts';
 let sum=0n;
 for(const {edge} of links){
  const c=edge.impactComponents;
  if(!c)return 'components_unavailable';
  if(!Number.isSafeInteger(c.rowCount)||c.rowCount<1||c.repeatedRows!==0)return 'ambiguous_components';
  const key=doc.phase===2?'liquidatedCents':'paidCents';
  const needed=[key,...RAP_IMPACT_KEYS.slice(2)];
  if(needed.some(k=>!amount(c[k])))return 'components_incomplete';
  if(RAP_IMPACT_KEYS.slice(2).some(k=>c[k]!==0))return 'rap_components_observed';
  if(c[key]!==edge.cents)return 'impact_component_mismatch';
  sum+=BigInt(c[key]);
 }
 return !amount(doc.cents)?'document_amount_unavailable':
  sum===BigInt(doc.cents)?'regular_components_match':'document_impact_mismatch';
}

/** O observador é chamado no mesmo percurso da auditoria classificatória.
 * Dados de cobertura/impactos são apenas índices transitórios do acervo canônico.
 * Janela é referência de data de listagem, não data contábil homologada. */
export function createBudgetComparisonPreflight({months,index,crosswalk,coverageByYear={},today}){
 if(!date(today))throw Error('Data de preflight invalida');
 const lastClosed=iso(Date.parse(today+'T00:00:00Z')-DAY);
 const years=new Map(),checks=new Map(),overlaps=new Set(),ambiguousIds=new Set(),impacts=new Map();
 for(const year of [...new Set([...crosswalk.keys(),...Object.keys(coverageByYear).map(Number)])].sort((a,b)=>a-b)){
  if(!Number.isInteger(year)||year<FIRST_YEAR||year>Number(today.slice(0,4)))continue;
  const sourceDate=crosswalk.get(year)?.sourceDate??null;
  const end=date(sourceDate)?[sourceDate,year+'-12-31',lastClosed].sort()[0]:null;
  const windowEnd=end&&end>=year+'-01-01'?end:null;
  const expectedDays=windowEnd?(Date.parse(windowEnd+'T00:00:00Z')-Date.parse(year+'-01-01T00:00:00Z'))/DAY+1:0;
  years.set(year,{year,sourceDate,windowEnd,expectedDays,
   sourceDayClosed:!!windowEnd&&sourceDate<=lastClosed,
   phases:Object.fromEntries(PHASES.map(p=>[p,emptyPhase()]))});
 }
 for(const m of months){
  for(const c of m.coverage||[])append(checks,slot(c.date,c.phase),c);
  for(const o of m.phaseObservations||[]){
   ambiguousIds.add(o.id);overlaps.add(slot(o.date,o.phase));
  }
  for(const o of m.commitmentObservations||[]){
   ambiguousIds.add(o.id);overlaps.add(slot(o.date,1));overlaps.add(slot(o.ownerDate,1));
  }
  for(const edge of m.relations||[])append(impacts,edge.from,{edge,month:m.month});
 }
 for(const id of ambiguousIds){
  const owner=index.docs.get(id);
  if(owner)overlaps.add(slot(owner.date,owner.phase));
 }
 function dayState(day,phase){
  const k=slot(day,phase),rows=checks.get(k)||[];
  if(rows.length>1)return 'duplicate_coverage';
  if(overlaps.has(k))return 'overlap';
  if(!rows.length)return 'missing';
  if(rows[0].complete!==true)return 'incomplete';
  if(rows[0].invalid!==0)return 'invalid_values';
  return 'complete';
 }
 for(const y of years.values())if(y.windowEnd){
  for(let d=Date.parse(y.year+'-01-01T00:00:00Z'),end=Date.parse(y.windowEnd+'T00:00:00Z');d<=end;d+=DAY)
   for(const phase of PHASES)increment(y.phases[phase].days,dayState(iso(d),phase));
 }
 function observe({doc,listedYear,ownYear,direct,origin}){
  const y=years.get(listedYear),p=y?.phases[doc.phase];if(!p)return;
  p.observed++;
  if(!y.windowEnd||!date(doc.date)||doc.date>y.windowEnd){p.outsideWindow++;return;}
  p.inWindow++;
  const blockers=[];
  if(dayState(doc.date,doc.phase)!=='complete')blockers.push('day_not_eligible');
  if(index.owners.get(doc.id)?.length!==1||ambiguousIds.has(doc.id))blockers.push('identity_or_observation_ambiguous');
  if(ownYear!==listedYear)blockers.push('identity_year_differs');
  if(direct.status!=='matched')blockers.push('direct_classification_'+direct.status);
  if(origin.status!=='matched')blockers.push('origin_'+origin.status);
  else if(!['self','same_exercise'].includes(origin.temporal)||origin.origin?.year!==listedYear)
   blockers.push('origin_not_same_exercise');
  else if(!['self','same_codes'].includes(origin.classificationAgreement))
   blockers.push('origin_classification_not_equal');
  if(!amount(doc.cents)||doc.amountKnown===false)blockers.push('document_value_unavailable');
  let evidence;
  if(doc.phase===1){
   const items=index.byNe.get(doc.id)?.items;
   const v=commitmentValueEvidence(doc,items,index.observations.get(doc.id)||[],{today,uniqueIdentity:index.owners.get(doc.id)?.length===1});
   evidence=v.itemsStatus==='internally_reconciled'?'history_'+v.comparison:v.itemsStatus;
   if(v.itemsStatus==='internally_reconciled'&&(!v.originalDate||v.originalDate>y.windowEnd||
      !items.every(i=>date(i.historyCheckedAt)&&i.historyCheckedAt>=y.windowEnd)))
    evidence='history_window_unverified';
  }else evidence=impactEvidence(doc,impacts.get(doc.id)||[],index);
  increment(p.valueEvidence,evidence);
  if(evidence!==(doc.phase===1?'history_matching':'regular_components_match'))blockers.push('value_evidence_'+evidence);
  for(const b of blockers)increment(p.blockers,b);
  if(!blockers.length)p.allTechnicalGates++;
 }
 function report(){
  return {schemaVersion:1,scope:'listing_date_window',years:[...years.values()].map(y=>({...y,
   phases:Object.fromEntries(PHASES.map(phase=>{
    const p=y.phases[phase],blocking=[];
    if(!y.windowEnd||!y.sourceDayClosed)blocking.push('source_date_not_aligned');
    if(!y.expectedDays||p.days.complete!==y.expectedDays)blocking.push('calendar_incomplete_or_ambiguous');
    if(p.allTechnicalGates!==p.inWindow)blocking.push('document_evidence_incomplete');
    // Correspondência de códigos e evidência interna não provam UO de origem
    // nem equivalência da medida contábil entre CGU e SIOP.
    blocking.push('budget_origin_not_proven','accounting_semantics_not_homologated');
    return [phase,{...p,blocking,monetaryComparisonAuthorized:false}];
   }))})),
   monetaryComparisonAuthorized:false,
   caution:'Contagens tecnicas por data de listagem; bloqueios documentais podem se sobrepor. Nao autoriza comparacao, percentual, saldo, atribuicao de UO ou rateio.'};
 }
 return {observe,report};
}
