/** Controle de tentativas no cache descartável existente. Não declara ausência. */
import {stateKey,validDay} from './operational-state.mjs';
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
