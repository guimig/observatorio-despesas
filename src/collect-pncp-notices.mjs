import {planCatalogMonth,brazilMonth} from './collection-scope.mjs';
/** Backfill mensal de todas modalidades do PNCP publicadas pela Reitoria. */
import {fileURLToPath} from 'node:url';
import {appendFile} from 'node:fs/promises';
import {monthBounds,describeCatalogFailure} from './procurement.mjs';
import {pncpRestricted} from './pncp-recovery-control.mjs';
import {MODALITIES} from '../assets/pncp-modalities.js';
import {scanNotices} from './pncp-notices.mjs';
import {writeNotices,readNotices} from './pncp-notices-store.mjs';

function month(){
  const local=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',
    year:'numeric',month:'2-digit'}).format(new Date());
  return process.env.PNCP_NOTICE_MONTH||local;
}
/** Só uma evidência explícita de restrição, ou três falhas consecutivas de
 * transporte/servidor, interrompe o restante da mesma rodada. Não cria cobertura. */
const TRANSIENT_FAILURE_LIMIT=3;
function transientFailure(d){
 return ['transport','timeout_or_abort'].includes(d.failureReason)||
  (d.failureReason==='http'&&[500,502,503,504].includes(d.httpStatus));
}
export async function scanNoticeModalities(selected,modalities,{
 scan=scanNotices,closedMonth=selected<brazilMonth(),log=()=>{}
}={}){
 if(!Array.isArray(modalities)||new Set(modalities).size!==modalities.length||
    modalities.some(m=>!Number.isSafeInteger(m)||!Object.hasOwn(MODALITIES,m)))
  throw Error('Modalidades inválidas');
 const scans=[],failureReasons={},failures=[];
 let total=0,complete=0,partial=0,consecutiveTransient=0,stopReason=null;
 for(const modality of modalities){
  try{
   const result=await scan(selected,modality,{maxPages:20});
   const status=result.skipped?'partial':'complete';
   scans.push({month:selected,modality,status,records:result.records,skipped:result.skipped,
     ...(status==='complete'&&closedMonth?{closedMonth:true}:{})});
   total+=result.records.length;
   if(status==='complete')complete++;else partial++;
   consecutiveTransient=0;
   log('Modalidade '+modality+': '+result.records.length+' publicação(ões) válida(s); '+result.skipped+' rejeitada(s); '+status);
  }catch(error){
   const d=describeCatalogFailure(error);
   failures.push({modality,...d});
   failureReasons[d.failureReason]=(failureReasons[d.failureReason]||0)+1;
   scans.push({month:selected,modality,status:'unavailable',httpStatus:d.httpStatus});
   log('Modalidade '+modality+': '+JSON.stringify(d)+'; resultados anteriores preservados.');
   consecutiveTransient=transientFailure(d)?consecutiveTransient+1:0;
   if(pncpRestricted(error)){stopReason='source_restricted';break;}
   if(consecutiveTransient>=TRANSIENT_FAILURE_LIMIT){stopReason='consecutive_transient_failures';break;}
  }
 }
 const deferred=modalities.length-scans.length;
 return {scans,summary:{status:complete===modalities.length?'complete':'partial',
  month:selected,planned:modalities.length,attempted:scans.length,complete,partial,
  unavailable:failures.length,deferred,records:total,stopReason,failureReasons,failures}};
}
export function reconcileNoticeSummary(summary,rejected=[]){
 if(!rejected.length)return summary;
 if(rejected.length>summary.complete)throw Error('Contagem de conflitos PNCP divergente');
 return {...summary,status:'partial',complete:summary.complete-rejected.length,
  mergeConflicts:rejected.length,conflicts:rejected};
}
async function reportSourceStatus(summary){
 console.log('Estado efetivo das modalidades PNCP: '+JSON.stringify(summary));
 if(process.env.GITHUB_OUTPUT)await appendFile(process.env.GITHUB_OUTPUT,'status='+summary.status+'\n');
 if(process.env.GITHUB_STEP_SUMMARY)await appendFile(process.env.GITHUB_STEP_SUMMARY,JSON.stringify(summary)+'\n');
}
async function main(){
  const previous=await readNotices(process.cwd());
  const historical=!process.env.PNCP_NOTICE_MONTH&&process.env.PNCP_NOTICE_HISTORICAL==='true';
  const plan=historical?planCatalogMonth(previous?.coverage,{keys:Object.keys(MODALITIES).map(Number),kind:'modality'}):null;
  if(historical&&!plan){
    console.log('Cobertura historica de contratacoes completa no recorte.');
    if(!process.argv.includes('--dry-run'))await reportSourceStatus((await scanNoticeModalities(brazilMonth(),[])).summary);
    return;
  }
  const selected=plan?.month||month();
  monthBounds(selected);
  if(process.argv.includes('--dry-run')){
    console.log('Planejamento PNCP '+selected+': '+Object.keys(MODALITIES).length+
      ' modalidades; '+(previous?.notices.length||0)+
      ' contratações já normalizadas, nenhum acesso externo ou gravação.');
    return;
  }
  const modalities=Object.keys(MODALITIES).map(Number).filter(m=>!plan||plan.pending.includes(m));
  const {scans,summary}=await scanNoticeModalities(selected,modalities,{log:console.log});
  const outcome=await writeNotices(process.cwd(),scans);
  await reportSourceStatus(reconcileNoticeSummary(summary,outcome.rejected||[]));
  console.log('PNCP contratações por modalidade: '+summary.records+
    ' registros obtidos, '+summary.unavailable+' consulta(s) indisponível(is), '+
    summary.deferred+' adiada(s), '+outcome.data.notices.length+' registros no catálogo histórico; '+
    (outcome.changed?'JSON alterado':'JSON inalterado')+
    '. Nenhum dado pessoal bruto armazenado.');
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  main().catch(()=>{console.error('Coleta PNCP de contratações interrompida; dados preservados.');
    process.exitCode=1});
}
