/** Sondagem opcional da granularidade dos catálogos Compras.gov.
 * Não é CONNATSOF, não possui referência anual e não autoriza valores.
 * Apenas primeira página, sem persistência, sem credenciais ou reintentos. */
import {pathToFileURL} from 'node:url';
import {readFourFrontsAudit} from './audit-four-fronts.mjs';
const routes={
 material:'https://dadosabertos.compras.gov.br/modulo-material/5_consultarMaterialNaturezaDespesa',
 service:'https://dadosabertos.compras.gov.br/modulo-servico/8_consultarNaturezaDespesaServico'
};
const MAX_BYTES=256*1024;
const count=x=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0?x:
 typeof x==='string'&&/^\d+$/.test(x)&&Number.isSafeInteger(Number(x))?Number(x):null;
export function catalogProbePlan(reference){
 const candidates=[...new Set((reference?.selected||[]).map(r=>r.code).filter(c=>typeof c==='string'&&/^\d{8}$/.test(c)&&c.slice(4,6)!=='00'&&c.slice(6)!=='00'))].slice(0,6);
 const control=candidates[0]?.slice(0,6);
 const queries=(control?[control,...candidates]:[]).flatMap(code=>Object.keys(routes).map(source=>({source,code,control:code.length===6})));
 return {queries,maxCalls:queries.length,maxBytes:MAX_BYTES,firstPageOnly:true,annualReference:false,monetaryAggregationAuthorized:false};
}
export function summarizeCatalogPage(payload,code){
 if(!Array.isArray(payload?.resultado))return {status:'unexpected_schema'};
 const rows=payload.resultado,total=count(payload.totalRegistros),pages=count(payload.totalPaginas);
 const counts={exact:0,otherSix:0,otherEight:0,unknown:0};
 const labels=new Set();
 for(const r of rows){
  const c=r?.codigoNaturezaDespesa;
  if(c===code){
   counts.exact++;
   if(typeof r.nomeNaturezaDespesa==='string'&&r.nomeNaturezaDespesa.trim())
    labels.add(r.nomeNaturezaDespesa.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim().replace(/\s+/g,' '));
  }else if(typeof c==='string'&&/^\d{6}$/.test(c))counts.otherSix++;
  else if(typeof c==='string'&&/^\d{8}$/.test(c))counts.otherEight++;
  else counts.unknown++;
 }
 const status=counts.exact?'exact_code_observed':rows.length?'no_exact_match_first_page':
  total===0?'empty_first_page':'empty_or_inconsistent_page';
 return {status,rows:rows.length,total,pages,counts,distinctExactLabels:labels.size};
}
async function boundedJson(response){
 if(!response.body)throw Error('unexpected_schema');
 const length=response.headers?.get('content-length');
 if(length&&Number(length)>MAX_BYTES){await response.body.cancel();throw Error('response_too_large');}
 const reader=response.body.getReader(),decoder=new TextDecoder();let bytes=0,raw='';
 try{
  while(true){
   const {done,value}=await reader.read();if(done)break;
   bytes+=value.byteLength;
   if(bytes>MAX_BYTES){await reader.cancel();throw Error('response_too_large');}
   raw+=decoder.decode(value,{stream:true});
  }
  raw+=decoder.decode();
 }finally{reader.releaseLock();}
 try{return JSON.parse(raw);}catch{throw Error('unexpected_schema');}
}
export async function runCatalogProbe(reference,{fetchFn=fetch,dryRun=false}={}){
 const plan=catalogProbePlan(reference);
 if(dryRun)return plan;
 const results=[];
 for(const query of plan.queries){
  const url=new URL(routes[query.source]);url.searchParams.set('pagina','1');
  url.searchParams.set('codigoNaturezaDespesa',query.code);
  if(query.source==='material')url.searchParams.set('tamanhoPagina','10');
  let finding;
  try{
   const response=await fetchFn(url,{headers:{accept:'application/json'},signal:AbortSignal.timeout(15000),redirect:'error'});
   if(!response.ok){await response.body?.cancel();finding={status:'http_'+response.status};}
   else finding=summarizeCatalogPage(await boundedJson(response),query.code);
  }catch(e){finding={status:['response_too_large','unexpected_schema'].includes(e?.message)?e.message:'network_or_unavailable'};}
  results.push({...query,...finding});
  if(/^http_(401|403|429)$/.test(finding.status))break;
  if(results.length>=2&&results.slice(-2).every(r=>r.status==='network_or_unavailable'||/^http_5\d\d$/.test(r.status)))break;
 }
 return {planned:plan.maxCalls,executed:results.length,results,firstPageOnly:true,
  annualReference:false,independentReferenceValidated:false,monetaryAggregationAuthorized:false,
  caution:'CATMAT/CATSER: correspondencia de codigo na pagina observada, nao validade contábil, historica ou NDD de NE.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const audit=await readFourFrontsAudit();
  const result=await runCatalogProbe(audit.expenseNature.referenceProbePlan,{dryRun:process.argv.includes('--dry-run')});
  console.log(JSON.stringify(result,null,2));
 }catch{console.error('Sondagem de referencia NDD: acervo indisponivel ou invalido.');process.exitCode=1;}
}
