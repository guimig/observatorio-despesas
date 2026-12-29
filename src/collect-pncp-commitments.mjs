/** Recuperação incremental das NEs oficiais vinculadas a contratos PNCP. */
import {stateKey,effectiveDay,readOperationalState,saveOperationalState} from './operational-state.mjs';
import {fileURLToPath} from 'node:url';
import {readProcurement,writeCommitmentResult} from './procurement-store.mjs';
import {fetchLinkedCommitments} from './pncp-commitments.mjs';
import {assessContractAttribution} from '../assets/procurement-links.js';
import {validatePublishedData} from './store.mjs';
import {indexLocalCommitments,emptyShortAudit,addShortAudit} from './pncp-short-identity.mjs';
import {buildIntegratedIndex} from '../assets/integrated-trajectory.js';
import {readCguContractEvidence} from './cgu-contract-evidence.mjs';
import {buildContractRelationRecovery} from './contract-relation-recovery.mjs';

function integer(value,fallback,max){
  const n=Number(value??fallback);
  if(!Number.isSafeInteger(n)||n<1||n>max)throw Error('Lote de NE inválido');
  return n;
}
export function planCommitmentChecks(catalog,{
  count=8,now=new Date(),recheck=false,state={},refreshDetails=false,refreshContext=false,documents=[],relationPriority=new Map(),itemPriority=new Map(),itemHintPriority=new Map(),syntacticQueryTargets=new Set(),report=()=>{}
}={}){
  const limit=integer(count,8,25);
  const due=(contract)=>{
    if(recheck)return true;
    if(!contract.commitmentStatus)return true;
    if(refreshDetails&&contract.commitmentStatus==='complete'&&!contract.commitmentAudit){
      const retry=state[stateKey(contract)];
      return !retry||now.getTime()-Date.parse(retry+'T00:00:00Z')>=7*86400000;
    }
    if(refreshContext&&contract.commitmentStatus==='complete'&&contract.commitmentContext===undefined){
      const retry=state[stateKey(contract)];
      return !retry||now.getTime()-Date.parse(retry+'T00:00:00Z')>=7*86400000;
    }
    // Resultados positivos tambem precisam de revisao periodica.
    const last=effectiveDay(contract.commitmentAt,state[stateKey(contract)],now);
    if(!last)return true;
    const time=new Date(last+'T00:00:00Z').valueOf();
    const interval=contract.commitmentStatus==='complete'&&!(refreshContext&&contract.commitmentAudit?.formats?.shortOnly>0&&!contract.commitmentContext?.length)?30:7;
    return !Number.isFinite(time) || now.getTime()-time>=interval*86400000;
  };
  // Priorizar documentos reais da UG por indice de processo/credor e NE
  // curta; isso decide apenas a ordem de consulta, nao a atribuicao.
  const local=new Map(),byShort=indexLocalCommitments(documents);
  for(const list of byShort.values())for(const doc of list){
    if(doc.process&&doc.partyRef){const key=doc.process+'|'+doc.partyRef;
      if(!local.has(key))local.set(key,new Set());local.get(key).add(doc.id);}
  }
  const localRank=c=>{
    const candidates=local.get(c.process+'|'+c.supplierCnpj);
    if(candidates?.size&&/^20\d{2}NE\d{6}$/.test(c.number||'')&&
       (byShort.get(c.number)||[]).some(d=>candidates.has(d.id)))return 0;
    if(candidates?.size)return 1;
    const level=assessContractAttribution(c).level;
    return level==='confirmed'?2:level==='ne_indication'?3:level==='process_indication'?4:5;
  };
  const eligible=(catalog?.contracts||[])
    .filter(c=>c.source==='pncp'&&due(c))
    .sort((a,b)=>{
      const score=localRank;
      // Consultas ainda não realizadas precedem revalidações de vazios.
      const retryRank=c=>refreshDetails&&!c.commitmentAudit&&c.commitmentStatus==='complete'?0:
        c.commitmentStatus==='complete'?2:
        c.commitmentStatus==='unavailable'?1:0;
      return score(a)-score(b)||retryRank(a)-retryRank(b)||
        b.publishedMonth.localeCompare(a.publishedMonth)||
        a.id.localeCompare(b.id);
    })
    ;
  const isPending=c=>c.commitmentStatus!=='complete'||(refreshDetails&&!c.commitmentAudit)||(refreshContext&&c.commitmentContext===undefined);
  const pending=eligible.filter(isPending);
  const review=eligible.filter(c=>!isPending(c));
  const slot=Math.floor(now.getTime()/86400000);
  const rotate=list=>list.length?list.slice(slot%list.length).concat(list.slice(0,slot%list.length)):[];
  const quota=review.length&&limit>1?Math.max(1,Math.floor(limit/3)):0;
  // Uma parte das consultas novas percorre o universo institucional;
  // publicacao centralizada ou processo diverso nao exclui Araquari.
  const free=limit-quota,explore=free>=4?Math.max(1,Math.floor(free/4)):0;
  // Pequena reserva dentro da parte dirigida, sem reduzir exploração/revisão.
  // Preferir assinatura CGU compatível; contexto local continua só uma pista.
  const ranked=rows=>rows.filter(c=>relationPriority.has(c.id)).sort((a,b)=>relationPriority.get(b.id)-relationPriority.get(a.id)||
    (itemPriority.get(b.id)||0)-(itemPriority.get(a.id)||0));
  const itemRanked=rows=>rotate(rows.filter(c=>itemPriority.has(c.id))).sort((a,b)=>itemPriority.get(b.id)-itemPriority.get(a.id));
  const directedLimit=Math.min(2,Math.floor((free-explore)/3));
  const directed=ranked(pending).slice(0,directedLimit);
  // Uma vaga já existente: preservar pelo menos um alvo formal e todos
  // os alvos de assinatura CGU antes de deslocar uma consulta.
  const itemTarget=itemRanked(pending).find(c=>!directed.includes(c));
  if(itemTarget&&directedLimit>0&&!directed.some(c=>itemPriority.has(c.id))){
   if(directed.length<directedLimit)directed.push(itemTarget);
   else if(directedLimit>1&&relationPriority.get(directed.at(-1).id)!==2)directed[directed.length-1]=itemTarget;
  }
  // A06: quando assinaturas CGU ocupam todas as vagas dirigidas, reservar
  // uma vaga ordinaria JA existente ao melhor alvo de itens nunca consultado.
  // Sem retirar assinatura, revisao ou exploracao, nem promover vinculo.
  const freshItemReserve=directed.some(c=>itemPriority.has(c.id))||free-explore<=directed.length?[]:
   itemRanked(pending.filter(c=>!c.commitmentStatus&&!directed.includes(c))).slice(0,1);
  // Pista parcial nunca desloca alvo de contexto completo.
  const freshHintReserve=directed.some(c=>itemPriority.has(c.id))||freshItemReserve.length||free-explore<=directed.length?[]:
   rotate(pending.filter(c=>!c.commitmentStatus&&!directed.includes(c)&&itemHintPriority.has(c.id)))
    .sort((a,b)=>itemHintPriority.get(b.id)-itemHintPriority.get(a.id)).slice(0,1);
  const reserved=[...directed,...freshItemReserve,...freshHintReserve];
  // A06.10: uma vaga ordinaria para consultar ID oficial preexistente.
  // Prioriza nunca consultado, respeita cooldown, nao desloca outras reservas.
  const syntacticReserve=free-explore>reserved.length?pending.filter(c=>syntacticQueryTargets.has(c.id)&&!reserved.includes(c)&&!c.commitmentStatus).slice(0,1):[];
  if(!syntacticReserve.length&&free-explore>reserved.length)
   syntacticReserve.push(...rotate(pending.filter(c=>syntacticQueryTargets.has(c.id)&&!reserved.includes(c)&&['unavailable','partial'].includes(c.commitmentStatus))).slice(0,1));
  reserved.push(...syntacticReserve);
  const selected=[...reserved,...pending.filter(c=>!reserved.includes(c))].slice(0,free-explore);
  const selectedIds=new Set(selected.map(c=>c.id));
  selected.push(...rotate(pending.filter(c=>!selectedIds.has(c.id))).slice(0,free-selected.length));
  const reviewLimit=Math.min(1,Math.floor(quota/2));
  const reviewDirected=ranked(rotate(review)).filter(c=>relationPriority.get(c.id)===2).slice(0,reviewLimit);
  if(reviewDirected.length<reviewLimit)reviewDirected.push(...itemRanked(review).slice(0,reviewLimit-reviewDirected.length));
  selected.push(...[...reviewDirected,...rotate(review).filter(c=>!reviewDirected.includes(c))].slice(0,limit-selected.length));
  selected.push(...pending.filter(c=>!selected.some(s=>s.id===c.id)).slice(0,limit-selected.length));
  report({eligible:eligible.length,pending:pending.length,review:review.length,relationEligible:eligible.filter(c=>relationPriority.has(c.id)).length,
    relationSelected:selected.filter(c=>relationPriority.has(c.id)).length,directed:directed.length,reviewDirected:reviewDirected.length,
    itemEligible:eligible.filter(c=>itemPriority.has(c.id)).length,itemSelected:selected.filter(c=>itemPriority.has(c.id)).length,
    itemDirected:directed.filter(c=>itemPriority.has(c.id)).length,itemReviewDirected:reviewDirected.filter(c=>itemPriority.has(c.id)).length,
    freshItemReserve:freshItemReserve.length,hintEligible:eligible.filter(c=>itemHintPriority.has(c.id)).length,
    hintSelected:selected.filter(c=>itemHintPriority.has(c.id)).length,freshHintReserve:freshHintReserve.length,
    syntacticEligible:eligible.filter(c=>syntacticQueryTargets.has(c.id)).length,syntacticSelected:selected.filter(c=>syntacticQueryTargets.has(c.id)).length,syntacticReserve:syntacticReserve.length});
  return selected.map(c=>({id:c.id,pncpId:c.pncpId}));
}
async function main(){
  const catalog=await readProcurement(process.cwd());
  if(!catalog?.contracts?.length){
    console.log('Sem contratos PNCP a enriquecer');
    return;
  }
  const statePath=process.env.PNCP_NE_STATE_PATH;
  const state=await readOperationalState(statePath);
  const {months}=await validatePublishedData(process.cwd());
  const documents=months.flatMap(m=>m.documents);
  const cguContracts=(await readCguContractEvidence(process.cwd())).contracts;
  const recovery=buildContractRelationRecovery(buildIntegratedIndex({months,contracts:catalog.contracts,cguContracts}),catalog.contracts);
  console.log('R6: lacunas de identidade contratual (somente contagens): '+JSON.stringify(recovery.report));
  const batch=planCommitmentChecks(catalog,{
    state,refreshDetails:true,refreshContext:true,documents,relationPriority:recovery.priority,itemPriority:recovery.itemPriority,itemHintPriority:recovery.itemHintPriority,syntacticQueryTargets:recovery.syntacticQueryTargets,
    report:r=>console.log('R6: plano de recuperação contratual (somente contagens): '+JSON.stringify(r)),
    count:process.env.PNCP_COMMITMENT_BATCH||8,
    recheck:process.env.PNCP_COMMITMENT_RECHECK==='true'
  });
  console.log('Plano de recuperação: '+batch.length+' contrato(s) PNCP elegíveis.');
  if(process.argv.includes('--dry-run'))return;
  const shortIndex=indexLocalCommitments(documents),shortAudit=emptyShortAudit();
  let completed=0,unavailable=0,matched=0,rows=0,full=0,short=0,pi=0,fullPi=0,context=0;
  const focal={selected:batch.filter(e=>recovery.syntacticQueryTargets.has(e.id)).length,completed:0,unavailable:0,officialRefs:0};
  for(const entry of batch){
    const record=catalog.contracts.find(c=>c.id===entry.id);
    try{
      const result=await fetchLinkedCommitments(record,{includeDetails:true,shortIndex,includeContext:true});
      const outcome=await writeCommitmentResult(process.cwd(),entry.id,{
        status:'complete',refs:result.refs,audit:result.audit,details:result.details,context:result.context
      });
      const current=outcome.data.contracts.find(c=>c.id===entry.id);
      delete state[stateKey(record)];
      state[stateKey(current)]=new Date().toISOString().slice(0,10);
      completed++;
      if(recovery.syntacticQueryTargets.has(entry.id)){focal.completed++;focal.officialRefs+=result.refs.length;}
      matched+=result.refs.length;
      rows+=result.audit.rows;full+=result.audit.formats.fullCampus;
      short+=result.audit.formats.shortOnly+result.audit.formats.campusShort;
      pi+=result.audit.fields.pi;fullPi+=result.audit.fullWithPi;context+=result.context.length;
      addShortAudit(shortAudit,result.shortAudit);
    }catch{
      unavailable++;
      if(recovery.syntacticQueryTargets.has(entry.id))focal.unavailable++;
      // Resposta inacessível não é equivalente à ausência de empenhos.
      await writeCommitmentResult(process.cwd(),entry.id,{status:'unavailable'});
      if(record.commitmentStatus==='complete'&&(!record.commitmentAudit||record.commitmentContext===undefined))
        state[stateKey(record)]=new Date().toISOString().slice(0,10);
    }
  }
  if(focal.selected!==focal.completed+focal.unavailable)throw Error('A06.10 consultation conservation failure');
  console.log('A06.10: consulta focal independente (somente contagens): '+JSON.stringify(focal));
  await saveOperationalState(statePath,state);
  console.log('NE abreviada PNCP: candidatos locais, nao vinculos comprovados: '+JSON.stringify(shortAudit));
  console.log('Auditoria PNCP de empenhos: '+JSON.stringify({completed,unavailable,rows,full,short,pi,fullPi,context}));
  console.log('PNCP empenhos: '+completed+' instrumento(s) consultado(s) integralmente, '+
    unavailable+' indisponível(is), '+matched+' referência(s) explícitas à UG 158459. '+
    'Nenhum número de NE de outra unidade ou CPF foi registrado.');
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  main().catch(()=>{
    console.error('Enriquecimento PNCP não concluído; dados anteriores preservados.');
    process.exitCode=1;
  });
}
