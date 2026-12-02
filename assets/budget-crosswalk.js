/** C4: correspondência de classificação, nunca identidade financeira ou rateio.
 * Consome o grafo documental existente, sem copiar documentos ou criar arestas.
 * As chaves e identificadores usados em memória não saem no relatório de contagens. */
import {budgetBucket,documentNature,ND_COMPONENTS} from './budget-classification.js';
import {SIOP_DETAIL_DIMENSIONS as DIMENSIONS,detailGroupKey,detailMatchesAnnual,filterDetailRows,detailNatureCode,detailFilterDimensions,SIOP_NATURE_GRANULARITY} from './budget-history.js';

const FIRST=2024;
const DOC=/^158459\d{5}(20\d{2})([A-Z]{2})\d{6}$/;
const NE=/^158459\d{5}(20\d{2})NE\d{6}$/;
const documentYear=id=>Number(DOC.exec(id||'')?.[1])||null;
const dateYear=date=>typeof date==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(date)?Number(date.slice(0,4)):null;
const increment=(o,key)=>{o[key]=(o[key]||0)+1;};
const issue=(entry,from)=>entry?.issues?.some(i=>i.type==='document_conflict'||i.type==='relation_conflict'&&i.id===from+'>'+entry.id);
const uniqueOwner=(index,id)=>index.owners.get(id)?.length===1;

const NATURE_DIMENSIONS=Object.freeze(['nd4','nd6']);
const natureTupleKey=(row,code)=>JSON.stringify([...DIMENSIONS.map(d=>row[d]),code]);
/** ND6 elemento 00 não identifica um elemento de execução detalhado. */
function natureReference(rows,dimension){
 const tuples=new Set(),codes=new Set(),excluded=new Set(),unspecified=new Set();
 for(const row of rows){
  const code=detailNatureCode(row,dimension),key=natureTupleKey(row,code);
  if(DIMENSIONS.some(d=>row[d]===null)||code===null){excluded.add(key);continue;}
  if(dimension==='nd6'&&code.endsWith('00')){unspecified.add(key);continue;}
  tuples.add(key);codes.add(code);
 }
 return {tuples,codes,excludedIncomplete:excluded.size,excludedElement00:unspecified.size};
}
/** Indexar apenas as combinações efetivamente conciliadas, sem produto cartesiano. */
export function makeBudgetCrosswalk(annual,details){
 const years=new Map();
 if(details?.source!=='SIOP'||details.uo!=='26422'||details.method!=='sparql_decimal'||
  !Array.isArray(details.years)||annual?.source!=='SIOP'||annual.uo!=='26422'||!Array.isArray(annual.years))return years;
 for(const detail of details.years){
  const baseline=annual.years.find(r=>r.year===detail.year);
  if(detailMatchesAnnual(detail,baseline)){
   const tuples=new Set(detail.rows.filter(r=>DIMENSIONS.every(d=>r[d]!==null)).map(detailGroupKey));
   const codes=Object.fromEntries(DIMENSIONS.map(d=>[d,new Set(detail.rows.map(r=>r[d]).filter(v=>v!==null))]));
   years.set(detail.year,{tuples,codes,groups:new Set(detail.rows.map(detailGroupKey)).size,sourceDate:detail.sourceDate,
    ...(detail.granularity===SIOP_NATURE_GRANULARITY?{nature:Object.fromEntries(NATURE_DIMENSIONS.map(d=>[d,natureReference(detail.rows,d)]))}:{})});
  }
 }
 return years;
}
/** O exercício vem da identidade SIAFI, não da data de recuperação/listagem.
 * O bucket compartilhado trata códigos, ausência e múltiplos; rótulos nunca são chaves. */
export function classifyBudgetDocument(doc,year,crosswalk){
 const reference=crosswalk.get(year);
 const codes={},dimensions={};
 for(const d of DIMENSIONS){
  const b=budgetBucket(doc,d);
  if(b.kind==='multiple')dimensions[d]='multiple';
  else if(b.kind==='missing')dimensions[d]='missing';
  else if(!b.code)dimensions[d]='invalid_code';
  else{
   codes[d]=b.code;
   dimensions[d]=!reference?'catalog_unavailable':reference.codes[d].has(b.code)?'present':'code_not_in_catalog';
  }
 }
 const states=Object.values(dimensions);
 const status=states.includes('multiple')?'multiple':states.includes('missing')?'missing':
  states.includes('invalid_code')?'invalid_code':!reference?'catalog_unavailable':
  states.includes('code_not_in_catalog')?'code_not_in_catalog':
  reference.tuples.has(detailGroupKey(codes))?'matched':'combination_not_in_catalog';
 return {year,codes,dimensions,status};
}
/** Classificação adicional da própria fase. Não substituir a classificação
 * original nem usar a natureza da NE de origem para NL/NP. */
export function classifyNatureDocument(doc,year,crosswalk,dimension,{direct=classifyBudgetDocument(doc,year,crosswalk)}={}){
 const ref=crosswalk.get(year)?.nature?.[dimension];
 if(!ref)return {status:'catalog_unavailable',code:null};
 if(documentYear(doc?.id)!==year||year<FIRST||![1,2,3].includes(doc?.phase))return {status:'outside_scope',code:null};
 const nd=documentNature(doc),fields=dimension==='nd4'?ND_COMPONENTS.slice(0,3):ND_COMPONENTS;
 const states=fields.map(d=>nd.states[d]);
 if(states.includes('multiple'))return {status:'multiple',code:null};
 if(states.includes('invalid'))return {status:'invalid_code',code:null};
 if(!states.every(v=>v==='observed'))return {status:states.every(v=>v==='missing')?'missing':'partial',code:null};
 const code=fields.map(d=>nd.components[d]).join('');
 if(dimension==='nd6'&&code.endsWith('00'))return {status:'element_unspecified',code};
 if(direct.status!=='matched')return {status:'base_'+direct.status,code};
 return {code,status:!ref.codes.has(code)?'code_not_in_catalog':
  ref.tuples.has(natureTupleKey(direct.codes,code))?'matched':'combination_not_in_catalog'};
}
function temporalRelation(years,ownYear){
 if(!years.length)return 'unknown';
 if(years.some(y=>!y||y>ownYear))return 'future_or_invalid';
 if(years.length>1)return 'mixed_exercises';
 return years[0]===ownYear?'same_exercise':'prior_exercise';
}
/** As arestas de identidade (relatedIds) são evidência distinta de impactos.
 * Sem consulta de impactos concluída ou com aresta apenas declarada, não
 * atribuir o documento inteiro ao recorte. Mesmo quando há correspondência,
 * o resultado é somente classificação, não confirmação de valor ou RAP. */
export function resolveBudgetOrigin(doc,index,crosswalk){
 const ownYear=documentYear(doc?.id),listedYear=dateYear(doc?.date);
 const empty={status:'invalid_document',temporal:'unknown',evidence:'unavailable',
  origins:0,missingOrigins:0,beforeCutoff:false,classificationAgreement:'not_comparable'};
 if(!ownYear||!listedYear||listedYear<FIRST||![1,2,3].includes(doc?.phase))return empty;
 if(ownYear<FIRST)return {...empty,status:'document_before_cutoff'};
 const result={...empty};
 if(!uniqueOwner(index,doc.id))return {...result,status:'ambiguous_document'};
 if(doc.phase===1){
  if(!NE.test(doc.id))return {...result,status:'phase1_not_ne'};
  const origin=classifyBudgetDocument(doc,ownYear,crosswalk);
  return {...result,status:origin.status,temporal:'self',evidence:'own_ne',origins:1,origin,
   classificationAgreement:'self'};
 }
 const links=index.originsByDoc.get(doc.id)||[];
 const byNe=new Map(links.map(r=>[r.entry.id,r]));
 const records=[...byNe.values()];
 const ids=records.map(r=>r.entry.id);
 const years=[...new Set(ids.map(documentYear))];
 result.origins=ids.length;
 result.missingOrigins=records.filter(r=>!r.entry.document).length;
 result.beforeCutoff=years.some(y=>y!==null&&y<FIRST);
 result.temporal=temporalRelation(years,ownYear);
 const checked=doc.phase===2?doc.liquidationLinksChecked===true:doc.paymentLinksChecked===true;
 const impactCount=records.filter(r=>Number.isSafeInteger(r.link.cents)).length;
 result.evidence=!checked?'impacts_pending':!records.length?'checked_no_origin':
  impactCount===0?'related_only':impactCount<records.length?'related_and_impacts':'impacts_checked';
 if(!checked)return {...result,status:'impacts_pending'};
 if(!records.length)return {...result,status:'checked_no_origin'};
 if(records.some(r=>r.link.phase!==doc.phase||issue(r.entry,doc.id))||records.length!==links.length)
  return {...result,status:'ambiguous_evidence'};
 if(result.evidence!=='impacts_checked')return {...result,status:result.evidence};
 if(result.temporal==='future_or_invalid')return {...result,status:'future_or_invalid_origin'};
 if(result.beforeCutoff)return {...result,status:'origin_before_cutoff'};
 if(result.missingOrigins)return {...result,status:'origin_not_collected'};
 if(records.some(r=>!uniqueOwner(index,r.entry.id)||r.entry.document.phase!==1||!NE.test(r.entry.id)))
  return {...result,status:'ambiguous_origin'};
 const classified=records.map(r=>classifyBudgetDocument(r.entry.document,documentYear(r.entry.id),crosswalk));
 if(classified.some(c=>c.status!=='matched')){
  const statuses=[...new Set(classified.filter(c=>c.status!=='matched').map(c=>c.status))];
  // Somente uma classificação completa, convergente e efetivamente observada.
  // Não mudar o status original nem transformar isso em atribuição à UO.
  const candidates=classified.every(c=>['code_not_in_catalog','combination_not_in_catalog'].includes(c.status))&&
   new Set(classified.map(c=>JSON.stringify([c.year,detailGroupKey(c.codes)]))).size===1?classified[0]:null;
  return {...result,status:statuses.length===1?'origin_'+statuses[0]:'origin_classification_incomplete',
   ...(candidates?{unmatchedOrigin:candidates}:{})};
 }
 const keys=new Set(classified.map(c=>JSON.stringify([c.year,detailGroupKey(c.codes)])));
 if(keys.size!==1)return {...result,status:'multiple_origin_classifications'};
 const origin=classified[0];
 const direct=classifyBudgetDocument(doc,origin.year,crosswalk);
 const agreement=DIMENSIONS.some(d=>direct.codes[d]&&direct.codes[d]!==origin.codes[d])?'conflicting_code':
  DIMENSIONS.every(d=>direct.codes[d]===origin.codes[d])?'same_codes':'direct_incomplete';
 return {...result,status:'matched',origin,classificationAgreement:agreement};
}

// Diagnostic only: canonical classification codes and counts, never document IDs or amounts.
const UNMATCHED_LIMIT=20;
function unmatchedAudit(crosswalk,dictionaries,index){
 const buckets=new Map(),originTargets=new Map();
 const dictionariesByYear=new Map();
 for(const d of dictionaries||[]){
  if(d?.source!=='SIOP'||d.uo!=='26422'||!Number.isInteger(d.year)||!Array.isArray(d.rows))continue;
  if(dictionariesByYear.has(d.year)){dictionariesByYear.set(d.year,null);continue;}
  dictionariesByYear.set(d.year,Object.fromEntries(DIMENSIONS.map(k=>[k,new Set(d.rows.filter(r=>r?.kind===k).map(r=>r.code))])));
 }
 function observe(doc,listedYear,direct,origin){
  if(direct.year<FIRST||!crosswalk.has(direct.year)||
   !['code_not_in_catalog','combination_not_in_catalog'].includes(direct.status))return;
  const key=JSON.stringify([direct.year,doc.phase,direct.status]);
  let b=buckets.get(key);
  if(!b){b={year:direct.year,phase:doc.phase,status:direct.status,documents:0,tuples:new Map()};buckets.set(key,b);}
  b.documents++;
  const tuple=detailGroupKey(direct.codes);
  let row=b.tuples.get(tuple);
  if(!row){
   const missingDimensions=DIMENSIONS.filter(d=>direct.dimensions[d]==='code_not_in_catalog');
   const dictionary=dictionariesByYear.get(direct.year);
   row={codes:{...direct.codes},missingDimensions,
    dictionaryEvidence:Object.fromEntries(missingDimensions.map(d=>[d,!dictionary?'unavailable':dictionary[d].has(direct.codes[d])?'observed':'not_observed'])),
    otherCatalogYears:[...crosswalk].filter(([year,ref])=>year!==direct.year&&ref.tuples.has(tuple)).map(([year])=>year).sort((a,b)=>a-b),
    documents:0,listingYearDiffers:0,ambiguousDocuments:0,originMatched:0,priorExerciseOriginMatched:0,originConflictingCodes:0,originStatuses:{},originTemporal:{}};
   b.tuples.set(tuple,row);
  }
  row.documents++;
  const candidate=origin.evidence==='own_ne'?origin.origin:origin.unmatchedOrigin;
  if(candidate&&['code_not_in_catalog','combination_not_in_catalog'].includes(candidate.status)){
   const k=JSON.stringify([candidate.year,detailGroupKey(candidate.codes)]);
   const t=originTargets.get(k)||{year:candidate.year,codes:{...candidate.codes},documents:0,phases:{},originStatuses:{},originTemporal:{}};
   t.documents++;increment(t.phases,doc.phase);increment(t.originStatuses,origin.status);increment(t.originTemporal,origin.temporal);
   originTargets.set(k,t);
  }
  increment(row.originStatuses,origin.status);
  increment(row.originTemporal,origin.temporal);
  if(listedYear!==direct.year)row.listingYearDiffers++;
  if(!uniqueOwner(index,doc.id))row.ambiguousDocuments++;
  if(origin.status==='matched'){
   row.originMatched++;
   if(origin.temporal==='prior_exercise')row.priorExerciseOriginMatched++;
   if(origin.classificationAgreement==='conflicting_code')row.originConflictingCodes++;
  }
 }
 function report(){
  const candidates=[...originTargets.entries()].sort((a,b)=>b[1].documents-a[1].documents||a[0].localeCompare(b[0]));
  const selected=candidates.slice(0,UNMATCHED_LIMIT);
  return {scope:'direct_document_identity_year',limitPerBucket:UNMATCHED_LIMIT,
   originCandidates:{scope:'verified_ne_identity_year',rows:selected.map(([,t])=>t),omittedTargets:candidates.length-selected.length,
    omittedDocuments:candidates.slice(UNMATCHED_LIMIT).reduce((n,[,t])=>n+t.documents,0)},
   buckets:[...buckets.values()].sort((a,b)=>a.year-b.year||a.phase-b.phase||a.status.localeCompare(b.status)).map(b=>{
    const sorted=[...b.tuples.entries()].sort((a,c)=>c[1].documents-a[1].documents||a[0].localeCompare(c[0]));
    const rows=sorted.slice(0,UNMATCHED_LIMIT).map(([,row])=>row);
    return {year:b.year,phase:b.phase,status:b.status,documents:b.documents,distinctTuples:sorted.length,
     omittedTuples:sorted.length-rows.length,omittedDocuments:b.documents-rows.reduce((n,r)=>n+r.documents,0),rows};
   }),
   caution:'Ausencia no detalhe ou dicionario da UO nao prova erro, UO de origem, descentralizacao ou saldo. Outro exercicio e apenas evidencia contextual.'};
 }
 return {observe,report};
}

/** Diagnóstico contextual, somente quando ND4 coincide mas ND6 completa
 * não coincide. Não substituir classificação nem inferir RAP. */
function nd6MismatchAudit(crosswalk,index){
 const buckets=new Map();
 function observe(doc,listedYear,direct,nd4,nd6,origin){
  if(nd4.status!=='matched'||!['code_not_in_catalog','combination_not_in_catalog'].includes(nd6.status))return;
  const key=JSON.stringify([direct.year,doc.phase,nd6.status]);
  let bucket=buckets.get(key);
  if(!bucket){bucket={year:direct.year,phase:doc.phase,status:nd6.status,documents:0,tuples:new Map()};buckets.set(key,bucket);}
  const tuple=natureTupleKey(direct.codes,nd6.code);
  let r=bucket.tuples.get(tuple);
  if(!r){
   r={codes:{...direct.codes,nd4:nd4.code,nd6:nd6.code},documents:0,
    otherCatalogYears:[...crosswalk].filter(([year,ref])=>year!==direct.year&&ref.nature?.nd6?.tuples.has(tuple)).map(([year])=>year).sort((a,b)=>a-b),
    listingYearDiffers:0,originStatuses:{},originEvidence:{},originTemporal:{},originNd6:{}};bucket.tuples.set(tuple,r);
  }
  bucket.documents++;r.documents++;
  if(listedYear!==direct.year)r.listingYearDiffers++;
  increment(r.originStatuses,origin.status);increment(r.originEvidence,origin.evidence);increment(r.originTemporal,origin.temporal);
  // Somente origens aprovadas pelo resolvedor canônico. Conferir cada NE
  // própria; não transportar seu código para o pagamento.
  let result='origin_not_confirmed';
  if(origin.status==='matched'&&doc.phase!==1){
   const links=index.originsByDoc.get(doc.id)||[];
   const classified=links.map(({entry})=>classifyNatureDocument(entry.document,documentYear(entry.id),crosswalk,'nd6'));
   if(classified.length&&classified.every(c=>c.status==='matched')){
    const codes=new Set(classified.map(c=>c.code));
    result=codes.size!==1?'multiple_origin_nd6':codes.has(nd6.code)?'same_nd6':'different_nd6';
   }else result='origin_nd6_unmatched_or_incomplete';
  }else if(doc.phase===1)result='own_ne';
  increment(r.originNd6,result);
 }
 function report(){
  const rows=[...buckets.values()].sort((a,b)=>a.year-b.year||a.phase-b.phase||a.status.localeCompare(b.status)).map(b=>{
   const sorted=[...b.tuples.entries()].sort((a,c)=>c[1].documents-a[1].documents||a[0].localeCompare(c[0]));
   const rows=sorted.slice(0,UNMATCHED_LIMIT).map(([,r])=>r);
   return {year:b.year,phase:b.phase,status:b.status,documents:b.documents,distinctTuples:sorted.length,
    omittedTuples:sorted.length-rows.length,omittedDocuments:b.documents-rows.reduce((n,r)=>n+r.documents,0),rows};
  });
  return {scope:'direct_nd4_matched_nd6_unmatched',documents:rows.reduce((n,b)=>n+b.documents,0),limitPerBucket:UNMATCHED_LIMIT,buckets:rows,
   monetaryComparisonAuthorized:false,caution:'Outro exercicio e evidencia contextual; nao comprova RAP, erro contabil ou atribuicao a UO.'};
 }
 return {observe,report};
}

function newPhase(){
 return {documents:0,documentYearDifferentFromDate:0,direct:{},dimensions:Object.fromEntries(DIMENSIONS.map(d=>[d,{}])),
  natureDirect:{nd4:{},nd6:{}},
  origin:{},originEvidence:{},originTemporal:{},agreement:{},multipleOrigins:0,missingOriginDocuments:0,
  referencesBeforeCutoff:0};
}
function newYear(year,coverage){
 return {year,coverage:coverage?.[year]||null,phases:{1:newPhase(),2:newPhase(),3:newPhase()}};
}
/** Relatório exclusivamente agregado, por ano da data documental e fase.
 * Contagens em subconjuntos não medem participação financeira ou cobertura SIAFI. */
export function auditBudgetCrosswalk({index,annual,details,coverageByYear={},diagnoseUnmatched=false,dictionaries=[],createObserver=null}){
 const crosswalk=makeBudgetCrosswalk(annual,details),byYear=new Map();
 for(const year of [...new Set([...crosswalk.keys(),...Object.keys(coverageByYear).map(Number)])].sort((a,b)=>a-b))
  if(Number.isInteger(year)&&year>=FIRST)byYear.set(year,newYear(year,coverageByYear));
 const unmatched=diagnoseUnmatched?unmatchedAudit(crosswalk,dictionaries,index):null;
 const natureMismatch=diagnoseUnmatched?nd6MismatchAudit(crosswalk,index):null;
 const observer=createObserver?.(crosswalk);
 let excluded=0;
 for(const doc of index.docs.values()){
  const listedYear=dateYear(doc.date),ownYear=documentYear(doc.id);
  if(!listedYear||listedYear<FIRST||![1,2,3].includes(doc.phase)){excluded++;continue;}
  if(!byYear.has(listedYear))byYear.set(listedYear,newYear(listedYear,coverageByYear));
  const p=byYear.get(listedYear).phases[doc.phase];p.documents++;
  if(ownYear!==listedYear)p.documentYearDifferentFromDate++;
  const direct=classifyBudgetDocument(doc,ownYear,crosswalk);
  increment(p.direct,direct.status);
  for(const d of DIMENSIONS)increment(p.dimensions[d],direct.dimensions[d]);
  const ndResults=Object.fromEntries(NATURE_DIMENSIONS.map(d=>[d,uniqueOwner(index,doc.id)?
   classifyNatureDocument(doc,ownYear,crosswalk,d,{direct}):{status:'ambiguous_document',code:null}]));
  for(const d of NATURE_DIMENSIONS)increment(p.natureDirect[d],ndResults[d].status);
  const origin=resolveBudgetOrigin(doc,index,crosswalk);
  natureMismatch?.observe(doc,listedYear,direct,ndResults.nd4,ndResults.nd6,origin);
  unmatched?.observe(doc,listedYear,direct,origin);
  observer?.observe({doc,listedYear,ownYear,direct,origin,ndResults});
  increment(p.origin,origin.status);increment(p.originEvidence,origin.evidence);
  increment(p.originTemporal,origin.temporal);increment(p.agreement,origin.classificationAgreement);
  if(origin.origins>1)p.multipleOrigins++;
  if(origin.missingOrigins)p.missingOriginDocuments++;
  if(origin.beforeCutoff)p.referencesBeforeCutoff++;
 }
 return {schemaVersion:1,unit:'158459',uo:'26422',
  catalogYears:[...crosswalk].map(([year,c])=>({year,sourceDate:c.sourceDate,groups:c.groups,completeTuples:c.tuples.size})),
  natureCatalogYears:[...crosswalk].filter(([,r])=>r.nature).map(([year,r])=>({year,
   ...Object.fromEntries(NATURE_DIMENSIONS.map(d=>[d,{completeTuples:r.nature[d].tuples.size,distinctCodes:r.nature[d].codes.size,
    excludedIncomplete:r.nature[d].excludedIncomplete,excludedElement00:r.nature[d].excludedElement00}]))})),
  excluded,years:[...byYear.values()].sort((a,b)=>a.year-b.year),
  ...(unmatched?{unmatchedDiagnostics:unmatched.report(),nd6MismatchDiagnostics:natureMismatch.report()}:{}),
  ...(observer?{comparisonPreflight:observer.report()}:{}),
  monetaryComparisonAuthorized:false,
  caution:'Correspondencia classificatoria do acervo observado, nao atribuicao monetaria, RP inscrito, saldo local ou conciliacao contabil.'};
}

/** Recorte exato exportado pelo painel institucional, sem produto cartesiano.
 * Usa classificação direta e exercício do ID; não usa valores nem infere origem. */
export function prepareDocumentBudgetScope(detail,annual,filters={}){
 if(!detailMatchesAnnual(detail,annual)||Object.keys(filters).some(d=>!detailFilterDimensions(detail).includes(d)))return null;
 const dimension=Object.hasOwn(filters,'nd6')?'nd6':Object.hasOwn(filters,'nd4')?'nd4':null;
 const selected=filterDetailRows(detail.rows,filters);
 const complete=selected.filter(r=>{
  if(!DIMENSIONS.every(d=>r[d]!==null))return false;
  if(!dimension)return true;
  const code=detailNatureCode(r,dimension);
  return code!==null&&(dimension!=='nd6'||!code.endsWith('00'));
 });
 if(!complete.length)return null;
 const reference={tuples:new Set(complete.map(detailGroupKey)),codes:Object.fromEntries(DIMENSIONS.map(d=>[d,new Set(complete.map(r=>r[d]))]))};
 const codes=Object.fromEntries(DIMENSIONS.map(d=>[d,[...reference.codes[d]].sort()]));
 const scope={year:detail.year,groups:reference.tuples.size,excludedIncomplete:new Set(selected.map(detailGroupKey)).size-reference.tuples.size,
  codes,crosswalk:new Map([[detail.year,reference]])};
 if(dimension){
  const nature=natureReference(selected,dimension);
  if(!nature.tuples.size)return null;
  reference.nature={[dimension]:nature};
  scope.natureDimension=dimension;scope.groups=nature.tuples.size;
  scope.excludedIncomplete=nature.excludedIncomplete;scope.excludedElement00=nature.excludedElement00;
  scope.codes[dimension]=[...nature.codes].sort();
 }
 return scope;
}
export function matchesDocumentBudgetScope(doc,scope){
 if(!scope||documentYear(doc?.id)!==scope.year)return false;
 if(scope.natureDimension)return dateYear(doc.date)===scope.year&&
  classifyNatureDocument(doc,scope.year,scope.crosswalk,scope.natureDimension).status==='matched';
 return classifyBudgetDocument(doc,scope.year,scope.crosswalk).status==='matched';
}
