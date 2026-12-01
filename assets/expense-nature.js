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

/** Seleciona o bloco ND de uma única observação. Não completa uma ND
 * juntando fragmentos de listagens diferentes. Revisão dirigida é conservadora
 * diante de divergências; coleta ordinária conserva a nova evidência explícita. */
export function mergeNatureNdFields(previous,incoming,merged,{date,review=false}={}){
 const old=documentNature({date,nature:previous}),fresh=documentNature({date,nature:incoming});
 const conflicts=ND_COMPONENTS.some(k=>old.components[k]&&fresh.components[k]&&old.components[k]!==fresh.components[k]);
 const explicit=['invalid','multiple'].includes(fresh.status);
 const oldExplicit=['invalid','multiple'].includes(old.status);
 let selected=previous||{},status='prior_retained';
 if(fresh.status==='missing'){
  // Campo omitido não apaga a observação anterior.
 }else if(review&&(conflicts||oldExplicit||explicit)&&ND_COMPONENTS.some(k=>previous?.[k]!==undefined)){
  status='conflict_preserved';
 }else if(fresh.status==='complete'){
  selected=incoming;status=old.status==='complete'?'complete_observed':'complete_recovered';
 }else if(conflicts||explicit||old.status==='missing'||
    (!oldExplicit&&Object.keys(fresh.components).length>Object.keys(old.components).length)){
  selected=incoming;status='fresh_incomplete';
 }else status='prior_incomplete_or_complete_retained';
 const nature={...merged};
 for(const k of ND_COMPONENTS){
  if(selected?.[k]!==undefined)nature[k]=selected[k];
  else delete nature[k];
 }
 return {nature,status};
}
