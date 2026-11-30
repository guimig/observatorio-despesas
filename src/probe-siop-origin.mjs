/** C4: sondagem contextual de outras UOs, sem atribuição documental ou valores. */
import {pathToFileURL} from 'node:url';
import {readFourFrontsAudit} from './audit-four-fronts.mjs';
import {fetchBudgetPayload,budgetProbeError} from './probe-siop-budget.mjs';
import {detailGroupKey} from '../assets/budget-history.js';
import {observedCode} from '../assets/budget-classification.js';
import {FIRST_YEAR,brazilMonth} from './collection-scope.mjs';
const MAX_TARGETS=20, MAX_ROWS=2000, MAX_BYTES=1024*1024;
const dimensions=['action','program','group'];
const validCodes=c=>dimensions.every(d=>typeof c?.[d]==='string'&&observedCode(c[d],d)===c[d]);
const key=(year,c)=>JSON.stringify([year,detailGroupKey(c)]);
export function planOriginProbe(audit,now=new Date(),{priority=false}={}){
 const current=Number(brazilMonth(now).slice(0,4)), byKey=new Map();
 let omittedByAudit=0;
 if(priority){
  const source=audit?.budgetCrosswalk?.unmatchedDiagnostics?.originCandidates;
  if(source?.scope!=='verified_ne_identity_year'||!Array.isArray(source.rows)||source.rows.length>MAX_TARGETS)throw Error('missing_priority_audit');
  const seen=new Set();
  for(const t of source.rows){
   const k=key(t.year,t.codes);
   if(!Number.isInteger(t.year)||t.year<FIRST_YEAR||t.year>current||!validCodes(t.codes)||!Number.isSafeInteger(t.documents)||t.documents<1||seen.has(k))throw Error('invalid_target');
   seen.add(k);
  }
  return {scope:source.scope,targets:source.rows,omittedTargets:source.omittedTargets,omittedByAudit:0,omittedDocuments:source.omittedDocuments};
 }
 for(const b of audit?.budgetCrosswalk?.unmatchedDiagnostics?.buckets||[]){
  if(!Number.isInteger(b.year)||b.year<FIRST_YEAR||b.year>current)throw Error('outside_scope');
  omittedByAudit+=b.omittedDocuments;
  for(const r of b.rows){
   if(!validCodes(r.codes)||!Number.isSafeInteger(r.documents)||r.documents<1)throw Error('invalid_target');
   const k=key(b.year,r.codes);
   const t=byKey.get(k)||{year:b.year,codes:r.codes,documents:0,phases:{},originStatuses:{},originTemporal:{}};
   t.documents+=r.documents;t.phases[b.phase]=(t.phases[b.phase]||0)+r.documents;
   for(const field of ['originStatuses','originTemporal'])for(const [status,n] of Object.entries(r[field]||{}))t[field][status]=(t[field][status]||0)+n;
   byKey.set(k,t);
  }
 }
 const all=[...byKey.values()].sort((a,b)=>b.documents-a.documents||key(a.year,a.codes).localeCompare(key(b.year,b.codes)));
 const targets=all.slice(0,MAX_TARGETS);
 return {scope:'direct_document_identity_year',targets,omittedTargets:all.length-targets.length,omittedByAudit,omittedDocuments:all.slice(MAX_TARGETS).reduce((n,t)=>n+t.documents,0)};
}
/** Uma consulta por exercício: combinações exatas, sem cruzar dimensões independentes. */
export function originQuery(year,targets,now=new Date()){
 const current=Number(brazilMonth(now).slice(0,4));
 if(!Number.isInteger(year)||year<FIRST_YEAR||year>current||!targets.length||targets.length>MAX_TARGETS||
  targets.some(t=>t.year!==year||!validCodes(t.codes)))throw Error('outside_scope');
 const filters=targets.map(({codes:c})=>'(?actionCode = "'+c.action+'" && ?programCode = "'+c.program+'" && ?groupCode = "'+c.group+'")');
 return [
 'PREFIX loa: <http://vocab.e.gov.br/2013/09/loa#>',
 'SELECT DISTINCT ?actionCode ?programCode ?groupCode ?uoCode WHERE {',
 ' GRAPH <http://orcamento.dados.gov.br/'+year+'/> {',
 '  ?i a loa:ItemDespesa ; loa:temUnidadeOrcamentaria ?uo ; loa:temAcao ?action ; loa:temPrograma ?program ; loa:temGND ?group .',
 '  ?uo loa:codigo ?uoCode . ?action loa:codigo ?actionCode . ?program loa:codigo ?programCode . ?group loa:codigo ?groupCode .',
 '  FILTER ('+filters.join(' || ')+')',
 ' }','} LIMIT '+(MAX_ROWS+1)].join('\n');
}
export function normalizeOriginCandidates(payload,year,targets){
 const rows=payload?.results?.bindings;
 if(!Array.isArray(rows)||rows.length>MAX_ROWS)throw Error('invalid_or_truncated_candidates');
 const map=new Map(targets.map(t=>[key(year,t.codes),new Set()]));
 for(const b of rows){
  const codes=Object.fromEntries(dimensions.map(d=>[d,b?.[d+'Code']?.value]));
  const uo=b?.uoCode?.value;
  if(!validCodes(codes)||typeof uo!=='string'||!/^\d{5}$/.test(uo)||!map.has(key(year,codes)))throw Error('unexpected_candidate');
  const set=map.get(key(year,codes));
  if(set.has(uo))throw Error('duplicate_candidate');
  set.add(uo);
 }
 return targets.map(t=>{
  const uos=[...map.get(key(year,t.codes))].sort();
  return {...t,status:uos.length?'observed_candidates':'not_observed',ifcObserved:uos.includes('26422'),
   otherUoCount:uos.filter(u=>u!=='26422').length,uoCandidates:uos};
 });
}
export async function runOriginProbe({root=process.cwd(),now=new Date(),fetchFn=fetch,dryRun=false,audit,priority=false}={}){
 const plan=planOriginProbe(audit??await readFourFrontsAudit(root,now),now,{priority});
 const years=[...new Set(plan.targets.map(t=>t.year))].sort((a,b)=>a-b);
 const base={...plan,maxCalls:years.length,attributionAuthorized:false,monetaryComparisonAuthorized:false};
 if(dryRun)return base;
 const results=[];
 for(const year of years){
  const targets=plan.targets.filter(t=>t.year===year);
  try{
   const payload=await fetchBudgetPayload(originQuery(year,targets,now),{fetchFn,maxBytes:MAX_BYTES});
   results.push({year,status:'observed_not_attributed',targets:normalizeOriginCandidates(payload,year,targets)});
  }catch(e){
   const status=['invalid_or_truncated_candidates','unexpected_candidate','duplicate_candidate'].includes(e?.message)?e.message:budgetProbeError(e);
   results.push({year,status});
   if(/^http_(401|403|429|5\d\d)$/.test(status)||status==='network_or_unavailable')break;
  }
 }
 return {...base,results,complete:results.length===years.length&&results.every(r=>r.status==='observed_not_attributed'),
  caution:'Tupla observada em UO nao comprova origem, descentralizacao, TED, saldo ou correspondencia financeira.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const dryRun=process.argv.includes('--dry-run'),r=await runOriginProbe({dryRun,priority:process.argv.includes('--priority')});
  console.log('SIOP origem C4 - '+JSON.stringify(r));
  if(!dryRun&&!r.complete)process.exitCode=1;
 }catch{console.error('Sondagem de origem indisponivel; nenhum payload registrado.');process.exitCode=1;}
}
