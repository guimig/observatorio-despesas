/** Metadado publico da fonte CGU. Nenhuma consulta documental nem persistencia.
 * A data publicada e somente um limite informado pela fonte; nao prova completude
 * da API por UG, nem converte consultas anteriores em vazios homologados. */
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
export const SOURCE_URL='https://portaldatransparencia.gov.br/origem-dos-dados';
const MAX_BYTES=1024*1024;
const MAX_ROWS=1000;
const SOURCE_ID='cgu_daily_expenses';
const fail=reason=>Object.assign(Error('Metadado CGU indisponivel'),{reason});
const REASONS=new Set(['http','transport','timeout','content_type','body_limit','invalid_markup','source_row_missing','source_row_ambiguous','invalid_date','inconsistent_dates','unexpected']);
function normalizeCell(value){
 const entities={nbsp:' ',amp:'&',ndash:'-',mdash:'-',aacute:'a',eacute:'e',iacute:'i',oacute:'o',uacute:'u',atilde:'a',otilde:'o',acirc:'a',ecirc:'e',ocirc:'o',agrave:'a',ccedil:'c',uuml:'u'};
 return value.replace(/<[^>]*>/g,' ')
  .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,(all,key)=>{
   if(key[0]!=='#')return entities[key.toLowerCase()]??all;
   const n=key[1]?.toLowerCase()==='x'?parseInt(key.slice(2),16):Number(key.slice(1));
   return Number.isInteger(n)&&n>0&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):all;
  }).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
  .replace(/[–—]/g,'-').replace(/\s+/g,' ').trim();
}
function isoBrazil(now){
 if(!(now instanceof Date)||!Number.isFinite(now.getTime()))throw fail('invalid_date');
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(x=>[x.type,x.value]));
 return p.year+'-'+p.month+'-'+p.day;
}
function parseDate(value){
 const m=/^(\d{2})\/(\d{2})\/(20\d{2})$/.exec(value);
 if(!m)throw fail('invalid_date');
 const iso=m[3]+'-'+m[2]+'-'+m[1],d=new Date(iso+'T00:00:00Z');
 if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==iso)throw fail('invalid_date');
 return iso;
}
/** Reconhece apenas a linha especifica, coluna de disponibilidade, nao a
 * data de processamento, previsao, cabecalho de outras bases ou data local. */
export function parseExpenseSourceHtml(html,{now=new Date()}={}){
 if(typeof html!=='string'||Buffer.byteLength(html)>MAX_BYTES)throw fail('body_limit');
 const clean=html.replace(/<!--[\s\S]*?-->/g,'').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'');
 const rows=[...clean.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)];
 if(!rows.length||rows.length>MAX_ROWS)throw fail('invalid_markup');
 const matches=rows.map(row=>[...row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]\s*>/gi)].map(c=>normalizeCell(c[1])))
  .filter(c=>/^tesouro gerencial\s*-\s*despesas diarias(?: dados disponiveis desde \d{2}\/20\d{2})?$/.test(c[0]||''));
 if(matches.length!==1)throw fail(matches.length?'source_row_ambiguous':'source_row_missing');
 const c=matches[0];
 if(c.length<4||c.length>6||!/^secretaria do tesouro nacional(?:\s*-\s*stn)?$/.test(c[1])||!/^diari[oa]$/.test(c[2]))throw fail('invalid_markup');
 const available=/^(\d{2}\/\d{2}\/20\d{2})(?: atualizando dados ate \d{2}\/\d{2}\/20\d{2})?$/.exec(c[3]);
 if(!available)throw fail('invalid_date');
 const availableThrough=parseDate(available[1]),today=isoBrazil(now);
 if(availableThrough>today||availableThrough<'2014-01-01')throw fail('invalid_date');
 const processing=[...new Set(c.slice(3).flatMap(s=>[...s.matchAll(/atualizando dados ate (\d{2}\/\d{2}\/20\d{2})/g)].map(x=>parseDate(x[1]))))];
 if(processing.length>1||processing.some(d=>d<availableThrough))throw fail('inconsistent_dates');
 return {source:SOURCE_ID,status:'observed',observedAt:now.toISOString(),availableThrough,processingThrough:processing[0]??null};
}
async function readBounded(response){
 const length=response.headers.get('content-length');
 if(length!==null&&(!/^\d+$/.test(length)||Number(length)>MAX_BYTES))throw fail('body_limit');
 if(!response.body)throw fail('invalid_markup');
 const reader=response.body.getReader(),chunks=[];let bytes=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;
   bytes+=value.byteLength;
   if(bytes>MAX_BYTES){await reader.cancel();throw fail('body_limit');}
   chunks.push(Buffer.from(value));
  }
 }finally{reader.releaseLock();}
 return Buffer.concat(chunks).toString('utf8');
}
/** Uma requisicao, URL fixa, sem token, sem redirect, sem registrar HTML.
 * Falhas nao retornam data presumida nem a data de hoje. */
export async function observeExpenseSource({fetcher=fetch,now=new Date(),timeoutMs=15000}={}){
 const observedAt=now.toISOString();
 try{
  const response=await fetcher(SOURCE_URL,{headers:{Accept:'text/html'},redirect:'error',signal:AbortSignal.timeout(timeoutMs)});
  if(!response.ok)return {source:SOURCE_ID,status:'unavailable',observedAt,reason:'http',httpStatus:Number.isInteger(response.status)?response.status:0};
  if(!/^text\/html(?:\s*;|$)/i.test(response.headers.get('content-type')||''))throw fail('content_type');
  return parseExpenseSourceHtml(await readBounded(response),{now});
 }catch(e){
  const reason=REASONS.has(e?.reason)?e.reason:['TimeoutError','AbortError'].includes(e?.name)?'timeout':e instanceof TypeError?'transport':'unexpected';
  return {source:SOURCE_ID,status:'unavailable',observedAt,reason};
 }
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
 const result=await observeExpenseSource();
 console.log('CGU origem dos dados (somente metadados): '+JSON.stringify(result));
}
