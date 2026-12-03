import {inScopeNe} from './collection-scope.mjs';
import {missingReferencedNe} from './recover-cgu-originals.mjs';

/** R26: reconcilia o universo observado de impactos com as fontes aceitas
 * pelo recuperador. Elegibilidade canônica não inclui cache, cota ou HTTP.
 * As identidades são usadas apenas em memória; nenhuma aparece no relatório.
 */
export function auditCguOriginRecovery({months,financialMissingIds,contracts=[],cguContracts=[]}){
 const financial=new Set(financialMissingIds);
 if(financial.size!==financialMissingIds.length||[...financial].some(id=>!inScopeNe(id)))
  throw Error('Universo de lacunas financeiras invalido');
 const withoutRelated=months.map(m=>({...m,documents:m.documents.map(d=>d.relatedIds?{...d,relatedIds:[]}:d)}));
 const withoutImpacts=months.map(m=>({...m,relations:[]}));
 const originalsOnly=withoutRelated.map(m=>({...m,relations:[]}));
 const select=(data,extra={})=>new Set(missingReferencedNe(data,{scope:'all',...extra}));
 const planned=select(months,{contracts,cguContracts});
 const evidence={
  impacts:select(withoutRelated),
  relatedDocuments:select(withoutImpacts),
  pncp:select(originalsOnly,{contracts}),
  cguContracts:select(originalsOnly,{cguContracts})
 };
 const union=new Set(Object.values(evidence).flatMap(s=>[...s]));
 if(union.size!==planned.size||[...union].some(id=>!planned.has(id)))
  throw Error('Fontes de recuperacao de NE nao conservadas');
 const report={scope:'canonical_eligibility_without_operational_cache',financialMissing:financial.size,
  eligibleDistinct:planned.size,financialEligibleByImpact:0,financialEligibleByOtherEvidence:0,
  financialNotEligible:0,eligibleOutsideFinancialBaseline:0,
  byEvidence:Object.fromEntries(Object.entries(evidence).map(([k,s])=>[k,s.size])),
  evidenceCombinations:{},byYear:{},missingImpactPairs:0,
  caveat:'Lacunas do acervo, nao inexistencia de NE. Elegibilidade nao prova disponibilidade, tentativa, recuperacao ou conciliacao; outras fontes podem referenciar a mesma identidade.'};
 const year=id=>report.byYear[id.slice(11,15)]||={financialMissing:0,eligibleDistinct:0,
  financialEligibleByImpact:0,financialEligibleByOtherEvidence:0,financialNotEligible:0,eligibleOutsideFinancialBaseline:0};
 const count=(id,key)=>{report[key]++;year(id)[key]++;};
 for(const id of financial){
  year(id).financialMissing++;
  if(evidence.impacts.has(id))count(id,'financialEligibleByImpact');
  else if(planned.has(id))count(id,'financialEligibleByOtherEvidence');
  else count(id,'financialNotEligible');
 }
 for(const id of planned){
  year(id).eligibleDistinct++;
  if(!financial.has(id))count(id,'eligibleOutsideFinancialBaseline');
  const mask=Object.keys(evidence).filter(k=>evidence[k].has(id)).join('+');
  report.evidenceCombinations[mask]=(report.evidenceCombinations[mask]||0)+1;
 }
 const pairs=new Set();
 for(const m of months)for(const row of m.relations)if(financial.has(row.to))pairs.add(row.from+'/'+row.to);
 report.missingImpactPairs=pairs.size;
 for(const r of [report,...Object.values(report.byYear)]){
  if(r.financialMissing!==r.financialEligibleByImpact+r.financialEligibleByOtherEvidence+r.financialNotEligible||
     r.eligibleDistinct!==r.financialEligibleByImpact+r.financialEligibleByOtherEvidence+r.eligibleOutsideFinancialBaseline)
   throw Error('Paridade do universo de recuperacao de NE divergente');
 }
 if(Object.values(report.evidenceCombinations).reduce((n,x)=>n+x,0)!==planned.size)
  throw Error('Conservacao das combinacoes de evidencia divergente');
 return report;
}
