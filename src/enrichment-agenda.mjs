/** Agenda do enriquecimento: uma tentativa automática por janela UTC.
 * Usa apenas metadados do GitHub, não consulta CGU nem grava checkpoints novos.
 * A verificação decisiva ocorre dentro da fila de concorrência do coletor. */
import {appendFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
export const ENRICHMENT_WORKFLOW='enriquecer-cgu.yml';
export const COLLECTION_STEP='Consultar documentos pendentes e revisar historicos vencidos';
const HOUR=3600000,WINDOW=4*HOUR,ANCHOR=(2*60+17)*60000,MIN_INTERVAL=3*HOUR;
const BASE='https://api.github.com/repos/guimig/observatorio-despesas/actions/';
const validId=id=>Number.isSafeInteger(id)&&id>0;
export function enrichmentWindow(now=new Date()){
 const t=now.getTime();if(!Number.isFinite(t))throw Error('invalid_clock');
 const start=Math.floor((t-ANCHOR)/WINDOW)*WINDOW+ANCHOR;
 return {start,end:start+WINDOW,since:Math.min(start,t-MIN_INTERVAL)};
}
async function getJson(url,{token,fetcher}){
 if(typeof token!=='string'||!token)throw Error('missing_token');
 const r=await fetcher(BASE+url,{headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+token,'X-GitHub-Api-Version':'2022-11-28'},redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error('metadata_unavailable');
 return r.json();
}
function completeList(body,key){
 const rows=body?.[key];
 if(!Array.isArray(rows)||rows.length>100||
    (body.total_count!==undefined&&(!Number.isSafeInteger(body.total_count)||body.total_count!==rows.length))||
    rows.length===100)throw Error('metadata_incomplete');
 return rows;
}
/** Examina tentativas reais, não confunde run ignorado/sem Secret com coleta.
 * Uma tentativa que falhou depois de entrar na etapa também consome a janela. */
export async function enrichmentAgenda({token,fetcher=fetch,now=new Date(),currentRunId=null,runAttempt=1}={}){
 const w=enrichmentWindow(now),t=now.getTime();
 if(currentRunId!==null&&(!validId(currentRunId)||!Number.isSafeInteger(runAttempt)||runAttempt<1))throw Error('invalid_run');
 const params=new URLSearchParams({branch:'main',per_page:'100',created:'>='+new Date(t-48*HOUR).toISOString()});
 const runs=completeList(await getJson('workflows/'+ENRICHMENT_WORKFLOW+'/runs?'+params,{token,fetcher}),'workflow_runs');
 if(runs.some(r=>!validId(r.id)||typeof r.status!=='string'||!Number.isFinite(Date.parse(r.created_at))||
    !Number.isFinite(Date.parse(r.updated_at))||Date.parse(r.created_at)>t+60000||Date.parse(r.updated_at)>t+60000))
   throw Error('invalid_metadata');
 const windowStart=new Date(w.start).toISOString(),windowEnd=new Date(w.end).toISOString();
 const report={windowStart,windowEnd,minimumIntervalHours:3,lastAttempt:null};
 // O monitor não deve disparar se já existe coleta na fila. No coletor,
 // a exclusão mútua já está adquirida: outras filas não bloqueiam o próprio run.
 if(currentRunId===null&&runs.some(r=>r.status!=='completed'))return {...report,eligible:false,reason:'active'};
 const candidates=runs.filter(r=>r.id!==currentRunId&&Date.parse(r.updated_at)>=w.since&&
    !['queued','pending','waiting','requested'].includes(r.status));
 if(currentRunId!==null&&runAttempt>1)candidates.push({id:currentRunId,status:'in_progress'});
 // Excesso de metadados em período curto é anormal; falhar fechado.
 if(candidates.length>12)throw Error('metadata_incomplete');
 let last=null;
 for(const run of candidates){
  const jobs=completeList(await getJson('runs/'+run.id+'/jobs?filter=all&per_page=100',{token,fetcher}),'jobs');
  const collectors=jobs.filter(j=>j.name==='atualizar');
  if(!collectors.length&&run.status==='completed'&&!['cancelled','skipped'].includes(run.conclusion))throw Error('metadata_incomplete');
  for(const job of collectors){
   if(!Array.isArray(job.steps)){
    if(job.status==='completed'&&!['cancelled','skipped'].includes(job.conclusion))throw Error('metadata_incomplete');
    continue;
   }
   const step=job.steps.find(s=>s.name===COLLECTION_STEP);
   if(!step){
    if(job.status==='completed'&&!['cancelled','skipped'].includes(job.conclusion))throw Error('metadata_incomplete');
    continue;
   }
   if(step.conclusion==='skipped')continue;
   if(!step.started_at){
    if(['success','failure'].includes(step.conclusion)||step.status==='in_progress')throw Error('metadata_incomplete');
    continue;
   }
   const started=Date.parse(step.started_at);
   if(!Number.isFinite(started)||started>t+60000)throw Error('invalid_metadata');
   if(last===null||started>last)last=started;
  }
 }
 report.lastAttempt=last===null?null:new Date(last).toISOString();
 if(last!==null&&last>=w.start)return {...report,eligible:false,reason:'window_already_attempted'};
 if(last!==null&&t-last<MIN_INTERVAL)return {...report,eligible:false,reason:'minimum_interval'};
 return {...report,eligible:true,reason:'window_due'};
}
async function main(){
 const automatic=process.env.ENRICH_AUTOMATIC==='true';
 if(process.env.GITHUB_REPOSITORY!=='guimig/observatorio-despesas'||process.env.GITHUB_REF!=='refs/heads/main')throw Error('invalid_scope');
 if(automatic&&process.env.ENRICH_REQUESTED_MONTH)throw Error('automatic_month_not_allowed');
 const report=automatic?await enrichmentAgenda({token:process.env.GH_TOKEN,currentRunId:Number(process.env.GITHUB_RUN_ID),runAttempt:Number(process.env.GITHUB_RUN_ATTEMPT||1)}):
  {eligible:true,reason:'manual'};
 await appendFile(process.env.GITHUB_OUTPUT,'enabled='+String(report.eligible)+'\n');
 console.log('Agenda enriquecimento CGU (somente metadados): '+JSON.stringify(report));
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
 main().catch(()=>{console.error('Agenda do enriquecimento indisponivel; coleta automatica bloqueada, sem expor credenciais.');process.exitCode=1;});
}
