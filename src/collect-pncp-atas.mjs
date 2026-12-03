/** Coleta limitada de ARPs por compras SRP ja catalogadas, sem consultas por NE. */
import {readFile} from 'node:fs/promises';
import {readOperationalState,saveOperationalState,PURCHASE_KEY} from './operational-state.mjs';
import {fileURLToPath} from 'node:url';
import {scanAtas,ataUrl} from './pncp-atas.mjs';
import {inScopePurchaseId} from './collection-scope.mjs';
import {pncpRestricted,pncpDirectFailureReason} from './pncp-recovery-control.mjs';
import {readAtas,writeAtas} from './pncp-atas-store.mjs';
import {readProcurement} from './procurement-store.mjs';
import {parseAtaControl} from '../assets/integrated-trajectory.js';
export function effectiveAtaChecks(checks,state,now=new Date()){
 const today=now.toISOString().slice(0,10);
 return checks.map(c=>{
  const stamp=state[c.procurementId];
  return typeof stamp==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(stamp)&&stamp<=today&&stamp>c.checkedAt
   ?{...c,checkedAt:stamp}:c;
 });
}
export function summarizeAtaCollection({notices,checks,atas},now=new Date()){
 const srp=notices.filter(n=>n.srp===true);
 const checked=new Map(checks.map(c=>[c.procurementId,c]));
 const byPurchase=new Set(atas.map(a=>a.procurementId));
 return {srp:srp.length,checked:srp.filter(n=>checked.has(n.pncpId)).length,
  unqueried:srp.filter(n=>!checked.has(n.pncpId)).length,
  checkedWithoutAtas:srp.filter(n=>checked.has(n.pncpId)&&!byPurchase.has(n.pncpId)).length,
  atas:atas.length,eligible:planAtas(srp,checks,now,50).length};
}
/** R30: mesmo recorte e órgão do diagnóstico de lacunas e da rota de coleta. */
function eligibleNotice(notice){
 if(notice?.srp!==true||!inScopePurchaseId(notice.pncpId))return false;
 try{ataUrl(notice.pncpId);return true;}catch{return false;}
}
export function planAtas(notices,checks,now=new Date(),limit=12,offset=0){
 if(!Number.isSafeInteger(limit)||limit<1||limit>50)throw Error('Limite invalido');
 if(!Number.isSafeInteger(offset)||offset<0)throw Error('Deslocamento invalido');
 const last=new Map(checks.map(c=>[c.procurementId,c.checkedAt]));
 const eligible=notices.filter(n=>eligibleNotice(n)&&
  (!last.has(n.pncpId)||now.getTime()-Date.parse(last.get(n.pncpId)+'T00:00:00Z')>=30*86400000));
 // Primeiro consultas nunca realizadas; depois revalidacao mensal.
 eligible.sort((a,b)=>Number(last.has(a.pncpId))-Number(last.has(b.pncpId))||
  String(b.published||'').localeCompare(String(a.published||''))||
  String(a.pncpId).localeCompare(String(b.pncpId)));
 // Rotacao deterministica: falhas persistentes nao bloqueiam o restante do acervo.
 if(!eligible.length)return [];
 const start=offset%eligible.length;
 return Array.from({length:Math.min(limit,eligible.length)},(_,i)=>eligible[(start+i)%eligible.length]);
}
/** Prioriza compras que possuem controle de ata ausente, sem extrapolar
 * o catalogo institucional nem a cota; nao presume adesao. */
export function prioritizeMissingAtas(plan,notices,atas,contracts,limit,offset=0){
 const known=new Set(atas.map(a=>a.id)),missing=new Map();
 for(const c of contracts){const a=parseAtaControl(c.ataControl);if(a&&!known.has(a.id)){
  if(!missing.has(a.procurementId))missing.set(a.procurementId,new Set());missing.get(a.procurementId).add(a.id);
 }}
 const candidates=notices.filter(n=>eligibleNotice(n)&&missing.has(n.pncpId)).sort((a,b)=>a.pncpId.localeCompare(b.pncpId));
 const start=candidates.length?offset%candidates.length:0;
 const selected=candidates.slice(start).concat(candidates.slice(0,start)).slice(0,Math.max(1,Math.floor(limit/2)));
 const used=new Set(selected.map(n=>n.pncpId));
 return {plan:[...selected,...plan.filter(n=>eligibleNotice(n)&&!used.has(n.pncpId))].slice(0,limit),missing};
}
/** R30: conserva os sucessos anteriores, não repete a consulta após
 * restrição global e não promove uma resposta contraditória a evidência.
 * results contém somente registros normalizados, nunca vai para os logs.
 */
export async function runAtaCollection(plan,{previousAtas,missing,scan=scanAtas}){
 const results=[],errors={},failureReasons={};
 let attempted=0,failed=0,stopReason=null;
 for(const notice of plan){
  if(!eligibleNotice(notice))throw Error('Compra fora da fila de atas autorizada');
  attempted++;
  let rejected=null;
  try{
   const atas=await scan(notice);
   const ids=new Set(atas.map(a=>a.id));
   if(previousAtas.some(a=>a.procurementId===notice.pncpId&&!ids.has(a.id)))
    {rejected='previous_ata_omitted';throw Error('Listagem divergente');}
   if(missing.has(notice.pncpId)&&![...missing.get(notice.pncpId)].some(id=>ids.has(id)))
    {rejected='referenced_ata_not_returned';throw Error('Ata referenciada nao retornada');}
   results.push({procurementId:notice.pncpId,atas});
  }catch(error){
   failed++;
   const category=error?.status===404?'not_found':error?.status===403?'forbidden':
    error?.status===429?'rate_limited':error?.status>=500?'server_error':
    error?.status?'http_other':/lista completa|paginada|incompleta|sequencial valido|duplicada/.test(error?.message||'')?'unexpected_shape':'other';
   errors[category]=(errors[category]||0)+1;
   const reason=rejected||(category==='unexpected_shape'?'unexpected_shape':pncpDirectFailureReason(error));
   failureReasons[reason]=(failureReasons[reason]||0)+1;
   if(pncpRestricted(error)){stopReason='http_'+error.status;break;}
  }
 }
 if(attempted!==results.length+failed||
    failed!==Object.values(failureReasons).reduce((n,x)=>n+x,0))
  throw Error('Contagem de execucao de atas divergente');
 return {results,attempted,failed,deferred:plan.length-attempted,errors,failureReasons,stopReason};
}
/** Compara exatamente a coorte selecionada de atas ausentes com o acervo
 * relido da gravação. Uma consulta que encontra uma ata pode deixar outra
 * pendente; nem checkpoint, nem HTTP 200 equivalem a recuperação integral.
 */
export function summarizeAtaRecoveryProgress(plan,missing,attempted,persistedAtas){
 if(!Number.isSafeInteger(attempted)||attempted<0||attempted>plan.length||
    new Set(plan.map(n=>n.pncpId)).size!==plan.length)throw Error('Coorte de atas invalida');
 const known=new Set(persistedAtas.map(a=>a.id));
 const out={targetedPurchases:0,targetedReferences:0,attemptedTargetedPurchases:0,attemptedReferences:0,
  recoveredReferences:0,unresolvedAttemptedReferences:0,deferredTargetedPurchases:0,deferredReferences:0,
  fullyRecoveredPurchases:0,partiallyRecoveredPurchases:0,unresolvedPurchases:0};
 for(const [i,n] of plan.entries()){
  const targets=missing.get(n.pncpId);
  if(!targets?.size)continue;
  out.targetedPurchases++;out.targetedReferences+=targets.size;
  if(i>=attempted){out.deferredTargetedPurchases++;out.deferredReferences+=targets.size;continue;}
  out.attemptedTargetedPurchases++;out.attemptedReferences+=targets.size;
  const found=[...targets].filter(id=>known.has(id)).length;
  out.recoveredReferences+=found;out.unresolvedAttemptedReferences+=targets.size-found;
  out[found===targets.size?'fullyRecoveredPurchases':found?'partiallyRecoveredPurchases':'unresolvedPurchases']++;
 }
 if(out.targetedPurchases!==out.attemptedTargetedPurchases+out.deferredTargetedPurchases||
    out.targetedReferences!==out.attemptedReferences+out.deferredReferences||
    out.attemptedReferences!==out.recoveredReferences+out.unresolvedAttemptedReferences||
    out.attemptedTargetedPurchases!==out.fullyRecoveredPurchases+out.partiallyRecoveredPurchases+out.unresolvedPurchases)
  throw Error('Conservacao da coorte de atas divergente');
 return out;
}
async function main(){
 const root=process.cwd();
 const catalog=JSON.parse(await readFile('data/procurement/notices.json','utf8'));
 const previous=await readAtas(root);
 const limit=Number(process.env.PNCP_ATA_LIMIT||12);
 const day=Math.floor(Date.now()/86400000);
 const statePath=process.env.ATA_STATE_PATH;
 let state=await readOperationalState(statePath,{keyPattern:PURCHASE_KEY});
 const checks=effectiveAtaChecks(previous.checks,state);
 const contracts=(await readProcurement(root))?.contracts||[];
 const due=planAtas(catalog.notices,checks,new Date(),limit,day*limit);
 const {plan,missing}=prioritizeMissingAtas(due,catalog.notices,previous.atas,contracts,limit,day);
 console.log('Compras com ata específica ausente: '+missing.size);
 const before=summarizeAtaCollection({notices:catalog.notices,checks,atas:previous.atas});
 console.log('Cobertura ARP: '+JSON.stringify(before));
 console.log('Atas PNCP: '+plan.length+' compras SRP elegiveis; '+previous.atas.length+' atas catalogadas.');
 if(process.argv.includes('--dry-run'))return;
 const execution=await runAtaCollection(plan,{previousAtas:previous.atas,missing});
 const {results,failed,errors,failureReasons,attempted,deferred,stopReason}=execution;
 const outcome=await writeAtas(root,results);
 if(statePath){
  const next=Object.fromEntries(effectiveAtaChecks(outcome.data.checks,state).map(c=>[c.procurementId,c.checkedAt]));
  for(const r of results)next[r.procurementId]=new Date().toISOString().slice(0,10);
  await saveOperationalState(statePath,next,{keyPattern:PURCHASE_KEY});
  state=next;
 }
 console.log('Falhas por categoria: '+JSON.stringify(errors));
 console.log('R30: execucao de atas (somente contagens): '+JSON.stringify({planned:plan.length,attempted,failed,deferred,stopReason,failureReasons}));
 console.log('R30: resultado das atas especificamente referenciadas (somente contagens): '+JSON.stringify(summarizeAtaRecoveryProgress(plan,missing,attempted,outcome.data.atas)));
 console.log('Cobertura apos coleta: '+JSON.stringify(summarizeAtaCollection({notices:catalog.notices,checks:effectiveAtaChecks(outcome.data.checks,state),atas:outcome.data.atas})));
 console.log('Consultas concluidas: '+results.length+'; falhas: '+failed+
  '; atas: '+outcome.data.atas.length+'; alterado: '+outcome.changed);
}
if(process.argv[1]===fileURLToPath(import.meta.url))
 main().catch(()=>{console.error('Coleta de atas interrompida; verificar etapa e dados validados.');process.exitCode=1});
