/** Metadados declarados pela CGU, não prova de completude do endpoint ou da UG.
 * Consulta pública isolada, sem chave CGU, persistência de HTML ou dados pessoais. */
import {appendFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
export const SOURCE_URL='https://portaldatransparencia.gov.br/origem-dos-dados';
export const SOURCE_DATASET='tesouro_gerencial_despesas_diarias';
const MAX_BYTES=2*1024*1024;
const entities={nbsp:' ',amp:'&',ndash:'-',mdash:'-',aacute:'á',Aacute:'Á',atilde:'ã',otilde:'õ',eacute:'é',iacute:'í',oacute:'ó',uacute:'ú',ccedil:'ç',acirc:'â',ecirc:'ê',ocirc:'ô'};
function textOnly(html){
 return html.replace(/<!--[\s\S]*?-->/g,' ').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ')
  .replace(/<[^>]+>/g,' ').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,(all,key)=>{
   if(Object.hasOwn(entities,key))return entities[key];
   if(key[0]==='#'){const n=key[1].toLowerCase()==='x'?parseInt(key.slice(2),16):Number(key.slice(1));if(Number.isInteger(n)&&n>0&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff))return String.fromCodePoint(n);}
   return all;
  }).replace(/\s+/g,' ').trim();
}
const normalized=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[–—]/g,'-').toLowerCase().trim();
const dayPattern='(\\d{2}/\\d{2}/20\\d{2})';
function dateIso(s){
 if(!/^\d{2}\/\d{2}\/20\d{2}$/.test(s||''))return null;
 const [d,m,y]=s.split('/');const iso=y+'-'+m+'-'+d;
 const t=Date.parse(iso+'T00:00:00Z');
 return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===iso?iso:null;
}
export function brazilDay(now){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(x=>[x.type,x.value]));
 return p.year+'-'+p.month+'-'+p.day;
}
const unknown=(now,reason)=>({schemaVersion:1,dataset:SOURCE_DATASET,source:SOURCE_URL,status:'unknown',checkedAt:now.toISOString(),reason});
/** Seleciona somente a linha exata de despesas diárias, nunca orçamento/emendas.
 * Falha fechada diante de linha ausente, duplicada ou alteração de estrutura. */
export function parseCguFreshness(html,{now=new Date()}={}){
 if(typeof html!=='string'||Buffer.byteLength(html)>MAX_BYTES)return unknown(now,'body_limit_or_shape');
 const rows=[...html.replace(/<!--[\s\S]*?-->/g,' ').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ').matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)].map(r=>[...r[1].matchAll(/<(td|th)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)].map(x=>textOnly(x[2])));
 const candidates=rows.filter(r=>/^tesouro gerencial\s*-\s*despesas diarias(?:\s+dados disponiveis desde\b.*)?$/.test(normalized(r[0]||'')));
 if(candidates.length!==1)return unknown(now,candidates.length?'ambiguous_dataset':'dataset_not_found');
 const row=candidates[0];
 if(row.length<5||row.length>6||!/secretaria do tesouro nacional/.test(normalized(row[1]))||!/^diari[oa]$/.test(normalized(row[2])))return unknown(now,'unexpected_columns');
 const declared=dateIso(row[3]);
 if(!declared||declared<'2014-01-01'||declared>brazilDay(now))return unknown(now,'invalid_declared_date');
 const tail=normalized(row.slice(4).join(' '));
 const planned=tail.match(new RegExp('prevista para o dia\\s+'+dayPattern));
 const processing=tail.match(new RegExp('atualizando dados ate\\s+'+dayPattern));
 if((planned&&!dateIso(planned[1]))||(processing&&!dateIso(processing[1])))return unknown(now,'invalid_optional_date');
 return {schemaVersion:1,dataset:SOURCE_DATASET,source:SOURCE_URL,status:'observed',checkedAt:now.toISOString(),declaredThrough:declared,periodicity:'daily',
   ...(planned?{nextPlannedDate:dateIso(planned[1])}:{}),...(processing?{processingThrough:dateIso(processing[1])}:{})};
}
export async function fetchCguFreshness({fetcher=fetch,now=new Date()}={}){
 try{
  const response=await fetcher(SOURCE_URL,{headers:{Accept:'text/html'},redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!response.ok)return unknown(now,'http_'+response.status);
  if(!/^text\/html\b/i.test(response.headers.get('content-type')||''))return unknown(now,'unexpected_content_type');
  const length=response.headers.get('content-length');
  if(length&&Number(length)>MAX_BYTES){await response.body?.cancel();return unknown(now,'body_limit_or_shape');}
  if(!response.body)return unknown(now,'body_limit_or_shape');
  const reader=response.body.getReader();const decoder=new TextDecoder();let total=0,html='';
  try{
   while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;
    if(total>MAX_BYTES){await reader.cancel();return unknown(now,'body_limit_or_shape');}
    html+=decoder.decode(value,{stream:true});
   }
   html+=decoder.decode();
  }finally{reader.releaseLock();}
  return parseCguFreshness(html,{now});
 }catch{return unknown(now,'transport_or_timeout');}
}
/** Monitora apenas, sem alterar cobertura ou confirmação financeira. */
export function freshnessSummary(current,{now=new Date(),previous=null}={}){
 const today=brazilDay(now);
 const verified=current?.status==='observed'&&current.dataset===SOURCE_DATASET&&
  /^\d{4}-\d{2}-\d{2}$/.test(current.declaredThrough||'')&&
  Number.isFinite(Date.parse(current.checkedAt))&&Date.parse(current.checkedAt)<=now.getTime()+60000&&
  now.getTime()-Date.parse(current.checkedAt)<=24*3600000&&current.declaredThrough<=today;
 const regression=verified&&previous?.status==='observed'&&previous.dataset===SOURCE_DATASET&&previous.declaredThrough>current.declaredThrough;
 if(!verified||regression)return {status:'unknown',reason:regression?'date_regression':current?.status==='unknown'?current.reason:'stale_or_invalid_metadata',declaredThrough:null,delayDays:null};
 const delayDays=Math.round((Date.parse(today+'T00:00:00Z')-Date.parse(current.declaredThrough+'T00:00:00Z'))/86400000);
 return {status:'observed',declaredThrough:current.declaredThrough,delayDays,plannedOverdue:Boolean(current.nextPlannedDate&&current.nextPlannedDate<today)};
}
async function main(){
 const observation=await fetchCguFreshness();
 const result={observation,summary:freshnessSummary(observation)};
 console.log('CGU atualidade oficial (somente metadados): '+JSON.stringify(result));
 if(process.env.GITHUB_OUTPUT)await appendFile(process.env.GITHUB_OUTPUT,'declared_through='+(result.summary.declaredThrough||'')+'\n');
 if(process.env.GITHUB_STEP_SUMMARY)await appendFile(process.env.GITHUB_STEP_SUMMARY,'CGU atualidade declarada: '+JSON.stringify(result)+'\n');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 main().catch(()=>{console.error('Monitor de atualidade CGU: falha interna; cobertura inalterada.');process.exitCode=1;});
