/** Coleção de licitações e contratações diretas publicadas pela Reitoria do IFC. */
import {REITORIA_CNPJ,monthBounds,requestPublicJSON,paginate,CatalogScanFailure} from './procurement.mjs';
import {parseMoneyCents} from './cgu.mjs';
import {publicItemDescription} from './enrich-cgu.mjs';
import {publicNarrativeText} from './public-narrative.mjs';
import {assertPublicSafe} from './privacy.mjs';
import {MODALITIES} from '../assets/pncp-modalities.js';
import {normalizeProcess} from './procurement.mjs';

const URL='https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao';
const ID=/^10635424000186-1-\d{6}\/20\d{2}$/;
function iso(value){
  if(typeof value!=='string')return null;
  const date=value.slice(0,10);
  if(!/^20\d{2}-\d{2}-\d{2}$/.test(date))return null;
  const parsed=new Date(date+'T00:00:00Z');
  return Number.isFinite(parsed.valueOf())&&parsed.toISOString().slice(0,10)===date?date:null;
}
function tinyCode(value,max=65){
  const text=String(value??'').trim();
  return text&&text.length<=max&&/^[a-zA-Z0-9/._ -]+$/.test(text)?text:null;
}
export function noticeUrl(month,modality,page=1){
  if(!Object.hasOwn(MODALITIES,modality) || !Number.isSafeInteger(page) ||
     page<1||page>1000)throw Error('Modalidade/página PNCP inválida');
  const {start,end}=monthBounds(month);
  if(start>end)throw Error('Competência futura');
  const params=new URLSearchParams({
    dataInicial:start.replaceAll('-',''),dataFinal:end.replaceAll('-',''),
    codigoModalidadeContratacao:String(modality),
    cnpj:REITORIA_CNPJ,pagina:String(page),tamanhoPagina:'50'
  });
  return URL+'?'+params;
}
export function normalizeNotice(row,modality){
  if(!row||typeof row!=='object'||Array.isArray(row))return null;
  const pncpId=row.numeroControlePNCP;
  const pub=iso(row.dataPublicacaoPncp);
  const org=String(row.orgaoEntidade?.cnpj??'').replace(/\D/g,'');
  if(typeof pncpId!=='string'||!ID.test(pncpId)||org!==REITORIA_CNPJ||
     !pub || Number(row.modalidadeId)!==Number(modality))return null;
  const notice={
    id:'pncp:'+pncpId,pncpId,source:'pncp',
    publicationUasg:'158125',month:pub.slice(0,7),
    modality:Number(modality)
  };
  const number=tinyCode(row.numeroCompra,65);
  const process=normalizeProcess(row.processo);
  const unit=tinyCode(row.unidadeOrgao?.codigoUnidade,25);
  const object=publicNarrativeText(row.objetoCompra);
  if(number)notice.number=number;
  if(process)notice.process=process;
  if(unit)notice.unitCode=unit;
  if(object)notice.object=object;
  const estimated=parseMoneyCents(row.valorTotalEstimado);
  const homologated=parseMoneyCents(row.valorTotalHomologado);
  if(estimated!==null)notice.estimatedCents=estimated;
  if(homologated!==null)notice.homologatedCents=homologated;
  if(Number.isInteger(row.situacaoCompraId)&&row.situacaoCompraId>=0&&
     row.situacaoCompraId<=1000)notice.situation=Number(row.situacaoCompraId);
  if(typeof row.srp==='boolean')notice.srp=row.srp;
  if(Number.isSafeInteger(row.modoDisputaId)&&row.modoDisputaId>=0&&row.modoDisputaId<=1000)
    notice.disputeMode=row.modoDisputaId;
  if(Number.isSafeInteger(row.amparoLegal?.codigo)&&row.amparoLegal.codigo>=0&&row.amparoLegal.codigo<=10000)
    notice.legalBasisCode=row.amparoLegal.codigo;
  const proposalStart=iso(row.dataAberturaProposta);
  const proposalEnd=iso(row.dataEncerramentoProposta);
  if(proposalStart)notice.proposalStart=proposalStart;
  if(proposalEnd)notice.proposalEnd=proposalEnd;
  notice.published=pub;
  const changed=iso(row.dataAtualizacaoGlobal??row.dataAtualizacao);
  if(changed)notice.sourceUpdatedAt=changed;
  return assertPublicSafe(notice);
}
export async function scanNotices(month,modality,{
  fetcher=requestPublicJSON,maxPages=20
}={}){
  if(!Number.isSafeInteger(maxPages)||maxPages<1||maxPages>50)
    throw Error('Limite de paginação PNCP incorreto');
  const collected=await paginate(page=>noticeUrl(month,modality,page),{
    fetcher,maxPages,verifyRecordTotal:true,pncpNotices:true
  });
  const unique=new Map();let skipped=0;
  for(const row of collected){
    const value=normalizeNotice(row,modality);
    if(!value||value.month!==month){skipped++;continue;}
    if(unique.has(value.id)&&JSON.stringify(unique.get(value.id))!==JSON.stringify(value))
      throw new CatalogScanFailure('conflicting_identity','Edital PNCP duplicado divergente');
    unique.set(value.id,value);
  }
  return {records:[...unique.values()].sort((a,b)=>a.id.localeCompare(b.id)),skipped};
}
