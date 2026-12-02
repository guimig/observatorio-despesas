/** R6: medir identidade contratual e orientar consultas já existentes.
 * Contratos formais e instrumentos substitutivos permanecem separados. */
import {classifyPncpInstrument,isFormalContract} from '../assets/instrument-types.js';
import {inScopeNe,inScopePurchaseId} from './collection-scope.mjs';
import {itemReferenceContext} from '../assets/integrated-trajectory.js';
const inc=(o,k)=>{o[k]=(o[k]||0)+1;};
const counts=()=>({instruments:0,queries:{},formats:{},withExplicitFullRef:0,withLocalFullRef:0,
 withContextCandidate:0,withLocalProcessCreditor:0,withCguSignatureTarget:0});
const PROC=/^\d{5}\.\d{6}\/20\d{2}-\d{2}$/;
const CNPJ=/^\d{14}$/;
const IFC_PURCHASE=/^(10635424000186|10635424000348)-1-\d{6}\/20\d{2}$/;
const SHORT=/^20\d{2}NE\d{6}$/;
const explicitItem=i=>/^\d{1,8}$/.test(String(i.purchaseItem??''))&&Number(i.purchaseItem)>0;
const qualifiedPurchase=c=>IFC_PURCHASE.test(c.procurementId||'')&&inScopePurchaseId(c.procurementId);
const key=(process,party)=>process+'|'+party;
function append(map,k,c){if(!map.has(k))map.set(k,[]);map.get(k).push(c);}
/** D1: triagem de NEs com itens explícitos, ainda sem instrumento qualificado.
 * Coincidência identifica somente alvo de consulta, nunca uma nova aresta. */
export function planBlockedItemInstruments(index,contracts){
 const byContext=new Map(),byShort=new Map(),priority=new Map(),byId=new Map();
 const report={notes:0,items:0,byReason:{},itemsByReason:{},targets:0,byQueryStatus:{}};
 for(const c of contracts){
  if(c.source!=='pncp'||!c.id||!PROC.test(c.process||'')||!CNPJ.test(c.supplierCnpj||''))continue;
  byId.set(c.id,c);
  const context=key(c.process,c.supplierCnpj),kind=classifyPncpInstrument(c);
  if(kind==='formal_contract')append(byContext,context,c);
  else if(kind==='commitment_substitute'&&SHORT.test(c.number||''))append(byShort,context+'|'+c.number,c);
 }
 for(const entry of index.entries){
  if(!inScopeNe(entry.id))continue;
  const items=(entry.items||[]).filter(explicitItem).length;
  if(!items||itemReferenceContext(index,entry).status!=='no_qualified_instrument')continue;
  report.notes++;report.items+=items;
  const mark=reason=>{
   inc(report.byReason,reason);
   report.itemsByReason[reason]=(report.itemsByReason[reason]||0)+items;
  };
  const d=entry.document;
  if(!PROC.test(d?.process||'')||!CNPJ.test(d?.partyRef||'')){mark('local_context_missing');continue;}
  const context=key(d.process,d.partyRef),short=byShort.get(context+'|'+entry.id.slice(-12))||[],formal=byContext.get(context)||[];
  // Não preferir um formal a um substitutivo concorrente.
  const candidates=[...short,...formal];
  if(!candidates.length){mark('no_administrative_target');continue;}
  if(candidates.length!==1){mark('competing_targets');continue;}
  const c=candidates[0];
  if(!qualifiedPurchase(c)){mark('purchase_outside_scope_or_missing');continue;}
  mark('unique_query_target');
  priority.set(c.id,(priority.get(c.id)||0)+items);
 }
 for(const id of priority.keys())inc(report.byQueryStatus,byId.get(id).commitmentStatus||'not_collected');
 report.targets=priority.size;
 if(Object.values(report.byReason).reduce((a,b)=>a+b,0)!==report.notes||
    Object.values(report.itemsByReason).reduce((a,b)=>a+b,0)!==report.items)throw Error('Blocked item instrument coverage failure');
 return {priority,report};
}
export function buildContractRelationRecovery(index,contracts){
 const report={byKind:{},cgu:index.cguEvidence.diagnostics,priorityFormalContracts:0,priorityCguSignature:0};
 const priority=new Map(),contexts=new Set();
 for(const doc of index.docs.values())if(doc.phase===1&&inScopeNe(doc.id)&&index.owners.get(doc.id)?.length===1&&
  PROC.test(doc.process||'')&&CNPJ.test(doc.partyRef||''))contexts.add(doc.process+'|'+doc.partyRef);
 for(const c of contracts){
  if(c.source!=='pncp')continue;
  const k=classifyPncpInstrument(c),b=report.byKind[k]||=counts(),id=c.id||c.pncpId;
  b.instruments++;inc(b.queries,c.commitmentStatus||'not_collected');
  for(const [key,n] of Object.entries(c.commitmentAudit?.formats||{}))b.formats[key]=(b.formats[key]||0)+n;
  const full=(c.commitmentRefs||[]).filter(inScopeNe);
  if(full.length)b.withExplicitFullRef++;
  if(full.some(ne=>index.owners.get(ne)?.length===1&&index.docs.get(ne)?.phase===1))b.withLocalFullRef++;
  if((index.byInstrument.get(id)||[]).some(e=>['contextual_candidate','high_confidence'].includes(e.level)))b.withContextCandidate++;
  const local=contexts.has(c.process+'|'+c.supplierCnpj),signature=index.cguEvidence.signatureTargets.has(id);
  if(local)b.withLocalProcessCreditor++;
  if(signature)b.withCguSignatureTarget++;
  if(isFormalContract(c)&&!full.length&&(signature||local)){
   priority.set(c.id,signature?2:1);
   if(signature)report.priorityCguSignature++;
  }
 }
 report.priorityFormalContracts=priority.size;
 for(const b of Object.values(report.byKind))
  if(Object.values(b.queries).reduce((n,v)=>n+v,0)!==b.instruments)throw Error('Contract relation coverage failure');
 const itemTargets=planBlockedItemInstruments(index,contracts);
 report.blockedItemInstruments=itemTargets.report;
 return {priority,itemPriority:itemTargets.priority,report};
}
