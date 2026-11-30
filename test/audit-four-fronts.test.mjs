import {test} from 'node:test';
import assert from 'node:assert/strict';
import {auditFourFronts} from '../src/audit-four-fronts.mjs';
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
