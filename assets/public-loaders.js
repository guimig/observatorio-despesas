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

/** Reaparições CGU podem referenciar o documento canônico de outro mês.
 * A falha de carregamento não prova ausência de origem; sem novo cache persistente. */
export function summarizeObservationOwners(months,cache,manifestMonths){
 const published=new Set(manifestMonths),missingPublished=new Set(),unpublished=new Set(),owners=new Map();
 let unresolved=0,missingDocument=0;
 for(const month of months)for(const o of month.commitmentObservations||[]){
  const key=o.ownerDate.slice(0,7),source=cache.get(key);
  if(!published.has(key)){unpublished.add(key);unresolved++;continue;}
  if(!source){missingPublished.add(key);unresolved++;continue;}
  if(!owners.has(key))owners.set(key,new Set(source.documents.filter(d=>d.phase===1).map(d=>d.id+'|'+d.date)));
  if(!owners.get(key).has(o.id+'|'+o.ownerDate)){missingDocument++;unresolved++;}
 }
 return {unresolved,missingPublishedMonths:missingPublished.size,unpublishedMonths:unpublished.size,missingDocument};
}
