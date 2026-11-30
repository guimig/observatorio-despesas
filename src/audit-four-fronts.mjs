/** Diagnostico do mesmo grafo da interface, sem API ou dados pessoais nos logs. */
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {diagnoseCoverage} from './diagnose-coverage.mjs';
import {buildIntegratedIndex,summarizeIntegratedCoverage} from '../assets/integrated-trajectory.js';
import {inScopeMonth} from './collection-scope.mjs';
export function auditFourFronts({months,contracts,notices,atas,arpDetails,tender,cguContracts,dictionaries,now=new Date()}){
 const financial=diagnoseCoverage(months,{now});
 const integration=summarizeIntegratedCoverage(buildIntegratedIndex({
  months,contracts,notices,atas,arpDetails,tender,cguContracts,totalMonths:months.length
 }));
 const items=tender.procedures.flatMap(p=>p.items);
 return {schemaVersion:1,asOf:financial.asOf,
  financial:{unit:'158459',documents:financial.documents,relations:financial.relations,
   completeDays:financial.history.completeDays,closedDays:financial.history.closedDays,
   pendingEnrichment:financial.pendingEnrichment,missingOrigins:financial.commitmentsMissing},
  contractual:{instruments:contracts.length,notices:notices.length,atas:atas.length,
   commitmentQueriesComplete:contracts.filter(c=>c.commitmentStatus==='complete').length,
   commitmentQueriesUnavailable:contracts.filter(c=>c.commitmentStatus==='unavailable').length,
   tenderItems:items.length,tenderItemsWithResults:items.filter(i=>Array.isArray(i.results)&&i.results.length>0).length,
   arpWithCompras:arpDetails.filter(a=>a.compras).length,
   arpWithUnitItems:arpDetails.filter(a=>a.unitItems?.length).length},
  budget:{uo:'26422',dictionaryYears:dictionaries.map(d=>({year:d.year,rows:d.rows.length})),
   monetaryCatalogIntegrated:false},
  integration,
  caveat:'Contagens do acervo examinado; nao representam cobertura total, atribuicao de campus ou saldos homologados.'};
}
async function main(){
 const read=path=>readFile(join(process.cwd(),'data',path),'utf8').then(JSON.parse);
 const manifest=await read('manifest.json');
 if(!Array.isArray(manifest.months)||new Set(manifest.months).size!==manifest.months.length||
  !manifest.months.every(inScopeMonth))throw Error('Manifesto invalido');
 const [months,contracts,notices,atas,arp,tender,cgu,siop]=await Promise.all([
  Promise.all(manifest.months.map(m=>read('months/'+m+'.json'))),
  read('procurement/contracts.json'),read('procurement/notices.json'),
  read('procurement/atas.json'),read('procurement/ata-participants.json'),
  read('procurement/tender-items.json'),read('procurement/cgu-contract-links.json'),
  read('siop/dictionaries.json')]);
 const result=auditFourFronts({months,contracts:contracts.contracts,notices:notices.notices,
  atas:atas.atas,arpDetails:arp.details,tender,cguContracts:cgu.contracts,dictionaries:siop.dictionaries});
 console.log(JSON.stringify(result,null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 main().catch(()=>{console.error('Auditoria das quatro frentes indisponivel.');process.exitCode=1;});
