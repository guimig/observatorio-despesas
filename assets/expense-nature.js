/** Natureza documental observada (ND6) e candidata a detalhamento por item.
 * Código estrutural não confirma validade contábil ou pertencimento a UO. */
import {budgetBucket} from './budget-classification.js';
export const ND_COMPONENTS=Object.freeze(['economicCategory','group','applicationMode','element']);

export function documentNature(doc){
 const components={},states={};
 for(const dimension of ND_COMPONENTS){
  const bucket=budgetBucket(doc,dimension);
  const state=bucket.kind==='multiple'?'multiple':bucket.kind==='missing'?'missing':
   bucket.code?'observed':'invalid';
  states[dimension]=state;
  if(state==='observed')components[dimension]=bucket.code;
 }
 const values=Object.values(states);
 const status=values.includes('multiple')?'multiple':values.includes('invalid')?'invalid':
  values.every(v=>v==='observed')?'complete':values.every(v=>v==='missing')?'missing':'partial';
 return {status,components,states,code:status==='complete'?ND_COMPONENTS.map(d=>components[d]).join(''):null};
}

/** A fonte registra subelemento do item (dois dígitos), não ND completa do item.
 * Não interpretar código do item de compra ou texto livre como subelemento.
 * 00 é preservado como observado sem detalhamento específico. */
export function itemSubelement(item){
 const raw=item?.sub;
 if(raw===undefined||raw===null||raw==='')return {status:'missing',code:null};
 if(typeof raw!=='string'||!/^\d{2}$/.test(raw))return {status:'unsupported_format',code:null};
 return {status:raw==='00'?'zero_unspecified':'observed',code:raw};
}
export function candidateDetailedNature(nd,item){
 const sub=itemSubelement(item);
 if(sub.status!=='observed')return {status:sub.status,code:null};
 if(nd?.status!=='complete'||typeof nd.code!=='string'||!/^\d{6}$/.test(nd.code))
  return {status:'parent_nd_unavailable',code:null};
 return {status:'derived_candidate',code:nd.code+sub.code};
}
