/** Coordenação de carregamentos públicos em memória, sem cache persistente. */
export function singleFlight(task){
 if(typeof task!=='function')throw Error('Loader inválido');
 let pending=null;
 return function(...args){
  if(!pending)pending=Promise.resolve().then(()=>task.apply(this,args)).finally(()=>{pending=null;});
  return pending;
 };
}
/** Resultados no mesmo formato/ordem de Promise.allSettled, concorrência limitada
 * por lote. Não transformar falha de um arquivo em ausência de documento. */
export async function settleInBatches(values,load,limit=4){
 if(!Number.isSafeInteger(limit)||limit<1||limit>16||typeof load!=='function')throw Error('Lote inválido');
 const result=[];
 for(let i=0;i<values.length;i+=limit){
  const group=await Promise.allSettled(values.slice(i,i+limit).map(value=>Promise.resolve().then(()=>load(value))));
  result.push(...group);
 }
 return result;
}
