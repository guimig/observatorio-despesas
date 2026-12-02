/** R3: prova documental de impactos, sem homologar valores ou inferir NS -> pagamento. */
import {inScopeMonth,inScopeNe,FIRST_YEAR} from './collection-scope.mjs';
import {documentNature} from '../assets/expense-nature.js';
import {RAP_IMPACT_KEYS} from '../assets/rap-trajectory.js';
const documentId=id=>typeof id==='string'&&/^158459\d{5}20\d{2}[A-Z]{2}\d{6}$/.test(id);
const neId=id=>typeof id==='string'&&/^158459\d{5}20\d{2}NE\d{6}$/.test(id);
const add=(map,k,v)=>{const a=map.get(k)||[];a.push(v);map.set(k,a);};
const inc=(o,k)=>{o[k]=(o[k]||0)+1;};
const checked=d=>d.phase===2?d.liquidationLinksChecked===true:d.paymentLinksChecked===true;
const year=id=>Number(id.slice(11,15));
/** Índice efêmero sobre as mesmas arestas canônicas do grafo; conserva
 * multiplicidade para detectar ambiguidades, não deduplica valores. */
export function indexFinancialImpacts(months){
 const owners=new Map(),edges=new Map(),overlap=new Set();
 for(const m of months)if(inScopeMonth(m.month)){
  for(const doc of m.documents||[])add(owners,doc.id,{doc,month:m.month});
  for(const e of m.relations||[])add(edges,e.from,{edge:e,month:m.month});
  for(const o of m.phaseObservations||[])overlap.add(o.id);
 }
 return {owners,edges,overlap};
}
function inspectSource(source,id){
 const owners=source.owners.get(id)||[],rows=source.edges.get(id)||[];
 const relevant=owners.filter(x=>[2,3].includes(x.doc.phase));
 if(!relevant.length)return null;
 const {doc,month}=relevant[0];
 const base={doc,month,rows,links:[]};
 if(owners.length!==1||!documentId(id)||source.overlap.has(id))
  return {...base,status:'ambiguous_document'};
 if(!checked(doc))return {...base,status:'impacts_pending'};
 if(!rows.length)return {...base,status:'checked_without_impacts'};
 if(new Set(rows.map(r=>r.edge.to)).size!==rows.length||
  rows.some(r=>r.month!==month||!neId(r.edge.to)||!Number.isSafeInteger(r.edge.cents)))
  return {...base,status:'ambiguous_impacts'};
 return {...base,status:'checked_with_impacts',links:rows.map(r=>r.edge)};
}
function knownOrigin(source,id){
 const owners=source.owners.get(id)||[];
 return inScopeNe(id)&&owners.length===1&&owners[0].doc.phase===1;
}
function identityHints(source){
 const hints=new Map();
 for(const [id,owners] of source.owners)for(const {doc} of owners){
  if(neId(id)){
   for(const related of doc.relatedIds||[])if(documentId(related)&&!neId(related)){
    if(!hints.has(related))hints.set(related,new Set());hints.get(related).add(id);
   }
  }else for(const related of doc.relatedIds||[])if(neId(related)){
   if(!hints.has(id))hints.set(id,new Set());hints.get(id).add(related);
  }
 }
 return hints;
}
function arithmeticMatches(v){
 return Number.isSafeInteger(v.doc.cents)&&v.doc.amountKnown!==false&&
  v.links.reduce((sum,l)=>sum+BigInt(l.cents),0n)===BigInt(v.doc.cents);
}
/** R4: choosing queries. R9: optional strict arithmetic gate, no reconciliation of phases. */
export function collectReliableImpactOrigins(months,{arithmetic=false}={}){
 const source=indexFinancialImpacts(months),origins=new Map(),hints=arithmetic?identityHints(source):null;
 for(const id of source.edges.keys()){
  const v=inspectSource(source,id);
  if(v?.status!=='checked_with_impacts')continue;
  if(arithmetic&&(!arithmeticMatches(v)||[...hints.get(id)||[]].some(ne=>!v.links.some(l=>l.to===ne))))continue;
  for(const link of v.links)if(knownOrigin(source,link.to)&&(!arithmetic||!source.overlap.has(link.to))){
   const info=origins.get(link.to)||{liquidation:0,payment:0};
   info[v.doc.phase===2?'liquidation':'payment']++;origins.set(link.to,info);
  }
 }
 return origins;
}
const counts=()=>({documents:0,relationStatus:{},valueComparison:{},originScope:{},relatedOnlyPairs:0,relatedOnlyDocuments:0,
 relatedOnlyCheckedDocuments:0,relatedOnlyPendingDocuments:0,impacts:0,temporal:{},components:{},negativeImpacts:0,
 uniqueOriginDocuments:0,multipleOriginDocuments:0});
function componentState(c){
 if(!c)return 'unavailable';
 if(!Number.isSafeInteger(c.rowCount)||c.rowCount<1||c.repeatedRows!==0)return 'ambiguous';
 if(RAP_IMPACT_KEYS.some(k=>!Number.isSafeInteger(c[k])))return 'partial';
 return 'complete';
}
/** Exclusive status and arithmetic comparison. Sums are internal BigInt,
 * never published. Identity-only hints do not complete financial evidence. */
export function auditFinancialRelations(months,index){
 const source=indexFinancialImpacts(months),report={byPhase:{2:counts(),3:counts()},byYear:{},
  orphanImpactRows:0,monetaryReconciliationAuthorized:false};
 for(const [id,rows] of source.edges)if(!source.owners.has(id))report.orphanImpactRows+=rows.length;
 for(const id of source.owners.keys()){
  const v=inspectSource(source,id);if(!v)continue;
  const {doc,links,status}=v,y=doc.date?.slice(0,4)||'unknown';
  const annual=report.byYear[y]||={2:counts(),3:counts()},buckets=[report.byPhase[doc.phase],annual[doc.phase]];
  const hints=new Set((index.originsByDoc.get(id)||[]).filter(({link})=>link.relatedCgu&&link.cents===null).map(({entry})=>entry.id));
  const comparisons=status!=='checked_with_impacts'?'not_comparable':hints.size?'identity_only_gap':
   !Number.isSafeInteger(doc.cents)||doc.amountKnown===false?'document_amount_unavailable':
   links.reduce((n,l)=>n+BigInt(l.cents),0n)===BigInt(doc.cents)?'matches_document':'differs_from_document';
  let scope='not_observed';
  if(links.length){
   const scopes=new Set(links.map(l=>year(l.to)<FIRST_YEAR?'before_cutoff':knownOrigin(source,l.to)?'local_unique':'local_unresolved'));
   scope=scopes.size===1?[...scopes][0]:'mixed';
  }
  for(const b of buckets){
   b.documents++;inc(b.relationStatus,status);inc(b.valueComparison,comparisons);inc(b.originScope,scope);
   if(hints.size){b.relatedOnlyPairs+=hints.size;b.relatedOnlyDocuments++;
    if(checked(doc))b.relatedOnlyCheckedDocuments++;else b.relatedOnlyPendingDocuments++;}
   if(links.length===1)b.uniqueOriginDocuments++;else if(links.length>1)b.multipleOriginDocuments++;
   for(const link of links){
    b.impacts++;if(link.cents<0)b.negativeImpacts++;
    inc(b.temporal,year(link.to)<FIRST_YEAR?'origin_before_cutoff':year(link.to)<year(id)?'prior_exercise':
     year(link.to)===year(id)?'same_exercise':'later_exercise');
    inc(b.components,componentState(link.impactComponents));
   }
  }
 }
 for(const p of Object.values(report.byPhase)){
  const sum=x=>Object.values(x).reduce((a,b)=>a+b,0);
  if(sum(p.relationStatus)!==p.documents||sum(p.valueComparison)!==p.documents||
   sum(p.originScope)!==p.documents||sum(p.temporal)!==p.impacts||sum(p.components)!==p.impacts)
   throw Error('Financial relation audit conservation failure');
 }
 return report;
}

/** Contexto relacional para RECONSULTAR ND, nunca para preencher a natureza
 * de uma liquidação/pagamento a partir da NE. Todos os códigos são observados. */
export function buildNdRelationReview(months){
 const source=indexFinancialImpacts(months),hints=identityHints(source),candidates=new Set();
 const count=()=>({documents:0,context:{}});
 const report={byPhase:{2:count(),3:count()},byYear:{},candidateDocuments:0,
  inferenceAuthorized:false,monetaryAggregationAuthorized:false};
 function classify(v,id){
  if(v.status!=='checked_with_impacts')return v.status;
  const {doc,links}=v,targets=new Set(links.map(l=>l.to));
  if([...hints.get(id)||[]].some(ne=>!targets.has(ne)))return 'identity_only_gap';
  if(!Number.isSafeInteger(doc.cents)||doc.amountKnown===false)return 'document_amount_unavailable';
  if(links.reduce((sum,l)=>sum+BigInt(l.cents),0n)!==BigInt(doc.cents))return 'amount_differs';
  if(links.some(l=>!knownOrigin(source,l.to)||source.overlap.has(l.to)))return 'origin_unresolved_or_out_of_scope';
  const exercise=year(id),origins=links.map(l=>source.owners.get(l.to)[0].doc);
  if(Number(doc.date?.slice(0,4))!==exercise||
   origins.some(o=>year(o.id)!==exercise||Number(o.date?.slice(0,4))!==exercise))return 'different_exercise';
  const nds=origins.map(documentNature);
  if(nds.some(nd=>nd.status!=='complete'))return 'origin_nd_incomplete';
  if(new Set(nds.map(nd=>nd.code)).size!==1)return 'origin_nd_multiple';
  const own=documentNature(doc),origin=nds[0];
  if(own.status==='complete')return own.code===origin.code?'observed_agreement':'observed_difference';
  if(!['missing','partial'].includes(own.status))return 'own_nd_ambiguous';
  if(Object.keys(own.components).some(k=>own.components[k]!==origin.components[k]))return 'observed_partial_difference';
  return 'review_candidate';
 }
 for(const id of source.owners.keys()){
  const v=inspectSource(source,id);if(!v)continue;
  const y=v.doc.date?.slice(0,4)||'unknown',annual=report.byYear[y]||={2:count(),3:count()};
  const status=classify(v,id);
  if(status==='review_candidate')candidates.add(id);
  for(const bucket of [report.byPhase[v.doc.phase],annual[v.doc.phase]]){
   bucket.documents++;inc(bucket.context,status);
  }
 }
 report.candidateDocuments=candidates.size;
 return {candidates,report};
}
