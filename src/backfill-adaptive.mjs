/** Distribui capacidade entre meses sem repetir dias completos nem criar fila persistente. */
import {scopeMonths,assertScopeMonth,FIRST_MONTH} from './collection-scope.mjs';
import {planHistoricalDays,currentDateInBrazil} from './backfill.mjs';
import {BACKFILL_LIMITS,HISTORICAL_INTENSIVE_LIMITS} from './cgu-budget.mjs';
import {canResumeLiquidations,MAX_VALUES_PER_DATE} from './recover-liquidation-values.mjs';

const MAX_EXTRA_PARTIAL_DAYS=3;
const brazilianDate=date=>`${date.slice(8,10)}/${date.slice(5,7)}/${date.slice(0,4)}`;

/** Reserva temporaria: fechamento de 2024/2025, fase 2 sem listagem completa.
 * Valores invalidos continuam na fila geral; nao confundimos listagem com saldo. */
export async function closingPriorityDates({months,loadExisting,today,slot,maxDays,excluded=[]}){
 const regularLimit=Math.min(4,Math.floor(maxDays/12)),pools=[];
 for(const y of [2025,2024]){
  const pending=[];
  for(const month of [y+'-12',(y+1)+'-01']){
   if(!months.includes(month))continue;
   const existing=await loadExisting(month);
   const start=month.endsWith('-12')?27:1,end=month.endsWith('-12')?31:15;
   for(let day=start;day<=end;day++){
    const date=month+'-'+String(day).padStart(2,'0');
    if(date>=today||excluded.includes(date))continue;
    if(!existing?.coverage?.some(c=>c.date===date&&c.phase===2&&c.complete===true))pending.push(date);
   }
  }
  const offset=slot%Math.max(1,pending.length);pools.push(pending.slice(offset).concat(pending.slice(0,offset)));
 }
 const eligible=pools.reduce((n,p)=>n+p.length,0),selected=[];
 // Somente na reta final do lote intensivo: fechar ate seis lacunas
 // sem ampliar o numero total de dias, requisicoes ou tempo de coleta.
 const limit=maxDays===HISTORICAL_INTENSIVE_LIMITS.days&&eligible<=6?eligible:regularLimit;
 while(selected.length<limit&&pools.some(p=>p.length))for(const pool of pools){
  if(selected.length<limit&&pool.length)selected.push(pool.shift());
 }
 return {eligible,selected};
}

export async function planAdaptiveBackfill({now=new Date(),earliestMonth=FIRST_MONTH,
 loadExisting=async()=>null,priorityYears=[],prioritize=false,slot=Math.floor(now.getTime()/14400000),
 maxDays=BACKFILL_LIMITS.days,priorityDates=[],prioritizeCurrent=false,prioritizeRapClosing=false}={}){
 assertScopeMonth(earliestMonth);
 if(!Number.isSafeInteger(slot)||slot<0||!Number.isSafeInteger(maxDays)||maxDays<1||maxDays>HISTORICAL_INTENSIVE_LIMITS.days)
  throw Error('Plano adaptativo invalido');
 const months=scopeMonths(now).filter(m=>m>=earliestMonth);
 const offset=slot%Math.max(1,months.length),ordered=months.slice(offset).concat(months.slice(0,offset));
 const candidates=[],targeted=[],partialDays=[],nearCompleteDays=[],valueReadyDays=[],missingMonths=[];
 const today=currentDateInBrazil(now);
 const closing=prioritizeRapClosing?await closingPriorityDates({months,loadExisting,today,slot,maxDays,excluded:priorityDates}):{eligible:0,selected:[]};
 for(const date of [...new Set([...priorityDates,...closing.selected])]){
  const month=date.slice(0,7),day=Number(date.slice(8,10));
  if(!months.includes(month)||!/^20\d{2}-\d{2}-\d{2}$/.test(date)||date>=today||day<1||day>31)continue;
  const existing=await loadExisting(month);
  const candidate=brazilianDate(date);
  if(planHistoricalDays({month,existing,now,batchDays:1,startDay:day}).includes(candidate))targeted.push({month,date:candidate});
 }
 for(const month of ordered){
  const existing=await loadExisting(month);
  const dates=planHistoricalDays({month,existing,now,batchDays:7,dayOffset:slot});
  if(!dates.length)continue;
  candidates.push({month,dates,priority:priorityYears.includes(month.slice(0,4))});
  if(!existing){
   missingMonths.push({month,date:dates[0]});
   continue;
  }
  const statuses=new Map();
  for(const status of existing.coverage){
   if(status.date>=today)continue;
   const complete=status.complete===true&&status.invalid===0;
   statuses.set(status.date,(statuses.get(status.date)||0)+Number(complete));
  }
  const pending=[...statuses].filter(([,complete])=>complete<3).map(([date])=>date).sort();
  if(pending.length)partialDays.push({month,date:brazilianDate(pending[slot%pending.length])});
  // Uma fase pendente e pista de menor trabalho, nao estimativa de HTTP.
  // Uma data por competencia, rotacionada entre os candidatos.
  const nearComplete=[...statuses].filter(([,complete])=>complete===2).map(([date])=>date).sort();
  if(nearComplete.length)nearCompleteDays.push({month,date:brazilianDate(nearComplete[slot%nearComplete.length])});
  // Somente listagem completa e passivo monetario integralmente conhecido.
  // O teto de valores por data nao garante custo HTTP nem sucesso.
  for(const date of nearComplete){
   const c=existing.coverage.find(x=>x.date===date&&x.phase===2);
   if(!c||!Number.isSafeInteger(c.invalid)||c.invalid<1||c.invalid>MAX_VALUES_PER_DATE||
      !canResumeLiquidations(existing,date))continue;
   valueReadyDays.push({month,date:brazilianDate(date),missingValues:c.invalid});
  }
 }
 // Primeira volta distribui dias por competencias; a segunda e seguintes
 // reaproveitam capacidade. Reserva metade para origens referenciadas, se houver.
 const primary=candidates.filter(x=>prioritize&&x.priority),ordinary=candidates.filter(x=>!prioritize||!x.priority);
 const makeQueue=groups=>Array.from({length:7},(_,i)=>groups.flatMap(x=>x.dates[i]?[{month:x.month,date:x.dates[i]}]:[])).flat();
 // Um lote de um dia alterna as vagas de retomada e de abertura.
 // Após as datas investigadas, a próxima competência sem arquivo também
 // antecede a fila geral, que pode ficar para outro lote por falta de orçamento.
 const reserved=slot%2===0?[partialDays[0],missingMonths[0]]:[missingMonths[0],partialDays[0]];
 // Reserva no maximo tres datas pendentes do mes em curso. Rotacao
 // evita que uma data conflitante monopolize as rodadas seguintes.
 const current=today.slice(0,7),recent=[];
 if(prioritizeCurrent&&months.includes(current)){
  const existing=await loadExisting(current);
  const dates=planHistoricalDays({month:current,existing,now,batchDays:3,dayOffset:slot});
  recent.push(...dates.map(date=>({month:current,date})));
 }
 const tasks=[],seen=new Set();
 for(const task of [...recent,...reserved,...targeted,missingMonths[1]]){
  if(tasks.length===maxDays)break;
  if(!task||seen.has(task.date))continue;
  tasks.push(task);
  seen.add(task.date);
 }
 // Depois das prioridades existentes, aproveitar ate tres vagas adicionais
 // nos lotes maiores para dias ja validados em duas fases. Nao esgotar o
 // lote com retomadas nem retirar a abertura de meses e o rodizio geral.
 const extraLimit=Math.min(MAX_EXTRA_PARTIAL_DAYS,Math.floor(maxDays/12));
 const extraMonths=new Set(tasks.filter(t=>partialDays.some(p=>p.date===t.date)).map(t=>t.month));
 let nearCompleteReserved=0,nearCompleteValueReserved=0;
 const available=task=>!seen.has(task.date)&&!extraMonths.has(task.month);
 const reserve=task=>{
  tasks.push({month:task.month,date:task.date});
  seen.add(task.date);extraMonths.add(task.month);nearCompleteReserved++;
 };
 // Apenas uma das vagas extras favorece o menor passivo conhecido.
 // Empates preservam a ordem mensal rotacionada; outras vagas e a fila
 // geral continuam recuperando dias caros ou de custo ainda desconhecido.
 if(extraLimit>0&&tasks.length<maxDays){
  const quick=valueReadyDays.sort((a,b)=>a.missingValues-b.missingValues).find(available);
  if(quick){reserve(quick);nearCompleteValueReserved=1;}
 }
 for(const task of nearCompleteDays){
  if(tasks.length>=maxDays||nearCompleteReserved>=extraLimit)break;
  if(!available(task))continue;
  reserve(task);
 }
 const a=makeQueue(primary).filter(t=>!seen.has(t.date)),b=makeQueue(ordinary).filter(t=>!seen.has(t.date));
 while(tasks.length<maxDays&&(a.length||b.length)){
  const next=(tasks.length%2===0?a.shift()||b.shift():b.shift()||a.shift());
  tasks.push(next);
 }
 return {tasks,closingEligibleDates:closing.eligible,closingReserved:tasks.filter(t=>closing.selected.includes(t.date.split('/').reverse().join('-'))).length,eligibleMonths:candidates.length,nearCompleteEligibleMonths:nearCompleteDays.length,nearCompleteReserved,
  nearCompleteValueEligibleMonths:new Set(valueReadyDays.map(t=>t.month)).size,nearCompleteValueReserved};
}
