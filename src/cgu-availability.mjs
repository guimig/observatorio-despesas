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
 if(previous?.complete&&previous.sourceThrough&&incoming.complete)
  return {...incoming,sourceThrough:previous.sourceThrough};
 if(!isAvailabilityPending(previous)||!incoming.complete||incoming.sourceThrough)return incoming;
 return {...incoming,complete:false,reason:incoming.date>=today?'dia_em_aberto':'fonte_nao_confirmada'};
}

/** Fila derivada do acervo, nao do cache. Uma sondagem antiga por lote
 * quando a fonte e desconhecida; os ultimos sete dias sao do incremental.
 * A fonte declaradamente atrasada nao autoriza sondagem alem do seu corte. */
export function planAvailabilityRecovery(months,{today,declaredThrough=null,slot=0,earliestMonth='2024-01'}={}){
 const policy=availabilityPolicy({today,declaredThrough});
 if(!Number.isSafeInteger(slot)||slot<0||!/^\d{4}-(0[1-9]|1[0-2])$/.test(earliestMonth))throw Error('Selecao temporal invalida');
 const coverage=new Map(months.flatMap(m=>m.coverage.map(c=>[c.date+'/'+c.phase,c])));
 const pending=[],eligible=[],deferred=[];
 const start=earliestMonth+'-01'>INCIDENT_START?earliestMonth+'-01':INCIDENT_START;
 const end=Date.parse(today+'T00:00:00Z'),oldestRecent=new Date(end-7*86400000).toISOString().slice(0,10);
 let pendingPhases=0;
 for(let t=Date.parse(start+'T00:00:00Z');t<end;t+=86400000){
  const date=new Date(t).toISOString().slice(0,10);
  const missing=[1,2,3].filter(phase=>{const c=coverage.get(date+'/'+phase);return !c?.complete||c.invalid!==0||!c.sourceThrough;});
  if(!missing.length)continue;
  pending.push(date);pendingPhases+=missing.length;
  if(policy.declaredThrough&&date<=policy.declaredThrough)eligible.push(date);
  else deferred.push(date);
 }
 const older=deferred.filter(date=>date<oldestRecent);
 const probe=!policy.declaredThrough&&older.length?older[slot%older.length]:null;
 const selected=new Set([...eligible,...(probe?[probe]:[])]);
 return {pendingDays:pending.length,pendingPhases,eligibleDays:eligible.length,deferredDays:deferred.length,probe,
  priorityDates:[...eligible.slice(0,3),...(probe?[probe]:[])],
  eligibleDate:date=>date<INCIDENT_START||selected.has(date)};
}
