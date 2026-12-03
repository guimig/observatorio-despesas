/** R40: sondagem isolada da representacao de numeroAta no endpoint de unidades.
 * Manual Compras.gov v2.0, pp. 115-117; HTML atual sec. 8.3.
 * Testa somente numeros derivados de atas canonicamente identificadas, mantendo
 * o ano explicito (com barra ou concatenado). Nenhum resultado vira evidencia
 * canonica, saldo ou atribuicao institucional. Sem retry ou persistencia. */
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {unitProbeUrl,officialAtaId} from './arp-details.mjs';
import {referencedAtaIds,validateParticipantReferences} from './collect-pncp-ata-participants.mjs';
const MAX_BYTES=256*1024,MAX_ROWS=20,MAX_CALLS=6;
const BASE='https://dadosabertos.compras.gov.br/modulo-arp/3_consultarUnidadesItem';
const text=v=>typeof v==='string'||typeof v==='number'?String(v).trim():'';
const key=c=>c.manager+':'+c.number;
const variantNumbers=number=>{
 const m=/^(\d{1,10})\/(20\d{2})$/.exec(number);
 if(!m||Number(m[2])<2024)return [];
 const variants=[['original',number],['compact',m[1]+m[2]],['unpad_slash',String(Number(m[1]))+'/'+m[2]]];
 const seen=new Set();
 return variants.filter(([,v])=>{if(seen.has(v))return false;seen.add(v);return true;});
};
export function planUnitFormatProbe({atas,contracts,details}){
 const byId=new Map(atas.map(a=>[a.id,a])),priority=referencedAtaIds(atas,contracts),groups=new Map();
 for(const d of details){
  if(d.compras)groups.set(key(d.compras),(groups.get(key(d.compras))||0)+1);
 }
 const candidates=[];
 for(const d of details){
  const a=byId.get(d.ataId),c=d.compras;
  if(!a||!c||!priority.has(a.id)||groups.get(key(c))!==1||!Array.isArray(c.items))continue;
  const variants=variantNumbers(c.number);
  if(variants.length!==3)continue; // compare the same three formats in each sample
  const number=[...new Set(c.items.filter(i=>i.excluded!==true).map(i=>i.number))].sort((a,b)=>a-b)[0];
  try{unitProbeUrl(a,c,number);if(c.control!==officialAtaId(a))continue;}catch{continue;}
  candidates.push({a,c,number,variants,year:c.number.slice(-4)});
 }
 candidates.sort((a,b)=>b.year.localeCompare(a.year)||a.a.id.localeCompare(b.a.id));
 const chosen=[],years=new Set();
 for(const t of candidates){
  if(chosen.length===2)break;
  if(years.has(t.year))continue;
  chosen.push(t);years.add(t.year);
 }
 return chosen.flatMap((t,i)=>t.variants.map(([format,queryNumber])=>({
  sample:i+1,year:t.year,format,queryNumber,canonicalNumber:t.c.number,manager:t.c.manager,
  item:t.number,control:t.c.control,
  suppliers:t.c.items.filter(x=>x.number===t.number&&x.supplierCnpj).map(x=>x.supplierCnpj)
 })));
}
const validCount=x=>Number.isSafeInteger(x)&&x>=0;
const has=(r,k)=>Object.hasOwn(r,k);
export function summarizeUnitFormatPage(body,q){
 if(!body||typeof body!=='object'||!Array.isArray(body.resultado)||body.resultado.length>MAX_ROWS||
    !validCount(body.totalRegistros)||!validCount(body.totalPaginas))return {status:'unexpected_schema'};
 const rows=body.resultado,total=body.totalRegistros,pages=body.totalPaginas;
 // For nonempty pages empty=false is normal; explicitly contradictory flags are rejected.
 const consistent=rows.length===total&&((pages===0&&total===0)||pages===1)&&
  (body.paginasRestantes===undefined||body.paginasRestantes===0)&&
  (body.empty===undefined||body.empty===(rows.length===0));
 if(rows.some(r=>!r||typeof r!=='object'||Array.isArray(r)))return {status:'unexpected_schema'};
 const counts={rows:rows.length,exactCanonicalNumber:0,exactQueryNumber:0,exactManager:0,exactItem:0,
  exactControl:0,controlField:0,explicitCanonicalIdentity:0,unitCodeField:0,campusUnit:0,reitoriaUnit:0,
  registeredQuantityField:0,excludedTrue:0,exclusionField:0,supplierIdMatch:0};
 for(const r of rows){
  const n=text(r.numeroAta),manager=text(r.unidadeGerenciadora),item=text(r.numeroItem);
  const code=text(r.codigoUnidade),control=text(r.numeroControlePncpAta);
  if(n===q.canonicalNumber)counts.exactCanonicalNumber++;
  if(n===q.queryNumber)counts.exactQueryNumber++;
  if(manager===q.manager)counts.exactManager++;
  if(/^\d+$/.test(item)&&Number(item)===q.item)counts.exactItem++;
  if(has(r,'numeroControlePncpAta'))counts.controlField++;
  if(control===q.control)counts.exactControl++;
  if(n===q.canonicalNumber&&manager===q.manager&&/^\d+$/.test(item)&&Number(item)===q.item)counts.explicitCanonicalIdentity++;
  if(has(r,'codigoUnidade'))counts.unitCodeField++;
  if(code==='158459')counts.campusUnit++;
  if(code==='158125')counts.reitoriaUnit++;
  if(has(r,'quantidadeRegistrada'))counts.registeredQuantityField++;
  if(has(r,'excluida'))counts.exclusionField++;
  if(r.excluida===true)counts.excludedTrue++;
  // Only corporate IDs already in the canonical item can count as matches.
  // Never print supplier text, IDs, quantities or upstream field values.
  const supplier=text(r.fornecedor);
  if(/^\d{14}$/.test(supplier)&&q.suppliers.includes(supplier))counts.supplierIdMatch++;
 }
 return {status:consistent?(rows.length?'complete_nonempty':'complete_empty'):
  rows.length&&pages>1&&total>=rows.length?'partial_first_page':'inconsistent_page',
  total,pages,counts,canonicalWriteAuthorized:false};
}
async function boundedJson(response){
 if(!response.body)throw Error('unexpected_schema');
 if(Number(response.headers?.get('content-length'))>MAX_BYTES){await response.body.cancel();throw Error('response_too_large');}
 const reader=response.body.getReader(),decoder=new TextDecoder();let bytes=0,raw='';
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;
   if(bytes>MAX_BYTES){await reader.cancel();throw Error('response_too_large');}raw+=decoder.decode(value,{stream:true});}
  raw+=decoder.decode();
 }finally{reader.releaseLock();}
 try{return JSON.parse(raw);}catch{throw Error('unexpected_schema');}
}
export async function runUnitFormatProbe(input,{fetchFn=fetch,dryRun=false}={}){
 const plan=planUnitFormatProbe(input);
 if(plan.length>MAX_CALLS)throw Error('probe_limit');
 const label=q=>({sample:q.sample,year:q.year,format:q.format});
 if(dryRun)return {planned:plan.length,queries:plan.map(label),canonicalWriteAuthorized:false};
 const results=[];
 for(const q of plan){
  const url=new URL(BASE);
  for(const [k,v] of Object.entries({numeroAta:q.queryNumber,unidadeGerenciadora:q.manager,
   numeroItem:String(q.item),pagina:'1',tamanhoPagina:String(MAX_ROWS)}))url.searchParams.set(k,v);
  let finding;
  try{
   const r=await fetchFn(url,{headers:{accept:'application/json'},signal:AbortSignal.timeout(15000),redirect:'error'});
   if(r.status===204){await r.body?.cancel();finding={status:'http_204_no_content'};}
   else if(!r.ok){await r.body?.cancel();finding={status:Number.isInteger(r.status)&&r.status>=100&&r.status<=599?'http_'+r.status:'unexpected_http'};}
   else finding=summarizeUnitFormatPage(await boundedJson(r),q);
  }catch(e){finding={status:['response_too_large','unexpected_schema'].includes(e?.message)?e.message:'network_or_unavailable'};}
  results.push({...label(q),...finding});
  if(/^http_(401|403|429)$/.test(finding.status))break;
  if(results.length>=2&&results.slice(-2).every(r=>r.status==='network_or_unavailable'||/^http_5\d\d$/.test(r.status)))break;
 }
 return {planned:plan.length,executed:results.length,deferred:plan.length-results.length,results,
  canonicalWriteAuthorized:false,firstPageOnly:true,
  caution:'Representacoes alternativas experimentais; resposta vazia nao comprova saldo ou ausencia. Sem dados persistidos.'};
}
async function main(){
 const read=path=>readFile('data/procurement/'+path,'utf8').then(JSON.parse);
 const [{atas},{contracts},p]=await Promise.all(['atas.json','contracts.json','ata-participants.json'].map(read));
 validateParticipantReferences(p,atas);
 console.log(JSON.stringify(await runUnitFormatProbe({atas,contracts,details:p.details||[]},{dryRun:process.argv.includes('--dry-run')}),null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 main().catch(()=>{console.error('Sondagem de formato interrompida; nenhum dado persistido.');process.exitCode=1;});
