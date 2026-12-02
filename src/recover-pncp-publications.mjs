import {inScopeMonth,brazilMonth} from './collection-scope.mjs';
/**
 * Recupera somente um mes de PUBLICACAO por execucao, para IDs PNCP
 * revelados por consulta de atualizacao. Nenhuma inferencia de UG financeira.
 * Pendencias so saem com identidade confirmada em listagem mensal integral
 * do orgao publicador. Um unico orgao nunca comprova o mes inteiro.
 */
import {readFile,writeFile,rename,unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {scanPncp,scanPncpScope,describeCatalogFailure,CAMPUS_CNPJ,REITORIA_CNPJ} from './procurement.mjs';
import {listingConflict} from './catalog-listing-integrity.mjs';
import {mergeProcurement,readProcurement,validateProcurement} from './procurement-store.mjs';
const MONTH=/^20\d{2}-(0[1-9]|1[0-2])$/;
const MAX_PAGES=40;

export function planPncpRecovery(catalog,{now=new Date()}={}){
 validateProcurement(catalog);
 if(!(now instanceof Date)||!Number.isFinite(now.getTime()))
   throw Error('Relogio invalido');
 const queue=(catalog.pncpDelta?.pendingPublications??[]).filter(x=>inScopeMonth(x.publishedMonth));
 if(!queue.length)return null;
 // Rodizio por dia civil de Brasilia entre meses distintos elegiveis.
 // Uma falha nao prende toda a fila; nenhum checkpoint novo e necessario.
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/Sao_Paulo',
   year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
 const values=Object.fromEntries(parts.map(x=>[x.type,x.value]));
 const currentMonth=values.year+'-'+values.month;
 const months=[...new Set(queue.map(x=>x.publishedMonth))].filter(m=>m<=currentMonth).sort();
 if(!months.length)return {status:'future_month'};
 const day=values.year+'-'+values.month+'-'+values.day;
 const slot=Math.floor(Date.parse(day+'T00:00:00Z')/86400000);
 const month=months[slot%months.length];
 if(!MONTH.test(month))throw Error('Mes pendente invalido');
 const selected=queue.filter(x=>x.publishedMonth===month);
 const orgs=new Set(selected.map(x=>x.id.slice(5,19)));
 const scope=orgs.size===1?(orgs.has(CAMPUS_CNPJ)?'campus':'reitoria'):'all';
 return {status:'ready',month,pendingInMonth:selected.length,scope};
}
function safeCode(error){
 if(Number.isInteger(error?.status)&&error.status>=400&&error.status<=599)
   return 'http_'+error.status;
 const {failureReason}=describeCatalogFailure(error);
 return failureReason==='unexpected_error'?'network_or_schema_failure':failureReason;
}
function atomicPath(root){return join(root,'data','procurement','contracts.json');}
export async function scanRecoveryMonth(month,{maxPages,scope,fetcher}){
 if(!['all','campus','reitoria'].includes(scope))throw Error('Escopo PNCP invalido');
 const options={maxPages,...(fetcher?{fetcher}:{})};
 if(scope==='all')return scanPncp(month,options);
 const org=scope==='campus'?CAMPUS_CNPJ:REITORIA_CNPJ;
 return scanPncpScope(month,org,{...options,requireOrgMatch:true});
}
/**
 * Se todas as pendencias do mes forem do mesmo orgao, consulta somente
 * esse CNPJ. Exige lote integral do escopo, sem omissoes ou rejeicoes,
 * e reaproveita a mesclagem R18, que jamais fecha o mes inteiro.
 * Quando ambos os orgaos possuem pendencias, preserva o scan integral.
 */
export async function recoverPncpPending({
 root=process.cwd(),now=new Date(),dryRun=false,maxPages=25,
 scanFn=scanRecoveryMonth
}={}){
 if(!Number.isSafeInteger(maxPages)||maxPages<1||maxPages>MAX_PAGES)
   throw Error('Limite mensal PNCP invalido');
 const existing=await readProcurement(root);
 if(!existing)throw Error('Catalogo contratual inexistente');
 const plan=planPncpRecovery(existing,{now});
 if(!plan)return {status:'no_pending',changed:false};
 if(plan.status!=='ready')return {...plan,changed:false};
 if(dryRun)return {...plan,status:'dry_run',changed:false};
 let batch;
 try{batch=await scanFn(plan.month,{maxPages,scope:plan.scope});}
 catch(error){
   const diagnostic=describeCatalogFailure(error);
   return {status:'unavailable',reason:safeCode(error),month:plan.month,
     ...(diagnostic.failureReason==='unexpected_error'?{}:diagnostic),
     changed:false,pendingInMonth:plan.pendingInMonth};
 }
 if(!batch||!Array.isArray(batch.records)||
    !Number.isSafeInteger(batch.skipped)||batch.skipped!==0||
    batch.records.some(x=>x?.source!=='pncp'||x.publishedMonth!==plan.month))
   return {status:'invalid_month_scan',changed:false,month:plan.month,
     pendingInMonth:plan.pendingInMonth};
 const org=plan.scope==='all'?null:plan.scope==='campus'?CAMPUS_CNPJ:REITORIA_CNPJ;
 if(org){
   const conflict=listingConflict(existing.contracts,batch.records,r=>
     r.source==='pncp'&&r.publishedMonth===plan.month&&r.orgCnpj===org);
   if(conflict)return {status:'invalid_reconciliation',changed:false,month:plan.month,
     pendingInMonth:plan.pendingInMonth,reason:conflict.reason};
 }
 const pendingIds=new Set(existing.pncpDelta.pendingPublications
   .filter(x=>x.publishedMonth===plan.month).map(x=>x.id));
 const present=new Set(batch.records.map(x=>x.id));
 const missing=[...pendingIds].filter(id=>!present.has(id)).length;
 if(missing)return {status:'unresolved_publications',changed:false,month:plan.month,
   pendingInMonth:plan.pendingInMonth,missingCount:missing};
 let merged;
 try{
   merged=mergeProcurement(existing,[{
     source:'pncp',month:plan.month,status:org?'partial':'complete',
     records:batch.records,skipped:0,...(org?{scopeEvidence:[org]}:
       plan.month<brazilMonth(now)?{closedMonth:true}:{})
   }],now);
 }catch{
   return {status:'invalid_reconciliation',changed:false,month:plan.month,
     pendingInMonth:plan.pendingInMonth};
 }
 // A recuperação mensal por checkpoint não pode limpar a fila quando uma
 // identidade canônica previamente conhecida desapareceu da mesma listagem.
 if(merged.rejected?.length)return {status:'invalid_reconciliation',changed:false,month:plan.month,
   pendingInMonth:plan.pendingInMonth,reason:merged.rejected[0].reason};
 const next=structuredClone(merged.data);
 const confirmed=new Set(next.contracts.filter(r=>r.source==='pncp'&&
   r.publishedMonth===plan.month&&(!org||r.orgCnpj===org)).map(r=>r.id));
 if([...pendingIds].some(id=>!confirmed.has(id)))return {status:'invalid_reconciliation',
   changed:false,month:plan.month,pendingInMonth:plan.pendingInMonth,reason:'pending_identity_not_confirmed'};
 const remaining=next.pncpDelta.pendingPublications.filter(x=>
   x.publishedMonth!==plan.month);
 if(remaining.length)next.pncpDelta.pendingPublications=remaining;
 else delete next.pncpDelta.pendingPublications;
 next.updated_at=now.toISOString();
 validateProcurement(next);
 const file=atomicPath(root),tmp=file+'.tmp';
 try{
   await writeFile(tmp,JSON.stringify(next)+'\n','utf8');
   await rename(tmp,file);
 }catch(error){
   await unlink(tmp).catch(()=>{});
   throw error;
 }
 return {status:'recovered',changed:true,month:plan.month,scope:plan.scope,
   recoveredIds:pendingIds.size,remainingPending:remaining.length};
}
async function main(){
 const isDry=process.argv.includes('--dry-run');
 const max=Number(process.env.PNCP_RECOVERY_MAX_PAGES||25);
 try{
   const result=await recoverPncpPending({
     root:resolve(process.cwd()),dryRun:isDry,maxPages:max
   });
   console.log('Recuperacao publicacoes PNCP: '+JSON.stringify(result)+
     '. Nao representa saldo, pagamento ou RAP.');
 }catch{
   console.error('Recuperacao PNCP nao realizada; checkpoint original preservado.');
   process.exitCode=1;
 }
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1]))
 main();
