/** Evidencias de participacao em ARP: nao implicam empenho nem compra. */
import {ataUrl} from './pncp-atas.mjs';
import {requestPublicJSON,CAMPUS_CNPJ,CAMPUS_UG,REITORIA_CNPJ} from './procurement.mjs';
import {assertPublicSafe} from './privacy.mjs';
const REITORIA_UG='158125';
const validRole=new Set([1,2,3]);
// PNCP identifica unidade administrativa; o codigo nao e necessariamente UG SIAFI.
// Apenas pares documentados na fonte podem confirmar vinculo institucional.
export const VERIFIED_CAMPUS_PNCP_UNITS=Object.freeze([]);
// R35, run 47171888965 (03/12/2026): cadastro atual sob Reitoria,
// unidade 158459, nome e municipio coincidentes na consulta pontual e lista.
// Indicio contemporaneo; nao comprova vigencia historica nem autoriza confirmacao.
export const CANDIDATE_RULE_VERSION=2;
export function classifyCampusPart(cnpj,unit,role,verifiedUnits=VERIFIED_CAMPUS_PNCP_UNITS){
 if(!validRole.has(role))return 'unknown';
 if(cnpj===CAMPUS_CNPJ&&verifiedUnits.includes(unit))return 'confirmed';
 if(cnpj===CAMPUS_CNPJ||(cnpj===REITORIA_CNPJ&&unit===CAMPUS_UG))return 'candidate';
 return 'not_confirmed';
}
const cNPJUnknown=cnpj=>cnpj!==CAMPUS_CNPJ&&cnpj!==REITORIA_CNPJ;
export function participantsUrl(ata){
 if(!Number.isSafeInteger(ata?.sequence)||ata.sequence<1)throw Error('Ata invalida');
 return ataUrl(ata.procurementId)+'/'+ata.sequence+'/partesenvolvidas';
}
const envelopeCount=(body,key,fallback)=>{
 if(!Object.hasOwn(body,key))return fallback;
 const raw=body[key];
 if(typeof raw!=='number'&&!(typeof raw==='string'&&/^\d+$/.test(raw)))throw Error('Contagem de partes invalida');
 const value=Number(raw);
 if(!Number.isSafeInteger(value)||value<0)throw Error('Contagem de partes invalida');
 return value;
};
export function normalizeParticipants(body){
 const rows=Array.isArray(body)?body:Array.isArray(body?.data)?body.data:
  Array.isArray(body?.dados)?body.dados:null;
 if(!rows)throw Error('Resposta de partes invalida');
 if(!Array.isArray(body)){
  const pages=envelopeCount(body,'totalPaginas',1),total=envelopeCount(body,'totalRegistros',rows.length);
  if(!((pages===0&&total===0&&rows.length===0)||
       (pages===1&&total===rows.length)))throw Error('Partes paginadas: nao gravar resultado parcial');
 }
 if(rows.length>1000)throw Error('Limite de partes excedido');
 const roles=new Set();
 const candidates=new Set();
 const shape={rows:rows.length,roleObject:0,roleScalar:0,orgaoObject:0,cnpjTop:0,
  unidadeObject:0,unidadeCode:0,unitTop:0,matchedCnpj:0,matchedUnit:0,
  matchedBoth:0,matchedRegistryPair:0,recognizedRole:0,nonemptyCnpj:0,nonemptyUnit:0,
  reitoriaCnpj:0,reitoriaUnit:0,otherCnpj:0,otherUnit:0};
 for(const row of rows){
  const role=Number(row?.tipoParteEnvolvida?.id??row?.tipoParteEnvolvidaId);
  const cnpj=String(row?.orgao?.cnpj??row?.cnpj??'').replace(/\D/g,'');
  const unit=String(row?.unidade?.codigo??row?.codigoUnidadeCompradora??'').trim();
  // Sem papel reconhecido e CNPJ institucional legível, não há fundamento
  // para certificar ausência de correspondência. A unidade pode estar ausente
  // e ainda permitir um candidato estrito por CNPJ.
  if(!validRole.has(role)||!/^\d{14}$/.test(cnpj))throw Error('Identidade ou papel de parte nao reconhecido');
  if(row?.tipoParteEnvolvida&&typeof row.tipoParteEnvolvida==='object')shape.roleObject++;
  if(row?.tipoParteEnvolvidaId!==undefined)shape.roleScalar++;
  if(row?.orgao&&typeof row.orgao==='object')shape.orgaoObject++;
  if(row?.cnpj!==undefined)shape.cnpjTop++;
  if(row?.unidade&&typeof row.unidade==='object')shape.unidadeObject++;
  if(row?.unidade?.codigo!==undefined)shape.unidadeCode++;
  if(row?.codigoUnidadeCompradora!==undefined)shape.unitTop++;
  if(cnpj)shape.nonemptyCnpj++;
  if(unit)shape.nonemptyUnit++;
  if(cnpj===REITORIA_CNPJ)shape.reitoriaCnpj++;
  if(unit===REITORIA_UG)shape.reitoriaUnit++;
  if(cnpj&&cNPJUnknown(cnpj))shape.otherCnpj++;
  if(unit&&unit!==CAMPUS_UG&&unit!==REITORIA_UG)shape.otherUnit++;
  if(cnpj===CAMPUS_CNPJ)shape.matchedCnpj++;
  if(unit===CAMPUS_UG)shape.matchedUnit++;
  if(cnpj===CAMPUS_CNPJ&&unit===CAMPUS_UG)shape.matchedBoth++;
  if(cnpj===REITORIA_CNPJ&&unit===CAMPUS_UG)shape.matchedRegistryPair++;
  if(validRole.has(role))shape.recognizedRole++;
  // Candidatura pelo CNPJ do campus ou par administrativo observado na R35.
  const attribution=classifyCampusPart(cnpj,unit,role);
  if(attribution==='confirmed')roles.add(role);
  if(attribution==='candidate')candidates.add(role);
 }
 return assertPublicSafe({campusRoles:[...roles].sort((a,b)=>a-b),
  candidateRoles:[...candidates].sort((a,b)=>a-b),
  candidateRuleVersion:CANDIDATE_RULE_VERSION,checkedComplete:true,shape});
}
export async function scanParticipants(ata,{fetcher=requestPublicJSON}={}){
 return normalizeParticipants(await fetcher(participantsUrl(ata)));
}
