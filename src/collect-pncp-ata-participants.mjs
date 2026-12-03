/** Coleta limitada: somente evidencias institucionais de participacao em ARPs. */
import {readFile,writeFile,rename,unlink} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {scanParticipants,CANDIDATE_RULE_VERSION} from './pncp-ata-participants.mjs';
import {assertPublicSafe} from './privacy.mjs';
import {validateArpDetails} from './arp-details.mjs';
import {inScopePurchaseId} from './collection-scope.mjs';
import {parseAtaControl} from '../assets/integrated-trajectory.js';
import {pncpAttemptKey,pncpAttemptCooling,recordPncpFailure,pncpRestricted,pncpDirectFailureReason} from './pncp-recovery-control.mjs';
import {readOperationalState,saveOperationalState,effectiveDay,stateKey} from './operational-state.mjs';
const path='data/procurement/ata-participants.json';
const empty=()=>({schema_version:1,checks:[]});
export function validateParticipants(value){
 assertPublicSafe(value);
 if(value?.schema_version!==1||!Array.isArray(value.checks)||
  Object.keys(value).some(k=>!['schema_version','checks','details'].includes(k)))throw Error('Catalogo de participacao invalido');
 const ids=new Set();
 for(const c of value.checks){
  if(!/^\d{14}-1-\d{6}\/20\d{2}:ata:\d+$/.test(c.ataId)||
    !/^20\d{2}-\d{2}-\d{2}$/.test(c.checkedAt)||
    !Array.isArray(c.campusRoles)||c.campusRoles.some(x=>![1,2,3].includes(x))||
    (c.candidateRoles!==undefined&&(!Array.isArray(c.candidateRoles)||c.candidateRoles.some(x=>![1,2,3].includes(x))||new Set(c.candidateRoles).size!==c.candidateRoles.length))||
    (c.candidateRuleVersion!==undefined&&(c.candidateRuleVersion!==CANDIDATE_RULE_VERSION||!Array.isArray(c.candidateRoles)))||
    Object.keys(c).some(k=>!['ataId','checkedAt','campusRoles','candidateRoles','candidateRuleVersion'].includes(k))||
    ids.has(c.ataId))throw Error('Evidencia ARP invalida');
  ids.add(c.ataId);
 }
 return value;
}
export function validateParticipantReferences(value,atas){
 validateParticipants(value);
 const ids=new Set(atas.map(a=>a.id));
 for(const check of value.checks){
  if(!ids.has(check.ataId))throw Error('Participacao vinculada a ata ausente do catalogo PNCP');
 }
 if(value.details!==undefined)validateArpDetails(value.details,atas);
 return value;
}
export const participationKey=check=>stateKey(['arp-participation-v1',check.ataId,[...check.campusRoles].sort((a,b)=>a-b),check.candidateRoles||null,...(check.candidateRuleVersion===undefined?[]:[check.candidateRuleVersion])]);
export function mergeParticipantCheck(old,ataId,roles,today,{operational=false,candidates,candidateRuleVersion}={}){
 if(candidateRuleVersion!==undefined&&(candidateRuleVersion!==CANDIDATE_RULE_VERSION||!Array.isArray(candidates)))throw Error('Versao de candidatura invalida');
 if(old?.candidateRuleVersion!==undefined&&candidateRuleVersion!==old.candidateRuleVersion)throw Error('Reconsulta sem criterio vigente');
 const campusRoles=[...new Set(roles)].sort((a,b)=>a-b);
 const candidateRoles=candidates===undefined?old?.candidateRoles:[...new Set(candidates)].sort((a,b)=>a-b);
 // Ausência em uma reconsulta não comprova alteração da participação.
 // Um candidato pode passar a confirmado para o mesmo papel somente quando
 // o próprio normalizador fornecer a evidência de confirmação.
 if(old?.campusRoles.some(role=>!campusRoles.includes(role))||
    old?.candidateRoles?.some(role=>!candidateRoles?.includes(role)&&!campusRoles.includes(role)))
  throw Object.assign(Error('Papel ARP previamente observado ausente'),{code:'ARP_ROLE_CONFLICT'});
 if(operational&&old&&JSON.stringify([...old.campusRoles].sort((a,b)=>a-b))===JSON.stringify(campusRoles)&&JSON.stringify(old.candidateRoles)===JSON.stringify(candidateRoles)&&old.candidateRuleVersion===candidateRuleVersion)return old;
 return {ataId,checkedAt:today,campusRoles,...(candidateRoles!==undefined?{candidateRoles}:{}),...(candidateRuleVersion!==undefined?{candidateRuleVersion}:{})};
}
/** Referencia integral e ata catalogada; nao presume papel do Campus. */
export function referencedAtaIds(atas,contracts){
 const known=new Set(atas.filter(a=>inScopePurchaseId(a.procurementId)).map(a=>a.id));
 return new Set(contracts.map(c=>parseAtaControl(c.ataControl)?.id).filter(id=>known.has(id)));
}
export const participationFailureKey=ata=>pncpAttemptKey('arp-participation',ata.id);
function participantEligible(atas,checks,now,state){
 const last=new Map(checks.map(c=>[c.ataId,effectiveDay(c.checkedAt,state[participationKey(c)],now)]));
 const eligible=atas.filter(a=>inScopePurchaseId(a.procurementId)&&
  !pncpAttemptCooling(state,participationFailureKey(a),now)&&(!last.has(a.id)||
  now.getTime()-Date.parse(last.get(a.id)+'T00:00:00Z')>=30*86400000));
 return {last,eligible};
}
function diverseParticipants(eligible,last,limit,slot=0){
 // Cobrir compras distintas antes de selecionar a segunda ata da mesma compra.
 const groups=new Map();
 for(const ata of eligible){
  if(!groups.has(ata.procurementId))groups.set(ata.procurementId,[]);
  groups.get(ata.procurementId).push(ata);
 }
 for(const group of groups.values())
  group.sort((a,b)=>Number(last.has(a.id))-Number(last.has(b.id))||a.sequence-b.sequence);
 const keys=[...groups.keys()].sort((a,b)=>a.localeCompare(b));
 const start=keys.length?slot%keys.length:0;
 const order=keys.slice(start).concat(keys.slice(0,start)),result=[];
 while(result.length<limit&&order.length){
  for(let i=0;i<order.length&&result.length<limit;){
   const key=order[i],group=groups.get(key);
   result.push(group.shift());
   if(!group.length)order.splice(i,1);
   else i++;
  }
 }
 return result;
}
export function planParticipants(atas,checks,now=new Date(),limit=12,state={},options={}){
 if(!Number.isSafeInteger(limit)||limit<1||limit>50)throw Error('Limite invalido');
 const {priorityIds=new Set(),slot=0}=options;
 if(!Number.isSafeInteger(slot)||slot<0)throw Error('Rodizio invalido');
 const {last,eligible}=participantEligible(atas,checks,now,state);
 // R31: no máximo um terço do lote para atas explicitamente referenciadas
 // ainda sem consulta canônica; demais vagas conservam o rodízio ordinário.
 const priority=diverseParticipants(eligible.filter(a=>priorityIds.has(a.id)&&!last.has(a.id)),
  last,Math.floor(limit/3),slot);
 const reserved=new Set(priority.map(a=>a.id));
 // R34: pequena reserva na porcao geral para completar a evidencia legada.
 // Nao antecipa revisao, nao reduz a reserva R31 e nao altera o limite total.
 const legacy=new Set(checks.filter(c=>!Array.isArray(c.candidateRoles)).map(c=>c.ataId));
 const revisionLimit=Math.min(Math.floor(limit/6),limit-priority.length);
 const upgrade=diverseParticipants(eligible.filter(a=>priorityIds.has(a.id)&&legacy.has(a.id)&&!reserved.has(a.id)),last,revisionLimit,slot);
 for(const a of upgrade)reserved.add(a.id);
 // R37: vagas nao utilizadas da mesma reserva, sem mudar intervalo ou cota.
 const outdated=new Set(checks.filter(c=>Array.isArray(c.candidateRoles)&&c.candidateRuleVersion!==CANDIDATE_RULE_VERSION).map(c=>c.ataId));
 const revised=diverseParticipants(eligible.filter(a=>priorityIds.has(a.id)&&outdated.has(a.id)&&!reserved.has(a.id)),last,revisionLimit-upgrade.length,slot);
 for(const a of revised){reserved.add(a.id);upgrade.push(a);}
 return [...priority,...upgrade,...diverseParticipants(eligible.filter(a=>!reserved.has(a.id)),last,limit-priority.length-upgrade.length)];
}
/** Contagens da mesma coorte canônica, antes/depois; sem IDs ou papéis inferidos. */
export function summarizeReferencedParticipation({atas,contracts,beforeChecks,afterChecks=beforeChecks,plan=[],now=new Date(),state={}}){
 const refs=referencedAtaIds(atas,contracts);
 const before=new Set(beforeChecks.map(c=>c.ataId)),after=new Set(afterChecks.map(c=>c.ataId));
 const pending=new Set([...refs].filter(id=>!before.has(id)));
 const {eligible}=participantEligible(atas,beforeChecks,now,state);
 const selected=new Set(plan.map(a=>a.id));
 const eligiblePending=eligible.filter(a=>pending.has(a.id)).length;
 const selectedPending=[...pending].filter(id=>selected.has(id));
 const newlyChecked=[...pending].filter(id=>after.has(id));
 const report={referenced:refs.size,checkedBefore:refs.size-pending.size,pendingBefore:pending.size,
  eligiblePending,blockedByCooldown:pending.size-eligiblePending,selectedPending:selectedPending.length,
  newlyChecked:newlyChecked.length,newlyCheckedSelected:selectedPending.filter(id=>after.has(id)).length,
  checkedAfter:[...refs].filter(id=>after.has(id)).length,pendingAfter:[...refs].filter(id=>!after.has(id)).length};
 if(report.checkedAfter!==report.checkedBefore+report.newlyChecked||
  report.pendingBefore!==report.pendingAfter+report.newlyChecked||
  report.selectedPending>report.eligiblePending)
  throw Error('Conservacao da coorte de participacao divergente');
 return report;
}
/** R34: coorte legada fixa; completar o campo nao implica papel positivo. */
export function summarizeLegacyParticipation({atas,contracts,beforeChecks,afterChecks=beforeChecks,plan=[],now=new Date(),state={}}){
 const refs=referencedAtaIds(atas,contracts);
 const legacy=beforeChecks.filter(c=>refs.has(c.ataId)&&!Array.isArray(c.candidateRoles));
 const {last,eligible}=participantEligible(atas,beforeChecks,now,state);
 const eligibleIds=new Set(eligible.map(a=>a.id)),selected=new Set(plan.map(a=>a.id));
 const after=new Map(afterChecks.map(c=>[c.ataId,c]));
 const due=c=>now.getTime()-Date.parse(last.get(c.ataId)+'T00:00:00Z')>=30*86400000;
 const completed=legacy.filter(c=>Array.isArray(after.get(c.ataId)?.candidateRoles));
 const selectedLegacy=legacy.filter(c=>selected.has(c.ataId));
 const dueDates=legacy.map(c=>new Date(Date.parse(c.checkedAt+'T00:00:00Z')+30*86400000).toISOString().slice(0,10)).sort();
 const report={legacyBefore:legacy.length,canonicalEarliestDue:dueDates[0]??null,
  waitingInterval:legacy.filter(c=>!due(c)).length,
  blockedByCooldown:legacy.filter(c=>due(c)&&!eligibleIds.has(c.ataId)).length,
  eligible:legacy.filter(c=>eligibleIds.has(c.ataId)).length,selected:selectedLegacy.length,
  upgraded:completed.length,upgradedSelected:completed.filter(c=>selected.has(c.ataId)).length,
  upgradedCandidate:completed.filter(c=>after.get(c.ataId).candidateRoles.length>0).length,
  upgradedConfirmed:completed.filter(c=>after.get(c.ataId).campusRoles.length>0).length,
  legacyAfter:legacy.length-completed.length};
 if(report.waitingInterval+report.blockedByCooldown+report.eligible!==report.legacyBefore||
    report.selected>report.eligible||report.upgradedSelected>report.selected||
    report.legacyAfter+report.upgraded!==report.legacyBefore)throw Error('Conservacao da coorte legada ARP divergente');
 return report;
}

/** R37: coorte de consultas anteriores a regra atual; nao altera elegibilidade. */
export function summarizeCandidateRuleCoverage({atas,contracts,beforeChecks,afterChecks=beforeChecks,plan=[],now=new Date(),state={}}){
 const refs=referencedAtaIds(atas,contracts);
 const old=beforeChecks.filter(c=>refs.has(c.ataId)&&c.candidateRuleVersion!==CANDIDATE_RULE_VERSION);
 const oldIds=new Set(old.map(c=>c.ataId)),selected=new Set(plan.map(a=>a.id));
 const {eligible}=participantEligible(atas,beforeChecks,now,state);
 const due=new Set(eligible.map(a=>a.id)),after=new Map(afterChecks.map(c=>[c.ataId,c]));
 const migrated=old.filter(c=>after.get(c.ataId)?.candidateRuleVersion===CANDIDATE_RULE_VERSION);
 const beforeCurrent=beforeChecks.filter(c=>refs.has(c.ataId)&&c.candidateRuleVersion===CANDIDATE_RULE_VERSION).length;
 const afterCurrent=afterChecks.filter(c=>refs.has(c.ataId)&&c.candidateRuleVersion===CANDIDATE_RULE_VERSION).length;
 const newCurrent=afterChecks.filter(c=>refs.has(c.ataId)&&!oldIds.has(c.ataId)&&!beforeChecks.some(b=>b.ataId===c.ataId)&&c.candidateRuleVersion===CANDIDATE_RULE_VERSION).length;
 const report={ruleVersion:CANDIDATE_RULE_VERSION,referenced:refs.size,previousRuleBefore:old.length,
  eligiblePrevious:old.filter(c=>due.has(c.ataId)).length,selectedPrevious:old.filter(c=>selected.has(c.ataId)).length,
  migratedPrevious:migrated.length,migratedSelected:migrated.filter(c=>selected.has(c.ataId)).length,
  previousRuleAfter:old.length-migrated.length,currentBefore:beforeCurrent,currentAfter:afterCurrent,newCurrent};
 if(report.selectedPrevious>report.eligiblePrevious||report.migratedSelected>report.selectedPrevious||
  report.currentAfter!==report.currentBefore+report.migratedPrevious+report.newCurrent)
  throw Error('Conservacao da coorte de criterio ARP divergente');
 return report;
}

async function main(){
 const atas=JSON.parse(await readFile('data/procurement/atas.json','utf8')).atas;
 let data;try{data=validateParticipants(JSON.parse(await readFile(path,'utf8')))}
 catch(e){if(e.code==='ENOENT')data=empty();else throw e}
 validateParticipantReferences(data,atas);
 const limit=Number(process.env.PNCP_PARTICIPANTS_LIMIT||12);
 const statePath=process.env.PNCP_PARTICIPANT_STATE_PATH;
 const state=await readOperationalState(statePath);
 const contracts=JSON.parse(await readFile('data/procurement/contracts.json','utf8')).contracts;
 const planNow=new Date(),beforeChecks=data.checks.slice(),beforeState={...state};
 const priorityIds=referencedAtaIds(atas,contracts);
 const slot=Math.floor(planNow.getTime()/86400000);
 const plan=planParticipants(atas,beforeChecks,planNow,limit,state,{priorityIds,slot});
 const byId=new Map(data.checks.map(c=>[c.ataId,c]));let material=0;
 console.log('Compras distintas no lote: '+new Set(plan.map(a=>a.procurementId)).size);
 console.log('Participacao ARP: '+JSON.stringify({atas:atas.length,checked:data.checks.length,planned:plan.length}));
 console.log('R31: plano de participacao em atas referenciadas (somente contagens): '+JSON.stringify(summarizeReferencedParticipation({atas,contracts,beforeChecks,plan,now:planNow,state:beforeState})));
 console.log('R34: plano de revisao da candidatura legada (somente contagens): '+JSON.stringify(summarizeLegacyParticipation({atas,contracts,beforeChecks,plan,now:planNow,state:beforeState})));
 console.log('R37: plano de criterio candidato (somente contagens): '+JSON.stringify(summarizeCandidateRuleCoverage({atas,contracts,beforeChecks,plan,now:planNow,state:beforeState})));
 if(process.argv.includes('--dry-run'))return;
 let success=0,failed=0,confirmed=0,candidate=0,attempted=0,stopReason=null;
 const shapeTotals={},failureReasons={};
 const now=new Date().toISOString().slice(0,10);
 for(const ata of plan){
  attempted++;
  try{
   const result=await scanParticipants(ata);
   const old=byId.get(ata.id),next=mergeParticipantCheck(old,ata.id,result.campusRoles,now,{operational:Boolean(statePath),candidates:result.candidateRoles,candidateRuleVersion:result.candidateRuleVersion});
   if(next!==old){
    data.checks=data.checks.filter(c=>c.ataId!==ata.id);data.checks.push(next);byId.set(ata.id,next);material++;
   }
   state[participationKey(next)]=now;
   delete state[participationFailureKey(ata)];
   success++;if(result.campusRoles.length)confirmed++;
   if(result.candidateRoles.length)candidate++;
   for(const [key,value] of Object.entries(result.shape))shapeTotals[key]=(shapeTotals[key]||0)+value;
  }catch(e){
   failed++;
   const reason=e.code==='ARP_ROLE_CONFLICT'?'previous_evidence_conflict':pncpDirectFailureReason(e);
   failureReasons[reason]=(failureReasons[reason]||0)+1;
   recordPncpFailure(state,participationFailureKey(ata),e,new Date());
   if(pncpRestricted(e)){stopReason='http_'+e.status;break;}
  }
 }
 if(material){
  data.checks.sort((a,b)=>a.ataId.localeCompare(b.ataId));
  validateParticipants(data);
  try{await writeFile(path+'.tmp',JSON.stringify(data)+'\n');await rename(path+'.tmp',path)}
  catch(e){await unlink(path+'.tmp').catch(()=>{});throw e}
 }
 await saveOperationalState(statePath,state);
 console.log('Formato PNCP (contagens agregadas, sem registros): '+JSON.stringify(shapeTotals));
 console.log('Participacao ARP: '+JSON.stringify({success,failed,confirmed,candidate,canonicalChanges:material,checked:data.checks.length}));
 console.log('R31: execucao de participacao (somente contagens): '+JSON.stringify({planned:plan.length,attempted,failed,deferred:plan.length-attempted,stopReason,failureReasons}));
 console.log('R31: resultado de participacao em atas referenciadas (somente contagens): '+JSON.stringify(summarizeReferencedParticipation({atas,contracts,beforeChecks,afterChecks:data.checks,plan,now:planNow,state:beforeState})));
 console.log('R34: resultado de revisao da candidatura legada (somente contagens): '+JSON.stringify(summarizeLegacyParticipation({atas,contracts,beforeChecks,afterChecks:data.checks,plan,now:planNow,state:beforeState})));
 console.log('R37: resultado de criterio candidato (somente contagens): '+JSON.stringify(summarizeCandidateRuleCoverage({atas,contracts,beforeChecks,afterChecks:data.checks,plan,now:planNow,state:beforeState})));
}
if(process.argv[1]===fileURLToPath(import.meta.url))
 main().catch(()=>{console.error('Coleta de participacao ARP interrompida; verificar dados e etapa.');process.exitCode=1});
