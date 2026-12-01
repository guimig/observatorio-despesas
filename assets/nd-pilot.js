/** Piloto ND: a consulta seleciona NEs inteiras; movimentos pertencem
 * ao histórico dessas NEs, não à janela de listagem. Sem NDD monetária. */
import {natureMonetaryEligibility} from './nature-monetary-eligibility.js';
import {createNatureAggregationExperiment} from './nature-aggregation.js';
import {ITEM_NATURE_DIMENSIONS} from './budget-classification.js';

const NE=/^158459\d{5}20\d{2}NE\d{6}$/;
const eligibleScope=d=>d?.phase===1&&NE.test(d.id||'')&&d.id.slice(11,15)>='2024';
const append=(map,k,v)=>{const a=map.get(k)||[];a.push(v);map.set(k,a);};

export function buildNdPilot({entries=[],months=[],expectedMonths=[],filters={},phase='all',today,loading=false}={}){
 const unavailable=(status,extra={})=>({status,groups:[],months:[],...extra});
 if(ITEM_NATURE_DIMENSIONS.some(d=>filters[d]?.length))return unavailable('item_filter_active');
 if(!['all','1'].includes(String(phase)))return unavailable('phase_not_applicable');
 if(loading)return unavailable('loading');
 const expected=new Set(expectedMonths),loaded=new Map(months.map(m=>[m.month,m]));
 if(!expected.size||expected.size!==expectedMonths.length||loaded.size!==months.length||
    [...expected].some(m=>!loaded.has(m)))return unavailable('catalog_not_loaded',{loaded:[...expected].filter(m=>loaded.has(m)).length,expected:expected.size});
 // Somente competências do manifesto. Verificação de identidade e observações
 // usa todo o acervo publicado, não somente as NEs do resultado.
 const owners=new Map(),observations=new Map();
 for(const month of expected){
  const m=loaded.get(month);
  for(const d of m.documents)append(owners,d.id,{doc:d,data:m});
  for(const o of m.commitmentObservations||[])append(observations,o.id,o);
 }
 const experiment=createNatureAggregationExperiment(),members=new Map(),seen=new Set(),excluded={};
 let commitments=0,eligible=0,items=0;
 const exclude=reason=>{excluded[reason]=(excluded[reason]||0)+1;};
 for(const entry of entries){
  const id=entry.doc?.id;
  if(!eligibleScope(entry.doc)||seen.has(id))continue;
  seen.add(id);commitments++;
  const owner=owners.get(id)||[];
  if(owner.length!==1||!eligibleScope(owner[0].doc)){exclude('ambiguous_identity');continue;}
  const {doc,data}=owner[0],catalog=data.itemsByDocument?.[id];
  const gate=natureMonetaryEligibility(doc,catalog,{today,observations:observations.get(id)||[],uniqueIdentity:true});
  if(gate.ndBlockers.length){for(const reason of gate.ndBlockers)exclude(reason);continue;}
  experiment.observeEligible({doc,nd:gate.nd,items:catalog,evidence:gate.evidence});
  eligible++;items+=catalog.length;
  append(members,doc.id.slice(11,15)+'/'+gate.nd.code,{doc,data,referenceDate:gate.evidence.referenceDate,referenceCents:gate.evidence.referenceCents});
 }
 const result=experiment.readNdRows();
 const groups=result.groups.map(g=>({...g,members:members.get(g.year+'/'+g.code)||[]}));
 return {status:eligible?'available':'no_eligible_commitments',commitments,eligible,items,excluded,groups,months:result.months,
  loaded:expected.size,expected:expected.size};
}

/** Formatação sem conversão dos centavos agregados para Number. */
export function formatNdCents(cents){
 if(typeof cents!=='bigint')return 'Indisponível';
 const negative=cents<0n,abs=negative?-cents:cents;
 return (negative?'− ':'')+'R$ '+(abs/100n).toLocaleString('pt-BR')+','+String(abs%100n).padStart(2,'0');
}
