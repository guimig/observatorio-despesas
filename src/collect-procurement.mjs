import {planCatalogMonth,brazilMonth,inScopeMonth,closedCatalogCoverage} from './collection-scope.mjs';
import {readCguContractEvidence} from './cgu-contract-evidence.mjs';
/** Coleta independente de PNCP e Compras.gov, sem chave ou documentos brutos. */
import {fileURLToPath} from 'node:url';
import {appendFile} from 'node:fs/promises';
import {CAMPUS_UG,CAMPUS_CNPJ,REITORIA_CNPJ,monthBounds,scanPncpScope,scanCompras,describeCatalogFailure,PNCP_SKIPPED_REASONS,requestPublicJSON,normalizePncp} from './procurement.mjs';
import {contractDetailUrl} from './pncp-contract-link.mjs';
import {listingConflict} from './catalog-listing-integrity.mjs';
import {readOperationalState,saveOperationalState} from './operational-state.mjs';
import {pncpRestricted,pncpAttemptKey,pncpAttemptCooling} from './pncp-recovery-control.mjs';
import {writeProcurement,readProcurement} from './procurement-store.mjs';

function selectedMonth(){
  const now=new Intl.DateTimeFormat('en-CA',{
    timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'
  }).format(new Date());
  return process.env.PROC_MONTH||now;
}
export function summarizeContractScans(scans,rejected=[]){
  const status=scans.every(scan=>scan.status==='complete')&&!rejected.length?'complete':'partial';
  return {status,mergeConflicts:rejected.length,sources:scans.map(({source,month,status,httpStatus,failureReason,failureScope,failurePage,scopeResults,omissionDiagnostic})=>{
    const conflict=rejected.find(r=>r.source===source&&r.month===month);
    return {source,month,status:conflict?'merge_conflict':status,
      ...(httpStatus!==undefined?{httpStatus,failureReason,
        ...(failureScope?{failureScope}:{}),...(failurePage?{failurePage}:{})}:{}),
      ...(scopeResults?{scopeResults}:{}),
      ...(omissionDiagnostic?{omissionDiagnostic}:{}),
      ...(conflict?{mergeConflict:conflict}:{})};
  })};
}
async function reportSourceStatus(scans,rejected=[]){
  const summary=summarizeContractScans(scans,rejected),status=summary.status;
  console.log('Estado efetivo das fontes contratuais: '+JSON.stringify(summary));
  if(process.env.GITHUB_OUTPUT)await appendFile(process.env.GITHUB_OUTPUT,'status='+status+'\n');
  if(process.env.GITHUB_STEP_SUMMARY)await appendFile(process.env.GITHUB_STEP_SUMMARY,JSON.stringify(summary)+'\n');
}
/** A coleta mensal pode aproveitar evidência explícita de um CNPJ mesmo
 * quando o outro falhar. A recuperação de checkpoint usa scanPncp integral. */
export async function scanPncpMonthly(month,{maxPages=15,scanScope=scanPncpScope,fetcher=requestPublicJSON}={}){
 const scopes=[[CAMPUS_CNPJ,'campus'],[REITORIA_CNPJ,'reitoria']];
 const scopeResults=[],scopeEvidence=[],records=[];let skipped=0,stop=false;
 for(const [org,scope] of scopes){
  if(stop){scopeResults.push({scope,status:'deferred'});continue;}
  try{
   const skippedReasons={};
   const onSkipped=reason=>{
    const key=PNCP_SKIPPED_REASONS.includes(reason)?reason:'unclassified';
    skippedReasons[key]=(skippedReasons[key]||0)+1;
   };
   let pagesUsed=0;
   const result=await scanScope(month,org,{maxPages,requireOrgMatch:true,onSkipped,fetcher:async url=>{pagesUsed++;return fetcher(url);}});
   const classified=Object.values(skippedReasons).reduce((n,x)=>n+x,0);
   if(!Number.isSafeInteger(result.skipped)||result.skipped<classified)throw Error('Contagem de rejeicoes PNCP invalida');
   if(result.skipped>classified)skippedReasons.unclassified=(skippedReasons.unclassified||0)+result.skipped-classified;
   scopeEvidence.push(org);records.push(...result.records);skipped+=result.skipped;
   scopeResults.push({scope,status:result.skipped?'partial':'complete',count:result.records.length,skipped:result.skipped,pagesUsed,
    ...(result.skipped?{skippedReasons,rejectionPartition:{beforeCutoff:skippedReasons.identity_before_cutoff||0,
      otherRejected:result.skipped-(skippedReasons.identity_before_cutoff||0)}}:{})});
  }catch(error){
   scopeResults.push({scope,status:'unavailable',...describeCatalogFailure(error)});
   stop=pncpRestricted(error);
  }
 }
 const status=scopeResults.every(r=>r.status==='complete')?'complete':scopeEvidence.length?'partial':'unavailable';
 const firstFailure=scopeResults.find(r=>r.status==='unavailable');
 const d=firstFailure?Object.fromEntries(Object.entries(firstFailure).filter(([k])=>k!=='scope'&&k!=='status')):{};
 return {status,records,skipped,scopeResults,...d,...(status==='partial'?{scopeEvidence}:{})};
}
/** Apenas diagnóstico de uma omissão em lote integral, sem alterar o acervo.
 * Uma consulta lógica no saldo do teto preexistente do escopo; nunca publica ID. */
export async function diagnoseOmittedInstrument(previous,scan,conflict,{maxPages=15,fetcher=requestPublicJSON,state={},now=new Date()}={}){
 if(scan?.source!=='pncp'||scan.status!=='complete'||scan.skipped!==0||conflict?.reason!=='listing_regression'||conflict.omitted!==1)
  return {status:'not_eligible',requests:0};
 const all=previous?.contracts||[],inScope=r=>r.source==='pncp'&&r.publishedMonth===scan.month;
 const verified=listingConflict(all,scan.records,inScope);
 if(!verified||['reason','retained','received','omitted','invalid','duplicates'].some(k=>verified[k]!==conflict[k]))
  return {status:'conflict_not_reproduced',requests:0};
 const ids=new Set(scan.records.map(r=>r.id)),missing=all.filter(r=>inScope(r)&&!ids.has(r.id));
 if(missing.length!==1)return {status:'conflict_not_reproduced',requests:0};
 const target=missing[0],scope=target.orgCnpj===CAMPUS_CNPJ?'campus':target.orgCnpj===REITORIA_CNPJ?'reitoria':null;
 if(!scope||target.id!=='pncp:'+target.pncpId||!target.pncpId?.startsWith(target.orgCnpj+'-2-')||Number(target.pncpId.slice(-4))<2024)
  return {status:'identity_not_eligible',requests:0};
 const slot=scan.scopeResults?.find(r=>r.scope===scope);
 if(slot?.status!=='complete'||!Number.isSafeInteger(slot.pagesUsed)||slot.pagesUsed<1||slot.pagesUsed>=maxPages)
  return {status:'no_spare_slot',requests:0};
 let url;try{url=contractDetailUrl(target.pncpId);}catch{return {status:'identity_not_eligible',requests:0};}
 const key=pncpAttemptKey('omission_detail',target.id);
 if(pncpAttemptCooling(state,key,now))return {status:'cooldown',requests:0};
 const mark=()=>{state[key]=now.toISOString().slice(0,10);};
 try{
  const raw=await fetcher(url);mark();
  if(raw?.numeroControlePNCP!==target.pncpId)return {status:'identity_unverified',requests:1};
  const row=normalizePncp(raw);
  if(!row||row.orgCnpj!==target.orgCnpj||row.id!==target.id)return {status:'detail_not_verified',requests:1};
  return {status:row.publishedMonth===scan.month?'same_publication_month':'different_publication_month',requests:1};
 }catch(error){if(!pncpRestricted(error))mark();return {status:'unavailable',requests:1,...describeCatalogFailure(error)};}
}
/** Uma rodada a cada quatro privilegia meses de assinatura CGU e seguintes ainda
 * sem cobertura PNCP. Assinatura nao e publicacao: trata-se de busca
 * exploratoria, nao de equivalencia ou cobertura de um contrato. */
export const contractMonthKey=(month,source)=>pncpAttemptKey('contract_month_partial',month,source);
export function planContractRecovery(coverage,cguContracts,{now=new Date(),slot=Math.floor(now.getTime()/28800000),state={}}={}){
 const eligible=(month,source)=>!pncpAttemptCooling(state,contractMonthKey(month,source),now);
 const opts={keys:['pncp','compras'],kind:'source',now,slot};
 const regular=planCatalogMonth(coverage,{...opts,eligible});
 if(!regular&&planCatalogMonth(coverage,opts))return {reason:'cooldown',pending:[]};
 if(!regular||slot%4!==0)return regular;
 const current=brazilMonth(now),counts=new Map();
 for(const c of cguContracts||[]){
  const first=(c.signed||c.reference||'').slice(0,7);
  if(!inScopeMonth(first))continue;
  // Publicacao pode suceder assinatura: consultar tambem os dois meses seguintes,
  // priorizando primeiro a assinatura e preservando as rodadas gerais.
  for(let offset=0;offset<=2;offset++){
   const date=new Date(first+'-01T00:00:00Z');date.setUTCMonth(date.getUTCMonth()+offset);
   const month=date.toISOString().slice(0,7);
   if(month<current&&eligible(month,'pncp')&&!closedCatalogCoverage((coverage||[]).find(x=>x.source==='pncp'&&x.month===month)))
    counts.set(month,(counts.get(month)||0)+3-offset);
  }
 }
 const months=[...counts.keys()].sort((a,b)=>counts.get(b)-counts.get(a)||a.localeCompare(b));
 if(!months.length)return regular;
 const month=months[Math.floor(slot/4)%months.length];
 return {month,missing:(coverage||[]).some(x=>x.source==='pncp'&&x.month===month)?[]:['pncp'],pending:['pncp'],reason:'cgu_signature_window'};
}
async function main(){
  const previous=await readProcurement(process.cwd());
  const historical=!process.env.PROC_MONTH&&process.env.PROC_HISTORICAL==='true';
  const statePath=process.env.PROC_OMISSION_STATE_PATH;
  const now=new Date(),state=await readOperationalState(statePath,{now});
  const plan=historical?planContractRecovery(previous?.coverage,(await readCguContractEvidence(process.cwd())).contracts,{now,state}):null;
  if(plan?.reason==='cooldown'){
    console.log('Recuperacao historica contratual adiada: competencias pendentes em cooldown, nenhuma consulta.');
    if(!process.argv.includes('--dry-run')&&process.env.GITHUB_OUTPUT)await appendFile(process.env.GITHUB_OUTPUT,'status=partial\n');
    return;
  }
  if(historical&&!plan){console.log('Cobertura historica contratual completa no recorte.');if(!process.argv.includes('--dry-run'))await reportSourceStatus([]);return}
  const month=plan?.month||selectedMonth();
  monthBounds(month);
  if(plan?.reason)console.log('Recuperacao historica dirigida por janela administrativa CGU: '+month+'; publicacao PNCP pode ocorrer em outra competencia.');
  if(process.argv.includes('--dry-run')){
    console.log('Plano de consulta pública: PNCP (CNPJ campus e Reitoria) + Compras.gov (UG '+
      CAMPUS_UG+'); competência '+month+'; '+(previous?.contracts?.length??0)+
      ' contrato(s) no acervo. Nenhuma API consultada ou arquivo modificado.');
    return;
  }
  const closedMonth=month<brazilMonth();
  const scans=[];
  for(const [source,action] of [['pncp',scanPncpMonthly],['compras',scanCompras]]){
    if(plan&&!plan.pending.includes(source))continue;
    try{
      const result=await action(month,{maxPages:15});
      const status=result.status||(result.skipped?'partial':'complete');
      scans.push({source,month,...result,status,...(status==='complete'&&closedMonth?{closedMonth:true}:{})});
      console.log('Fonte '+source+': '+result.records.length+' contrato(s) normalizados; '+
        result.skipped+' registro(s) recusados pelo esquema ou escopo; estado '+status+'.');
    }catch(error){
      // Falha externa não apaga um mês anteriormente coletado e validado.
      scans.push({source,month,status:'unavailable',records:[],...describeCatalogFailure(error)});
      console.warn('Fonte '+source+': indisponível ou resposta não conciliável; acervo preservado.');
    }
  }
  const outcome=await writeProcurement(process.cwd(),scans);
  for(const scan of scans){
    const conflict=(outcome.rejected||[]).find(r=>r.source===scan.source&&r.month===scan.month);
    if(scan.source==='pncp'&&conflict)scan.omissionDiagnostic=await diagnoseOmittedInstrument(previous,scan,conflict,{state,now});
    // Apenas agenda historica: nao encerrar competencia por cooldown nem
    // bloquear fonte independente. Restricoes HTTP nao viram tentativa normal.
    if(historical){
      const key=contractMonthKey(scan.month,scan.source);
      const restricted=[scan,...(scan.scopeResults||[])].some(r=>[401,403,429].includes(r.httpStatus));
      if(!restricted&&(scan.status==='partial'||conflict?.reason==='listing_regression'))state[key]=now.toISOString().slice(0,10);
      else if(scan.status==='complete'&&!conflict)delete state[key];
    }
  }
  await saveOperationalState(statePath,state);
  await reportSourceStatus(scans,outcome.rejected||[]);
  console.log('Catálogo contratual: '+outcome.data.contracts.length+
    ' registro(s) acumulado(s); arquivo '+(outcome.changed?'alterado':'inalterado')+
    '. Nenhum CPF integral ou resposta bruta publicado.');
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  main().catch(()=>{console.error('Coleta contratual interrompida. Dados antigos preservados.');
    process.exitCode=1});
}
