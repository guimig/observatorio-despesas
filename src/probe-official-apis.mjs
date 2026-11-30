/**
 * Sondagem efemera dos catalogos oficiais OpenAPI, sem consultar dados da
 * execucao ou persistir payloads. Falha de acesso nao e ausencia de registros.
 * Somente rotas predefinidas e nomes de parametros entram nos logs.
 */
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

export const API_CATALOG=Object.freeze([
 {name:'CGU',url:'https://api.portaldatransparencia.gov.br/v3/api-docs',
  routes:[
   '/api-de-dados/despesas/documentos',
   '/api-de-dados/despesas/favorecidos-finais-por-documento',
   '/api-de-dados/despesas/plano-orcamentario',
   '/api-de-dados/contratos/id',
   '/api-de-dados/despesas/documentos/{codigo}',
   '/api-de-dados/despesas/documentos-relacionados',
   '/api-de-dados/despesas/empenhos-impactados',
   '/api-de-dados/despesas/itens-de-empenho/historico',
   '/api-de-dados/licitacoes/empenhos',
   '/api-de-dados/licitacoes/contratos-relacionados-licitacao',
   '/api-de-dados/contratos/documentos-relacionados',
   '/api-de-dados/licitacoes',
   '/api-de-dados/contratos']},
 {name:'COMPRAS_ABERTOS',url:'https://dadosabertos.compras.gov.br/v3/api-docs',
  routes:[
   '/modulo-uasg/1_consultarUasg',
   '/modulo-uasg/2_consultarOrgao',
   '/modulo-contratacoes/1_consultarContratacoes_PNCP_14133',
   '/modulo-contratacoes/1.1_consultarContratacoes_PNCP_14133_Id',
   '/modulo-contratacoes/2_consultarItensContratacoes_PNCP_14133',
   '/modulo-contratacoes/2.1_consultarItensContratacoes_PNCP_14133_Id',
   '/modulo-contratacoes/3_consultarResultadoItensContratacoes_PNCP_14133',
   '/modulo-contratacoes/3.1_consultarResultadoItensContratacoes_PNCP_14133_Id',
   '/modulo-arp/1_consultarARP',
   '/modulo-arp/2_consultarARPItem',
   '/modulo-arp/3_consultarUnidadesItem',
   '/modulo-arp/4_consultarEmpenhosSaldoItem',
   '/modulo-arp/5_consultarAdesoesItem',
   '/modulo-contratos/1_consultarContratos',
   '/modulo-contratos/1.1_consultarContratos_Id',
   '/modulo-contratos/2_consultarContratosItem',
   '/modulo-contratos/2.1_consultarContratosItem_Id',
   '/modulo-ocds/1_releases',
   '/modulo-pgc/1_consultarPgcDetalhe']},
 {name:'CONTRATOS_GOV',url:'https://contratos.comprasnet.gov.br/docs/api-docs.json',
  routes:[
   '/api/v1/empenho/rp',
   '/api/v2/empenho',
   '/api/v1/empenho/ano/{ano}/ug/{unidade}',
   '/api/v1/empenho/ug/{unidade}',
   '/api/v1/empenho',
   '/api/v1/contrato/empenho/consultar/{empenho_id}',
   '/api/contrato/{contrato_id}/empenhos',
   '/api/v1/minuta/uasg/{uasg_da_minuta}/ano/{ano}',
   '/api/v1/contrato/empenhoporuasg/{codigo_unidade_emitente}/{numero_empenho}',
   '/api/v1/empenho/pdm/{pdm}/ug/{unidade}/ano/{ano}',
   '/api/v1/empenho/codigoservico/{codigo}/ug/{unidade}/ano/{ano}']},
 {name:'SIAFI_STA',url:'https://sta.api.gov.br/docs?api-docs.json',
  routes:['/api/empenho/{dado}','/api/empenho/dadosbasicos/{dado}',
   '/api/empenho/ano/{ano}/ug/{ug}','/api/empenho/ano/{ano}/ug/{ug}/dia/{data}',
   '/api/rp/ano/{ano}/ug/{ug}','/api/estrutura/naturezadespesas',
   '/api/saldocontabil/ano/{ano}/ug/{unidade}/gestao/{gestao}/contacontabil/{conta_contabil}',
   '/api/ordembancaria/documento/{dado}']},
 {name:'PNCP',url:'https://pncp.gov.br/api/consulta/v3/api-docs',
  routes:[
   '/v1/contratos/atualizacao',
   '/v1/instrumentoscobranca/inclusao',
   '/v1/atas/atualizacao',
   '/v1/contratacoes/atualizacao',
   '/v1/pca/usuario',
   '/v1/pca/atualizacao']}
]);
const MAX_BYTES=8*1024*1024;
const SAFE_NAME=/^[a-zA-Z0-9_-]{1,60}$/;

function paramShape(param){
 if(param?.in!=='query'||typeof param.name!=='string'||!SAFE_NAME.test(param.name))
   return null;
 const value={name:param.name,required:param.required===true};
 // Restricao NUMERICA publicada na especificacao, sem mensagens livres.
 for(const key of ['minimum','maximum']){
   const limit=param.schema?.[key];
   if(Number.isSafeInteger(limit)&&limit>=0&&limit<=100000)
     value[key]=limit;
 }
 return value;
}

/** Nenhuma chave nao selecionada, exemplo, responseBody ou dado pessoal e retornado. */
export function summarizeOpenApi(spec,source){
 if(!spec||typeof spec!=='object'||Array.isArray(spec)||!spec.paths||
   typeof spec.paths!=='object'||Array.isArray(spec.paths))
   return {status:'invalid_openapi',routes:[]};
 const rootSecurity=Array.isArray(spec.security)?spec.security:null;
 const routes=source.routes.map(path=>{
   const item=spec.paths[path],operation=item?.get;
   if(!operation||typeof operation!=='object')
     return {path,status:'not_documented'};
   const params=[...(Array.isArray(item.parameters)?item.parameters:[]),
     ...(Array.isArray(operation.parameters)?operation.parameters:[])];
   const cleanParams=params.map(paramShape).filter(Boolean);
   const unique=new Map(cleanParams.map(p=>[p.name,p]));
   const security=Array.isArray(operation.security)?operation.security:rootSecurity;
   return {path,status:'documented',query:[...unique.values()].slice(0,30),
     parameterReferences:params.some(p=>typeof p?.$ref==='string'),
     authentication:security?.length?'declared':'not_declared'};
 });
 const result={status:'openapi_available',routes};
 // Apenas metadados dos schemas explicitamente nomeados na documentacao STA.
 // Nao incluir descricoes, exemplos, valores, tokens ou schemas de login.
 if(source.name==='CGU'){
   result.schemas={};
   for(const name of ['DocumentoRelacionadoDTO','EmpenhoComprasDTO','LicitacaoDTO','ContratoDTO','CompraDTO']){
    const props=spec.components?.schemas?.[name]?.properties;
    if(props&&typeof props==='object'&&!Array.isArray(props))result.schemas[name]=Object.keys(props).filter(k=>SAFE_NAME.test(k)).sort().slice(0,100);
   }
 }
 if(source.name==='SIAFI_STA'){
   result.schemas={};
   for(const name of ['Empenho','EmpenhoUnico','Item','SaldoContabil','EmpenhoOrdembancaria']){
     const props=spec.components?.schemas?.[name]?.properties;
     if(!props||typeof props!=='object'||Array.isArray(props))continue;
     result.schemas[name]=Object.keys(props).filter(k=>SAFE_NAME.test(k)).sort().slice(0,100);
   }
 }
 return result;
}
async function boundedJson(response){
 if(!response?.ok)return {status:response?.status===401||response?.status===403?
   'authentication_or_access_required':'http_unavailable'};
 const length=Number(response.headers?.get('content-length'));
 if(Number.isFinite(length)&&length>MAX_BYTES)return {status:'oversized_specification'};
 const body=response.body;
 if(!body||typeof body.getReader!=='function')return {status:'invalid_body'};
 const reader=body.getReader(),chunks=[];
 let bytes=0;
 try{
   while(true){
     const {done,value}=await reader.read();
     if(done)break;
     bytes+=value.length;
     if(bytes>MAX_BYTES){await reader.cancel();return {status:'oversized_specification'};}
     chunks.push(value);
   }
   const text=new TextDecoder().decode(Buffer.concat(chunks));
   const data=JSON.parse(text);
   return {status:'parsed',data};
 }catch{return {status:'invalid_json_or_body'};}
}
/** Restrito a catalogos whitelisted; nenhum endpoint financeiro e chamado. */
export async function inspectOfficialCatalog(source,{
 fetchFn=fetch,timeoutMs=16000
}={}){
 const matched=API_CATALOG.find(item=>item.name===source?.name&&item.url===source.url);
 if(!matched)throw Error('Fonte nao autorizada');
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1000||timeoutMs>30000)
   throw Error('Timeout invalido');
 let response;
 try{
   response=await fetchFn(source.url,{headers:{Accept:'application/json'},
     redirect:'error',signal:AbortSignal.timeout(timeoutMs)});
 }catch{return {source:source.name,status:'network_unavailable',routes:[]};}
 const result=await boundedJson(response);
 if(result.status!=='parsed')return {source:source.name,status:result.status,routes:[]};
 return {source:matched.name,...summarizeOpenApi(result.data,matched)};
}
export function selectedCatalogs(fourFronts=false){
 return fourFronts?API_CATALOG.filter(s=>['CGU','COMPRAS_ABERTOS','PNCP'].includes(s.name)):API_CATALOG;
}
export async function main(){
 for(const source of selectedCatalogs(process.argv.includes('--four-fronts'))){
   const result=await inspectOfficialCatalog(source);
   console.log('Metadados oficiais OpenAPI: '+JSON.stringify(result));
 }
 console.log('Sondagem de documentacao: nao testa acesso aos dados, cobertura, '+
   'atualizacao da UG 158459, autenticacao efetiva ou saldos de RAP.');
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
 main().catch(()=>{
   console.error('Sondagem de metadados nao concluida; nenhum dado alterado.');
   process.exitCode=1;
 });
}
