/** R43: diagnostico de identidade de fornecedor, sem preencher lacunas.
 * Homologacao de item licitado nao prova fornecedor registrado na ata. */
import {officialAtaId} from './arp-details.mjs';
const text=v=>typeof v==='string'||typeof v==='number'?String(v).trim():'';
const decimal=v=>{
 const s=text(v);
 if(!/^\d{1,13}(?:\.\d{1,8})?$/.test(s)||!Number.isFinite(Number(s)))return null;
 return s.includes('.')?s.replace(/0+$/,'').replace(/\.$/,''):s;
};
const format=v=>{
 if(v===undefined)return 'absent';
 if(v===null)return 'null';
 const s=text(v);
 if(!s)return typeof v==='string'?'blank':'other';
 if(/^\d{14}$/.test(s))return 'cnpj_digits';
 if(/^\d{11}$/.test(s))return 'cpf_digits';
 if(/^\*\*\*\.\d{3}\.\d{3}-\*\*$/.test(s))return 'cpf_masked';
 if(/^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/.test(s))return 'cnpj_formatted';
 if(/^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(s))return 'cpf_formatted';
 return 'other';
};
const accepted=new Set(['cnpj_digits','cpf_digits','cpf_masked']);
const positiveInt=n=>Number.isSafeInteger(n)&&n>0;
const number=v=>/^\d+$/.test(text(v))?Number(v):NaN;
export function auditArpSupplierEvidence({ata,notice,headers,rows,procedure}){
 const control=officialAtaId(ata),manager=notice?.unitCode;
 const match=r=>r?.numeroControlePncpAta===control&&r.numeroControlePncpCompra===ata.procurementId&&
  text(r.codigoUnidadeGerenciadora)===manager&&typeof r.dataVigenciaInicial==='string'&&r.dataVigenciaInicial.slice(0,10)===ata.starts;
 const unavailable=status=>({status,canonicalWriteAuthorized:false});
 if(notice?.pncpId!==ata.procurementId||!['158125','158459'].includes(manager)||
  !Array.isArray(headers)||headers.length!==1||!match(headers[0]))return unavailable('header_identity_unavailable');
 const h=headers[0],n=text(h.numeroAtaRegistroPreco);
 if(!/^\d{1,10}(?:\/20\d{2})?$/.test(n)||!Array.isArray(rows)||!rows.length||
  rows.some(r=>!match(r)||text(r.numeroAtaRegistroPreco)!==n||!positiveInt(number(r.numeroItem))))
  return unavailable('item_identity_unavailable');
 if(!positiveInt(number(h.quantidadeItens))||new Set(rows.map(r=>number(r.numeroItem))).size!==number(h.quantidadeItens))
  return unavailable('item_count_conflict');
 const catalog=procedure?.pncpId===ata.procurementId&&Array.isArray(procedure.items)?procedure.items:null;
 const byItem=new Map();
 if(catalog)for(const i of catalog){
  if(i?.pncpId!==ata.procurementId||!positiveInt(i.number)||byItem.has(i.number))return unavailable('tender_catalog_conflict');
  byItem.set(i.number,i);
 }
 const counts={rows:rows.length,distinctItems:new Set(rows.map(r=>number(r.numeroItem))).size,
  supplierFormats:{absent:0,null:0,blank:0,cnpj_digits:0,cpf_digits:0,cpf_masked:0,cnpj_formatted:0,cpf_formatted:0,other:0},
  numericSupplier:0,excludedRows:0,unrecognizedSupplierRows:0,unrecognizedExcludedRows:0,
  tenderItemMissing:0,tenderResultsPending:0,tenderResultsEmpty:0,tenderResultsObserved:0,
  missingComparableQuantityOrPrice:0,noMatchingStatus1CorporateResult:0,
  uniqueMatchingStatus1CorporateResult:0,multipleMatchingStatus1CorporateResults:0};
 for(const r of rows){
  const f=format(r.niFornecedor);counts.supplierFormats[f]++;
  if(typeof r.niFornecedor==='number')counts.numericSupplier++;
  if(r.itemExcluido===true)counts.excludedRows++;
  if(accepted.has(f))continue;
  counts.unrecognizedSupplierRows++;
  if(r.itemExcluido===true)counts.unrecognizedExcludedRows++;
  const i=byItem.get(number(r.numeroItem));
  if(!i){counts.tenderItemMissing++;continue;}
  if(!Array.isArray(i.results)){counts.tenderResultsPending++;continue;}
  if(!i.results.length){counts.tenderResultsEmpty++;continue;}
  counts.tenderResultsObserved++;
  const quantity=decimal(r.quantidadeHomologadaVencedor),price=decimal(r.valorUnitario);
  if(quantity===null||price===null){counts.missingComparableQuantityOrPrice++;continue;}
  // Count only; no CNPJ or CPF leaves memory, no inference of ARP identity.
  const matches=new Set(i.results.filter(x=>x.status===1&&!x.cancelledAt&&x.supplierType==='PJ'&&
   typeof x.supplierCnpj==='string'&&/^\d{14}$/.test(x.supplierCnpj)&&decimal(x.quantity)===quantity&&decimal(x.unitPrice)===price)
   .map(x=>x.supplierCnpj));
  counts[matches.size===0?'noMatchingStatus1CorporateResult':matches.size===1?'uniqueMatchingStatus1CorporateResult':'multipleMatchingStatus1CorporateResults']++;
 }
 if(counts.unrecognizedSupplierRows!==counts.tenderItemMissing+counts.tenderResultsPending+counts.tenderResultsEmpty+counts.tenderResultsObserved||
  counts.tenderResultsObserved!==counts.missingComparableQuantityOrPrice+counts.noMatchingStatus1CorporateResult+counts.uniqueMatchingStatus1CorporateResult+counts.multipleMatchingStatus1CorporateResults)
  throw Error('Conservacao do diagnostico de fornecedores ARP divergente');
 return {status:'diagnostic_only',tenderCatalogObserved:catalog!==null,counts,canonicalWriteAuthorized:false,
  caveat:'Correspondencia de resultado licitatorio por item, quantidade e preco e somente indicio; nao comprova fornecedor registrado na ata.'};
}
