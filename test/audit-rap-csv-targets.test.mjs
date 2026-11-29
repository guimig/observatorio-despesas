import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateCsvPlan,auditCsvTargets,planConfirmedCsvRecovery,fetchMissingPaymentDetails,fetchMissingHistoryCatalogs} from '../src/audit-rap-csv-targets.mjs';
import {emptyMonth,applyDocumentEnrichment,validateMonth,applyTargetedDocument} from '../src/store.mjs';
const ne='158459264222025NE000001',ob='158459264222026OB000001';
const event={date:'2026-01-10',operation:'inscricao em rp',quantity:'1.00',unitPrice:'100.000',cents:10000,count:2};
const components={paidCents:0,liquidatedCents:null,rpInscribedCents:0,rpCancelledCents:null,rpPaidCents:10000};
const fixture=()=>({version:1,histories:[{id:ne,seq:1,events:[{...event}]}],impacts:[{id:ob,ne,phase:3,components:{...components}}]});
test('confronto preserva multiplicidade, normaliza somente decimais e distingue campo ausente',async()=>{
 const fresh={...event,operation:'INSCRIÇÃO EM RP',quantity:'1',unitPrice:'100'};
 const result=await auditCsvTargets(fixture(),{
  historyResolver:async()=>({ok:true,movements:[fresh,fresh]}),
  paymentResolver:async()=>({ok:true,links:[{from:ob,to:ne,cents:10000,impactComponents:{...components,rpCancelledCents:0,repeatedRows:0}}]})
 });
 assert.equal(result.history.sameMultiset,1);assert.equal(result.history.origin2025Confirmed,1);
 assert.equal(result.impacts.allComparableFieldsEqual,1);assert.equal(result.impacts.fields.rpPaidCents.equal,1);
 assert.equal(result.impacts.fields.rpCancelledCents.equal,0);assert.ok(!JSON.stringify(result).includes(ne));
});
test('multiplicidade e divergência não são transformadas em saldo; resposta vazia não é zero',async()=>{
 const r=await auditCsvTargets(fixture(),{historyResolver:async()=>({ok:true,movements:[event]}),
  paymentResolver:async()=>({ok:true,links:[]})});
 assert.equal(r.history.differentMultiplicity,1);assert.equal(r.history.csvOnlyOccurrences,1);
 assert.equal(r.impacts.missingPairs,1);assert.equal(r.impacts.fields.rpPaidCents.equal,0);
});
test('rejeita chaves, limite, identidade fora do recorte e pares duplicados antes de consultar',()=>{
 for(const mutate of [p=>p.histories[0].id='158459264222023NE000001',
  p=>p.impacts.push({...p.impacts[0]}),p=>p.histories[0].events[0].count=101,
  p=>p.impacts[0].components.rpPaidCents='10000',p=>p.histories[0].events[0].description='x']){
  const p=fixture();mutate(p);assert.throws(()=>validateCsvPlan(p));
 }
});
test('orçamento interrompe antes de consultar; campos divergentes ou ambíguos são explícitos',async()=>{
 const stopped=await auditCsvTargets(fixture(),{budget:{stopped:()=>true},
 historyResolver:async()=>{throw Error('não deve consultar');}});
 assert.equal(stopped.history.attempted,0);assert.equal(stopped.impacts.attemptedDocuments,0);
 const r=await auditCsvTargets(fixture(),{historyResolver:async()=>({ok:false}),
 paymentResolver:async()=>({ok:true,links:[{from:ob,to:ne,impactComponents:{...components,rpPaidCents:9999}}]})});
 assert.equal(r.history.unavailable,1);assert.equal(r.impacts.fields.rpPaidCents.different,1);
 assert.equal(r.impacts.allComparableFieldsEqual,0);
});

const actualComponents={...components,liquidatedCents:0,rpCancelledCents:0,rowCount:1,repeatedRows:0};
const actualMovement={date:'2026-01-10',operation:'INSCRICAO EM RP',type:'other',quantity:'1',unitPrice:'100',cents:10000};
const original={from:ob,to:ne,cents:10000};
const secondNe='158459264222024NE000002';
const second={from:ob,to:secondNe,cents:20000};
const dateNow=new Date('2026-11-27T20:00:00Z');
function recoveryFixture(){
 const m={...emptyMonth('2026-01'),documents:[{id:ob,date:'2026-01-10',phase:3,cents:30000,paymentLinksChecked:true}],relations:[original,second],coverage:[{date:'2026-01-10',phase:3,complete:true,count:1,invalid:0}]};
 const n={...emptyMonth('2025-12'),documents:[{id:ne,date:'2025-12-12',phase:1,cents:10000,itemsDetailVersion:2}],
  itemsByDocument:{[ne]:[{seq:1,cents:10000}]},coverage:[{date:'2025-12-12',phase:1,complete:true,count:1,invalid:0}]};
 const link={...original,impactComponents:actualComponents};
 return {months:[m,n],confirmed:{histories:[{id:ne,seq:1,movements:[actualMovement,actualMovement]}],
  impacts:[{id:ob,ne,phase:3,link,apiLinks:[link,second]}]}};
}
test('incorpora apenas lacunas confirmadas, preserva valores, pares e multiplicidade; segunda rodada idempotente',()=>{
 const {months,confirmed}=recoveryFixture(),snapshot=JSON.stringify(months);
 const p=planConfirmedCsvRecovery(months,confirmed,dateNow);
 assert.equal(p.summary.historiesAdded,1);assert.equal(p.summary.impactsAdded,1);assert.equal(p.tasks.length,2);
 const updated=new Map(months.map(m=>[m.month,m]));
 for(const t of p.tasks)updated.set(t.month,applyDocumentEnrichment(updated.get(t.month),t.id,t.result,dateNow).data);
 const m=updated.get('2026-01'),n=updated.get('2025-12');
 assert.deepEqual(m.documents,months[0].documents);
 assert.deepEqual(m.relations.find(l=>l.to===secondNe),second);
 assert.equal(m.relations.find(l=>l.to===ne).cents,10000);
 assert.equal(m.relations.find(l=>l.to===ne).impactComponents.rpPaidCents,10000);
 assert.equal(n.itemsByDocument[ne][0].movements.length,2);
 validateMonth(m);validateMonth(n);
 assert.equal(planConfirmedCsvRecovery([...updated.values()],confirmed,dateNow).tasks.length,0);
 assert.equal(JSON.stringify(months),snapshot);
});
test('não grava se API altera ou omite qualquer vínculo legado, inclusive fora da amostra',()=>{
 for(const mutate of [r=>r.apiLinks.pop(),r=>r.apiLinks[1]={...second,cents:20001},
  r=>r.apiLinks.push({...second}),r=>r.apiLinks[0]={...r.link,cents:10001}]){
  const {months,confirmed}=recoveryFixture();mutate(confirmed.impacts[0]);
  const p=planConfirmedCsvRecovery(months,confirmed,dateNow);
  assert.equal(p.summary.impactsAdded,0);assert.equal(p.summary.skipped.legacy_links_differ,1);
 }
});
test('não retifica componente existente nem histórico consultado; identidade ambígua bloqueia recuperação',()=>{
 const {months,confirmed}=recoveryFixture();
 months[0].relations=[{...original,impactComponents:actualComponents},second];
 months[1].itemsByDocument[ne][0]={seq:1,cents:10000,historyChecked:true,movements:[]};
 const p=planConfirmedCsvRecovery(months,confirmed,dateNow);
 assert.equal(p.tasks.length,0);assert.equal(p.summary.skipped.history_already_checked,1);
 assert.equal(p.summary.skipped.impact_already_present,1);
 const duplicate={...emptyMonth('2025-11'),documents:[{id:ne,date:'2025-11-12',phase:1,cents:10000}],coverage:[{date:'2025-11-12',phase:1,complete:true,count:1,invalid:0}]};
 assert.equal(planConfirmedCsvRecovery([...months,duplicate],confirmed,dateNow).summary.historiesAdded,0);
});
test('só encaminha impacto com quatro campos CSV pertinentes e cinco campos API verificáveis',async()=>{
 const p=fixture(),confirmed={histories:[],impacts:[]};
 const resolvers={historyResolver:async()=>({ok:true,movements:[actualMovement,actualMovement]}),
 paymentResolver:async()=>({ok:true,links:[{...original,impactComponents:actualComponents}]}),confirmed};
 await auditCsvTargets(p,resolvers);
 assert.equal(confirmed.histories.length,1);assert.equal(confirmed.impacts.length,0);
 p.impacts[0].components.rpCancelledCents=0;
 await auditCsvTargets(p,resolvers);
 assert.equal(confirmed.impacts.length,1);
 p.impacts[0].components.rpPaidCents=9999;
 await auditCsvTargets(p,resolvers);
 assert.equal(confirmed.impacts.length,1);
});


function missingPairFixture(){
 const {months,confirmed}=recoveryFixture();
 const fresh={...second,impactComponents:{...actualComponents,rpPaidCents:20000}};
 const first={...original,impactComponents:actualComponents};
 months[0].relations=[original];
 const apiLinks=[first,fresh];
 confirmed.histories=[];
 confirmed.impacts=[{id:ob,ne:secondNe,phase:3,link:fresh,apiLinks}];
 return {months,confirmed};
}
test('recupera par de pagamento ausente somente com conjunto integral e valores legados preservados',()=>{
 const {months,confirmed}=missingPairFixture(),before=JSON.stringify(months);
 const plan=planConfirmedCsvRecovery(months,confirmed,dateNow);
 assert.equal(plan.summary.paymentPairsAdded,1);
 assert.equal(plan.summary.paymentDocumentsAdded,0);
 assert.equal(plan.tasks.length,1);
 const saved=applyDocumentEnrichment(months[0],ob,plan.tasks[0].result,dateNow).data;
 assert.deepEqual(saved.documents,months[0].documents);
 assert.deepEqual(saved.coverage,months[0].coverage);
 assert.deepEqual(saved.relations.find(l=>l.to===ne),original);
 assert.equal(saved.relations.find(l=>l.to===secondNe).impactComponents.rpPaidCents,20000);
 assert.equal(JSON.stringify(months),before);
 assert.equal(planConfirmedCsvRecovery([saved,months[1]],confirmed,dateNow).tasks.length,0);
});
test('par adicional não confrontado, valor legado alterado ou componentes legados divergentes bloqueiam o documento',()=>{
 for(const mutate of [
  ({confirmed})=>confirmed.impacts[0].apiLinks.push({from:ob,to:'158459264222024NE000003',cents:100}),
  ({confirmed})=>confirmed.impacts[0].apiLinks[0]={...original,cents:10001},
  ({months})=>months[0].relations[0]={...original,impactComponents:{...actualComponents,rpCancelledCents:1}},
 ]){
  const f=missingPairFixture();mutate(f);
  const p=planConfirmedCsvRecovery(f.months,f.confirmed,dateNow);
  assert.equal(p.tasks.length,0);
  assert.equal(p.summary.skipped.payment_gap_unconfirmed_complete_set,1);
 }
});
function missingDocumentFixture(){
 const m=emptyMonth('2026-01'),link={...original,impactComponents:actualComponents};
 const confirmed={histories:[],impacts:[{id:ob,ne,phase:3,link,apiLinks:[link]}]};
 const detail={id:ob,date:'2026-01-10',phase:3,cents:10000};
 return {months:[m],confirmed,details:new Map([[ob,detail]])};
}
test('novo pagamento exige detalhe verificado e competência publicada; gravação conjunta mantém dia parcial',()=>{
 const {months,confirmed,details}=missingDocumentFixture();
 const p=planConfirmedCsvRecovery(months,confirmed,dateNow,details);
 assert.equal(p.summary.paymentDocumentsAdded,1);
 assert.equal(p.summary.paymentPairsAdded,1);
 const task=p.tasks[0],added=applyTargetedDocument(months[0],task.newDocument,dateNow).data;
 const result=applyDocumentEnrichment(added,ob,task.result,dateNow).data;
 assert.equal(result.coverage[0].complete,false);
 assert.equal(result.coverage[0].reason,'consulta_individual');
 assert.equal(result.documents[0].paymentLinksChecked,true);
 validateMonth(result);
 assert.equal(planConfirmedCsvRecovery(months,confirmed,dateNow).tasks.length,0);
 assert.equal(planConfirmedCsvRecovery([emptyMonth('2026-02')],confirmed,dateNow,details).tasks.length,0);
 const conflict={...emptyMonth('2026-01'),coverage:[{date:'2026-01-10',phase:3,complete:true,count:0,invalid:0}]};
 assert.equal(planConfirmedCsvRecovery([conflict],confirmed,dateNow,details).summary.skipped.payment_gap_coverage_or_validation_conflict,1);
});
test('detalhe ausente ou inválido não é transformado em pagamento; consulta respeita orçamento',async()=>{
 const {months,confirmed}=missingDocumentFixture();
 const fail=await fetchMissingPaymentDetails(months,confirmed,{now:dateNow,fetchDetail:async()=>({documento:'outro'})});
 assert.equal(fail.report.attempted,1);assert.equal(fail.report.unavailable,1);
 assert.equal(fail.details.size,0);
 const stopped=await fetchMissingPaymentDetails(months,confirmed,{now:dateNow,budget:{stopped:()=>true},
  fetchDetail:async()=>{throw Error('não consultar');}});
 assert.equal(stopped.report.attempted,0);
});


test('recuperação integral admite complemento do mesmo exercício só junto de RAP positivo confrontado',()=>{
 const {months,confirmed}=missingPairFixture();
 const r=confirmed.impacts[0],same='158459264222026NE000006';
 const extra={from:ob,to:same,cents:500,impactComponents:{...actualComponents,paidCents:500,rpPaidCents:0}};
 r.apiLinks.push(extra);
 let p=planConfirmedCsvRecovery(months,confirmed,dateNow);
 assert.equal(p.tasks.length,0);
 assert.equal(p.summary.paymentGapReasons.new_pair_not_crosschecked,1);
 confirmed.impacts.push({id:ob,ne:same,phase:3,link:extra,apiLinks:r.apiLinks});
 p=planConfirmedCsvRecovery(months,confirmed,dateNow);
 assert.equal(p.summary.paymentPairsAdded,2);assert.equal(p.tasks.length,1);
 assert.equal(p.tasks[0].result.links.find(x=>x.to===same).impactComponents.rpPaidCents,0);
 const only=fixture();only.impacts=[{id:ob,ne:same,phase:3,components:{...components,paidCents:500,rpPaidCents:0}}];
 assert.throws(()=>validateCsvPlan(only));
 only.impacts.push(fixture().impacts[0]);assert.doesNotThrow(()=>validateCsvPlan(only));
});
test('diagnóstico diferencia conflito legado de complemento não confirmado e recorte',()=>{
 const cases=[
  [r=>r.apiLinks.shift(),'legacy_pair_missing'],
  [r=>r.apiLinks[0]={...original,cents:10001},'legacy_amount_changed'],
  [r=>r.apiLinks.push({from:ob,to:'158459264222023NE000001',cents:100}),'new_pair_outside_scope']
 ];
 for(const [change,reason] of cases){
  const {months,confirmed}=missingPairFixture();change(confirmed.impacts[0]);
  const p=planConfirmedCsvRecovery(months,confirmed,dateNow);
  assert.equal(p.tasks.length,0);assert.equal(p.summary.paymentGapReasons[reason],1);
 }
});


function catalogFixture(){
 const {months,confirmed}=recoveryFixture(),m=months[1];
 confirmed.impacts=[];
 delete m.documents[0].itemsDetailVersion;
 delete m.itemsByDocument;
 const items=[{seq:1,cents:10000},{seq:2,cents:2000,description:'Item complementar'}];
 return {months,confirmed,items,catalogs:new Map([[ne,items]])};
}
test('catálogo ausente recupera todos os itens API e histórico confirmado em um checkpoint',()=>{
 const {months,confirmed,catalogs}=catalogFixture(),before=JSON.stringify(months);
 const p=planConfirmedCsvRecovery(months,confirmed,dateNow,new Map(),catalogs);
 assert.equal(p.tasks.length,1);assert.equal(p.summary.catalogsAdded,1);
 assert.equal(p.summary.historiesAdded,1);assert.equal(p.summary.historiesWithCatalogAdded,1);
 const task=p.tasks[0],saved=applyDocumentEnrichment(months[1],task.id,task.result,dateNow).data;
 assert.equal(saved.documents[0].itemsDetailVersion,2);
 assert.equal(saved.documents[0].cents,10000);
 assert.deepEqual(saved.coverage,months[1].coverage);
 assert.equal(saved.itemsByDocument[ne].length,2);
 assert.equal(saved.itemsByDocument[ne][0].movements.length,2);
 assert.equal(saved.itemsByDocument[ne][1].historyChecked,undefined);
 validateMonth(saved);assert.equal(JSON.stringify(months),before);
 assert.equal(planConfirmedCsvRecovery([months[0],saved],confirmed,dateNow,new Map(),catalogs).tasks.length,0);
});
test('complementa catálogo v2 sem alterar sequenciais e históricos existentes',()=>{
 const {months,confirmed,items,catalogs}=catalogFixture(),m=months[1];
 m.documents[0].itemsDetailVersion=2;
 const old={seq:2,cents:2000,description:'Item complementar',historyChecked:true,movements:[],historyCheckedAt:'2026-11-26'};
 m.itemsByDocument={[ne]:[old]};
 const p=planConfirmedCsvRecovery(months,confirmed,dateNow,new Map(),catalogs);
 assert.equal(p.summary.catalogsAdded,1);
 const saved=applyDocumentEnrichment(m,ne,p.tasks[0].result,dateNow).data;
 assert.deepEqual(saved.itemsByDocument[ne][1],old);
 for(const bad of [[items[0]],[items[0],{...items[1],cents:2001}],
   [items[0],items[0],items[1]],[items[1]]]){
  const q=planConfirmedCsvRecovery(months,confirmed,dateNow,new Map(),new Map([[ne,bad]]));
  assert.equal(q.tasks.length,0);assert.equal(q.summary.skipped.catalog_or_history_conflict,1);
 }
});
test('consulta dirigida agrupa por NE, rejeita origem ambígua e sequencial não retornado',async()=>{
 const {months,confirmed,items}=catalogFixture();
 let calls=0;
 const itemResolver=async(id,opts)=>{calls++;assert.equal(id,ne);assert.equal(opts.limit,4);return {ok:true,items};};
 const r=await fetchMissingHistoryCatalogs(months,confirmed,{itemResolver});
 assert.equal(r.report.verified,1);assert.equal(calls,1);
 const missing=await fetchMissingHistoryCatalogs(months,confirmed,{itemResolver:async()=>({ok:true,items:[items[1]]})});
 assert.equal(missing.report.missingSequence,1);assert.equal(missing.catalogs.size,0);
 const absent=await fetchMissingHistoryCatalogs([months[0]],confirmed,{itemResolver});
 assert.equal(absent.report.originMissing,1);assert.equal(calls,1);
 const duplicate=await fetchMissingHistoryCatalogs([...months,months[1]],confirmed,{itemResolver});
 assert.equal(duplicate.report.originAmbiguous,1);assert.equal(calls,1);
 const stopped=await fetchMissingHistoryCatalogs(months,confirmed,{itemResolver,budget:{stopped:()=>true}});
 assert.equal(stopped.report.attempted,0);assert.equal(calls,1);
 assert.ok(!JSON.stringify(r.report).includes(ne));
});
test('não cria catálogo quando sequencial confirmado já está presente no catálogo v2',async()=>{
 const {months,confirmed}=recoveryFixture();
 const r=await fetchMissingHistoryCatalogs(months,confirmed,{itemResolver:async()=>{throw Error('não consultar');}});
 assert.equal(r.report.attempted,0);
});


test('lote ampliado é opt-in, limitado a 18 documentos e 48 pares, exige semente RAP nas vagas adicionais',()=>{
 const rows=Array.from({length:18},(_,i)=>({id:'158459264222026OB'+String(i+1).padStart(6,'0'),
  ne,phase:3,components:{...components,rpCancelledCents:0}}));
 const plan={version:1,histories:[],impacts:rows};
 // 18 pares excedem primeiro o teto de 16 do modo normal.
 assert.throws(()=>validateCsvPlan(plan),/Plano CSV inválido/);
 // Exercitar isoladamente o teto de documentos, sem exceder os pares.
 assert.throws(()=>validateCsvPlan({...plan,impacts:rows.slice(0,7)}),/Limite de documentos/);
 assert.doesNotThrow(()=>validateCsvPlan({...plan,impacts:rows.slice(0,6)}));
 const normalPairs=Array.from({length:17},(_,i)=>({...rows[0],ne:'158459264222025NE'+String(i+1).padStart(6,'0')}));
 assert.throws(()=>validateCsvPlan({...plan,impacts:normalPairs}),/Plano CSV inválido/);
 assert.doesNotThrow(()=>validateCsvPlan({...plan,impacts:normalPairs.slice(0,16)}));
 assert.doesNotThrow(()=>validateCsvPlan(plan,{expandExistingPayments:true}));
 assert.throws(()=>validateCsvPlan({...plan,impacts:[...rows,{...rows[0],id:'158459264222026OB000019'}]},{expandExistingPayments:true}),/Limite de documentos/);
 const altered=structuredClone(plan);altered.impacts[6].components.rpPaidCents=0;
 assert.throws(()=>validateCsvPlan(altered,{expandExistingPayments:true}),/Lote ampliado/);
 const oversized={version:1,histories:[],impacts:Array.from({length:49},(_,i)=>({...rows[0],ne:'158459264222025NE'+String(i+1).padStart(6,'0')}))};
 assert.throws(()=>validateCsvPlan(oversized,{expandExistingPayments:true}),/Plano CSV inválido/);
});
test('lote ampliado mantém orçamento compartilhado e não consulta documentos após interrupção',async()=>{
 const plan={version:1,histories:[],impacts:Array.from({length:18},(_,i)=>({
  id:'158459264222026OB'+String(i+1).padStart(6,'0'),ne,phase:3,components:{...components,rpCancelledCents:0}}))};
 let calls=0;
 const r=await auditCsvTargets(plan,{expandExistingPayments:true,budget:{stopped:()=>calls>=7},
  paymentResolver:async()=>{calls++;return {ok:false}}});
 assert.equal(calls,7);assert.equal(r.impacts.plannedDocuments,18);
 assert.equal(r.impacts.attemptedDocuments,7);assert.equal(r.impacts.completedDocuments,0);
});


test('históricos ampliados somente sem impactos, preservando limites e interrupção',async()=>{
 const histories=Array.from({length:12},(_,i)=>({id:ne,seq:i+1,events:[{...event}]}));
 const plan={version:1,histories,impacts:[]};
 assert.throws(()=>validateCsvPlan(plan),/Plano CSV inválido/);
 assert.doesNotThrow(()=>validateCsvPlan(plan,{expandHistories:true}));
 assert.throws(()=>validateCsvPlan({...plan,histories:[...histories,{...histories[0],seq:13}]},{expandHistories:true}),/Plano CSV inválido/);
 assert.throws(()=>validateCsvPlan({...plan,impacts:fixture().impacts},{expandHistories:true}),/Plano CSV inválido/);
 let calls=0;
 const r=await auditCsvTargets(plan,{expandHistories:true,budget:{stopped:()=>calls>=7},
  historyResolver:async()=>{calls++;return {ok:true,movements:[actualMovement,actualMovement]}}});
 assert.equal(r.history.planned,12);assert.equal(r.history.completed,7);
 assert.equal(r.history.sameMultiset,7);assert.equal(calls,7);
});
test('catálogos ampliados ficam limitados a oito e retornam ao teto normal em lote misto',async()=>{
 const ids=Array.from({length:10},(_,i)=>'158459264222025NE'+String(i+20).padStart(6,'0'));
 const months=[{documents:ids.map(id=>({id,phase:1})),itemsByDocument:{}}];
 const confirmed={histories:ids.map(id=>({id,seq:1,movements:[actualMovement]})),impacts:[]};
 const itemResolver=async()=>({ok:true,items:[{seq:1}]});
 const normal=await fetchMissingHistoryCatalogs(months,confirmed,{itemResolver});
 assert.equal(normal.report.attempted,4);
 const expanded=await fetchMissingHistoryCatalogs(months,confirmed,{itemResolver,expandHistories:true});
 assert.equal(expanded.report.attempted,8);assert.equal(expanded.report.verified,8);
 const mixed=await fetchMissingHistoryCatalogs(months,{...confirmed,impacts:fixture().impacts},{itemResolver,expandHistories:true});
 assert.equal(mixed.report.attempted,4);
 const stopped=await fetchMissingHistoryCatalogs(months,confirmed,{itemResolver,expandHistories:true,budget:{stopped:()=>true}});
 assert.equal(stopped.report.attempted,0);
});
