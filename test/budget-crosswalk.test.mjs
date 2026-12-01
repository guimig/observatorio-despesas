import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildIntegratedIndex} from '../assets/integrated-trajectory.js';
import {makeBudgetCrosswalk,classifyBudgetDocument,classifyNatureDocument,resolveBudgetOrigin,auditBudgetCrosswalk,prepareDocumentBudgetScope,matchesDocumentBudgetScope} from '../assets/budget-crosswalk.js';
const metrics=['initial','updated','committed','liquidated','paid'];
const money=n=>Object.fromEntries(metrics.map(k=>[k,n]));
const row=(action,program,group)=>({action,program,group,items:1,cents:money(100)});
const groups=[row('20RL','5112','3'),row('20RG','5112','4'),row('20RL','0032','1')];
const detail=year=>({year,sourceDate:'2026-11-29',rows:groups});
const annual={source:'SIOP',uo:'26422',years:[2024,2025,2026].map(year=>({year,sourceDate:'2026-11-29',method:'sparql_decimal',items:3,cents:money(300)}))};
const details={source:'SIOP',uo:'26422',method:'sparql_decimal',years:[2024,2025,2026].map(detail)};
const crosswalk=makeBudgetCrosswalk(annual,details);
const id=(year,type,n)=>'15845900001'+year+type+String(n).padStart(6,'0');
const nature=(action='20RL',program='5112',group='3')=>({action:action+' - Descrição',program:program+' - Programa',group:group+' - Grupo'});
const doc=(year,type,n,phase,extra={})=>({id:id(year,type,n),phase,date:year+'-04-01',cents:100,nature:nature(),...extra});
const ne=doc(2026,'NE',1,1),ne2=doc(2026,'NE',2,1),other=doc(2026,'NE',3,1,{nature:nature('20RG','5112','4')});
const prior=doc(2025,'NE',1,1);
const ns=doc(2026,'NS',1,2,{liquidationLinksChecked:true});
const ob=doc(2026,'OB',1,3,{paymentLinksChecked:true});
const edge=(from,to,cents=100)=>({from:from.id,to:typeof to==='string'?to:to.id,cents});
function graph(documents,relations=[]){
 const months=new Map();
 for(const d of documents){
  const month=d.date.slice(0,7);
  if(!months.has(month))months.set(month,{month,unit:'158459',documents:[],relations:[]});
  months.get(month).documents.push(d);
 }
 for(const r of relations){
  const source=documents.find(d=>d.id===r.from);
  months.get(source.date.slice(0,7)).relations.push(r);
 }
 return buildIntegratedIndex({months:[...months.values()]});
}
test('chave usa combinação efetivamente observada, não produto cartesiano nem rótulo',()=>{
 assert.equal(crosswalk.size,3);
 assert.equal(classifyBudgetDocument(ne,2026,crosswalk).status,'matched');
 const impossible={...ne,nature:nature('20RG','0032','3')};
 assert.equal(classifyBudgetDocument(impossible,2026,crosswalk).status,'combination_not_in_catalog');
 assert.equal(classifyBudgetDocument({...ne,nature:nature('00PI')},2026,crosswalk).status,'code_not_in_catalog');
 assert.equal(classifyBudgetDocument({...ne,nature:{...ne.nature,group:'-14 - Múltiplo'}},2026,crosswalk).status,'multiple');
 assert.equal(classifyBudgetDocument({...ne,nature:{}},2026,crosswalk).status,'missing');
 assert.equal(classifyBudgetDocument({...ne,nature:{...ne.nature,group:'INVALID'}},2026,crosswalk).status,'invalid_code');
 assert.equal(classifyBudgetDocument(ne,2023,crosswalk).status,'catalog_unavailable');
 const broken=structuredClone(details);broken.years[0].rows[0].cents.paid++;
 assert.equal(makeBudgetCrosswalk(annual,broken).has(2024),false);
});
test('NE usa o ano da identidade mesmo se listada em exercício posterior',()=>{
 const late={...prior,date:'2026-04-01'};
 const i=graph([late]);
 const r=resolveBudgetOrigin(late,i,crosswalk);
 assert.equal(r.origin.year,2025);assert.equal(r.status,'matched');assert.equal(r.evidence,'own_ne');
 const report=auditBudgetCrosswalk({index:i,annual,details});
 assert.equal(report.years.find(y=>y.year===2026).phases[1].documentYearDifferentFromDate,1);
});
test('origem de NS/OB é própria NE explícita, inclusive de exercício anterior; não rateia',()=>{
 const i=graph([ne,ne2,prior,ns,ob],[edge(ns,ne),edge(ns,ne2),edge(ob,prior)]);
 const a=resolveBudgetOrigin(ns,i,crosswalk),b=resolveBudgetOrigin(ob,i,crosswalk);
 assert.equal(a.status,'matched');assert.equal(a.origins,2);assert.equal(a.origin.year,2026);
 assert.equal(a.classificationAgreement,'same_codes');
 assert.equal(b.status,'matched');assert.equal(b.origin.year,2025);assert.equal(b.temporal,'prior_exercise');
 assert.equal(b.origin.cents,undefined);
 const multi=graph([ns,ne,other],[edge(ns,ne),edge(ns,other)]);
 assert.equal(resolveBudgetOrigin(ns,multi,crosswalk).status,'multiple_origin_classifications');
 const mixed=graph([ns,ne,prior],[edge(ns,ne),edge(ns,prior)]);
 assert.equal(resolveBudgetOrigin(ns,mixed,crosswalk).temporal,'mixed_exercises');
 assert.equal(resolveBudgetOrigin(ns,mixed,crosswalk).status,'multiple_origin_classifications');
});
test('sem impactos completos não atribui classificação única; separa ausência de origem e fora de recorte',()=>{
 const pending={...ns,liquidationLinksChecked:false};
 assert.equal(resolveBudgetOrigin(pending,graph([pending,ne],[edge(pending,ne)]),crosswalk).status,'impacts_pending');
 assert.equal(resolveBudgetOrigin(ns,graph([ns]),crosswalk).status,'checked_no_origin');
 const only={...ns,relatedIds:[ne.id]};
 assert.equal(resolveBudgetOrigin(only,graph([only,ne]),crosswalk).status,'related_only');
 const partial={...ns,relatedIds:[ne2.id]};
 assert.equal(resolveBudgetOrigin(partial,graph([partial,ne,ne2],[edge(partial,ne)]),crosswalk).status,'related_and_impacts');
 const missing=resolveBudgetOrigin(ns,graph([ns],[edge(ns,ne.id)]),crosswalk);
 assert.equal(missing.status,'origin_not_collected');assert.equal(missing.missingOrigins,1);
 const older=resolveBudgetOrigin(ns,graph([ns],[edge(ns,id(2023,'NE',1))]),crosswalk);
 assert.equal(older.status,'origin_before_cutoff');assert.equal(older.beforeCutoff,true);
 const future=resolveBudgetOrigin(ns,graph([ns],[edge(ns,id(2027,'NE',1))]),crosswalk);
 assert.equal(future.status,'future_or_invalid_origin');
});
test('classificação direta conflitante ou incompleta não é sobrescrita pela origem',()=>{
 const different={...ns,nature:nature('20RG','5112','4')};
 const a=resolveBudgetOrigin(different,graph([different,ne],[edge(different,ne)]),crosswalk);
 assert.equal(a.status,'matched');assert.equal(a.classificationAgreement,'conflicting_code');
 const absent={...ns,nature:{}};
 const b=resolveBudgetOrigin(absent,graph([absent,ne],[edge(absent,ne)]),crosswalk);
 assert.equal(b.status,'matched');assert.equal(b.classificationAgreement,'direct_incomplete');
 const incomplete={...ne,nature:{}};
 assert.equal(resolveBudgetOrigin(ns,graph([ns,incomplete],[edge(ns,incomplete)]),crosswalk).status,'origin_missing');
});
test('documentos e arestas conflitantes não se tornam atribuições por classificação',()=>{
 const duplicated={...ne,date:'2026-05-01'};
 const i=graph([ne,duplicated,ns],[edge(ns,ne)]);
 assert.equal(resolveBudgetOrigin(i.docs.get(ne.id),i,crosswalk).status,'ambiguous_document');
 assert.notEqual(resolveBudgetOrigin(ns,i,crosswalk).status,'matched');
 const conflict=graph([ne,ns],[edge(ns,ne,100),edge(ns,ne,200)]);
 assert.equal(resolveBudgetOrigin(ns,conflict,crosswalk).status,'ambiguous_evidence');
});
test('relatório em contagens, com cada documento uma vez por fase e cobertura independente',()=>{
 const i=graph([{...ne,partyRef:'PRIVATE_MARKER'},ne2,ns,ob],[edge(ns,ne),edge(ns,ne2),edge(ob,prior)]);
 const coverage={2026:{closedDays:330,completeDays:300,partialDays:20,missingDays:10},2024:{closedDays:366,completeDays:0,partialDays:0,missingDays:366}};
 const r=auditBudgetCrosswalk({index:i,annual,details,coverageByYear:coverage});
 assert.equal(r.monetaryComparisonAuthorized,false);assert.equal(r.catalogYears.length,3);
 const y=r.years.find(y=>y.year===2026);
 assert.equal(y.coverage.completeDays,300);assert.equal(y.phases[1].documents,2);assert.equal(y.phases[2].origin.matched,1);
 assert.equal(y.phases[2].multipleOrigins,1);assert.equal(y.phases[3].origin.origin_not_collected,1);
 for(const p of Object.values(y.phases))for(const counts of [p.direct,p.origin,p.originEvidence,p.originTemporal,p.agreement,...Object.values(p.dimensions)])
  assert.equal(Object.values(counts).reduce((a,b)=>a+b,0),p.documents);
 const output=JSON.stringify(r);
 for(const forbidden of [ne.id,ns.id,'PRIVATE_MARKER','cents','Descrição'])assert.ok(!output.includes(forbidden));
 assert.equal(r.years.find(y=>y.year===2024).coverage.missingDays,366);
});

test('documento válido anterior ao corte listado depois de 2024 não é documento inválido',()=>{
 const old=doc(2023,'NE',1,1,{date:'2024-04-01'});
 const r=resolveBudgetOrigin(old,graph([old]),crosswalk);
 assert.equal(r.status,'document_before_cutoff');assert.equal(r.origin,undefined);
});

test('navegação conserva tuplas reais selecionadas, ano do ID e não usa origem inferida',()=>{
 const scope=prepareDocumentBudgetScope(detail(2026),annual.years[2],{action:['20RL']});
 assert.equal(scope.groups,2);assert.deepEqual(scope.codes.program,['0032','5112']);
 assert.equal(matchesDocumentBudgetScope(ne,scope),true);
 assert.equal(matchesDocumentBudgetScope(other,scope),false);
 assert.equal(matchesDocumentBudgetScope(prior,scope),false);
 assert.equal(matchesDocumentBudgetScope({...ne,nature:nature('20RL','0032','3')},scope),false);
 assert.equal(matchesDocumentBudgetScope({...ns,nature:{}},scope),false);
 assert.equal(prepareDocumentBudgetScope(detail(2026),annual.years[2],{action:[]}),null);
 assert.equal(prepareDocumentBudgetScope(detail(2026),{...annual.years[2],items:4}),null);
});
test('navegação exclui classificação incompleta sem inventar códigos nem converter vazio em todos',()=>{
 const incomplete={...detail(2026),rows:[...groups,row(null,'5112','3')]};
 const baseline={...annual.years[2],items:4,cents:money(400)};
 const scope=prepareDocumentBudgetScope(incomplete,baseline);
 assert.equal(scope.groups,3);assert.equal(scope.excludedIncomplete,1);
 assert.equal(matchesDocumentBudgetScope({...ne,nature:{...ne.nature,action:null}},scope),false);
 assert.equal(prepareDocumentBudgetScope(incomplete,baseline,{action:[null]}),null);
});

test('diagnostico opcional separa codigo ausente, tupla ausente e evidencia contextual',()=>{
 const a={...ne,nature:nature('00PI')},b={...ne2,nature:nature('20RG','0032','3')};
 const late={...a,date:'2027-04-01'};
 const direct={...ns,nature:nature('00PI')};
 const i=graph([late,b,direct,other],[edge(direct,other)]);
 const dictionary={source:'SIOP',uo:'26422',year:2026,rows:[{kind:'action',code:'00PI',label:'PRIVATE_MARKER'}]};
 const r=auditBudgetCrosswalk({index:i,annual,details,dictionaries:[dictionary],diagnoseUnmatched:true});
 const buckets=r.unmatchedDiagnostics.buckets;
 assert.equal(buckets.length,3);
 const missing=buckets.find(b=>b.phase===1&&b.status==='code_not_in_catalog').rows[0];
 assert.equal(missing.listingYearDiffers,1);
 assert.deepEqual(missing.dictionaryEvidence,{action:'observed'});
 const combination=buckets.find(b=>b.status==='combination_not_in_catalog').rows[0];
 assert.deepEqual(combination.missingDimensions,[]);
 const linked=buckets.find(b=>b.phase===2).rows[0];
 assert.equal(linked.originMatched,1);assert.equal(linked.originConflictingCodes,1);
 assert.equal(r.monetaryComparisonAuthorized,false);
 for(const forbidden of [a.id,ns.id,'PRIVATE_MARKER','cents','Descrição'])assert.ok(!JSON.stringify(r).includes(forbidden));
 assert.equal(auditBudgetCrosswalk({index:i,annual,details}).unmatchedDiagnostics,undefined);
});
test('diagnostico limita linhas sem perder contagens e nao presume catalogo de outro ano',()=>{
 const docs=Array.from({length:25},(_,n)=>doc(2026,'NE',n+10,1,{nature:nature('Z'+String(n).padStart(3,'0'))}));
 const i=graph(docs);
 const r=auditBudgetCrosswalk({index:i,annual,details,diagnoseUnmatched:true});
 const b=r.unmatchedDiagnostics.buckets[0];
 assert.equal(b.documents,25);assert.equal(b.distinctTuples,25);
 assert.equal(b.rows.length,20);assert.equal(b.omittedTuples,5);assert.equal(b.omittedDocuments,5);
 assert.equal(b.rows[0].dictionaryEvidence.action,'unavailable');
 assert.deepEqual(b.rows[0].otherCatalogYears,[]);
});
test('tupla de outro exercicio e somente indicio e nao altera correspondencia',()=>{
 const rows=[...groups,row('00PI','5112','3')];
 const annual2={...annual,years:annual.years.map(y=>y.year===2025?{...y,items:4,cents:money(400)}:y)};
 const details2={...details,years:details.years.map(y=>y.year===2025?{...y,rows}:y)};
 const i=graph([{...ne,nature:nature('00PI')}]);
 const r=auditBudgetCrosswalk({index:i,annual:annual2,details:details2,diagnoseUnmatched:true});
 assert.deepEqual(r.unmatchedDiagnostics.buckets[0].rows[0].otherCatalogYears,[2025]);
 assert.equal(r.years.find(y=>y.year===2026).phases[1].direct.code_not_in_catalog,1);
});

test('candidatos prioritarios usam a classificacao e ano da NE, nunca a tupla direta divergente',()=>{
 const origin={...prior,nature:nature('00PI')};
 const payment={...ob,nature:nature('20RG','0032','3')};
 const i=graph([origin,payment],[edge(payment,origin)]);
 const r=auditBudgetCrosswalk({index:i,annual,details,diagnoseUnmatched:true});
 const rows=r.unmatchedDiagnostics.originCandidates.rows;
 assert.equal(rows.length,1);assert.equal(rows[0].year,2025);
 assert.deepEqual(rows[0].codes,{action:'00PI',program:'5112',group:'3'});
 assert.equal(rows[0].documents,2);assert.deepEqual(rows[0].phases,{1:1,3:1});
 const pending={...payment,paymentLinksChecked:false};
 const p=auditBudgetCrosswalk({index:graph([origin,pending],[edge(pending,origin)]),annual,details,diagnoseUnmatched:true});
 assert.equal(p.unmatchedDiagnostics.originCandidates.rows[0].documents,1);
});

const detailedRows=[
 {...row('20RL','5112','3'),economicCategory:'3',applicationMode:'90',element:'00'},
 {...row('20RL','5112','3'),economicCategory:'3',applicationMode:'90',element:'30'},
 {...row('20RL','5112','3'),economicCategory:'3',applicationMode:'91',element:'39'},
 {...row('20RG','5112','3'),economicCategory:'3',applicationMode:'90',element:'39'}
];
const detailedAnnual={...annual,years:annual.years.map(y=>y.year===2026?{...y,items:4,cents:money(400)}:y)};
const detailedCatalog={...details,years:details.years.map(y=>y.year===2026?{...y,granularity:'nd6',rows:detailedRows}:y)};
const detailedYear=detailedCatalog.years.find(y=>y.year===2026),annualYear=detailedAnnual.years.find(y=>y.year===2026);
const fineCrosswalk=makeBudgetCrosswalk(detailedAnnual,detailedCatalog);
const ndDoc=(d,element='30',mode='90')=>({...d,nature:{...d.nature,economicCategory:'3 - Corrente',applicationMode:mode+' - Aplicação',element:element+' - Elemento'}});
test('ND4 e ND6 verificam a mesma tupla, sem produto cartesiano nem elemento 00 como execucao detalhada',()=>{
 const d=ndDoc(ne);
 assert.equal(classifyNatureDocument(d,2026,fineCrosswalk,'nd4').status,'matched');
 assert.equal(classifyNatureDocument(d,2026,fineCrosswalk,'nd6').status,'matched');
 const wrong=ndDoc(ne,'39');
 assert.equal(classifyNatureDocument(wrong,2026,fineCrosswalk,'nd6').status,'combination_not_in_catalog');
 assert.equal(classifyNatureDocument(ndDoc(ne,'99'),2026,fineCrosswalk,'nd6').status,'code_not_in_catalog');
 assert.equal(classifyNatureDocument(ndDoc(ne,'00'),2026,fineCrosswalk,'nd6').status,'element_unspecified');
 assert.equal(classifyNatureDocument(ndDoc(prior),2025,fineCrosswalk,'nd6').status,'catalog_unavailable');
 const partial={...d,nature:{...d.nature,element:null}};
 assert.equal(classifyNatureDocument(partial,2026,fineCrosswalk,'nd4').status,'matched');
 assert.equal(classifyNatureDocument(partial,2026,fineCrosswalk,'nd6').status,'partial');
 const multiple={...d,nature:{...d.nature,applicationMode:'-4 - Múltiplo'}};
 assert.equal(classifyNatureDocument(multiple,2026,fineCrosswalk,'nd4').status,'multiple');
});
test('transferencia ND usa apenas classificacao direta, exercicio e tuplas selecionadas',()=>{
 const d=ndDoc(ne);
 const scope=prepareDocumentBudgetScope(detailedYear,annualYear,{nd4:['3390'],nd6:['339030','339039','339000']});
 assert.equal(scope.natureDimension,'nd6');assert.equal(scope.groups,2);assert.equal(scope.excludedElement00,1);
 assert.deepEqual(scope.codes.nd6,['339030','339039']);
 assert.equal(matchesDocumentBudgetScope(d,scope),true);
 assert.equal(matchesDocumentBudgetScope(ndDoc(ne,'39'),scope),false);
 assert.equal(matchesDocumentBudgetScope(ndDoc({...ne,nature:nature('20RG')},'39'),scope),true);
 assert.equal(matchesDocumentBudgetScope(ndDoc(ne,'00'),scope),false);
 assert.equal(matchesDocumentBudgetScope({...d,date:'2027-01-01'},scope),false);
 assert.equal(matchesDocumentBudgetScope({...ns,nature:{}},scope),false);
 assert.equal(matchesDocumentBudgetScope(ndDoc(ns),scope),true);
 assert.equal(prepareDocumentBudgetScope(detailedYear,annualYear,{nd6:['339000']}),null);
 assert.equal(prepareDocumentBudgetScope(detail(2025),annual.years[1],{nd4:['3390']}),null);
 const prefix=prepareDocumentBudgetScope(detailedYear,annualYear,{nd4:['3390'],action:['20RL']});
 assert.equal(prefix.groups,1);assert.equal(prefix.natureDimension,'nd4');
 assert.equal(matchesDocumentBudgetScope({...d,nature:{...d.nature,element:null}},prefix),true);
 assert.equal(matchesDocumentBudgetScope(ndDoc(ne,'39','91'),prefix),false);
});
test('auditoria ND por fase conta uma vez cada documento e nao atribui natureza da NE a NL ou NP',()=>{
 const d=ndDoc(ne),payment={...ob,nature:{}};
 const result=auditBudgetCrosswalk({index:graph([d,payment],[edge(payment,d)]),annual:detailedAnnual,details:detailedCatalog});
 const phase=result.years.find(y=>y.year===2026).phases;
 assert.equal(phase[1].natureDirect.nd6.matched,1);
 assert.equal(phase[3].natureDirect.nd6.missing,1);
 assert.equal(phase[3].origin.matched,1);
 assert.equal(result.natureCatalogYears[0].nd6.excludedElement00,1);
 assert.equal(result.monetaryComparisonAuthorized,false);
 for(const p of Object.values(phase))for(const counts of Object.values(p.natureDirect))
  assert.equal(Object.values(counts).reduce((a,b)=>a+b,0),p.documents);
 assert.ok(!JSON.stringify(result).includes(d.id));
});

test('diagnostico ND6 distingue outra referencia anual e origem confirmada sem imputar classificacao',()=>{
 const referenceRows=[...detailedRows,{...row('20RL','5112','3'),economicCategory:'3',applicationMode:'90',element:'39'}];
 const a={...detailedAnnual,years:detailedAnnual.years.map(y=>y.year===2025?{...y,items:5,cents:money(500)}:y)};
 const details={...detailedCatalog,years:detailedCatalog.years.map(y=>y.year===2025?{...y,granularity:'nd6',rows:referenceRows}:y)};
 const old=ndDoc(prior,'39');
 const confirmed=ndDoc(ob,'39'),pending=ndDoc(doc(2026,'OB',2,3),'39');
 const incomplete=ndDoc(doc(2026,'OB',3,3,{paymentLinksChecked:true}),'39');
 const otherNd=ndDoc(ne,'30');
 const matched=ndDoc(doc(2026,'OB',4,3),'30');
 const zero=ndDoc(doc(2026,'OB',5,3),'00');
 const r=auditBudgetCrosswalk({index:graph([old,otherNd,confirmed,pending,incomplete,matched,zero],[edge(confirmed,old),edge(incomplete,otherNd)]),annual:a,details,diagnoseUnmatched:true});
 const diagnosis=r.nd6MismatchDiagnostics;
 assert.equal(diagnosis.documents,3);assert.equal(diagnosis.buckets.length,1);
 const bucket=diagnosis.buckets[0],finding=bucket.rows[0];
 assert.equal(bucket.year,2026);assert.equal(bucket.phase,3);assert.equal(bucket.status,'combination_not_in_catalog');
 assert.equal(bucket.distinctTuples,1);assert.equal(bucket.omittedDocuments,0);
 assert.deepEqual(finding.codes,{action:'20RL',program:'5112',group:'3',nd4:'3390',nd6:'339039'});
 assert.deepEqual(finding.otherCatalogYears,[2025]);
 assert.deepEqual(finding.originNd6,{same_nd6:1,origin_not_confirmed:1,different_nd6:1});
 assert.equal(finding.originTemporal.prior_exercise,1);
 assert.equal(r.years.find(y=>y.year===2026).phases[3].natureDirect.nd6.combination_not_in_catalog,3);
 assert.equal(diagnosis.monetaryComparisonAuthorized,false);
 assert.ok(!JSON.stringify(diagnosis).includes(confirmed.id));
 assert.ok(!JSON.stringify(diagnosis).includes('cents'));
 assert.equal(auditBudgetCrosswalk({index:graph([confirmed]),annual:a,details}).nd6MismatchDiagnostics,undefined);
});
test('diagnostico ND6 limita tuplas e preserva contagem total',()=>{
 const documents=Array.from({length:25},(_,i)=>ndDoc(doc(2026,'OB',100+i,3),String(60+i)));
 const r=auditBudgetCrosswalk({index:graph(documents),annual:detailedAnnual,details:detailedCatalog,diagnoseUnmatched:true}).nd6MismatchDiagnostics;
 assert.equal(r.documents,25);assert.equal(r.buckets.length,1);
 const b=r.buckets[0];assert.equal(b.status,'code_not_in_catalog');
 assert.equal(b.distinctTuples,25);assert.equal(b.rows.length,20);assert.equal(b.omittedTuples,5);assert.equal(b.omittedDocuments,5);
});
