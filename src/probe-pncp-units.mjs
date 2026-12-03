/** R35: sondagem efemera do cadastro PNCP (Manual 2.6, §§15.6–15.7).
 * GET publico, sem credenciais, redirecionamento, retry ou persistencia.
 * Um cadastro atual nao confirma papel na ata, nem vigencia historica. */
import {pathToFileURL} from 'node:url';
import {CAMPUS_CNPJ,CAMPUS_UG,REITORIA_CNPJ} from './procurement.mjs';
const BASE='https://pncp.gov.br/api/pncp/v1/orgaos/';
const scopes={campus:CAMPUS_CNPJ,reitoria:REITORIA_CNPJ};
const MAX_BYTES=256*1024,MAX_ROWS=1000;
const norm=x=>typeof x==='string'?x.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim():'';
const code=x=>typeof x==='string'&&x.length>0&&x.length<=30?x:null;
const statusCode=x=>Number.isInteger(x)&&x>=100&&x<=599?'http_'+x:'unexpected_http';
export function pncpUnitProbePlan(){
 return {queries:['point','list'].flatMap(kind=>Object.keys(scopes).map(scope=>({kind,scope}))),
  maxCalls:4,maxBytes:MAX_BYTES,maxRows:MAX_ROWS,attributionAuthorized:false};
}
export function summarizeUnitRegistry(body,{scope,kind}){
 const org=scopes[scope];
 if(!Object.hasOwn(scopes,scope)||!['point','list'].includes(kind))throw Error('invalid_query');
 const rows=kind==='point'?(body&&typeof body==='object'&&!Array.isArray(body)&&Object.hasOwn(body,'codigoUnidade')?[body]:null):
  Array.isArray(body)?body:Array.isArray(body?.listaUnidades)?body.listaUnidades:null;
 if(!rows||rows.length>MAX_ROWS)return {status:'unexpected_schema'};
 const counts={rows:rows.length,invalidIdentity:0,otherOrg:0,exactKnownCode:0,
  campusName:0,municipality:0,descriptiveMatch:0,exactCodeAndDescription:0,validatedOrg:0,
  duplicateCodes:0};
 const seen=new Set(),candidates=new Set();
 for(const r of rows){
  const c=code(r?.codigoUnidade),cnpj=r?.orgao?.cnpj;
  if(!c||typeof cnpj!=='string'||!/^\d{14}$/.test(cnpj)){counts.invalidIdentity++;continue;}
  if(cnpj!==org){counts.otherOrg++;continue;}
  if(seen.has(c))counts.duplicateCodes++;
  seen.add(c);
  const name=norm(r.nomeUnidade),nameMatch=/(^| )campus( |$)/.test(name)&&/(^| )araquari( |$)/.test(name);
  const municipality=norm(r.municipio?.nome)==='araquari'&&r.municipio?.uf?.siglaUF==='SC';
  if(r.orgao.validado===true)counts.validatedOrg++;
  if(c===CAMPUS_UG)counts.exactKnownCode++;
  if(nameMatch)counts.campusName++;
  if(municipality)counts.municipality++;
  if(nameMatch&&municipality){
   counts.descriptiveMatch++;
   if(c===CAMPUS_UG)counts.exactCodeAndDescription++;
   // Apenas codigo administrativo de seis digitos com nome/localidade coincidentes.
   // Candidatura para revisao humana, nao identificacao homologada.
   if(/^\d{6}$/.test(c))candidates.add(c);
  }
 }
 const consistent=counts.invalidIdentity===0&&counts.otherOrg===0&&counts.duplicateCodes===0;
 const status=kind==='point'?(consistent&&counts.exactKnownCode===1?'exact_record_observed':'inconsistent_direct_identity'):
  !consistent?'inconsistent_list':rows.length?'list_observed':'empty_list_observed';
 return {status,counts,candidateCodes:consistent?[...candidates].sort():[],attributionAuthorized:false};
}
async function boundedJson(response){
 if(!response.body)throw Error('unexpected_schema');
 const length=response.headers?.get('content-length');
 if(length&&Number(length)>MAX_BYTES){await response.body.cancel();throw Error('response_too_large');}
 const reader=response.body.getReader(),decoder=new TextDecoder();let size=0,raw='';
 try{
  while(true){
   const {done,value}=await reader.read();if(done)break;
   size+=value.byteLength;
   if(size>MAX_BYTES){await reader.cancel();throw Error('response_too_large');}
   raw+=decoder.decode(value,{stream:true});
  }
  raw+=decoder.decode();
 }finally{reader.releaseLock();}
 try{return JSON.parse(raw);}catch{throw Error('unexpected_schema');}
}
export async function runPncpUnitProbe({fetchFn=fetch,dryRun=false}={}){
 const plan=pncpUnitProbePlan();
 if(dryRun)return plan;
 const results=[];
 for(const q of plan.queries){
  const url=BASE+scopes[q.scope]+'/unidades'+(q.kind==='point'?'/'+CAMPUS_UG:'');
  let finding;
  try{
   const res=await fetchFn(url,{headers:{accept:'application/json'},signal:AbortSignal.timeout(15000),redirect:'error'});
   if(!res.ok){await res.body?.cancel();finding={status:statusCode(res.status)};}
   else finding=summarizeUnitRegistry(await boundedJson(res),q);
  }catch(e){finding={status:['unexpected_schema','response_too_large'].includes(e?.message)?e.message:'network_or_unavailable'};}
  results.push({...q,...finding});
  if(/^http_(401|403|429)$/.test(finding.status))break;
  if(results.length>=2&&results.slice(-2).every(r=>r.status==='network_or_unavailable'||/^http_5\d\d$/.test(r.status)))break;
 }
 return {planned:plan.maxCalls,executed:results.length,deferred:plan.maxCalls-results.length,results,
  attributionAuthorized:false,historicalIdentityAuthorized:false,
  caution:'Cadastro atual observado; nao confirma papel em ata nem identidade no periodo historico. Sem payload persistido.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 runPncpUnitProbe({dryRun:process.argv.includes('--dry-run')}).then(r=>console.log(JSON.stringify(r,null,2)))
  .catch(()=>{console.error('Sondagem PNCP interrompida sem persistencia.');process.exitCode=1;});
