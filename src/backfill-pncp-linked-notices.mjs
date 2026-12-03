/** Backfill seletivo da contratação já referenciada em contrato PNCP do IFC. */
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {validatePublishedData} from './store.mjs';
import {buildIntegratedIndex} from '../assets/integrated-trajectory.js';
import {buildItemRelationRecovery} from './item-relation-recovery.mjs';
import {readProcurement} from './procurement-store.mjs';
import {HttpFailure} from './procurement.mjs';
import {readNotices,writeDirectNotice} from './pncp-notices-store.mjs';
import {planMissingNotices,fetchNoticeDetailWithRetry} from './pncp-notices-detail.mjs';
import {recoverLinkedInstruments} from './recover-pncp-linked-instruments.mjs';
import {pncpRestricted,pncpDirectFailureReason} from './pncp-recovery-control.mjs';

export async function recoverMissingNotices(selected,{fetchDetail=fetchNoticeDetailWithRetry,
 write=result=>writeDirectNotice(process.cwd(),result),pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
  let recovered=0,unavailable=0,attempted=0,stopReason=null;
  const failures={},failureReasons={};
  const byYear={};
  for(let i=0;i<selected.length;i++){
    const id=selected[i];
    // Limite conservador de ~10 chamadas/minuto; a própria API também aplica
    // backoff e, em 429 persistente, a consulta não é considerada ausente.
    if(i>0)await pause(5500);
    attempted++;
    let stage='query';
    try{
      const result=await fetchDetail(id);
      stage='persistence';
      await write(result);
      recovered++;
      byYear[result.published.slice(0,4)]=(byYear[result.published.slice(0,4)]||0)+1;
    }catch(error){
      unavailable++;
      const kind=error instanceof HttpFailure ?
        'HTTP '+error.status : 'formato/validação';
      failures[kind]=(failures[kind]||0)+1;
      const reason=pncpDirectFailureReason(error,{stage});
      failureReasons[reason]=(failureReasons[reason]||0)+1;
      if(pncpRestricted(error)){stopReason='http_'+error.status;break;}
      // Não há garantia de que contratação não exista em outro sistema/escopo.
    }
  }
  return {recovered,unavailable,byYear,failures,failureReasons,stopReason,attempted};
}
async function main(){
  const total=Number(process.env.PNCP_NOTICES_DETAIL_BATCH||30),dryRun=process.argv.includes('--dry-run');
  if(!Number.isSafeInteger(total)||total<1||total>35)throw Error('Lote PNCP inválido');
  const reverse=await recoverLinkedInstruments({limit:Math.floor(total/4),dryRun});
  console.log('Instrumentos IFC referenciados por atas (somente contagens): '+JSON.stringify(reverse));
  const remaining=Math.max(1,total-(dryRun?reverse.planned:reverse.attempted));
  const [contracts,notices]=await Promise.all([
    readProcurement(process.cwd()),readNotices(process.cwd())
  ]);
  if(!contracts?.contracts.length){
    console.log('Nenhum contrato disponível para buscar contratação originária.');
    return;
  }
  const {months}=await validatePublishedData(process.cwd());
  const optional=async(path,key)=>{try{return JSON.parse(await readFile(path,'utf8'))[key]||[]}
    catch(e){if(e.code==='ENOENT')return [];throw e;}};
  const [atas,arpDetails]=await Promise.all([optional('data/procurement/atas.json','atas'),optional('data/procurement/ata-participants.json','details')]);
  const recovery=buildItemRelationRecovery(buildIntegratedIndex({months,contracts:contracts.contracts,notices:notices.notices,atas,arpDetails}));
  const selected=planMissingNotices(contracts,notices,{
    count:remaining,slot:Math.floor(Date.now()/86400000),relationTargets:recovery.priorityNotices
  });
  console.log('R9: recuperação de editais relacionados (somente contagens): '+JSON.stringify({
    candidates:recovery.priorityNotices.size,selected:selected.filter(id=>recovery.priorityNotices.has(id)).length,
    planned:selected.length,reversePlanned:reverse.planned}));
  console.log('Recuperação histórica por ID PNCP: '+selected.length+
    ' contratação(ões) ausentes do catálogo de editais.');
  if(dryRun){
    console.log('Simulação sem acesso externo ou gravação.');
    return;
  }
  if(Object.keys(reverse.failures||{}).some(k=>['http_401','http_403','http_429'].includes(k))){console.log('Consultas restantes adiadas por bloqueio da fonte.');return;}
  const {recovered,unavailable,byYear,failures,failureReasons,stopReason,attempted}=await recoverMissingNotices(selected);
  console.log('R13: recuperação direta PNCP (somente contagens): '+JSON.stringify({attempted,deferred:selected.length-attempted,stopReason,failureReasons}));
  console.log('PNCP recuperação direta: '+recovered+' publicação(ões) validada(s); '+
    unavailable+' consulta(s) indisponível(is); por exercício de publicação '+
    JSON.stringify(byYear)+'; falhas por tipo '+JSON.stringify(failures)+
    '. Nenhum CPF, fornecedor ou resposta bruta armazenado.');
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
 main().catch(()=>{console.error('Recuperação PNCP interrompida; catálogos anteriores preservados.');
   process.exitCode=1});
}
