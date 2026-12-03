import {test} from 'node:test';
import assert from 'node:assert/strict';
import {auditFourFronts,auditPncpRecoveryPlan,auditCguOriginRecovery,auditReferencedArpCoverage} from '../src/audit-four-fronts.mjs';
test('baseline separa frentes e nao confunde catalogo vazio com cobertura completa',()=>{
 const r=auditFourFronts({months:[],contracts:[],notices:[],atas:[],arpDetails:[],
  tender:{procedures:[]},cguContracts:[],dictionaries:[{year:2024,rows:[{label:'private_marker'}]}],
  now:new Date('2026-11-30T15:00:00Z')});
 assert.equal(r.financial.unit,'158459');
 assert.equal(r.financial.completeDays,0);
 assert.ok(r.financial.closedDays>0);
 assert.equal(r.budget.uo,'26422');
 assert.equal(r.budget.monetaryCatalogIntegrated,false);
 assert.deepEqual(r.budget.dictionaryYears,[{year:2024,rows:1}]);
 assert.equal(r.integration.confirmedCommitments,0);
 assert.ok(!JSON.stringify(r).includes('private_marker'));
});

test('auditoria registra disponibilidade historica sem afirmar conciliacao contabil',()=>{
 const r=auditFourFronts({months:[],contracts:[],notices:[],atas:[],arpDetails:[],
  tender:{procedures:[]},cguContracts:[],dictionaries:[],
  budgetHistory:{annual:{years:[{year:2009,status:'review_zero'},{year:2024}]},
   legacy:{months:[{}]},indices:{series:{IPCA:{'202610':'100'},INPC:{'202610':'100'}}}},
  now:new Date('2026-11-30T15:00:00Z')});
 assert.equal(r.budget.monetaryCatalogIntegrated,true);
 assert.equal(r.budget.annualYears,2);assert.equal(r.budget.annualYearsUnderReview,1);
 assert.equal(r.budget.legacyMonths,1);assert.equal(r.budget.indexReference,'202610');
 assert.equal(r.budget.accountingReconciled,false);
});

test('auditoria das frentes inclui C4 sem API e sem autorizar montantes',()=>{
 const r=auditFourFronts({months:[],contracts:[],notices:[],atas:[],arpDetails:[],
  tender:{procedures:[]},cguContracts:[],dictionaries:[],
  now:new Date('2026-11-30T15:00:00Z')});
 assert.equal(r.budgetCrosswalk.monetaryComparisonAuthorized,false);
 assert.equal(r.budgetCrosswalk.catalogYears.length,0);
 assert.equal(r.budgetCrosswalk.years.length,3);
 assert.equal(r.budgetCrosswalk.years[0].coverage.closedDays,366);
 assert.equal(r.budgetCrosswalk.years[0].coverage.missingDays,366);
});

test('I10: planejamento padrão confronta lacunas elegíveis sem contar referências externas ou anteriores',()=>{
 const p='10635424000186-1-000001/2025',i='10635424000186-2-000001/2025';
 const a=p+':ata:1';
 const r=auditPncpRecoveryPlan({contracts:[
  {procurementId:p,ataControl:p+'-000001'},
  {procurementId:'10635424000186-1-000001/2023'},
  {procurementId:'12345678000199-1-000001/2025'}
 ],notices:[],atas:[{id:a}],arpDetails:[{ataId:a,instruments:[{pncpId:i},{pncpId:i}]}],
 now:new Date('2026-12-03T12:00:00Z')});
 assert.deepEqual(r.gaps.purchases,{total:3,eligible:1,beforeCutoff:1,outsideOrg:1});
 assert.equal(r.planning.instruments.planned,1);
 assert.equal(r.planning.instruments.countMatches,true);
 assert.equal(r.planning.purchases.limit,29);
 assert.equal(r.planning.purchases.countMatches,true);
 assert.ok(!JSON.stringify(r).includes(p));
 assert.ok(!JSON.stringify(r).includes(i));
});
test('I10: lote saturado não representa recuperação integral',()=>{
 const contracts=Array.from({length:40},(_,n)=>({procurementId:'10635424000186-1-'+String(n+1).padStart(6,'0')+'/2025'}));
 const r=auditPncpRecoveryPlan({contracts,notices:[],atas:[],arpDetails:[],now:new Date('2026-12-03T12:00:00Z')});
 assert.deepEqual(r.planning.purchases,{eligible:40,limit:30,planned:30,expectedWithinLimit:30,countMatches:true,limited:true,unexpectedSelected:0,duplicateSelections:0,eligibleNotSelected:10,selectionMatches:true});
 assert.equal(r.planning.instruments.planned,0);
});

test('I11: duas atas de uma mesma compra ausente exigem apenas um alvo de recuperação',()=>{
 const p='10635424000186-1-000001/2025';
 const q='10635424000186-1-000002/2025';
 const s='10635424000186-1-000003/2025';
 const r=auditPncpRecoveryPlan({contracts:[
  {ataControl:p+'-000001'},{ataControl:p+'-000002'},
  {ataControl:q+'-000001'},{ataControl:s+'-000001'}
 ],notices:[{pncpId:q,srp:true},{pncpId:s,srp:false}],atas:[],arpDetails:[],now:new Date('2026-12-03T12:00:00Z')});
 assert.equal(r.gaps.atas.blockedNotice,2);
 assert.deepEqual(r.ataDependencies.blockedNotice,{distinctPurchases:1,selectedForNoticeRecovery:1,ataReferencesOnSelectedPurchases:2});
 assert.equal(r.ataDependencies.eligible.distinctPurchases,1);
 assert.equal(r.ataDependencies.blockedSrp.distinctPurchases,1);
 assert.equal(r.planning.purchases.selectionMatches,true);
 assert.equal(r.planning.purchases.eligibleNotSelected,0);
 assert.ok(!JSON.stringify(r).includes(p));
});
test('I11: planejador não pode substituir identidade elegível por detalhe órfão sem sinalização',()=>{
 const p='10635424000186-1-000001/2025';
 const i='10635424000186-2-000001/2025';
 const orphan='10635424000186-2-000002/2025';
 const r=auditPncpRecoveryPlan({contracts:[],notices:[],atas:[{id:p+':ata:1'}],arpDetails:[
  {ataId:p+':ata:1',instruments:[{pncpId:i}]},
  {ataId:p+':ata:2',instruments:[{pncpId:orphan}]}
 ],now:new Date('2026-12-03T12:00:00Z')});
 assert.equal(r.planning.instruments.eligible,1);
 assert.equal(r.planning.instruments.planned,2);
 assert.equal(r.planning.instruments.unexpectedSelected,1);
 assert.equal(r.planning.instruments.selectionMatches,false);
 assert.ok(!JSON.stringify(r).includes(orphan));
});

test('I13: seleção dirigida contabiliza compras distintas, atas e checkpoint recente',()=>{
 const p='10635424000186-1-000001/2025',q='10635424000186-1-000002/2025',s='10635424000186-1-000003/2025';
 const r=auditPncpRecoveryPlan({contracts:[
  {ataControl:p+'-000001'},{ataControl:p+'-000002'},{ataControl:q+'-000001'},
  {ataControl:s+'-000001'}
 ],notices:[{pncpId:p,srp:true},{pncpId:q,srp:true}],atas:[],arpDetails:[],
 ataChecks:[{procurementId:p,checkedAt:'2026-12-02',status:'complete'}],
 now:new Date('2026-12-03T12:00:00Z')});
 const a=r.ataPlanning;
 assert.equal(a.available,true);assert.equal(a.limit,24);
 assert.equal(a.eligiblePurchases,2);assert.equal(a.eligibleAtaReferences,3);
 assert.equal(a.selectedPurchases,2);assert.equal(a.selectedAtaReferences,3);
 assert.equal(a.unselectedPurchases,0);assert.equal(a.unselectedAtaReferences,0);
 assert.equal(a.ordinaryPlanned,1);assert.equal(a.planned,2);
 assert.equal(a.selectedOutsideOrdinaryPlan,1);
 assert.equal(a.selectedWithRecentCanonicalCheck,1);
 assert.equal(a.unexpectedTargetedPurchases,0);assert.equal(a.duplicateSelections,0);
 assert.equal(r.gaps.atas.blockedNotice,1);assert.ok(!JSON.stringify(a).includes(p));
});
test('I13: seleção saturada conserva pendências e checkpoints ausentes não viram zero',()=>{
 const notices=Array.from({length:30},(_,i)=>({pncpId:'10635424000186-1-'+String(i+1).padStart(6,'0')+'/2025',srp:true}));
 const args={contracts:notices.map(n=>({ataControl:n.pncpId+'-000001'})),notices,atas:[],arpDetails:[],now:new Date('2026-12-03T12:00:00Z')};
 assert.deepEqual(auditPncpRecoveryPlan(args).ataPlanning,{available:false});
 const checks=notices.map(n=>({procurementId:n.pncpId,checkedAt:'2026-12-02'}));
 const a=auditPncpRecoveryPlan({...args,ataChecks:checks}).ataPlanning;
 assert.equal(a.ordinaryPlanned,0);assert.equal(a.reservedPriorityLimit,12);
 assert.equal(a.planned,12);assert.equal(a.selectedPurchases,12);
 assert.equal(a.unselectedPurchases,18);assert.equal(a.unselectedAtaReferences,18);
 assert.equal(a.selectedOutsideOrdinaryPlan,12);assert.equal(a.selectedWithRecentCanonicalCheck,12);
 assert.equal(a.duplicateSelections,0);
});


test('R26: reconcilia impactos, referencias documentais e contratuais sem duplicar origens',()=>{
 const id=(type,n,year=2024)=>'15845926422'+year+type+String(n).padStart(6,'0');
 const a=id('NE',1),b=id('NE',2),c=id('NE',3),d=id('NE',4),e=id('NE',5),f=id('NE',6);
 const ns=id('NS',1,2026),ob=id('OB',2,2026),unsupported=id('GP',3,2026);
 const months=[{month:'2026-11',documents:[
  {id:ns,phase:2,date:'2026-11-01',relatedIds:[a,c,e]},
  {id:ob,phase:3,date:'2026-11-01'},
  {id:unsupported,phase:3,date:'2026-11-01'}
 ],relations:[{from:ns,to:a},{from:ob,to:a},{from:unsupported,to:b},{from:unsupported,to:e}]}];
 const r=auditCguOriginRecovery({months,financialMissingIds:[a,b,e],
  contracts:[{source:'pncp',number:a,commitmentRefs:[d]}],cguContracts:[{refs:[c,f]}]});
 assert.equal(r.financialMissing,3);assert.equal(r.missingImpactPairs,4);
 assert.equal(r.eligibleDistinct,5);assert.equal(r.financialEligibleByImpact,1);
 assert.equal(r.financialEligibleByOtherEvidence,1);assert.equal(r.financialNotEligible,1);
 assert.equal(r.eligibleOutsideFinancialBaseline,3);
 assert.deepEqual(r.byEvidence,{impacts:1,relatedDocuments:3,pncp:2,cguContracts:2});
 assert.deepEqual(r.evidenceCombinations,{'impacts+relatedDocuments+pncp':1,relatedDocuments:1,
  'relatedDocuments+cguContracts':1,pncp:1,cguContracts:1});
 assert.equal(r.byYear['2024'].eligibleDistinct,5);
 assert.ok(!JSON.stringify(r).includes(a));assert.ok(!JSON.stringify(r).includes(ns));
});
test('R26: origem existente e nota fora do recorte nao sao lacunas novas; universo financeiro invalido falha fechado',()=>{
 const ne='158459264222024NE000001',earlier='158459264222023NE000001',ns='158459264222026NS000001';
 const months=[{month:'2026-11',documents:[{id:ne,phase:1,date:'2024-01-01'},
  {id:ns,phase:2,date:'2026-11-01',relatedIds:[ne,earlier]}],
  relations:[{from:ns,to:ne},{from:ns,to:earlier}]}];
 const r=auditCguOriginRecovery({months,financialMissingIds:[],cguContracts:[{refs:[ne,earlier]}]});
 assert.equal(r.eligibleDistinct,0);assert.equal(r.missingImpactPairs,0);
 assert.deepEqual(r.evidenceCombinations,{});
 assert.throws(()=>auditCguOriginRecovery({months,financialMissingIds:[earlier]}),/Universo/);
 assert.throws(()=>auditCguOriginRecovery({months,financialMissingIds:[ne,ne]}),/Universo/);
});

test('R33: coortes de ARP conservam denominadores, distinguem consulta vazia de ausencia e nao inferem papel',()=>{
 const p='10635424000186-1-000001/2025';
 const mk=(n,procurementId=p)=>({id:procurementId+':ata:'+n,procurementId,sequence:n});
 const [a,b,c,d]=[1,2,3,4].map(n=>mk(n)),old=mk(1,p.replace('2025','2023'));
 const contracts=[{ataControl:p+'-000001'},{ataControl:p+'-000001'},{ataControl:p+'-000002'},{ataControl:p+'-000003'},{ataControl:p+'-000099'},{ataControl:old.procurementId+'-000001'}];
 const arpDetails=[{ataId:a.id,compras:{items:[{}]},files:[],instruments:[{}],unitItems:[{}]},
  {ataId:b.id,instruments:[]},{ataId:d.id,files:[{}]}];
 const arpChecks=[{ataId:a.id,campusRoles:[1],candidateRoles:[2]},{ataId:b.id,campusRoles:[],candidateRoles:[2]},
  {ataId:d.id,campusRoles:[]}];
 const args={atas:[a,b,c,d,old],contracts,arpDetails,arpChecks};
 const r=auditReferencedArpCoverage(args);
 assert.equal(r.outsideScope,1);assert.equal(r.all.atas,4);assert.equal(r.referenced.atas,3);assert.equal(r.other.atas,1);
 assert.deepEqual(r.referenced.participation,{pending:1,confirmedRole:1,candidateOnly:1,noObservedRole:0,candidateEvidenceUnavailable:0});
 assert.deepEqual(r.other.participation,{pending:0,confirmedRole:0,candidateOnly:0,noObservedRole:1,candidateEvidenceUnavailable:1});
 assert.deepEqual(r.referenced.files,{pending:2,observedEmpty:1,observedPositive:0});
 assert.deepEqual(r.referenced.instruments,{pending:1,observedEmpty:1,observedPositive:1});
 assert.deepEqual(r.referenced.compras,{pending:2,observedEmpty:0,observedPositive:1});
 assert.equal(r.referenced.unitItemsObserved,1);assert.equal(r.other.unitItemsObserved,0);
 assert.deepEqual(r.all.files,{pending:2,observedEmpty:1,observedPositive:1});
 assert.ok(!JSON.stringify(r).includes(p));
 assert.equal(auditReferencedArpCoverage({...args,arpChecks:undefined}).all.participation,null);
 const empty=auditReferencedArpCoverage({atas:[],contracts:[],arpDetails:[],arpChecks:[]});
 assert.equal(empty.all.atas,0);assert.equal(empty.referenced.participation.pending,0);
});
test('R33: auditoria integrada inclui cobertura ARP sem promover referencia de instrumento a participacao',()=>{
 const p='10635424000186-1-000001/2025',ata={id:p+':ata:1',procurementId:p,sequence:1};
 const r=auditFourFronts({months:[],contracts:[{ataControl:p+'-000001'}],notices:[],atas:[ata],arpDetails:[],arpChecks:[],
  tender:{procedures:[]},cguContracts:[],dictionaries:[],now:new Date('2026-12-03T12:00:00Z')});
 assert.equal(r.contractual.arpCoverage.referenced.atas,1);
 assert.equal(r.contractual.arpCoverage.referenced.participation.pending,1);
 assert.equal(r.contractual.arpCoverage.referenced.participation.confirmedRole,0);
 assert.equal(r.contractual.arpCoverage.referenced.instruments.pending,1);
});

test('R37: cobertura separa consulta com regra atual, anterior e nunca consultada',()=>{
 const p='10635424000186-1-000001/2025',atas=[1,2,3].map(sequence=>({id:p+':ata:'+sequence,procurementId:p,sequence}));
 const r=auditReferencedArpCoverage({atas,contracts:atas.map(a=>({ataControl:p+'-'+String(a.sequence).padStart(6,'0')})),arpDetails:[],
  arpChecks:[{ataId:atas[0].id,campusRoles:[],candidateRoles:[],candidateRuleVersion:2},{ataId:atas[1].id,campusRoles:[],candidateRoles:[]}]});
 assert.deepEqual(r.referenced.candidateCriterion,{version:2,current:1,previous:1,unchecked:1});
 assert.equal(r.referenced.participation.noObservedRole,2);
 assert.equal(auditReferencedArpCoverage({atas,contracts:[],arpDetails:[]}).all.candidateCriterion,null);
});
