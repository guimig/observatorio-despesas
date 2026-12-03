import {inScopePurchaseId} from './collection-scope.mjs';
import {referencedAtaIds} from './collect-pncp-ata-participants.mjs';
import {CANDIDATE_RULE_VERSION} from './pncp-ata-participants.mjs';

/** R33: fotografia canônica das atas catalogadas no recorte, sem API ou cache.
 * Consulta vazia é observada, não prova inexistência de participação ou contratação.
 * A referência integral em instrumento não comprova papel do Campus.
 */
export function auditReferencedArpCoverage({atas,contracts,arpDetails,arpChecks}){
 const priority=referencedAtaIds(atas,contracts);
 const eligible=atas.filter(a=>inScopePurchaseId(a.procurementId));
 const details=new Map(arpDetails.map(d=>[d.ataId,d]));
 const checks=Array.isArray(arpChecks)?new Map(arpChecks.map(c=>[c.ataId,c])):null;
 const summarize=rows=>{
  const evidence=kind=>{
   const r={pending:0,observedEmpty:0,observedPositive:0};
   for(const a of rows){
    const d=details.get(a.id);
    if(!d||!Object.hasOwn(d,kind))r.pending++;
    else if(kind==='compras'?d.compras.items.length>0:d[kind].length>0)r.observedPositive++;
    else r.observedEmpty++;
   }
   return r;
  };
  const participation=checks?{pending:0,confirmedRole:0,candidateOnly:0,noObservedRole:0,candidateEvidenceUnavailable:0}:null;
  const candidateCriterion=checks?{version:CANDIDATE_RULE_VERSION,current:0,previous:0,unchecked:0}:null;
  if(participation)for(const a of rows){
   const c=checks.get(a.id);
   if(!c){participation.pending++;candidateCriterion.unchecked++;continue;}
   if(c.candidateRuleVersion===CANDIDATE_RULE_VERSION)candidateCriterion.current++;
   else candidateCriterion.previous++;
   if(!Array.isArray(c.candidateRoles))participation.candidateEvidenceUnavailable++;
   if(c.campusRoles.length)participation.confirmedRole++;
   else if(c.candidateRoles?.length)participation.candidateOnly++;
   else participation.noObservedRole++;
  }
  return {atas:rows.length,participation,candidateCriterion,compras:evidence('compras'),instruments:evidence('instruments'),
   files:evidence('files'),unitItemsObserved:rows.filter(a=>details.get(a.id)?.unitItems?.length>0).length};
 };
 const referenced=summarize(eligible.filter(a=>priority.has(a.id)));
 const other=summarize(eligible.filter(a=>!priority.has(a.id)));
 const all=summarize(eligible);
 if(referenced.atas!==priority.size||all.atas!==referenced.atas+other.atas)
  throw Error('Universo de cobertura ARP divergente');
 for(const group of [all,referenced,other]){
  for(const kind of ['compras','instruments','files']){
   const e=group[kind];
   if(e.pending+e.observedEmpty+e.observedPositive!==group.atas)throw Error('Cobertura ARP divergente');
  }
  const p=group.participation;
  if(p&&p.pending+p.confirmedRole+p.candidateOnly+p.noObservedRole!==group.atas)
   throw Error('Cobertura de participacao ARP divergente');
  const v=group.candidateCriterion;
  if(v&&v.current+v.previous+v.unchecked!==group.atas)throw Error('Cobertura do criterio ARP divergente');
 }
 return {scope:'catalogued_in_scope_canonical_only',outsideScope:atas.length-eligible.length,all,referenced,other,
  caveat:'Evidencia observada nao comprova ausencia, saldo, despesa ou atribuicao ao Campus. Unidades: somente registros positivos persistidos; ausencia nao significa consulta vazia.'};
}

