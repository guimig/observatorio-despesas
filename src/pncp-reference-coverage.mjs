/** I9: diagnóstico de referências explícitas, não fila persistente nem nova fonte.
 * As rotas puras dos adaptadores definem o escopo institucional; não há HTTP.
 * Identidades anteriores ao corte são preservadas, mas não entram na fila.
 */
import {inScopePurchaseId} from './collection-scope.mjs';
import {noticeDetailUrl} from './pncp-notices-detail.mjs';
import {ataUrl} from './pncp-atas.mjs';
import {contractDetailUrl} from './pncp-contract-link.mjs';
const PURCHASE=/^\d{14}-1-\d{6}\/20\d{2}$/;
const ATA=/^(\d{14}-1-\d{6}\/20\d{2})-(\d{6})$/;
const INSTRUMENT=/^\d{14}-2-\d{6}\/20\d{2}$/;
const counts=()=>({total:0,eligible:0,beforeCutoff:0,outsideOrg:0});
function scope(id,url){
 if(!inScopePurchaseId(id))return 'beforeCutoff';
 try{url(id);return 'eligible';}catch{return 'outsideOrg';}
}
function add(bucket,status){bucket.total++;bucket[status]++;}
export function summarizePncpReferenceGaps({contracts=[],notices=[],atas=[],details=[]}={}, {onGap=()=>{}}={}){
 const noticeMap=new Map(notices.map(n=>[n.pncpId,n]));
 const ataIds=new Set(atas.map(a=>a.id));
 const instrumentIds=new Set(contracts.map(c=>c.pncpId));
 const purchaseRefs=new Set(),ataRefs=new Map(),reverseRefs=new Set();
 for(const c of contracts){
  if(PURCHASE.test(c.procurementId||''))purchaseRefs.add(c.procurementId);
  const match=ATA.exec(c.ataControl||'');
  if(!match||Number(match[2])===0)continue;
  purchaseRefs.add(match[1]);
  ataRefs.set(match[1]+':ata:'+Number(match[2]),match[1]);
 }
 for(const d of details)if(ataIds.has(d.ataId)){
  for(const i of d.instruments||[])if(INSTRUMENT.test(i.pncpId||''))reverseRefs.add(i.pncpId);
 }
 const result={purchases:counts(),atas:{...counts(),blockedNotice:0,blockedSrp:0},instruments:counts()};
 // I11: observador efêmero para auditoria de identidades, não integra o retorno público.
 const observe=(kind,id,status,purchaseId)=>{
  add(result[kind],status);
  onGap({kind,id,status,...(purchaseId?{purchaseId}:{})});
 };
 for(const id of purchaseRefs)if(!noticeMap.has(id))observe('purchases',id,scope(id,noticeDetailUrl));
 for(const [id,purchase] of ataRefs)if(!ataIds.has(id)){
  let status=scope(purchase,ataUrl);
  if(status==='eligible'){
   const notice=noticeMap.get(purchase);
   if(!notice)status='blockedNotice';
   else if(notice.srp!==true)status='blockedSrp';
  }
  observe('atas',id,status,purchase);
 }
 for(const id of reverseRefs)if(!instrumentIds.has(id))observe('instruments',id,scope(id,contractDetailUrl));
 return result;
}
