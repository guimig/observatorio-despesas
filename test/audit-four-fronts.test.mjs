import {test} from 'node:test';
import assert from 'node:assert/strict';
import {auditFourFronts,auditPncpRecoveryPlan} from '../src/audit-four-fronts.mjs';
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
