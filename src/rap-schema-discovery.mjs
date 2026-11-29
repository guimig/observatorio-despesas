/** Sondagem de campos candidatos; não homologa modalidade ou saldo.
 * Somente contagens fechadas, nunca nomes arbitrários, textos ou valores. */
import {fetchCguDocumentDetail,normalizeOriginalDetail,normalizeRelatedFinancialDetail} from './recover-cgu-originals.mjs';
const NE=/^158459\d{5}20\d{2}NE\d{6}$/;
const PAYMENT=/^158459\d{5}20\d{2}(OB|DF)\d{6}$/;
const LIQUIDATION=/^158459\d{5}20\d{2}NS\d{6}$/;
const year=id=>Number(id.slice(11,15));
const valid=(id,re)=>typeof id==='string'&&re.test(id)&&year(id)>=2024;
const norm=s=>typeof s==='string'?s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replace(/\s+/g,' '):'';
const name=s=>norm(s).replace(/[^a-z0-9]/g,'');
const aliases={
 modality:['tipoRestosAPagar','tipoRestoAPagar','modalidadeRestosAPagar','modalidadeRestoAPagar','tipoRP','modalidadeRP','classificacaoRestosAPagar','situacaoRestosAPagar'],
 processedFlag:['restosAPagarProcessados','restoAPagarProcessado','rpProcessado','processado'],
 inscriptionYear:['exercicioInscricao','anoInscricao','exercicioInscricaoRP','anoInscricaoRP','exercicioInscricaoRestosAPagar','anoInscricaoRestosAPagar'],
 event:['codigoEvento','eventoContabil','codigoEventoContabil','idEvento','eventoSiafi'],
 account:['contaContabil','codigoContaContabil','contaSiafi','codigoContaSiafi'],
 eventIdentity:['idMovimentacao','codigoMovimentacao','sequencialMovimentacao','idLancamento','codigoLancamento','numeroLancamento']
};
const fields=Object.fromEntries(Object.entries(aliases).map(([k,v])=>[k,new Set(v.map(name))]));
const present=v=>v!==null&&v!==undefined&&v!==''&&
 (typeof v!=='object'||Object.keys(v).length>0);
const MAX_DEPTH=6,MAX_ENTRIES=2048;
const rapContexts=new Set(['restosapagar','restoapagar','rp','rpp','rpnp','dadosrestosapagar']);
const contextModality=new Set(['tipo','modalidade','classificacao','situacao']);
const labelKeys=new Set(['descricao','nome','rotulo','label','sigla']);
/** Candidatos em estruturas aninhadas, sem registrar caminhos ou valores.
 * O teto de profundidade/entradas torna explícita a inspeção incompleta. */
function schemaEntries(row){
 const stack=[{value:row,depth:0,rap:false,legacy:true}],entries=[],seen=new WeakSet();
 let truncated=false,visited=0;
 while(stack.length){
  const {value,depth,rap,legacy}=stack.pop();
  if(!value||typeof value!=='object'||seen.has(value))continue;
  seen.add(value);
  for(const [key,v] of Object.entries(value)){
   if(++visited>MAX_ENTRIES){truncated=true;return {entries,truncated};}
   const k=name(key),array=Array.isArray(value);
   if(!array)entries.push({k,v,rap,nested:!legacy});
   if(v&&typeof v==='object'){
    if(depth>=MAX_DEPTH){if(Object.keys(v).length)truncated=true;}
    else stack.push({value:v,depth:depth+1,rap:rap||rapContexts.has(k),
     legacy:depth===0&&k==='empenho'&&!Array.isArray(v)});
   }
  }
 }
 return {entries,truncated};
}
function modalityCandidates(v){
 if(!present(v))return [];
 if(typeof v==='object'&&!Array.isArray(v)){
  const labels=Object.entries(v).filter(([key,value])=>labelKeys.has(name(key))&&present(value)&&typeof value!=='object');
  return labels.length?labels.map(([,value])=>modality(value)):['unrecognized'];
 }
 return [modality(v)];
}
const modalityKeys=['processed','nonprocessed','nonprocessedToLiquidate','nonprocessedInLiquidation','unrecognized','conflicting'];
function modality(v){
 const s=norm(v);
 if(['rpp','rp processado','rp processados','restos a pagar processados','resto a pagar processado','processado','processados'].includes(s))return 'processed';
 if(['rpnp','rp nao processado','rp nao processados','restos a pagar nao processados','resto a pagar nao processado','nao processado','nao processados'].includes(s))return 'nonprocessed';
 if(['rpnp a liquidar','restos a pagar nao processados a liquidar','nao processados a liquidar'].includes(s))return 'nonprocessedToLiquidate';
 if(['rpnp em liquidacao','restos a pagar nao processados em liquidacao','nao processados em liquidacao'].includes(s))return 'nonprocessedInLiquidation';
 return 'unrecognized';
}
export function emptyRapSchemaEvidence(){
 return {rows:0,fields:Object.fromEntries(Object.keys(fields).map(k=>[k,{present:0,populated:0}])),
  modalityLabels:Object.fromEntries(modalityKeys.map(k=>[k,0])),otherRapNamedFields:0,
  nestedCandidateRows:0,truncatedRows:0};
}
export function summarizeRapSchema(rows){
 const out=emptyRapSchemaEvidence();
 for(const row of rows){
  if(!row||typeof row!=='object'||Array.isArray(row))continue;
  out.rows++;
  const {entries,truncated}=schemaEntries(row);
  if(truncated)out.truncatedRows++;
  const values=[];
  let nested=false;
  for(const [k,known] of Object.entries(fields)){
   const match=entries.filter(e=>known.has(e.k)||(k==='modality'&&e.rap&&contextModality.has(e.k)));
   if(match.length)out.fields[k].present++;
   if(match.some(e=>present(e.v)))out.fields[k].populated++;
   if(match.some(e=>e.nested))nested=true;
   if(k==='modality')for(const e of match)values.push(...modalityCandidates(e.v));
  }
  const cats=new Set(values);
  if(cats.size)out.modalityLabels[cats.size===1?[...cats][0]:'conflicting']++;
  const other=entries.filter(e=>/restos?apagar|^rp(?:p|np|processad|naoprocessad|inscrit|cancelad|pago|modalidade|tipo|situacao)/.test(e.k)&&
   !Object.values(fields).some(set=>set.has(e.k)));
  if(other.length)out.otherRapNamedFields++;
  if(other.some(e=>e.nested))nested=true;
  if(nested)out.nestedCandidateRows++;
 }
 return out;
}
export function mergeRapSchemaEvidence(into,from){
 into.rows+=from.rows;into.otherRapNamedFields+=from.otherRapNamedFields;
 into.nestedCandidateRows+=from.nestedCandidateRows||0;into.truncatedRows+=from.truncatedRows||0;
 for(const k of Object.keys(fields))for(const field of ['present','populated'])into.fields[k][field]+=from.fields[k][field];
 for(const k of modalityKeys)into.modalityLabels[k]+=from.modalityLabels[k];
 return into;
}
/** Dois pares no máximo, de exercícios distintos quando possível.
 * Mais até duas liquidações interanuais vinculadas a NE com RP pago
 * positivo corroborado; a amostra não afirma modalidade ou vínculo NS-OB. */
export function planRapDetailSamples(months,{window=0}={}){
 if(!Number.isSafeInteger(window)||window<0)throw Error('Janela inválida');
 const owners=new Map(),groups=new Map();
 for(const m of months)for(const d of m.documents||[]){
  if(!owners.has(d.id))owners.set(d.id,[]);
  owners.get(d.id).push(d);
 }
 const pairs=months.flatMap(m=>m.relations||[]).filter(l=>
  valid(l.to,NE)&&valid(l.from,PAYMENT)&&year(l.from)>year(l.to)&&
  owners.get(l.to)?.length===1&&owners.get(l.to)[0].phase===1&&
  owners.get(l.from)?.length===1&&owners.get(l.from)[0].phase===3&&
  Number.isSafeInteger(l.impactComponents?.rpPaidCents)&&l.impactComponents.rpPaidCents>0&&
  l.impactComponents.repeatedRows===0).sort((a,b)=>a.to.localeCompare(b.to)||a.from.localeCompare(b.from));
 for(const l of pairs){
  const y=year(l.to);if(!groups.has(y))groups.set(y,[]);
  groups.get(y).push(l);
 }
 const rotate=xs=>{if(!xs.length)return [];const n=window%xs.length;return xs.slice(n).concat(xs.slice(0,n));};
 const pools=[...groups.values()].map(rotate),selected=[],notes=new Set(),payments=new Set();
 const take=l=>{
  if(!l||notes.has(l.to)||payments.has(l.from)||selected.length>=2)return;
  selected.push(l);notes.add(l.to);payments.add(l.from);
 };
 for(const pool of pools)take(pool.find(l=>!notes.has(l.to)&&!payments.has(l.from)));
 for(const pool of pools)for(const l of pool)take(l);
 const samples=selected.flatMap(l=>[{id:l.to,kind:'commitment',originYear:year(l.to)},{id:l.from,kind:'payment',originYear:year(l.to)}]);
 const corroborated=new Set(pairs.map(l=>l.to)),preferred=new Set(selected.map(l=>l.to));
 const liquidations=months.flatMap(m=>m.relations||[]).filter(l=>
  corroborated.has(l.to)&&valid(l.from,LIQUIDATION)&&year(l.from)>year(l.to)&&
  owners.get(l.from)?.length===1&&owners.get(l.from)[0].phase===2&&
  l.impactComponents?.repeatedRows===0).sort((a,b)=>
  Number(preferred.has(b.to))-Number(preferred.has(a.to))||
  Number((b.impactComponents.liquidatedCents||0)>0)-Number((a.impactComponents.liquidatedCents||0)>0)||
  a.from.localeCompare(b.from)||a.to.localeCompare(b.to));
 const used=new Set();
 const takeLiquidation=l=>{
  if(!l||used.has(l.from)||used.size>=2)return;
  used.add(l.from);
  samples.push({id:l.from,kind:'liquidation',originYear:year(l.to)});
 };
 for(const y of groups.keys()){
  const pool=liquidations.filter(l=>year(l.to)===y&&!used.has(l.from));
  const preferredPool=pool.filter(l=>preferred.has(l.to));
  const eligible=preferredPool.length?preferredPool:pool;
  if(eligible.length)takeLiquidation(rotate(eligible)[0]);
 }
 for(const l of rotate(liquidations))takeLiquidation(l);
 return samples;
}
export async function auditRapDetailSchema(samples,{token,budget,now=new Date(),fetchDetail=fetchCguDocumentDetail}={}){
 const out={planned:samples.length,attempted:0,verified:0,unavailable:0,
  byKind:{commitment:emptyRapSchemaEvidence(),payment:emptyRapSchemaEvidence(),liquidation:emptyRapSchemaEvidence()},byOrigin:{}};
 const seen=new Set();
 if(samples.length>6||['commitment','payment','liquidation'].some(kind=>samples.filter(s=>s.kind===kind).length>2))throw Error('Limite de detalhes RAP');
 for(const {id,kind,originYear} of samples){
  if(!['commitment','payment','liquidation'].includes(kind)||!valid(id,kind==='commitment'?NE:kind==='liquidation'?LIQUIDATION:PAYMENT)||
   !Number.isSafeInteger(originYear)||originYear<2024||
   (kind==='commitment'?year(id)!==originYear:year(id)<=originYear)||seen.has(id))throw Error('Amostra inválida');
  seen.add(id);
 }
 for(const {id,kind,originYear} of samples){
  if(budget?.stopped())break;
  out.attempted++;
  try{
   const raw=await fetchDetail(id,{token,budget});
   const verified=kind==='commitment'?normalizeOriginalDetail(id,raw,{now}):normalizeRelatedFinancialDetail(id,raw,{now});
   if(verified.id!==id||verified.phase!==(kind==='commitment'?1:kind==='liquidation'?2:3))throw Error('Identidade divergente');
   const evidence=summarizeRapSchema([raw]);
   mergeRapSchemaEvidence(out.byKind[kind],evidence);
   const group=out.byOrigin[originYear]||={commitment:emptyRapSchemaEvidence(),payment:emptyRapSchemaEvidence(),liquidation:emptyRapSchemaEvidence()};
   mergeRapSchemaEvidence(group[kind],evidence);out.verified++;
  }catch{out.unavailable++;}
 }
 return out;
}
