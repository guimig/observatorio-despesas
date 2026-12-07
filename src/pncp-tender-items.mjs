/** Itens licitados no PNCP: dados institucionais, nunca saldos de ata. */
import {procurementItemsUrl} from './audit-pncp-procurement-items.mjs';
import {requestPublicJSON} from './procurement.mjs';
import {publicItemDescription} from './enrich-cgu.mjs';
import {assertPublicSafe} from './privacy.mjs';
import {inScopePurchaseId} from './collection-scope.mjs';
import {pncpDirectFailureReason} from './pncp-recovery-control.mjs';
const ID=/^(10635424000186|10635424000348)-1-\d{6}\/20\d{2}$/;
// R52: categorias fechadas, sem mensagens externas, URLs, valores ou identificadores.
const reasons=new Set(['invalid_request','invalid_envelope_or_pagination','declared_total_invalid_or_conflicting',
 'declared_total_omitted','empty_or_excess_page','invalid_item_identity','invalid_item_number',
 'invalid_item_quantity','description_not_string','description_empty','description_raw_length',
 'description_layout_control_candidate','description_layout_control_policy_blocked','description_other_control_character',
 'description_public_policy','item_normalization_or_privacy','duplicate_item_number',
 'declared_total_exceeded','declared_total_mismatch','page_limit']);
class TenderCatalogFailure extends Error {
 constructor(reason,message){super(message);this.reason=reason;}
}
const failure=(reason,message)=>new TenderCatalogFailure(reason,message);
export function tenderCatalogFailureReason(error){
 if(error instanceof TenderCatalogFailure&&reasons.has(error.reason))return error.reason;
 return pncpDirectFailureReason(error);
}
// R58: Manual PNCP v2.6, §§11.1 e 11.10 (campo descricao, Texto 2048).
// Limite de armazenamento separado do limite de ingresso para rollback seguro.
export const MAX_TENDER_DESCRIPTION=2048;
const MAX_SOURCE_DESCRIPTION=MAX_TENDER_DESCRIPTION;
const LEGACY_DESCRIPTION_LIMIT=240;
// Dados anteriores conservam o contrato de leitura; novos textos longos passam
// pela mesma politica integral tambem antes da publicacao/build.
export function validPublishedTenderDescription(value){
 return typeof value==='string'&&value.length>0&&value.length<=MAX_TENDER_DESCRIPTION&&
  (value.length<=LEGACY_DESCRIPTION_LIMIT||publicItemDescription(value,MAX_TENDER_DESCRIPTION)===value);
}
// Subdivide apenas rejeicoes ja ocorridas; a politica compartilhada continua
// sendo a unica autoridade de aceitacao. Nunca retornar o texto ou seu tamanho.
function rejectedDescriptionReason(value){
 if(typeof value!=='string')return 'description_not_string';
 const raw=value.trim();
 if(!raw)return 'description_empty';
 if(raw.length>MAX_SOURCE_DESCRIPTION)return 'description_raw_length';
 if(/[\u0000-\u001f\u007f]/.test(raw)){
  // R59: somente diagnostico apos rejeicao. Nao aceitar nem persistir
  // nenhuma das variantes; a politica de ingresso permanece inalterada.
  // Verificar a entrada original: trim() remove VT/FF nas extremidades.
  // Um controle misto nao deve ser classificado como somente TAB/CR/LF.
  if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))
   return 'description_other_control_character';
  try{
   const separated=publicItemDescription(raw.replace(/[\t\r\n]+/g,' '),MAX_SOURCE_DESCRIPTION);
   const joined=publicItemDescription(raw.replace(/[\t\r\n]+/g,''),MAX_SOURCE_DESCRIPTION);
   // A variante unida e apenas uma barreira adicional contra tokens
   // sensiveis fragmentados (ex. C + quebra + PF), nunca texto publicavel.
   if(separated&&joined)return 'description_layout_control_candidate';
  }catch{/* A verificacao diagnostica falhou; conservar a rejeicao. */}
  return 'description_layout_control_policy_blocked';
 }
 return 'description_public_policy';
}
function normalizeTenderRow(row,pncpId){
 const invalid=reason=>({item:null,reason});
 if(!ID.test(pncpId)||!row||typeof row!=='object'||
  (row.numeroControlePNCPCompra&&row.numeroControlePNCPCompra!==pncpId))return invalid('invalid_item_identity');
 const numeric=v=>typeof v==='number'||typeof v==='string'&&v.trim()!=='';
 if(!numeric(row.numeroItem))return invalid('invalid_item_number');
 if(!numeric(row.quantidade))return invalid('invalid_item_quantity');
 const number=Number(row.numeroItem),quantity=Number(row.quantidade);
 if(!Number.isSafeInteger(number)||number<1)return invalid('invalid_item_number');
 if(!Number.isFinite(quantity)||quantity<0||quantity>1e12)return invalid('invalid_item_quantity');
 const description=publicItemDescription(row.descricao,MAX_SOURCE_DESCRIPTION);
 if(!description)return invalid(rejectedDescriptionReason(row.descricao));
 const item={pncpId,number,description,quantity,scope:'ifc_tendered'};
 return {item:assertPublicSafe(item),reason:null};
}
export function normalizeTenderItem(row,pncpId){
 return normalizeTenderRow(row,pncpId).item;
}
export async function fetchTenderItems(pncpId,{fetcher=requestPublicJSON,maxPages=100}={}){
 if(!ID.test(pncpId)||!inScopePurchaseId(pncpId)||!Number.isSafeInteger(maxPages)||maxPages<1||maxPages>100)
  throw failure('invalid_request','Consulta de itens invalida');
 const records=[],seen=new Set();let total=null,expectedRows=null,declaredCount=false;
 for(let page=1;page<=maxPages;page++){
  const body=await fetcher(procurementItemsUrl(pncpId,page));
  const rows=Array.isArray(body?.data)?body.data:Array.isArray(body?.dados)?body.dados:
   Array.isArray(body)?body:null;
  const pages=Number(body?.totalPaginas??1);
  if(!rows||!Number.isSafeInteger(pages)||pages<0||pages>100||
    (total!==null&&pages!==total))throw failure('invalid_envelope_or_pagination','Paginacao de itens invalida');
  if(total===null)total=pages;
  // Se o envelope declarar total de registros, todas as páginas precisam
  // concordar; uma lista menor não pode marcar o catálogo como completo.
  const hasCount=!Array.isArray(body)&&Object.hasOwn(body,'totalRegistros');
  if(hasCount){
   const raw=body.totalRegistros,count=Number(raw);
   if(raw===null||raw===''||typeof raw==='boolean'||!Number.isSafeInteger(count)||count<0||
     (expectedRows!==null&&count!==expectedRows))throw failure('declared_total_invalid_or_conflicting','Total de itens divergente');
   expectedRows=count;declaredCount=true;
  }else if(declaredCount)throw failure('declared_total_omitted','Total de itens omitido em pagina posterior');
  if(pages===0&&rows.length===0){if(expectedRows!==null&&expectedRows!==0)throw failure('declared_total_mismatch','Total de itens divergente');return [];}
  if(!rows.length||page>pages)throw failure('empty_or_excess_page','Pagina de itens vazia ou excedente');
  for(const row of rows){
   let normalized;
   try{normalized=normalizeTenderRow(row,pncpId)}catch{throw failure('item_normalization_or_privacy','Item invalido; coleta incompleta');}
   const {item,reason}=normalized;
   if(!item)throw failure(reason,'Item invalido; coleta incompleta');
   if(seen.has(item.number))throw failure('duplicate_item_number','Item duplicado; coleta incompleta');
   seen.add(item.number);records.push(item);
  }
  if(expectedRows!==null&&records.length>expectedRows)throw failure('declared_total_exceeded','Total de itens excedido');
  if(page===pages){
   if(expectedRows!==null&&records.length!==expectedRows)throw failure('declared_total_mismatch','Total de itens divergente');
   return records.sort((a,b)=>a.number-b.number);
  }
 }
 throw failure('page_limit','Limite de paginas excedido; nao publicar coleta parcial');
}
