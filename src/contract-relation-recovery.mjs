/** R6: medir identidade contratual e orientar consultas já existentes.
 * Contratos formais e instrumentos substitutivos permanecem separados. */
import {classifyPncpInstrument,isFormalContract} from '../assets/instrument-types.js';
import {inScopeNe} from './collection-scope.mjs';
const inc=(o,k)=>{o[k]=(o[k]||0)+1;};
const counts=()=>({instruments:0,queries:{},formats:{},withExplicitFullRef:0,withLocalFullRef:0,
 withContextCandidate:0,withLocalProcessCreditor:0,withCguSignatureTarget:0});
const PROC=/^\d{5}\.\d{6}\/20\d{2}-\d{2}$/;
const CNPJ=/^\d{14}$/;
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
 return {priority,report};
}
