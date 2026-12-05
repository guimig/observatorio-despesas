/** R51: prioridade focal temporaria, derivada de evidencia canonica.
 * Nao altera limites, revisoes, cooldown, normalizadores ou persistencia.
 * Resultado licitatorio nao constitui prova de item registrado em ata.
 */
import {pncpAttemptCooling,pncpAttemptKey} from './pncp-recovery-control.mjs';
export const R51_PURCHASE='10635424000186-1-000011/2026';
const ATA=R51_PURCHASE+':ata:1',CONTROL=R51_PURCHASE+'-000001';
export function focalPurchase({notices,atas,details,contracts}){
 const n=notices.filter(x=>x.pncpId===R51_PURCHASE);
 const a=atas.filter(x=>x.id===ATA);
 const d=details.filter(x=>x.ataId===ATA);
 if(n.length!==1||a.length!==1||d.length!==1||
  a[0].procurementId!==R51_PURCHASE||a[0].sequence!==1||
  Object.hasOwn(d[0],'compras'))return null;
 const files=(d[0].files||[]).filter(f=>f.seq===1);
 if(files.length!==1||files[0].type!==11)return null;
 if(!contracts.some(c=>c.source==='pncp'&&c.procurementId===R51_PURCHASE&&c.ataControl===CONTROL))return null;
 return n[0];
}
export function prioritizeFocalCatalog(plan,procedures,target,{state={},now=new Date()}={}){
 if(!target||procedures.some(p=>p.pncpId===target.pncpId)||
  pncpAttemptCooling(state,pncpAttemptKey('catalog',target.pncpId),now)||
  plan.some(n=>n.pncpId===target.pncpId))return plan;
 const existing=new Set(procedures.map(p=>p.pncpId)),out=plan.slice();
 // Somente uma vaga nova; nunca deslocar uma revisao nem ampliar a fila.
 for(let i=out.length-1;i>=0;i--)if(!existing.has(out[i].pncpId)){
  out[i]=target;return out;
 }
 return plan;
}
const key=i=>i.pncpId+':'+i.number;
const pending=i=>!Object.hasOwn(i,'results');
export function prioritizeFocalResults(plan,procedures,target,{state={},now=new Date()}={}){
 if(!target||!plan.length)return plan;
 const procedure=procedures.find(p=>p.pncpId===target.pncpId);
 if(!procedure)return plan;
 const out=plan.slice(),selected=new Set(plan.map(key));
 const quota=Math.min(4,Math.max(1,Math.floor(plan.length/4)));
 let focal=plan.filter(i=>i.pncpId===target.pncpId&&pending(i)).length;
 const candidates=procedure.items.filter(i=>pending(i)&&!selected.has(key(i))&&
  !pncpAttemptCooling(state,pncpAttemptKey('result',i.pncpId,i.number),now))
  .sort((a,b)=>a.number-b.number);
 // Trocar apenas consultas pendentes nao focais, mantendo a cota de revisao.
 for(let i=out.length-1;i>=0&&focal<quota&&candidates.length;i--){
  if(out[i].pncpId===target.pncpId||!pending(out[i]))continue;
  out[i]=candidates.shift();focal++;
 }
 return out;
}
export function focalReport(target,procedures,plan=[],resultPlan=[]){
 const p=target&&procedures.find(x=>x.pncpId===target.pncpId);
 return {eligible:Boolean(target),catalogObserved:Boolean(p),
  catalogSelected:Boolean(target&&plan.some(n=>n.pncpId===target.pncpId)),
  items:p?p.items.length:0,pendingResults:p?p.items.filter(pending).length:0,
  selectedPendingResults:target?resultPlan.filter(i=>i.pncpId===target.pncpId&&pending(i)).length:0,
  itemSupplierAttributionAuthorized:false};
}
