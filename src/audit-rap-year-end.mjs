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

const NS=/^158459\d{5}(2024|2025|2026)NS\d{6}$/;
const NE=/^158459\d{5}(2024|2025)NE\d{6}$/;
const YEARS=[2024,2025];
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
export function planClosingAudit(months,{window=0,comparison=planInscriptionComparison(months,{window})}={}){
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
  const quota=y===2025?4:2;
  const selected=[...exact.sort((a,b)=>a.id.localeCompare(b.id)),...preferred].slice(0,quota);
  samples.push(...selected.map(d=>({id:d.id,originYear:y,source:'closing_calendar'})));
  const chosen=comparison.histories.filter(h=>NE.test(h.id)&&year(h.id)===y&&owners.get(h.id)?.length===1)
   .filter((h,i,a)=>a.findIndex(k=>k.id===h.id)===i).slice(0,2);
  notes.push(...chosen.map(h=>({id:h.id,originYear:y})));
  const days=new Set(months.flatMap(m=>m.coverage||[]).filter(c=>c.phase===2&&c.complete===true&&inClosingWindow(c.date,y)).map(c=>c.date));
  counts[y]={calendarDays:20,completeListingDays:days.size,localCandidates:candidates.length,
   localDecember31:exact.length,selectedCalendar:selected.length,selectedNotes:chosen.length};
 }
 return {samples,notes,counts};
}
/** Descoberta por referencia integral retornada pela API; data e fase
 * confirmadas no detalhe antes de examinar impactos. Nenhum ID e divulgado. */
export function relatedClosingCandidates(rows,originYear,owners,used){
 if(!Array.isArray(rows)||rows.length>3000)throw Error('Resposta relacionada invalida');
 const ids=new Set();
 for(const row of rows){
  const id=row?.documento;
  if(typeof id!=='string'||!NS.test(id)||![originYear,originYear+1].includes(year(id))||used.has(id))continue;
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
export async function runClosingAudit(months,{token,budget=createCguBudget({requests:48,durationMs:240000,spacingMs:1500}),window=0,request=getCguArray,detail,impacts}={}){
 const plan=planClosingAudit(months,{window}),owners=ownersOf(months);
 const report={plan:plan.counts,related:{attempted:0,completed:0,unavailable:0,eligibleReferences:0,selected:0},documents:[]};
 const used=new Set(plan.samples.map(s=>s.id)),extra=[],targetNotes=new Set(plan.notes.map(n=>n.id));
 const additional=new Map();
 for(const note of plan.notes){
  if(budget.stopped())break;
  report.related.attempted++;
  try{
   const rows=await request(relatedUrl(note.id,1),{token,budget});
   const ids=relatedClosingCandidates(rows,note.originYear,owners,used);
   report.related.completed++;
   const pool=additional.get(note.originYear)||new Set();
   for(const id of ids)pool.add(id);additional.set(note.originYear,pool);
  }catch{report.related.unavailable++;}
 }
 for(const [y,pool] of additional){
  report.related.eligibleReferences+=pool.size;
  const available=[...pool].filter(id=>!used.has(id));
  if(available.length){const id=available[window%available.length];extra.push({id,originYear:y,source:'related_commitment'});used.add(id);}
 }
 report.related.selected=extra.length;
 // Prioridade para a lacuna 2025, sem abandonar o controle 2024.
 const samples=[...extra,...plan.samples].sort((a,b)=>b.originYear-a.originYear);
 for(const sample of samples){
  if(budget.stopped())break;
  report.documents.push(await auditClosingDocument(sample,{token,budget,detail,impacts,targetNotes}));
 }
 return {...report,budget:budget.snapshot()};
}
async function main(){
 const {months}=await validatePublishedData(process.cwd());
 const n=Number(process.env.GITHUB_RUN_NUMBER||0),window=Number.isSafeInteger(n)&&n>=0?n:0;
 if(process.argv.includes('--dry-run')){
  console.log('Plano NS de encerramento (somente contagens): '+JSON.stringify(planClosingAudit(months,{window}).counts));return;
 }
 const token=process.env.CGU_API_KEY;if(!token)throw Error('CGU_API_KEY ausente');
 const report=await runClosingAudit(months,{token,window});
 console.log('Auditoria NS de encerramento (somente categorias e contagens): '+JSON.stringify(report));
 if(!report.documents.some(d=>d.detail==='verified')&&!report.related.completed)throw Error('Nenhuma consulta verificada');
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1]))
 main().catch(()=>{console.error('Auditoria de encerramento inconclusiva; nenhum dado alterado.');process.exitCode=1;});
