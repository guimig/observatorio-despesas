/** Piloto ND: a consulta seleciona NEs inteiras; movimentos pertencem
 * ao histórico dessas NEs, não à janela de listagem. Sem NDD monetária. */
import {natureMonetaryEligibility} from './nature-monetary-eligibility.js';
import {createNatureAggregationExperiment,rollupNdMovementMonths} from './nature-aggregation.js';
import {ITEM_NATURE_DIMENSIONS} from './budget-classification.js';

const NE=/^158459\d{5}20\d{2}NE\d{6}$/;
const eligibleScope=d=>d?.phase===1&&NE.test(d.id||'')&&d.id.slice(11,15)>='2024';
const append=(map,k,v)=>{const a=map.get(k)||[];a.push(v);map.set(k,a);};

const unavailable=(status,extra={})=>({status,groups:[],months:[],...extra});
function block({filters={},phase='all',loading=false}){
 if(ITEM_NATURE_DIMENSIONS.some(d=>filters[d]?.length))return 'item_filter_active';
 if(!['all','1'].includes(String(phase)))return 'phase_not_applicable';
 if(loading)return 'loading';
 return null;
}

/** Sessão efêmera vinculada a uma fotografia imutável do acervo e ao dia
 * de conferência. Reutiliza referências e gates, nunca resultados de filtros.
 * O chamador recria a sessão quando mudam os dados ou a data. */
export function createNdPilotSession({months=[],expectedMonths=[],today}={}){
 const expected=new Set(expectedMonths),loaded=new Map(months.map(m=>[m.month,m]));
 const complete=expected.size>0&&expected.size===expectedMonths.length&&loaded.size===months.length&&
  [...expected].every(m=>loaded.has(m));
 const coverage={loaded:[...expected].filter(m=>loaded.has(m)).length,expected:expected.size};
 let owners=null,observations=null;
 const decisions=new Map();
 function prepare(){
  if(owners)return;
  owners=new Map();observations=new Map();
  for(const month of expected){
   const m=loaded.get(month);
   // Incluir todas as aparições da identidade NE, inclusive fase inconsistente.
   for(const d of m.documents)if(NE.test(d.id||''))append(owners,d.id,{doc:d,data:m});
   for(const o of m.commitmentObservations||[])if(NE.test(o.id||''))append(observations,o.id,o);
  }
 }
 function evaluate(id){
  if(decisions.has(id))return decisions.get(id);
  const owner=owners.get(id)||[];
  let decision;
  if(owner.length!==1||!eligibleScope(owner[0].doc))decision={blockers:['ambiguous_identity']};
  else{
   const {doc,data}=owner[0],catalog=data.itemsByDocument?.[id];
   const gate=natureMonetaryEligibility(doc,catalog,{today,observations:observations.get(id)||[],uniqueIdentity:true});
   decision=gate.ndBlockers.length?{blockers:gate.ndBlockers}:{doc,data,catalog,nd:gate.nd,evidence:gate.evidence,blockers:[]};
  }
  decisions.set(id,decision);return decision;
 }
 function run({entries=[],filters={},phase='all',loading=false}={}){
  const blocked=block({filters,phase,loading});
  if(blocked)return unavailable(blocked);
  if(!complete)return unavailable('catalog_not_loaded',coverage);
  prepare();
  const experiment=createNatureAggregationExperiment(),members=new Map(),seen=new Set(),excluded={},yearCoverage=new Map();
  let commitments=0,eligible=0,items=0;
  const exclude=reason=>{excluded[reason]=(excluded[reason]||0)+1;};
  for(const entry of entries){
   const id=entry.doc?.id;
   if(!eligibleScope(entry.doc)||seen.has(id))continue;
   seen.add(id);commitments++;
   const year=id.slice(11,15),coverage=yearCoverage.get(year)||{year,commitments:0,eligible:0};
   coverage.commitments++;yearCoverage.set(year,coverage);
   const decision=evaluate(id);
   if(decision.blockers.length){for(const reason of decision.blockers)exclude(reason);continue;}
   const {doc,data,catalog,nd,evidence}=decision;
   experiment.observeEligible({doc,nd,items:catalog,evidence});
   eligible++;coverage.eligible++;items+=catalog.length;
   append(members,doc.id.slice(11,15)+'/'+nd.code,{doc,data,referenceDate:evidence.referenceDate,referenceCents:evidence.referenceCents});
  }
  const result=experiment.readNdRows();
  const groups=result.groups.map(g=>({...g,members:members.get(g.year+'/'+g.code)||[]}));
  return {status:eligible?'available':'no_eligible_commitments',commitments,eligible,items,excluded,groups,months:result.months,
   coverageByYear:[...yearCoverage.values()].sort((a,b)=>a.year.localeCompare(b.year)),...coverage};
 }
 // Somente contagem operacional, sem expor identidades ou montantes.
 return {run,stats:()=>({evaluatedIdentities:decisions.size})};
}

export function buildNdPilot(options={}){
 const blocked=block(options);
 return blocked?unavailable(blocked):createNdPilotSession(options).run(options);
}

/** Recorte local do histórico já elegível. O exercício é o da identidade
 * da NE, e não o ano do movimento. Não refaz gates nem amplia a população. */
export function selectNdMovementScope(result,{year='all',code='all'}={}){
 if(result?.status!=='available')return {status:'unavailable',months:[]};
 const groups=result.groups.filter(g=>(year==='all'||g.year===String(year))&&(code==='all'||g.code===code));
 if(!groups.length)return {status:'empty',groups:0,commitments:0,months:[]};
 return {status:'available',groups:groups.length,commitments:groups.reduce((n,g)=>n+g.members.length,0),
  months:rollupNdMovementMonths(groups)};
}

/** Comparação por exercício da identidade da NE, somente da população elegível.
 * As participações são internas a cada exercício/medida, não cobertura financeira.
 * Valores monetários e ordenação permanecem em BigInt; ausência não vira zero. */
export const ND_COMPARISON_METRICS=Object.freeze({
 initial:'Valor inicial',issueYearNet:'Líquido do exercício de emissão',updated:'Valor atualizado reconstruído'
});
export function buildNdComparison(result,metric='issueYearNet'){
 if(!Object.hasOwn(ND_COMPARISON_METRICS,metric))throw Error('Unknown ND comparison metric');
 if(result?.status!=='available')return {status:'unavailable',metric,years:[],rows:[],maxCents:0n};
 const years=result.coverageByYear.map(y=>({...y,value:y.eligible?0n:null}));
 const yearIndex=new Map(years.map((y,i)=>[y.year,i]));
 const rows=new Map();
 let maxCents=0n;
 for(const g of result.groups){
  const idx=yearIndex.get(g.year),value=g[metric];
  if(idx===undefined||years[idx].value===null||typeof value!=='bigint'||value<0n)
   throw Error('ND comparison invariant failed');
  const row=rows.get(g.code)||{code:g.code,total:0n,cells:years.map(y=>({year:y.year,value:null,commitments:0,shareBasisPoints:null}))};
  if(row.cells[idx].value!==null)throw Error('ND comparison duplicate group');
  row.cells[idx].value=value;row.cells[idx].commitments=g.members.length;
  row.total+=value;years[idx].value+=value;
  if(value>maxCents)maxCents=value;
  rows.set(g.code,row);
 }
 for(const r of rows.values())for(let i=0;i<years.length;i++){
  const c=r.cells[i],denominator=years[i].value;
  if(c.value!==null&&denominator!==null&&denominator>0n)c.shareBasisPoints=Number(c.value*10000n/denominator);
 }
 return {status:'available',metric,years,rows:[...rows.values()].sort((a,b)=>a.total===b.total?a.code.localeCompare(b.code):a.total>b.total?-1:1),maxCents};
}

/** Formatação sem conversão dos centavos agregados para Number. */
export function formatNdCents(cents){
 if(typeof cents!=='bigint')return 'Indisponível';
 const negative=cents<0n,abs=negative?-cents:cents;
 return (negative?'− ':'')+'R$ '+(abs/100n).toLocaleString('pt-BR')+','+String(abs%100n).padStart(2,'0');
}
