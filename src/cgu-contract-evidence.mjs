/** Evidencia positiva contrato CGU -> NE integral, independente do PNCP.
 * Somente identidades e metadados administrativos minimos, sem valores/payload.
 * Checkpoints negativos ficam no cache operacional, nao no Git. */
import {readFile,writeFile,mkdir,rename,unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {getCguArray,getCguObject} from './cgu.mjs';
import {createCguBudget} from './cgu-budget.mjs';
import {inScopeNe,scopeMonths,inScopeDate} from './collection-scope.mjs';
import {monthBounds} from './procurement.mjs';
import {assertPublicSafe} from './privacy.mjs';
import {stateKey,readOperationalState,saveOperationalState,validDay} from './operational-state.mjs';
export const CGU_CONTRACT_PATH='data/procurement/cgu-contract-links.json';
const BASE='https://api.portaldatransparencia.gov.br/api-de-dados/';
const UG=new Set(['158459','158125']),P=/^\d{5}\.\d{6}\/20\d{2}-\d{2}$/,NUM=/^\d{1,6}\/20\d{2}$/,CNPJ=/^\d{14}$/;
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.includes(k));
const uniq=a=>[...new Set(a)].sort();
const identityFields=['reference','unitCode','buyingUnit','number','process','signed','supplierCnpj'];
const identityConflict=(a,b)=>identityFields.some(k=>a[k]!==undefined&&b[k]!==undefined&&a[k]!==b[k]);
// Consolidar apenas observações compatíveis da mesma identidade oficial.
function collectPageIdentities(rows,today){
 const identities=new Map(),conflicts=new Set();
 for(const row of rows){
  const c=normalizeCguContractIdentity(row);
  if(!c||c.reference>today||conflicts.has(c.id))continue;
  const old=identities.get(c.id);
  if(old&&identityConflict(old,c)){identities.delete(c.id);conflicts.add(c.id);continue;}
  identities.set(c.id,{...old,...c});
 }
 return {identities,conflicts};
}
const numericId=v=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0&&v<1e13;
const parseId=v=>/^[1-9]\d{0,12}$/.test(String(v??''))?Number(v):null;
const unit=o=>{const s=String(o?.codigo??'');return /^\d{6}$/.test(s)?s:null;};
function day(v){
 if(typeof v!=='string')return null;
 const br=/^(\d{2})\/(\d{2})\/(20\d{2})$/.exec(v);
 const s=br?br[3]+'-'+br[2]+'-'+br[1]:/^(20\d{2}-\d{2}-\d{2})(?:$|T)/.exec(v)?.[1];
 return validDay(s)?s:null;
}
function processNumber(v){
 if(typeof v!=='string')return null;
 const s=v.trim();
 if(P.test(s))return s;
 const m=/^(\d{5})(\d{6})(20\d{2})(\d{2})$/.exec(s);
 return m?m[1]+'.'+m[2]+'/'+m[3]+'-'+m[4]:null;
}
function number(v){
 if(typeof v!=='string')return null;
 const s=v.trim(),m=/^(\d{1,6})\/(20\d{2})$/.exec(s)||/^(\d{1,6})(20\d{2})$/.exec(s);
 if(!m||Number(m[1])<1)return null;
 return Number(m[1])+'/'+m[2];
}
export function normalizeCguContractIdentity(raw){
 const id=parseId(raw?.id),unitCode=unit(raw?.unidadeGestora),buyingUnit=unit(raw?.unidadeGestoraCompras);
 if(!numericId(id)||(!UG.has(unitCode)&&!UG.has(buyingUnit)))return null;
 const signed=day(raw.dataAssinatura),reference=signed||day(raw.dataPublicacaoDOU)||day(raw.dataInicioVigencia);
 if(!inScopeDate(reference))return null;
 const result={id,reference};
 if(unitCode)result.unitCode=unitCode;
 if(buyingUnit)result.buyingUnit=buyingUnit;
 const n=number(raw.numero),p=processNumber(raw.numeroProcesso);
 if(n)result.number=n;if(p)result.process=p;if(signed)result.signed=signed;
 const vendors=uniq([raw.fornecedor?.cnpj,raw.fornecedor?.codigoFormatado,raw.fornecedor?.codigo].filter(v=>typeof v==='string'&&/^[\d./-]+$/.test(v.trim())).map(v=>v.trim().replace(/[./-]/g,'')).filter(v=>CNPJ.test(v)&&!/^0+$/.test(v)));
 if(vendors.length===1)result.supplierCnpj=vendors[0];
 return result;
}
export function extractCguContractRefs(rows){
 if(!Array.isArray(rows)||rows.length>2000)throw Error('Resposta documental CGU invalida');
 const refs=[];
 for(const row of rows){
  if(!row||typeof row!=='object'||Array.isArray(row)||typeof row.empenho!=='string')throw Error('Campo empenho CGU nao homologado');
  if(inScopeNe(row.empenho))refs.push(row.empenho);
 }
 return uniq(refs);
}
export const emptyCguContractEvidence=()=>({schema_version:1,unit:'158459',contracts:[]});
export function validateCguContractEvidence(data){
 assertPublicSafe(data);
 if(!exact(data,['schema_version','unit','contracts'])||data.schema_version!==1||data.unit!=='158459'||
  !Array.isArray(data.contracts)||data.contracts.length>5000)throw Error('Catalogo CGU invalido');
 const seen=new Set();
 for(const c of data.contracts){
  if(!exact(c,['id','reference','unitCode','buyingUnit','number','process','signed','supplierCnpj','refs'])||
   !numericId(c.id)||seen.has(c.id)||!validDay(c.reference)||!inScopeDate(c.reference)||
   (!UG.has(c.unitCode)&&!UG.has(c.buyingUnit))||
   [c.unitCode,c.buyingUnit].some(v=>v!==undefined&&(typeof v!=='string'||!/^\d{6}$/.test(v)))||
   (c.number!==undefined&&(typeof c.number!=='string'||number(c.number)!==c.number))||
   (c.process!==undefined&&(typeof c.process!=='string'||!P.test(c.process)))||
   (c.signed!==undefined&&!validDay(c.signed))||
   (c.supplierCnpj!==undefined&&(typeof c.supplierCnpj!=='string'||!CNPJ.test(c.supplierCnpj)))||
   !Array.isArray(c.refs)||!c.refs.length||c.refs.length>1000||
   c.refs.some(x=>!inScopeNe(x))||JSON.stringify(c.refs)!==JSON.stringify(uniq(c.refs)))throw Error('Evidencia CGU invalida');
  seen.add(c.id);
 }
 return data;
}
export async function readCguContractEvidence(root){
 try{return validateCguContractEvidence(JSON.parse(await readFile(join(root,CGU_CONTRACT_PATH),'utf8')));}
 catch(e){if(e.code==='ENOENT')return emptyCguContractEvidence();throw e}
}
/** Positivos observados nao comprovam lista completa. Ausencia posterior nao apaga
 * evidencia anterior; divergencias de identidade exigem revisao. */
export function mergeCguContractEvidence(previous,identity,refs){
 validateCguContractEvidence(previous);
 if(!refs.length)return {changed:false,data:previous};
 const old=previous.contracts.find(c=>c.id===identity.id);
 const row={...identity,refs:uniq([...(old?.refs||[]),...refs])};
 if(old&&identityConflict(old,row))throw Error('Identidade CGU alterada; revisar');
 const record={...old,...row};
 const data=validateCguContractEvidence({...previous,contracts:previous.contracts.filter(c=>c.id!==record.id).concat(record).sort((a,b)=>a.id-b.id)});
 return {changed:JSON.stringify(data)!==JSON.stringify(previous),data};
}
const pageKey=(month,page)=>stateKey(['cgu-contract-discovery-v1',month,page]);
const emptyKey=(month,page)=>stateKey(['cgu-contract-empty-v1',month,page]);
const contractKey=id=>stateKey(['cgu-contract-related-v1',id]);
const detailKey=id=>stateKey(['cgu-contract-identity-detail-v1',id]);
const detailAttemptKey=id=>stateKey(['cgu-contract-identity-attempt-v1',id]);
const incomplete=c=>!c.number||!c.process||!c.supplierCnpj||!c.signed||!c.unitCode;
export function planCguIdentityDetails(contracts,state,now,limit=4){
 return contracts.filter(c=>incomplete(c)&&!fresh(state[detailKey(c.id)],now)&&!fresh(state[detailAttemptKey(c.id)],now,7)).sort((a,b)=>String(state[detailKey(a.id)]||'').localeCompare(String(state[detailKey(b.id)]||''))||a.id-b.id).slice(0,limit);
}
const fresh=(stamp,now,days=30)=>validDay(stamp)&&stamp<=now.toISOString().slice(0,10)&&now.getTime()-Date.parse(stamp+'T00:00:00Z')<days*86400000;
export function planCguContractDiscovery({state={},now=new Date(),limit=3}={}){
 if(!Number.isSafeInteger(limit)||limit<1||limit>4)throw Error('Limite de janelas CGU invalido');
 const months=scopeMonths(now,{includeCurrent:false}),last=months.at(-1);
 const seed=[last,...[1,2].map(n=>last?String(Number(last.slice(0,4))-n)+last.slice(4):'')].filter(m=>months.includes(m));
 const candidates=[];
 for(const month of months){
  for(let page=1;page<=8;page++){
   if(page>1&&fresh(state[emptyKey(month,page-1)],now))break;
   if(!fresh(state[pageKey(month,page)],now)){candidates.push({month,page,priority:page===1&&seed.includes(month)?0:page===1?1:2});break;}
  }
 }
 candidates.sort((a,b)=>a.priority-b.priority||String(state[pageKey(a.month,a.page)]||'').localeCompare(String(state[pageKey(b.month,b.page)]||''))||b.month.localeCompare(a.month));
 // Apos a primeira rodada, intercalar paginas seguintes e mes corrente.
 const current=scopeMonths(now).at(-1),today=now.toISOString().slice(0,10);
 const open=current&&!fresh(state[pageKey(current,1)],now,7)&&Object.keys(state).length?{month:current,page:1}:null;
 const later=candidates.find(x=>x.page>1);
 const chosen=[...(open?[open]:[]),...(later&&limit>1?[later]:[])];
 return [...chosen,...candidates.filter(x=>!chosen.some(y=>y.month===x.month&&y.page===x.page))].slice(0,limit).map(({month,page})=>({month,page}));
}
const br=d=>d.slice(8,10)+'/'+d.slice(5,7)+'/'+d.slice(0,4);
export async function collectCguContractEvidence({previous=emptyCguContractEvidence(),state={},now=new Date(),token,request=getCguArray,requestDetail=getCguObject,budget=createCguBudget({requests:40,durationMs:180000}),limit=3,dryRun=false}={}){
 validateCguContractEvidence(previous);
 const plan=planCguContractDiscovery({state,now,limit}),nextState={...state},today=now.toISOString().slice(0,10);
 let data=previous;
 const report={plannedWindows:plan.length,windows:0,contractsDiscovered:0,contractsQueried:0,positiveContracts:0,references:0,changes:0,identityDetails:0,identityDetailsImproved:0,identityListingImproved:0,identityListingConflicts:0,identityDetailFailures:{},failures:{}};
 const fail=e=>{const k=Number.isInteger(e?.status)?'http_'+e.status:'invalid_or_unavailable';report.failures[k]=(report.failures[k]||0)+1};
 const call=(path,query)=>request(BASE+path+'?'+new URLSearchParams(query),{token,budget});
 if(dryRun)return {data,state:nextState,report};
 if(!token)throw Error('CGU_API_KEY ausente');
 // A consulta por ID e objeto, ao contrario da listagem. Confirmar ID e
 // escopo; enriquecimento de identidade nunca apaga a relacao ja observada.
 const enrich=async row=>{
  if(budget.stopped())return;
  report.identityDetails++;
  try{
   const raw=await requestDetail(BASE+'contratos/id?'+new URLSearchParams({id:String(row.id)}),{token,budget});
   const identity=normalizeCguContractIdentity(raw);
   if(!identity||identity.id!==row.id)throw Error('Identidade de detalhe divergente');
   const merged=mergeCguContractEvidence(data,identity,row.refs);data=merged.data;
   if(merged.changed){report.identityDetailsImproved++;report.changes++;}
   nextState[detailKey(row.id)]=today;delete nextState[detailAttemptKey(row.id)];
  }catch(e){
   // Falha de detalhe não deve monopolizar descoberta. Não registrar
   // adiamento por orçamento/indisponibilidade global como tentativa.
   if(!budget.stopped())nextState[detailAttemptKey(row.id)]=today;
   const k=Number.isInteger(e?.status)?'http_'+e.status:'invalid_or_unavailable';
   report.identityDetailFailures[k]=(report.identityDetailFailures[k]||0)+1;
  }
 };
 for(const row of planCguIdentityDetails(previous.contracts,nextState,now))await enrich(row);
 for(const {month,page} of plan){
  if(budget.stopped())break;
  try{
   const bounds=monthBounds(month,now);
   const rows=await call('contratos',{codigoOrgao:'26422',dataInicial:br(bounds.start),dataFinal:br(bounds.end),pagina:String(page)});
   if(!Array.isArray(rows)||rows.length>2000)throw Error('Lista de contratos CGU invalida');
   report.windows++;
   const {identities,conflicts}=collectPageIdentities(rows,today);
   report.contractsDiscovered+=identities.size;
   report.identityListingConflicts+=conflicts.size;
   let complete=conflicts.size===0;
   for(const identity of identities.values()){
    // Uma listagem pode trazer metadados novos mesmo quando a consulta de
    // documentos relacionados ainda está no cooldown. Não renovar esse
    // checkpoint nem criar relações novas por observação administrativa.
    const old=data.contracts.find(c=>c.id===identity.id);
    if(old&&identityConflict(old,identity)){
     complete=false;report.identityListingConflicts++;continue;
    }
    try{
     if(old){
      const merged=mergeCguContractEvidence(data,identity,old.refs);
      if(merged.changed){data=merged.data;report.identityListingImproved++;report.changes++;}
     }
     if(fresh(nextState[contractKey(identity.id)],now))continue;
     if(budget.stopped()){complete=false;break;}
     const refs=extractCguContractRefs(await call('contratos/documentos-relacionados',{id:String(identity.id)}));
     report.contractsQueried++;report.references+=refs.length;
     if(refs.length){report.positiveContracts++;const merged=mergeCguContractEvidence(data,identity,refs);data=merged.data;if(merged.changed)report.changes++;}
     nextState[contractKey(identity.id)]=today;
    }catch(e){complete=false;fail(e);}
   }
   if(complete){nextState[pageKey(month,page)]=today;if(!rows.length)nextState[emptyKey(month,page)]=today;}
  }catch(e){fail(e);}
 }
 // Detalhar positivos novos no proximo ciclo; nao consumir o teto de descoberta.
 report.identityCoverage={contracts:data.contracts.length,number:data.contracts.filter(c=>c.number).length,process:data.contracts.filter(c=>c.process).length,supplierCnpj:data.contracts.filter(c=>c.supplierCnpj).length,completeIdentity:data.contracts.filter(c=>!incomplete(c)).length};
 return {data,state:nextState,report:{...report,telemetry:budget.snapshot()}};
}
async function main(){
 const root=process.cwd(),statePath=process.env.CGU_CONTRACT_STATE_PATH;
 const previous=await readCguContractEvidence(root),state=await readOperationalState(statePath);
 const result=await collectCguContractEvidence({previous,state,token:process.env.CGU_API_KEY,dryRun:process.argv.includes('--dry-run')});
 console.log('Evidencia contratual CGU (somente contagens): '+JSON.stringify(result.report));
 if(process.argv.includes('--dry-run'))return;
 if(JSON.stringify(previous)!==JSON.stringify(result.data)){
  const path=join(root,CGU_CONTRACT_PATH),tmp=path+'.tmp';
  await mkdir(join(root,'data/procurement'),{recursive:true});
  try{await writeFile(tmp,JSON.stringify(result.data)+'\n');await rename(tmp,path)}catch(e){await unlink(tmp).catch(()=>{});throw e}
 }
 await saveOperationalState(statePath,result.state);
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1]))main().catch(()=>{console.error('Coleta de evidencias contratuais CGU interrompida; sem payload bruto.');process.exitCode=1;});
