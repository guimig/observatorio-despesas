/** Natureza documental observada (ND6) e candidata a detalhamento por item.
 * Código estrutural não confirma validade contábil ou pertencimento a UO. */
import {documentNature,ND_COMPONENTS} from './budget-classification.js';
export {documentNature,ND_COMPONENTS,itemSubelement,candidateDetailedNature} from './budget-classification.js';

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
