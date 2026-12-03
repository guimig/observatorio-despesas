import {assertScopeMonth} from './collection-scope.mjs';
/** Fontes públicas de contratos, com escopos separados IFC x Campus Araquari. */
import { parseMoneyCents } from './cgu.mjs';
import { publicItemDescription } from './enrich-cgu.mjs';
import {publicNarrativeText} from './public-narrative.mjs';
import { assertPublicSafe, maskCpf } from './privacy.mjs';
export { matchDocumentContract } from '../assets/procurement-links.js';

export const CAMPUS_UG='158459';
export const CAMPUS_CNPJ='10635424000348';
export const REITORIA_CNPJ='10635424000186';
const PNCP='https://pncp.gov.br/api/consulta/v1/contratos';
const COMPRAS='https://dadosabertos.compras.gov.br';
const PNCP_ID=/^\d{14}-[1-9]-\d{6}\/20\d{2}$/;
const VALID_MONTH=/^20\d{2}-(0[1-9]|1[0-2])$/;
const PROCESS=/^\d{5}\.\d{6}\/20\d{2}-\d{2}$/;

function intRange(value,fallback,max){
  const n=Number(value??fallback);
  if(!Number.isSafeInteger(n)||n<1||n>max)throw Error('Parâmetro numérico inválido');
  return n;
}
function text(value,max=90){
  if(typeof value!=='string')return null;
  const t=value.trim();
  return t.length>0&&t.length<=max ? t:null;
}
function code(value,max=90){
  const t=text(String(value??''),max);
  return t&&/^[A-Za-z0-9_./ -]+$/.test(t)?t:null;
}
function iso(value){
  const s=typeof value==='string'?value.slice(0,10):'';
  if(!/^20\d{2}-\d{2}-\d{2}$/.test(s))return null;
  const d=new Date(s+'T00:00:00Z');
  return Number.isFinite(d.valueOf())&&d.toISOString().slice(0,10)===s?s:null;
}
function cnpj(value){
  const s=String(value??'').replace(/\D/g,'');
  return s.length===14?s:null;
}
function supplier(row,rawCode,typeField,nameField){
  const raw=String(row?.[rawCode]??'').trim();
  const digits=raw.replace(/\D/g,'');
  const type=String(row?.[typeField]??'').toUpperCase().trim();
  if(digits.length===14&&type!=='PF'){
    const name=publicItemDescription(row?.[nameField],150);
    return {supplierCnpj:digits,...(name?{supplierName:name}:{})};
  }
  if((digits.length===11||/^\*\*\*\.\d{3}\.\d{3}-\*\*$/.test(raw))&&type!=='PJ'){
    return {supplierCpfMasked:maskCpf(raw)};
  }
  return {};
}
function processo(raw){
  const s=code(raw,50);
  return s&&PROCESS.test(s)?s:null;
}
function amount(value){
  const cents=parseMoneyCents(value);
  return cents===null?undefined:cents;
}
export function monthBounds(month,now=new Date()){
  if(!VALID_MONTH.test(month))throw Error('Competência inválida');
  assertScopeMonth(month);
  const [year,number]=month.split('-').map(Number);
  const end=new Date(Date.UTC(year,number,0)).toISOString().slice(0,10);
  const today=new Date(now).toISOString().slice(0,10);
  const finish=end>today?today:end;
  return {start:month+'-01',end:finish};
}
export function pncpUrl(month,cnpjOrgao,page=1){
  if(![REITORIA_CNPJ,CAMPUS_CNPJ].includes(cnpjOrgao))
    throw Error('CNPJ institucional não autorizado');
  const {start,end}=monthBounds(month);
  if(start>end)throw Error('Competência futura não consultável');
  const params=new URLSearchParams({
    dataInicial:start.replaceAll('-',''),dataFinal:end.replaceAll('-',''),
    cnpjOrgao,pagina:String(intRange(page,1,1000)),tamanhoPagina:'100'
  });
  return PNCP+'?'+params;
}
export function uasgUrl(){
  return COMPRAS+'/modulo-uasg/1_consultarUasg?'+
    new URLSearchParams({pagina:'1',codigoUasg:CAMPUS_UG,statusUasg:'true'});
}
export function comprasUrl(orgao,month,page=1){
  if(!/^\d{3,9}$/.test(String(orgao)))throw Error('Código de órgão não validado');
  const {start,end}=monthBounds(month);
  const params=new URLSearchParams({
    codigoOrgao:String(orgao),codigoUnidadeGestora:CAMPUS_UG,
    dataVigenciaInicialMin:start,dataVigenciaInicialMax:end,
    pagina:String(intRange(page,1,1000)),tamanhoPagina:'100'
  });
  return COMPRAS+'/modulo-contratos/1_consultarContratos?'+params;
}
const FAILURE_REASONS=new Set([
  'http','transport','timeout_or_abort','invalid_json','invalid_envelope','invalid_page_count',
  'page_count_changed','empty_page','duplicate_page','page_limit','record_count_mismatch',
  'invalid_record_count','record_count_changed','record_count_presence_changed','duplicate_identity','unconfirmed_uasg','conflicting_identity',
  'unexpected_error'
]);
const FAILURE_SCOPES=new Set(['campus','reitoria','uasg','contracts']);
export class HttpFailure extends Error {
  constructor(status,reason=status===0?'transport':'http'){
    super('API HTTP '+status);this.status=status;this.reason=reason;
  }
}
export class CatalogScanFailure extends Error {
  constructor(reason,message){super(message);this.reason=reason;}
}
function failure(reason,message){return new CatalogScanFailure(reason,message);}
function withFailureContext(error,{scope,page}={}){
  const e=error instanceof HttpFailure||error instanceof CatalogScanFailure?
    error:failure('unexpected_error','Falha não classificada na consulta contratual');
  if(FAILURE_SCOPES.has(scope))e.scope=scope;
  if(Number.isSafeInteger(page)&&page>0&&page<=50)e.page=page;
  return e;
}
/** Telemetria com vocabulário fechado, sem mensagem, URL, identificador ou payload. */
export function describeCatalogFailure(error){
  const known=error instanceof HttpFailure||error instanceof CatalogScanFailure;
  const reason=known&&FAILURE_REASONS.has(error.reason)?error.reason:'unexpected_error';
  const httpStatus=error instanceof HttpFailure&&Number.isInteger(error.status)&&error.status>=0&&error.status<=599?
    error.status:0;
  return {httpStatus,failureReason:reason,
    ...(known&&FAILURE_SCOPES.has(error.scope)?{failureScope:error.scope}:{}),
    ...(known&&Number.isSafeInteger(error.page)&&error.page>0&&error.page<=50?{failurePage:error.page}:{})};
}
export async function requestPublicJSON(url,{fetcher=fetch,wait=async ms=>new Promise(r=>setTimeout(r,ms))}={}){
  // URL é construída internamente; nenhuma resposta bruta é incluída em erros.
  if(typeof url!=='string'||!url.startsWith('https://')||
     !([new URL(PNCP).hostname,new URL(COMPRAS).hostname].includes(new URL(url).hostname))){
    throw Error('Host externo não autorizado');
  }
  for(let attempt=0;attempt<3;attempt++){
    let response;
    try{
      response=await fetcher(url,{headers:{Accept:'application/json'},
        signal:AbortSignal.timeout(18000)});
    }catch(error){
      if(attempt===2)throw new HttpFailure(0,
        ['TimeoutError','AbortError'].includes(error?.name)?'timeout_or_abort':'transport');
      await wait(850*(attempt+1));continue;
    }
    if([429,500,502,503,504].includes(response.status)&&attempt<2){
      await wait(1100*(attempt+1));continue;
    }
    if(response.status===204)return {dados:[],totalPaginas:0};
    if(!response.ok)throw new HttpFailure(response.status);
    try{return await response.json();}
    catch{throw failure('invalid_json','Formato JSON externo inválido');}
  }
  throw new HttpFailure(0);
}
/** R28: classes exclusivas da primeira barreira que rejeita o registro.
 * Compartilhadas pela normalização e pelo diagnóstico, sem alterar aceitação.
 */
export const PNCP_SKIPPED_REASONS=Object.freeze([
  'invalid_record_shape','invalid_pncp_identity','outside_institutional_org','invalid_publication_date',
  'publication_month_mismatch','queried_org_mismatch','identity_org_mismatch',
  'identity_not_instrument','identity_before_cutoff','unclassified'
]);
function pncpRequiredFields(row){
  if(!row||typeof row!=='object'||Array.isArray(row))return {reason:'invalid_record_shape'};
  const id=text(row.numeroControlePNCP,60);
  const org=cnpj(row.orgaoEntidade?.cnpj);
  const published=iso(row.dataPublicacaoPncp);
  if(!PNCP_ID.test(id??''))return {reason:'invalid_pncp_identity'};
  if(![CAMPUS_CNPJ,REITORIA_CNPJ].includes(org))return {reason:'outside_institutional_org'};
  if(!published)return {reason:'invalid_publication_date'};
  return {id,org,published};
}
function pncpScopeRejection(value,month,org,requireOrgMatch){
  if(value.publishedMonth!==month)return 'publication_month_mismatch';
  if(!requireOrgMatch)return null;
  if(value.orgCnpj!==org)return 'queried_org_mismatch';
  if(!value.pncpId.startsWith(org+'-'))return 'identity_org_mismatch';
  if(!value.pncpId.startsWith(org+'-2-'))return 'identity_not_instrument';
  if(Number(value.pncpId.slice(-4))<2024)return 'identity_before_cutoff';
  return null;
}
export function normalizePncp(row){
  const {id,org,published,reason}=pncpRequiredFields(row);
  if(reason)return null;
  const unit=code(row.unidadeOrgao?.codigoUnidade,25);
  // scope identifica o cadastro publicador, NÃO o campus beneficiário.
  // Contratação centralizada pelo IFC (UASG 158125) pode atender qualquer campus.
  const scope=org===CAMPUS_CNPJ?'campus':'ifc';
  const contract={
    id:'pncp:'+id,source:'pncp',scope,orgCnpj:org,
    publishedMonth:published.slice(0,7),number:code(row.numeroContratoEmpenho,65),
    pncpId:id,procurementId:
      /^\d{14}-1-\d{6}\/20\d{2}$/.test(String(
        row.numeroControlePncpCompra??row.numeroControlePNCPCompra??''))?
        (row.numeroControlePncpCompra??row.numeroControlePNCPCompra):null,
    process:processo(row.processo),unitCode:unit,
    signed:iso(row.dataAssinatura),starts:iso(row.dataVigenciaInicio),
    ends:iso(row.dataVigenciaFim),amountCents:amount(row.valorGlobal)
  };
  // Adesao e atributo do instrumento do orgao aderente, nao da ata gerenciada.
  if(id.startsWith(org+'-2-')){
    if(typeof row.frutoAdesao==='boolean')contract.adhesion=row.frutoAdesao;
    if(typeof row.temRemanejamento==='boolean')contract.remanejamento=row.temRemanejamento;
    const control=row.numeroControlePncpAta??row.numeroControlePNCPAta;
    if(typeof control==='string'&&/^\d{14}-1-\d{6}\/20\d{2}-\d{6}$/.test(control)&&
       (!contract.procurementId||control.slice(0,-7)===contract.procurementId||contract.adhesion===true))contract.ataControl=control;
  }
  const vendor=supplier(row,'niFornecedor','tipoPessoa','nomeRazaoSocialFornecedor');
  Object.assign(contract,vendor);
  const object=publicNarrativeText(row.objetoContrato);
  if(object)contract.object=object;
  const kind=publicItemDescription(row.tipoContrato?.nome,80);
  if(kind)contract.kind=kind;
  const changed=iso(row.dataAtualizacaoGlobal??row.dataAtualizacao);
  if(changed)contract.sourceUpdatedAt=changed;
  return assertPublicSafe(Object.fromEntries(Object.entries(contract)
    .filter(([,v])=>v!==null&&v!==undefined)));
}
export function normalizeCompras(row){
  if(!row||typeof row!=='object'||Array.isArray(row)||
     String(row.codigoUnidadeGestora??'')!==CAMPUS_UG)return null;
  const number=code(row.numeroContrato,65);
  const starts=iso(row.dataVigenciaInicial);
  if(!number||!starts)return null;
  // Chave formada por UG+numero do instrumento, que deve incluir o exercício.
  // Se o número não identificar o exercício, usa início da vigência para evitar
  // colisões sem presumir identificador único fornecido pela API.
  const year=/\/(20\d{2})$/.exec(number)?.[1]||starts.slice(0,4);
  const id='compras:'+CAMPUS_UG+':'+year+':'+number.replaceAll(' ','');
  const contract={id,source:'compras',scope:'campus',publishedMonth:starts.slice(0,7),
    number,unitCode:CAMPUS_UG,process:processo(row.processo),
    starts,ends:iso(row.dataVigenciaFinal),amountCents:amount(row.valorGlobal)};
  Object.assign(contract,supplier(row,'niFornecedor','tipoPessoaFornecedor','nomeRazaoSocialFornecedor'));
  const object=publicNarrativeText(row.objeto);
  if(object)contract.object=object;
  const kind=publicItemDescription(row.nomeTipo,80);
  if(kind)contract.kind=kind;
  return assertPublicSafe(Object.fromEntries(Object.entries(contract)
    .filter(([,v])=>v!==null&&v!==undefined)));
}
function countValue(value,max=Number.MAX_SAFE_INTEGER){
  if(typeof value!=='number'&&!(typeof value==='string'&&/^\d+$/.test(value)))return null;
  const n=Number(value);
  return Number.isSafeInteger(n)&&n>=0&&n<=max?n:null;
}
function pages(body,envelopeFields=['data','dados','resultado']){
  // PNCP publica `data`; Compras.gov.br publica `resultado`.
  // Alguns retornos intermediários usam `dados`; aceitar apenas listas.
  if(!body || typeof body!=='object' || Array.isArray(body) ||
     !envelopeFields.some(key=>Array.isArray(body[key])))
    throw failure('invalid_envelope','Envelope de paginação inválido');
  const rows=envelopeFields.map(key=>body[key]).find(Array.isArray);
  const total=countValue(body.totalPaginas,1000);
  if(total===null)throw failure('invalid_page_count','Contagem de páginas desconhecida');
  if(total===0&&rows.length)throw failure('invalid_envelope','Página declarada vazia contém registros');
  return {rows,total};
}
export async function paginate(makeUrl,{fetcher=requestPublicJSON,maxPages=15,verifyRecordTotal=false,pncpNotices=false}={}){
  const limit=intRange(maxPages,15,pncpNotices?50:40),collected=[],seen=new Set(),seenPncpIds=new Set();
  let total=null,expectedRecords=null,declaredCount=null;
  for(let page=1;page<=limit;page++){
    try{
      const body=await fetcher(makeUrl(page));
      const p=pages(body,pncpNotices?['data','dados']:undefined);
      if(total===null)total=p.total;
      if(total!==p.total)throw failure('page_count_changed','Quantidade de páginas mudou durante a consulta');
      // O lote inteiro é descartado se exceder o teto. Não gastar as demais
      // requisições quando a primeira resposta já demonstra que não há fechamento.
      if(total>limit)throw failure('page_limit','Paginação incompleta: limite excedido');
      const hasCount=Object.hasOwn(body,'totalRegistros');
      if(verifyRecordTotal){
        if(declaredCount!==null&&declaredCount!==hasCount)
          throw failure('record_count_presence_changed','Presença de total de registros mudou durante a consulta');
        declaredCount=hasCount;
      }
      if(verifyRecordTotal&&hasCount){
        const declared=countValue(body.totalRegistros);
        if(declared===null)throw failure('invalid_record_count','Total de registros inválido');
        if(expectedRecords!==null&&declared!==expectedRecords)
          throw failure('record_count_changed','Total de registros mudou durante a consulta');
        expectedRecords=declared;
      }
      if(total===0){
        if(expectedRecords!==null&&expectedRecords!==0)
          throw failure('record_count_mismatch','Total de registros diverge da lista vazia');
        return [];
      }
      if(p.rows.length===0)throw failure('empty_page','Página sem registros antes do término');
      const signature=JSON.stringify(p.rows.map(row=>row?.numeroControlePNCP??
        row?.numeroContrato??''));
      if(seen.has(signature))throw failure('duplicate_page','Página duplicada');
      seen.add(signature);
      // PNCP possui identidade oficial por registro. A contagem bruta pode
      // coincidir mesmo com sobreposição entre páginas; não deduplicar para
      // declarar completude. Compras.gov não usa esta chave.
      if(verifyRecordTotal)for(const row of p.rows){
        const id=row?.numeroControlePNCP;
        if(typeof id!=='string'||!PNCP_ID.test(id))continue;
        if(seenPncpIds.has(id))throw failure('duplicate_identity','Identidade PNCP repetida na paginação');
        seenPncpIds.add(id);
      }
      collected.push(...p.rows);
      if(expectedRecords!==null&&(collected.length>expectedRecords||
        (page===total&&collected.length!==expectedRecords)))
        throw failure('record_count_mismatch','Total de registros diverge do lote recebido');
      if(page===total)return collected;
    }catch(error){throw withFailureContext(error,{page});}
  }
  throw failure('page_limit','Paginação incompleta: limite excedido');
}
/** Um CNPJ por lote integral; usado também pelo modo mensal parcial. */
export async function scanPncpScope(month,org,{fetcher=requestPublicJSON,maxPages=15,requireOrgMatch=false,onSkipped=()=>{}}={}){
  if(![CAMPUS_CNPJ,REITORIA_CNPJ].includes(org))throw Error('CNPJ institucional não autorizado');
  try{
    const batch=await paginate(page=>pncpUrl(month,org,page),{fetcher,maxPages,verifyRecordTotal:true});
    const records=new Map();let skipped=0;
    for(const row of batch){
      const value=normalizePncp(row);
      const reason=value?pncpScopeRejection(value,month,org,requireOrgMatch):pncpRequiredFields(row).reason||'unclassified';
      if(reason){skipped++;onSkipped(reason);continue;}
      if(records.has(value.id)&&JSON.stringify(records.get(value.id))!==JSON.stringify(value))
        throw failure('conflicting_identity','Contrato PNCP duplicado com divergência');
      records.set(value.id,value);
    }
    return {records:[...records.values()],skipped};
  }catch(error){throw withFailureContext(error,{scope:org===CAMPUS_CNPJ?'campus':'reitoria'});}
}
export async function scanPncp(month,{fetcher=requestPublicJSON,maxPages=15}={}){
  const records=[];let skipped=0;
  for(const org of [CAMPUS_CNPJ,REITORIA_CNPJ]){
    const batch=await scanPncpScope(month,org,{fetcher,maxPages,requireOrgMatch:true});
    records.push(...batch.records);skipped+=batch.skipped;
  }
  const unique=new Map();
  for(const contract of records){
    if(unique.has(contract.id) &&
       JSON.stringify(unique.get(contract.id))!==JSON.stringify(contract)) {
      throw failure('conflicting_identity','Contrato PNCP duplicado com divergência');
    }
    unique.set(contract.id,contract);
  }
  return {records:[...unique.values()],skipped};
}
export async function scanCompras(month,{fetcher=requestPublicJSON,maxPages=15}={}){
  let org;
  try{
    const result=await fetcher(uasgUrl());
    const units=pages(result).rows;
    const unit=units.find(u=>String(u.codigoUasg??'')===CAMPUS_UG);
    org=unit?.codigoOrgao;
    if(!/^\d{3,9}$/.test(String(org??'')))
      throw failure('unconfirmed_uasg','Código do órgão não confirmado pela UASG');
  }catch(error){throw withFailureContext(error,{scope:'uasg'});}
  let batch;
  try{batch=await paginate(page=>comprasUrl(org,month,page),{fetcher,maxPages});}
  catch(error){throw withFailureContext(error,{scope:'contracts'});}
  const valid=[],skipped=[];
  for(const row of batch){
    const value=normalizeCompras(row);
    if(!value || value.publishedMonth!==month){skipped.push(1);continue;}
    valid.push(value);
  }
  const unique=new Map();
  for(const contract of valid){
    if(unique.has(contract.id) &&
       JSON.stringify(unique.get(contract.id))!==JSON.stringify(contract)) {
      throw failure('conflicting_identity','Contrato Compras.gov duplicado com divergência');
    }
    unique.set(contract.id,contract);
  }
  return {records:[...unique.values()],skipped:skipped.length};
}
export function normalizeProcess(value){
  return processo(value);
}
