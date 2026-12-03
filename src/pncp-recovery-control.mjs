/** Controle de tentativas no cache descartável existente. Não declara ausência. */
import {stateKey,validDay} from './operational-state.mjs';
import {describeCatalogFailure} from './procurement.mjs';
export const pncpRestricted=e=>[401,403,429].includes(e?.status);
export const pncpAttemptKey=(kind,id,number=null)=>stateKey(['pncp-attempt-v1',kind,id,number]);
export function pncpAttemptCooling(state,key,now=new Date()){
 const stamp=state[key],today=now.toISOString().slice(0,10);
 return validDay(stamp)&&stamp<=today&&Date.parse(today)-Date.parse(stamp)<2*86400000;
}
export function recordPncpFailure(state,key,error,now=new Date()){
 if(pncpRestricted(error))return false;
 state[key]=now.toISOString().slice(0,10);return true;
}

/** R27: somente categorias fechadas. HTTP 0 não é resposta da fonte.
 * Falha após a normalização, na persistência, não é falha remota.
 */
export function pncpDirectFailureReason(error,{stage='query'}={}){
 if(stage==='persistence')return 'persistence';
 if(stage!=='query')throw Error('Etapa de recuperacao PNCP invalida');
 const {httpStatus,failureReason}=describeCatalogFailure(error);
 if(httpStatus>=100&&httpStatus<=599)return 'http_'+httpStatus;
 if(['transport','timeout_or_abort','invalid_json','invalid_envelope'].includes(failureReason))return failureReason;
 return 'query_or_validation_unknown';
}
