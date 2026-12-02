/** R9: interseções por identidade de NE, somente contagens.
 * Reutiliza o observador SIOP e os resultados do piloto ND já verificados.
 * As dimensões são evidências independentes; nenhuma é imputada a outra. */
import {inScopeNe} from './collection-scope.mjs';
import {collectReliableImpactOrigins} from './financial-relation-audit.mjs';
import {isFormalContract} from '../assets/instrument-types.js';

const increment=(o,key)=>{o[key]=(o[key]||0)+1;};
const bucket=()=>({commitments:0,ndEligible:0,siopNd6SameYear:0,impactPhases:{},procurement:{},cguContracts:{},
 ndEligibleAndSiopNd6:0,plusBothImpactPhases:0,procurementOnIntersection:{},cguOnIntersection:{}});
function procurementState(index,id){
 if(index.owners.get(id)?.length!==1||index.byNe.get(id)?.issues?.length)return 'ambiguous_local_identity';
 const edges=index.neEdges.get(id)||[];
 const confirmed=[...new Set(edges.filter(e=>e.level==='confirmed').map(e=>e.instrumentId))];
 if(confirmed.length>1)return 'multiple_confirmed_instruments';
 if(confirmed.length===1){
  const instrument=index.instruments.get(confirmed[0]);
  if(!instrument)return 'confirmed_instrument_unavailable';
  return instrument.source==='pncp'&&isFormalContract(instrument)?'unique_confirmed_pncp_formal':'unique_confirmed_other_instrument';
 }
 return edges.length?'indication_only':'no_observed_instrument';
}
function cguState(index,id){
 if(index.owners.get(id)?.length!==1)return 'ambiguous_local_identity';
 const n=new Set((index.cguEvidence.byNe.get(id)||[]).map(c=>c.id)).size;
 return n>1?'multiple_cgu_contracts':n===1?'unique_cgu_contract':'no_observed_cgu_contract';
}
export function createJointEvidenceAudit({months,index,ndEligible}){
 const impacts=collectReliableImpactOrigins(months,{arithmetic:true}),total=bucket(),byYear={},seen=new Set();
 function observe({doc,listedYear,ownYear,ndResults}){
  if(doc.phase!==1||!inScopeNe(doc.id))return;
  if(seen.has(doc.id))throw Error('Joint evidence duplicate observation');
  seen.add(doc.id);
  const unique=index.owners.get(doc.id)?.length===1;
  const nd=ndEligible.has(doc.id);
  if(nd&&!unique)throw Error('Ambiguous ND eligible identity');
  const siop=unique&&ownYear===listedYear&&ndResults?.nd6?.status==='matched';
  const pairs=impacts.get(doc.id),liq=!!pairs?.liquidation,pay=!!pairs?.payment;
  const phase=liq&&pay?'both':liq?'liquidation_only':pay?'payment_only':'none_observed';
  const procurement=procurementState(index,doc.id),cgu=cguState(index,doc.id);
  for(const b of [total,byYear[ownYear]||=bucket()]){
   b.commitments++;if(nd)b.ndEligible++;if(siop)b.siopNd6SameYear++;
   increment(b.impactPhases,phase);increment(b.procurement,procurement);increment(b.cguContracts,cgu);
   if(nd&&siop){
    b.ndEligibleAndSiopNd6++;
    if(liq&&pay){
     b.plusBothImpactPhases++;increment(b.procurementOnIntersection,procurement);increment(b.cguOnIntersection,cgu);
    }
   }
  }
 }
 function report(){
  const sum=o=>Object.values(o).reduce((n,v)=>n+v,0);
  for(const b of [total,...Object.values(byYear)]){
   if(sum(b.impactPhases)!==b.commitments||sum(b.procurement)!==b.commitments||sum(b.cguContracts)!==b.commitments||
    sum(b.procurementOnIntersection)!==b.plusBothImpactPhases||sum(b.cguOnIntersection)!==b.plusBothImpactPhases||
    b.plusBothImpactPhases>b.ndEligibleAndSiopNd6||b.ndEligibleAndSiopNd6>Math.min(b.ndEligible,b.siopNd6SameYear))
    throw Error('Joint evidence conservation failure');
  }
  if(sum(Object.fromEntries(Object.entries(byYear).map(([y,b])=>[y,b.commitments])))!==total.commitments)
   throw Error('Joint evidence year conservation failure');
  return {scope:'observed_ne_identity_year',total,byYear,accountingReconciled:false,monetaryAttributionAuthorized:false,
   caution:'Intersecoes documentais: ND elegivel tecnicamente, tupla ND6 SIOP compativel e impactos de ambas as fases com aritmetica consistente; nao quita NE nem demonstra pertencimento a UO. Ausencia de instrumento observado nao e irregularidade; CGU e PNCP permanecem independentes.'};
 }
 return {observe,report};
}
