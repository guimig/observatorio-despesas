/** Coleta canônica: totais anuais e detalhe conciliado, sem itens brutos. */
import {pathToFileURL} from 'node:url';
import {FIRST_YEAR,brazilMonth} from './collection-scope.mjs';
import {probeBudget,budgetProbeError} from './probe-siop-budget.mjs';
import {compareNatureDetail} from './probe-siop-nature.mjs';
import {fetchDecimalDetail,fetchDecimalNatureDetail} from './probe-siop-detail.mjs';
import {DECIMAL_METHOD,emptyDetails,validateDetailCatalog,reconcileDetail} from './siop-detail-data.mjs';
import {HISTORICAL_FIRST_YEAR,validPeriod,canonicalIndex,commonReference,SIOP_NATURE_GRANULARITY} from '../assets/budget-history.js';
import {ANNUAL_PATH,DETAIL_PATH,INDEX_PATH,emptyAnnual,annualStatus,validateAnnual,validateIndices,validateIndexSeries,validateBudgetHistory,writeChanged} from './budget-history-store.mjs';

const INDEX_SPEC=Object.freeze({IPCA:{table:1737,variable:2266},INPC:{table:1736,variable:2289}});
export const SIDRA=Object.freeze(Object.fromEntries(Object.entries(INDEX_SPEC).map(([name,{table,variable}])=>
 [name,'https://apisidra.ibge.gov.br/values/t/'+table+'/n1/all/v/'+variable+'/p/all'])));
const AGGREGATES=Object.freeze(Object.fromEntries(Object.entries(INDEX_SPEC).map(([name,{table,variable}])=>
 [name,'https://servicodados.ibge.gov.br/api/v3/agregados/'+table+'/periodos/all/variaveis/'+variable+'?localidades=N1%5B1%5D'])));
const SAFE_ERRORS=new Set(['invalid_sidra','divergent_sidra','sidra_body','sidra_size','sidra_json',
 'sidra_network','sidra_timeout','sidra_identity','sidra_incomplete','sidra_regression','sidra_precision','sidra_value_format','sidra_missing_period']);
function safeReason(e){
 const m=e?.message||'';
 return SAFE_ERRORS.has(m)||/^sidra_http_[1-5]\d\d$/.test(m)?m:'sidra_incomplete';
}
function indexError(reason,p,scale){
 const e=Error(reason);e.period=p;if(Number.isInteger(scale))e.scale=scale;return e;
}
function complete(values,now){
 const entries=Object.entries(values).sort(([a],[b])=>a.localeCompare(b));
 // Sinal de indisponibilidade no final da serie nao e valor zero. Lacunas
 // internas continuam impeditivas, inclusive quando explicitadas pelo IBGE.
 const last=entries.filter(([,v])=>v!==null).at(-1)?.[0];
 if(!last)throw Error('sidra_incomplete');
 const internal=entries.find(([p,v])=>p<=last&&v===null);
 if(internal)throw indexError('sidra_missing_period',internal[0]);
 try{return validateIndexSeries(Object.fromEntries(entries.filter(([p])=>p<=last)),now);}
 catch{throw Error('sidra_incomplete');}
}
function addIndex(values,p,raw,now){
 if(!validPeriod(p)||p<'200912'||p>brazilMonth(now).replace('-',''))return;
 // SIDRA pode devolver marcadores de dado ausente; nunca converter em zero.
 const text=typeof raw==='string'?raw.trim().replace(',','.'):null;
 let value=null;
 if(!['...','..','-','X','x'].includes(text)){
  value=canonicalIndex(text);
  if(value===null){
   const decimal=typeof text==='string'&&/^\d{1,9}\.\d+$/.test(text);
   const scale=decimal?text.split('.')[1].length:null;
   throw indexError(decimal&&scale>18?'sidra_precision':'sidra_value_format',p,scale);
  }
 }
 if(Object.hasOwn(values,p)&&values[p]!==value)throw indexError('divergent_sidra',p);
 values[p]=value;
}
export function parseIndices(payload,now=new Date(),name){
 if(!Array.isArray(payload)||payload.length<2||payload.length>2000)throw Error('invalid_sidra');
 const values={};
 for(const row of payload.slice(1)){
  if(!row||typeof row!=='object'||Array.isArray(row))throw Error('invalid_sidra');
  const codes=Object.entries(row).filter(([k])=>/^D\d+C$/.test(k));
  const periods=codes.filter(([,v])=>validPeriod(v));
  if(periods.length!==1)continue;
  if(name){
   const spec=INDEX_SPEC[name];
   if(!spec||!codes.some(([,v])=>String(v)===String(spec.variable))||
    !codes.some(([k,v])=>String(v)==='1'&&String(row[k.slice(0,-1)+'N']).toLowerCase()==='brasil'))throw Error('sidra_identity');
  }
  addIndex(values,periods[0][1],row.V,now);
 }
 return complete(values,now);
}
/** Segunda interface oficial para a MESMA tabela/variavel nacional, nao outra serie. */
export function parseAggregateIndices(payload,name,now=new Date()){
 const spec=INDEX_SPEC[name],v=Array.isArray(payload)&&payload.length===1?payload[0]:null;
 const r=Array.isArray(v?.resultados)&&v.resultados.length===1?v.resultados[0]:null;
 const s=Array.isArray(r?.series)&&r.series.length===1?r.series[0]:null;
 if(!spec||String(v?.id)!==String(spec.variable)||!Array.isArray(r?.classificacoes)||r.classificacoes.length!==0||
  String(s?.localidade?.id)!=='1'||s?.localidade?.nivel?.id!=='N1'||!s.serie||typeof s.serie!=='object'||Array.isArray(s.serie))throw Error('sidra_identity');
 const values={};
 for(const [p,value] of Object.entries(s.serie))addIndex(values,p,value,now);
 return complete(values,now);
}
async function fetchIndexPayload(url,fetchFn){
 let r;
 try{r=await fetchFn(url,{headers:{Accept:'application/json','User-Agent':'Observatorio-Despesas/1.0'},redirect:'error',signal:AbortSignal.timeout(25000)});}
 catch(e){throw Error(e?.name==='TimeoutError'||e?.name==='AbortError'?'sidra_timeout':'sidra_network');}
 if(!r.ok)throw Error('sidra_http_'+r.status);
 const reader=r.body?.getReader();if(!reader)throw Error('sidra_body');
 const chunks=[];let bytes=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;
  bytes+=value.length;if(bytes>512*1024){await reader.cancel();throw Error('sidra_size');}chunks.push(value);}}
 catch(e){throw Error(e?.message==='sidra_size'?'sidra_size':e?.name==='TimeoutError'||e?.name==='AbortError'?'sidra_timeout':'sidra_network');}
 finally{reader.releaseLock();}
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Error('sidra_json');}
}
export async function fetchIndices(name,{fetchFn=fetch,now=new Date(),report=()=>{}}={}){
 if(!Object.hasOwn(SIDRA,name))throw Error('unknown_sidra');
 const routes=[['sidra',SIDRA[name],p=>parseIndices(p,now,name)],['agregados_v3',AGGREGATES[name],p=>parseAggregateIndices(p,name,now)]];
 let last='sidra_incomplete';
 for(const [api,url,parse] of routes){
  try{
   const values=parse(await fetchIndexPayload(url,fetchFn));
   report({name,api,status:'observed',months:Object.keys(values).length,last:Object.keys(values).at(-1)});
   return values;
  }catch(e){
   last=safeReason(e);report({name,api,status:'unavailable',reason:last,
    ...(validPeriod(e?.period)?{period:e.period}:{}),...(Number.isInteger(e?.scale)?{scale:e.scale}:{})});
   // Nao contornar limitacao explicita de acesso ou excesso de chamadas.
   if(['sidra_http_401','sidra_http_403','sidra_http_429'].includes(last))break;
  }
 }
 throw Error(last);
}
export function plannedYears(annual,now=new Date(),{refresh=false,migrationOnly=false}={}){
 const current=Number(brazilMonth(now).slice(0,4)),byYear=new Map(annual.years.map(r=>[r.year,r]));
 const years=Array.from({length:current-HISTORICAL_FIRST_YEAR+1},(_,i)=>current-i);
 // Uma única migração de cada exercício. A marca de método evita reconsultar
 // anos encerrados já convertidos quando outra alteração é publicada.
 return years.filter(y=>byYear.get(y)?.method!==DECIMAL_METHOD||!migrationOnly&&(refresh||y>=current-2)).slice(0,18);
}
const restricted=status=>/^http_(401|403|429)$/.test(status||'');
const temporary=status=>status==='network_or_unavailable'||/^http_5\d\d$/.test(status||'');
export async function collectBudgetHistory({root=process.cwd(),now=new Date(),query=probeBudget,getDetail=fetchDecimalDetail,getNatureDetail=fetchDecimalNatureDetail,getIndices=fetchIndices,clock=Date.now,refresh=false,dryRun=false,indicesOnly=false,migrationOnly=false,natureDetail=false}={}){
 const stored=await validateBudgetHistory(root,now);
 const previous=stored.annual||emptyAnnual(),oldDetails=stored.details||emptyDetails(),oldIndices=stored.indices;
 if(natureDetail&&(indicesOnly||migrationOnly||refresh))throw Error('incompatible_migration_options');
 const natureYears=oldDetails.years.filter(y=>y.granularity!==SIOP_NATURE_GRANULARITY).map(y=>y.year).sort((a,b)=>b-a).slice(0,18);
 const years=indicesOnly?[]:natureDetail?natureYears:plannedYears(previous,now,{refresh,migrationOnly});
 const collectIndices=!natureDetail&&(!migrationOnly||!oldIndices||indicesOnly);
 if(dryRun)return {years,detailYears:years.filter(y=>y>=FIRST_YEAR),maxSiopCalls:years.length+years.filter(y=>y>=FIRST_YEAR).length+(natureDetail?years.length:0),indices:collectIndices?Object.keys(SIDRA):[],...(natureDetail?{natureMigration:true}:{}),changed:false};
 const started=clock(),byYear=new Map(previous.years.map(r=>[r.year,r])),byDetail=new Map(oldDetails.years.map(r=>[r.year,r])),statuses=[];
 let unstable=0;
 for(const year of years){
  if(clock()-started>=4*60*1000||unstable>=2)break;
  let r;
  try{r=await query(year,{now,historical:true,decimal:true});}catch{r={status:'network_or_unavailable'};}
  if(r?.status!=='observed_not_homologated'||r.year!==year||r.uo!=='26422'||r.source!=='SIOP'){
   statuses.push({year,status:byYear.has(year)?'previous_preserved':'unavailable',reason:budgetProbeError(Error(r?.status||''))});
   if(restricted(r?.status))break;
   unstable=temporary(r?.status)?unstable+1:0;
   continue;
  }
  const next={year,sourceDate:r.sourceDate,items:r.items,cents:r.cents,status:annualStatus(year,r.cents),method:DECIMAL_METHOD};
  try{validateAnnual({...emptyAnnual(),years:[next]},now);}catch{statuses.push({year,status:'invalid_observation'});continue;}
  const prior=byYear.get(year);
  if(prior&&(next.sourceDate<prior.sourceDate||Object.keys(prior.cents).some(k=>prior.cents[k]!==null&&next.cents[k]===null)||
    prior.method!==DECIMAL_METHOD&&next.sourceDate===prior.sourceDate&&next.items!==prior.items)){
   statuses.push({year,status:'previous_preserved',reason:'reference_regression_or_item_change'});continue;
  }
  // Anos detalhados: não substituir o total se a nova consulta por grupos
  // falhar, tiver outra data-base ou divergir por um único centavo.
  let candidateDetail=null;
  if(year>=FIRST_YEAR){
   try{
    const priorDetail=byDetail.get(year);
    const useNature=natureDetail||priorDetail?.granularity===SIOP_NATURE_GRANULARITY;
    const detail=await (useNature?getNatureDetail:getDetail)(year,{now});
    if(detail?.year!==year||detail.source!=='SIOP'||detail.uo!=='26422'||
      (useNature?detail.granularity!==SIOP_NATURE_GRANULARITY:detail.granularity!==undefined))throw Error('invalid_detail_identity');
    const audit=reconcileDetail(detail,next);
    if(audit.status!=='reconciled_same_source'){
     statuses.push({year,status:'previous_preserved',reason:audit.status,deltaCents:audit.deltaCents||{},items:audit.items,baselineItems:audit.baselineItems});
     unstable=0;continue;
    }
    // Uma referência já migrada nunca regride a uma granularidade menor.
    // Na primeira migração, validar também as tuplas anteriores, usando
    // consulta grossa nova apenas se o total armazenado não for comparável.
    if(useNature&&priorDetail?.granularity!==SIOP_NATURE_GRANULARITY){
     const sameReference=priorDetail&&prior?.sourceDate===next.sourceDate&&prior.items===next.items&&Object.keys(next.cents).every(k=>next.cents[k]===prior.cents[k]);
     const coarse=sameReference?{...priorDetail,source:'SIOP',uo:'26422'}:await getDetail(year,{now});
     if(coarse?.year!==year||coarse.source!=='SIOP'||coarse.uo!=='26422'||coarse.granularity!==undefined)throw Error('invalid_detail_identity');
     const coarseCandidate={year,sourceDate:coarse.sourceDate,rows:coarse.rows};
     if(reconcileDetail(coarse,next).status!=='reconciled_same_source'){
      statuses.push({year,status:'previous_preserved',reason:'coarse_reference_not_comparable'});unstable=0;continue;
     }
     validateDetailCatalog({...emptyDetails(),years:[coarseCandidate]},{...emptyAnnual(),years:[next]});
     const comparison=compareNatureDetail(detail,next,coarse);
     if(comparison.status!=='reconciled_same_source'){
      statuses.push({year,status:'previous_preserved',reason:comparison.status});unstable=0;continue;
     }
    }
    candidateDetail={year,sourceDate:detail.sourceDate,...(useNature?{granularity:SIOP_NATURE_GRANULARITY}:{}),rows:detail.rows};
    validateDetailCatalog({...emptyDetails(),years:[candidateDetail]},{...emptyAnnual(),years:[next]});
   }catch(e){
    const status=budgetProbeError(e);
    statuses.push({year,status:prior?'previous_preserved':'unavailable',reason:status});
    if(restricted(status))break;
    unstable=temporary(status)?unstable+1:0;continue;
   }
  }
  unstable=0;
  byYear.set(year,next);if(candidateDetail)byDetail.set(year,candidateDetail);
  const migration=prior?.method!==DECIMAL_METHOD;
  const changedMetrics=prior?Object.keys(next.cents).filter(k=>prior.cents[k]!==next.cents[k]):[];
  const deltaCents=Object.fromEntries(changedMetrics.filter(k=>Number.isSafeInteger(next.cents[k])&&Number.isSafeInteger(prior.cents[k])&&Number.isSafeInteger(next.cents[k]-prior.cents[k])).map(k=>[k,next.cents[k]-prior.cents[k]]));
  statuses.push({year,status:next.status,method:DECIMAL_METHOD,items:next.items,migration,groups:candidateDetail?.rows.length||0,deltaCents});
 }
 const annual={...emptyAnnual(),years:[...byYear.values()].sort((a,b)=>a.year-b.year)};
 const details={...emptyDetails(),years:[...byDetail.values()].sort((a,b)=>a.year-b.year)};
 validateAnnual(annual,now);validateDetailCatalog(details,annual);
 let indices=oldIndices;const indexStatus={},series={},indexDiagnostics=[];
 if(collectIndices){
  for(const name of Object.keys(SIDRA)){
   try{
    const fresh=validateIndexSeries(await getIndices(name,{now,report:event=>indexDiagnostics.push(event)}),now);
    const old=oldIndices?.series?.[name];
    if(old&&Object.keys(old).some(p=>!Object.hasOwn(fresh,p)))throw Error('sidra_regression');
    series[name]=fresh;indexStatus[name]='observed';
   }catch(e){if(oldIndices?.series?.[name])series[name]=oldIndices.series[name];indexStatus[name]=series[name]?'previous_preserved':'unavailable';
    indexDiagnostics.push({name,status:indexStatus[name],reason:safeReason(e)});}
  }
  if(series.IPCA&&series.INPC){const candidate={schemaVersion:1,source:'SIDRA_IBGE',series};validateIndices(candidate,now);indices=candidate;}
 }else for(const name of Object.keys(SIDRA))indexStatus[name]='not_requested';
 // Validar o par antes de escrever; o workflow versiona ambos no mesmo commit.
 const changedAnnual=!indicesOnly&&annual.years.length>0&&await writeChanged(root,ANNUAL_PATH,previous,annual,d=>validateAnnual(d,now));
 const changedDetail=!indicesOnly&&details.years.length>0&&await writeChanged(root,DETAIL_PATH,oldDetails,details,d=>validateDetailCatalog(d,annual));
 const changedIndices=!!indices&&await writeChanged(root,INDEX_PATH,oldIndices,indices,d=>validateIndices(d,now));
 const current=Number(brazilMonth(now).slice(0,4)),decimalYears=annual.years.filter(r=>r.method===DECIMAL_METHOD).length;
 return {yearsAttempted:statuses.length,yearsStored:annual.years.length,decimalYears,remainingMigration:Math.max(0,current-HISTORICAL_FIRST_YEAR+1-decimalYears),
  detailYears:details.years.length,detailGroups:details.years.reduce((n,y)=>n+y.rows.length,0),natureDetailYears:details.years.filter(y=>y.granularity===SIOP_NATURE_GRANULARITY).length,remainingNatureMigration:details.years.filter(y=>y.granularity!==SIOP_NATURE_GRANULARITY).length,statuses,indexStatus,indexDiagnostics,
  reference:commonReference(indices?.series),changedAnnual,changedDetail,changedIndices,changed:changedAnnual||changedDetail||changedIndices};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const indicesOnly=process.argv.includes('--indices-only');
  const r=await collectBudgetHistory({dryRun:process.argv.includes('--dry-run'),refresh:process.argv.includes('--refresh'),indicesOnly,migrationOnly:process.argv.includes('--migration-only'),natureDetail:process.argv.includes('--nature-detail')});
  console.log('Historico orcamentario (validacao tecnica, sem conciliacao independente): '+JSON.stringify(r));
  if(!process.argv.includes('--dry-run')){
   if(process.argv.includes('--nature-detail')&&r.remainingNatureMigration)console.log('::warning::Migracao ND parcial; catalogos anteriores preservados.');
   if(r.remainingMigration&&!indicesOnly)console.log('::warning::Migracao decimal parcial; exercicios anteriores preservados.');
   if(!r.reference)console.log('::warning::Indices IBGE indisponiveis; nenhuma correcao monetaria autorizada.');
   if((indicesOnly&&!r.reference)||(!r.yearsStored&&!r.reference))process.exitCode=1;
  }
 }catch{console.error('Historico orcamentario: falha de validacao ou armazenamento.');process.exitCode=1;}
}
