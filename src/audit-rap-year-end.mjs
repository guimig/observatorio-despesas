/** Investigacao somente leitura de inscricoes nas NS de encerramento.
 * Texto e campos monetarios sao evidencias documentais, nao saldos contabeis. */
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {validatePublishedData} from './store.mjs';
import {getCguArray} from './cgu.mjs';
import {createCguBudget} from './cgu-budget.mjs';
import {relatedUrl} from './inspect-cgu-siafi.mjs';
import {fetchCguDocumentDetail,normalizeRelatedFinancialDetail} from './recover-cgu-originals.mjs';
import {resolveLiquidationLinks} from './enrich-cgu.mjs';
import {planInscriptionComparison} from './audit-rap-targeted.mjs';
import {stateKey,readOperationalState,saveOperationalState,validDay} from './operational-state.mjs';

const NS=/^158459\d{5}(2024|2025|2026)NS\d{6}$/;
const NE=/^158459\d{5}(2024|2025)NE\d{6}$/;
const YEARS=[2024,2025];
export const MAX_CLOSING_ROUNDS=3;
const docKey=(id,y)=>stateKey(['rap-closing-audit-v2','doc',id,y]);
const roundKey=n=>stateKey(['rap-closing-audit-v2','round',n]);
const stopKey=stateKey(['rap-closing-audit-v2','evidence_found']);
// Seis NS verificadas no run 46424455205, reproduzidas pelo plano
// deterministico no commit e7e35852. Apenas hashes, sem respostas/valores.
// A NS fora da janela nao possuia identidade nos logs e nao pode ser semeada.
const priorReviewed=new Set([
 'e66cdc618a4e436ba89c6f6f3c265401c1460fe868edf4f70367b9b8461fc26d',
 '8ded72d6467061eae5b4a281b0ecf9a79019e56fc53b4d54a552552e605b0593',
 '70cf3c08874cbd75a3e23248d5bd1fbd8ee2fd137dba3e29a5c33cc329a6d3f5',
 'a07e7eec9c92cc8b56dd369cdd984e0f77b5b31c7f8eb27e3495305cf1a28c13',
 'feb55e8fdefc813a9915a5ea52a1470916aa516b7afcbc1cffacdd943aee2728',
 '932bce8eb319d6823856b207b7c2310517ab69cc35b324ee0453b663ee179cb1'
]);
export function closingReviewed(id,y,state={}){
 const key=docKey(id,y);return priorReviewed.has(key)||validDay(state[key]);
}
export function closingRoundsUsed(state={}){
 return Array.from({length:MAX_CLOSING_ROUNDS},(_,i)=>roundKey(i)).filter(k=>validDay(state[k])).length;
}
const rotate=(pool,window)=>{const offset=window%Math.max(1,pool.length);return pool.slice(offset).concat(pool.slice(0,offset));};
const year=id=>Number(id.slice(11,15));
const fold=v=>typeof v==='string'?v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/\s+/g,' ').trim():'';
export function closingText(raw){
 const texts=[raw?.observacao,raw?.descricaoDocumento,raw?.descricao].map(fold).filter(Boolean);
 const rap=/\b(?:RESTOS? A PAGAR|RP(?:NP|P)?)\b/;
 const inscription=/\bINSCRI(?:CAO|COES|T[OA]S?)\b/;
 return texts.some(t=>rap.test(t)&&inscription.test(t))?'inscription_mention':
  texts.some(t=>rap.test(t))?'other_rap_mention':texts.length?'other_text':'no_text';
}
function validDate(s){
 return typeof s==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(s)&&
 Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
}
export function inClosingWindow(date,y){
 return YEARS.includes(y)&&validDate(date)&&date>=y+'-12-27'&&date<=(y+1)+'-01-15';
}
function ownersOf(months){
 const owners=new Map();
 for(const m of months)for(const d of m.documents){
  if(!owners.has(d.id))owners.set(d.id,[]);
  owners.get(d.id).push(d);
 }
 return owners;
}
export function planClosingAudit(months,{window=0,state={},comparison=planInscriptionComparison(months,{window})}={}){
 if(!Number.isSafeInteger(window)||window<0)throw Error('Janela invalida');
 const owners=ownersOf(months),notes=[],samples=[],counts={};
 for(const y of YEARS){
  const candidates=[...owners.values()].filter(ds=>ds.length===1).map(ds=>ds[0]).filter(d=>
   NS.test(d.id)&&d.phase===2&&year(d.id)===Number(d.date?.slice(0,4))&&inClosingWindow(d.date,y));
  const exact=candidates.filter(d=>d.date===y+'-12-31');
  const preferred=candidates.filter(d=>d.date!==y+'-12-31').sort((a,b)=>
   Number(closingText({descricao:b.description})==='inscription_mention')-
   Number(closingText({descricao:a.description})==='inscription_mention')||
   Math.abs(Date.parse(a.date)-Date.parse(y+'-12-31'))-
   Math.abs(Date.parse(b.date)-Date.parse(y+'-12-31'))||a.id.localeCompare(b.id));
  const quota=y===2025?5:3;
  const pending=candidates.filter(d=>!closingReviewed(d.id,y,state));
  const available=d=>!closingReviewed(d.id,y,state);
  const first=exact.filter(available).sort((a,b)=>a.id.localeCompare(b.id));
  const rest=preferred.filter(available);
  const hints=rest.filter(d=>closingText({descricao:d.description})==='inscription_mention');
  const regular=rest.filter(d=>!hints.includes(d));
  const selected=[...first,...rotate(hints,window),...rotate(regular,window)].slice(0,quota);
  samples.push(...selected.map(d=>({id:d.id,originYear:y,source:'closing_calendar'})));
  const chosen=comparison.histories.filter(h=>NE.test(h.id)&&year(h.id)===y&&owners.get(h.id)?.length===1)
   .filter((h,i,a)=>a.findIndex(k=>k.id===h.id)===i).slice(0,y===2025?4:2);
  notes.push(...chosen.map(h=>({id:h.id,originYear:y})));
  const days=new Set(months.flatMap(m=>m.coverage||[]).filter(c=>c.phase===2&&c.complete===true&&inClosingWindow(c.date,y)).map(c=>c.date));
  counts[y]={calendarDays:20,completeListingDays:days.size,localCandidates:candidates.length,
   localDecember31:exact.length,reviewedCalendar:candidates.length-pending.length,pendingCalendar:pending.length,
   selectedCalendar:selected.length,selectedNotes:chosen.length};
 }
 return {samples,notes,counts};
}
/** Descoberta por referencia integral retornada pela API; data e fase
 * confirmadas no detalhe antes de examinar impactos. Nenhum ID e divulgado. */
export function relatedClosingCandidates(rows,originYear,owners,used,state={}){
 if(!Array.isArray(rows)||rows.length>3000)throw Error('Resposta relacionada invalida');
 const ids=new Set();
 for(const row of rows){
  const id=row?.documento;
  if(typeof id!=='string'||!NS.test(id)||![originYear,originYear+1].includes(year(id))||used.has(id)||closingReviewed(id,originYear,state))continue;
  const ds=owners.get(id);
  if(ds?.length>1||ds?.length===1&&(ds[0].phase!==2||!inClosingWindow(ds[0].date,originYear)))continue;
  ids.add(id);
 }
 return [...ids].sort((a,b)=>Number(owners.has(b))-Number(owners.has(a))||a.localeCompare(b));
}
const amountKeys=['rpInscribedCents','rpCancelledCents','rpPaidCents'];
export async function auditClosingDocument(sample,{token,budget,now=new Date(),detail=fetchCguDocumentDetail,impacts=resolveLiquidationLinks,targetNotes=new Set()}={}){
 const out={source:sample.source,originYear:sample.originYear,detail:'unavailable',text:'not_checked',impacts:'not_checked'};
 if(!NS.test(sample.id)||!YEARS.includes(sample.originYear)||![sample.originYear,sample.originYear+1].includes(year(sample.id)))throw Error('Amostra invalida');
 try{
  const raw=await detail(sample.id,{token,budget});
  const doc=normalizeRelatedFinancialDetail(sample.id,raw,{now});
  if(!inClosingWindow(doc.date,sample.originYear)){out.detail='outside_window';return out;}
  out.detail='verified';out.text=closingText(raw);
 }catch{return out;}
 if(budget?.stopped())return out;
 let r;try{r=await impacts(sample.id,{token,budget,limit:4,includeRapComponents:true});}catch{return {...out,impacts:'unavailable'};}
 if(!r?.ok||!Array.isArray(r.links))return {...out,impacts:'unavailable'};
 out.impacts=r.links.length?'complete':'empty';
 out.pairs=r.links.length;out.targetPairs=0;out.sameOriginPairs=0;
 out.fields=Object.fromEntries(amountKeys.map(k=>[k,{positive:0,negative:0,zero:0,unavailable:0}]));
 out.targetInscriptionNonzero=0;
 for(const l of r.links){
  if(!NE.test(l.to)||year(l.to)!==sample.originYear)continue;
  out.sameOriginPairs++;
  const target=targetNotes.has(l.to);if(target)out.targetPairs++;
  for(const k of amountKeys){
   const n=l.impactComponents?.repeatedRows===0?l.impactComponents[k]:null;
   out.fields[k][!Number.isSafeInteger(n)?'unavailable':n===0?'zero':n>0?'positive':'negative']++;
   if(target&&k==='rpInscribedCents'&&Number.isSafeInteger(n)&&n!==0)out.targetInscriptionNonzero++;
  }
 }
 return out;
}
export async function runClosingAudit(months,{token,budget=createCguBudget({requests:48,durationMs:240000,spacingMs:1500}),window=0,state={},now=new Date(),request=getCguArray,detail,impacts,comparison}={}){
 const plan=planClosingAudit(months,{window,state,...(comparison?{comparison}:{})}),owners=ownersOf(months);
 const roundsUsed=closingRoundsUsed(state),today=now.toISOString().slice(0,10);
 const report={plan:plan.counts,campaign:{limit:MAX_CLOSING_ROUNDS,roundsUsed,status:'ready'},
  related:{attempted:0,completed:0,unavailable:0,eligibleReferences:0,selected:0},documents:[]};
 const finish=()=>({...report,budget:budget.snapshot()});
 if(validDay(state[stopKey])){report.campaign.status='evidence_found';return finish();}
 if(roundsUsed>=MAX_CLOSING_ROUNDS){report.campaign.status='round_limit';return finish();}
 if(YEARS.some(y=>plan.counts[y].completeListingDays<plan.counts[y].calendarDays)){
  report.campaign.status='waiting_for_listing';return finish();
 }
 const used=new Set(plan.samples.map(s=>s.id)),extra=[],targetNotes=new Set(plan.notes.map(n=>n.id));
 const additional=new Map();
 for(const note of plan.notes){
  if(budget.stopped())break;
  report.related.attempted++;
  try{
   const rows=await request(relatedUrl(note.id,1),{token,budget});
   const ids=relatedClosingCandidates(rows,note.originYear,owners,used,state);
   report.related.completed++;
   const pool=additional.get(note.originYear)||new Set();
   for(const id of ids)pool.add(id);additional.set(note.originYear,pool);
  }catch{report.related.unavailable++;}
 }
 for(const y of [2025,2024]){
  const pool=additional.get(y)||new Set();
  report.related.eligibleReferences+=pool.size;
  const available=[...pool].filter(id=>!used.has(id));
  // Referencias com data conhecida na janela antes das ainda nao localizadas.
  const known=available.filter(id=>owners.has(id)),unknown=available.filter(id=>!owners.has(id));
  for(const id of [...rotate(known,window),...rotate(unknown,window)].slice(0,y===2025?6:2)){
   extra.push({id,originYear:y,source:'related_commitment'});used.add(id);
  }
 }
 report.related.selected=extra.length;
 // Alternar fontes e exercicios dentro do mesmo teto; uma falha de detalhe
 // ou data fora da janela nao consome todas as vagas dos outros estratos.
 const queues=[extra.filter(s=>s.originYear===2025),plan.samples.filter(s=>s.originYear===2025),
  extra.filter(s=>s.originYear===2024),plan.samples.filter(s=>s.originYear===2024)];
 while(queues.some(q=>q.length)&&!budget.stopped()){
  for(const q of queues){
   if(!q.length||budget.stopped())continue;
   const sample=q.shift(),result=await auditClosingDocument(sample,{token,budget,now,detail,impacts,targetNotes});
   report.documents.push(result);
   if(result.detail==='outside_window'||result.detail==='verified'&&['complete','empty'].includes(result.impacts))
    state[docKey(sample.id,sample.originYear)]=today;
  }
 }
 const discovered=report.documents.some(d=>d.detail==='verified'&&(d.text==='inscription_mention'||
  (d.fields?.rpInscribedCents?.positive||0)+(d.fields?.rpInscribedCents?.negative||0)>0));
 if(discovered)state[stopKey]=today;
 if(budget.snapshot().requests>0){
  const next=Array.from({length:MAX_CLOSING_ROUNDS},(_,i)=>roundKey(i)).find(k=>!validDay(state[k]));
  if(next)state[next]=today;
 }
 report.campaign.roundsUsed=closingRoundsUsed(state);
 report.campaign.status=discovered?'evidence_found':report.campaign.roundsUsed>=MAX_CLOSING_ROUNDS?'round_limit':
  report.documents.length===0?'no_new_candidates':'round_complete';
 return finish();
}
async function main(){
 const {months}=await validatePublishedData(process.cwd());
 const n=Number(process.env.GITHUB_RUN_NUMBER||0),window=Number.isSafeInteger(n)&&n>=0?n:0;
 if(process.argv.includes('--dry-run')){
  console.log('Plano NS de encerramento (somente contagens): '+JSON.stringify(planClosingAudit(months,{window}).counts));return;
 }
 const token=process.env.CGU_API_KEY;if(!token)throw Error('CGU_API_KEY ausente');
 const path=process.env.RAP_CLOSING_STATE_PATH;if(!path)throw Error('Cache operacional RAP nao configurado');
 const state=await readOperationalState(path);
 let report;
 try{report=await runClosingAudit(months,{token,window,state});}
 finally{await saveOperationalState(path,state);}
 console.log('Auditoria NS de encerramento (somente categorias e contagens): '+JSON.stringify(report));
 if(report.budget.requests>0&&!report.documents.some(d=>d.detail==='verified')&&!report.related.completed)throw Error('Nenhuma consulta verificada');
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1]))
 main().catch(()=>{console.error('Auditoria de encerramento inconclusiva; nenhum dado alterado.');process.exitCode=1;});
