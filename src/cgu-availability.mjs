/** A3: cobertura efetiva, sem confundir ultima pagina vazia com disponibilidade.
 * O legado anterior ao incidente permanece nominal; nao se certifica sua completude.
 * A data geral declarada e condicao necessaria, nao prova isolada de cobertura da UG. */
export const INCIDENT_START='2026-11-26';
export const AVAILABILITY_REASONS=Object.freeze(['fonte_nao_confirmada','aguardando_fonte','dia_em_aberto']);
export const isAvailabilityPending=c=>c?.complete===false&&AVAILABILITY_REASONS.includes(c.reason);
export function validCivilDay(value){
 if(typeof value!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(value))return false;
 const t=Date.parse(value+'T00:00:00Z');
 return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===value;
}
export function availabilityPolicy({today,declaredThrough=null}={}){
 if(!validCivilDay(today))throw Error('Data civil da coleta invalida');
 return {today,declaredThrough:validCivilDay(declaredThrough)&&declaredThrough<=today?declaredThrough:null};
}
export function qualifyListing(patch,policy){
 if(!policy||patch?.coverage?.complete!==true)return patch;
 const {today,declaredThrough}=availabilityPolicy(policy),c=patch.coverage;
 let reason=null;
 if(c.date>=today)reason='dia_em_aberto';
 else if(c.date>=INCIDENT_START){
   if(!declaredThrough)reason='fonte_nao_confirmada';
   else if(c.date>declaredThrough)reason='aguardando_fonte';
 }
 if(reason){
  const {sourceThrough,...rest}=c;
  return {...patch,coverage:{...rest,complete:false,reason}};
 }
 if(c.date>=INCIDENT_START&&declaredThrough)return {...patch,coverage:{...c,sourceThrough:declaredThrough}};
 return patch;
}
/** Reabre somente checkpoints sem evidencia temporal no intervalo do incidente.
 * Nao toca documentos, impactos, observacoes, valores ou catalogos.
 * O motivo preserva a informacao de que a paginacao terminou. */
export function reopenUnverifiedMonth(month,{today}){
 if(!validCivilDay(today))throw Error('Data civil invalida');
 const coverage=month.coverage.map(c=>c.complete&&c.date>=INCIDENT_START&&!c.sourceThrough?
  {...c,complete:false,reason:c.date>=today?'dia_em_aberto':'fonte_nao_confirmada'}:
  isAvailabilityPending(c)&&c.reason==='dia_em_aberto'&&c.date<today?
  {...c,reason:'fonte_nao_confirmada'}:c);
 const changed=coverage.some((c,i)=>c!==month.coverage[i]);
 return {changed,data:changed?{...month,coverage}:month};
}
/** Sem evidencia nova, um escritor legado nao pode encerrar pendencia temporal.
 * O retrato pode ganhar documentos, mas permanece provisório. */
export function preservePendingAvailability(previous,incoming,today){
 if(!isAvailabilityPending(previous)||!incoming.complete||incoming.sourceThrough)return incoming;
 return {...incoming,complete:false,reason:incoming.date>=today?'dia_em_aberto':'fonte_nao_confirmada'};
}
