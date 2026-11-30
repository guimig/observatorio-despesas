import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeMovement} from '../src/item-movements.mjs';
import {planTargetedRap,auditTargetHistory,auditTargetImpact,summarizeTargetAudits} from '../src/audit-rap-targeted.mjs';
const ne='158459264222024NE000001',ne2='158459264222024NE000002',
 ob='158459264222025OB000001',ns='158459264222025NS000001';
const raw={data:'11/01/2025',operacao:'INSCRICAO EM RP',quantidade:'1',valorUnitario:'100,00',valorTotal:'100,00'};
const event=normalizeMovement(raw);
const sample={id:ne,seq:1,cohort:'duplicate',stored:[event,event]};
test('sondagem RAP seleciona repetidos e controle, impactos de exercício posterior e proprietários únicos',()=>{
 const m={documents:[{id:ne,phase:1},{id:ne2,phase:1},{id:ob,phase:3},{id:ns,phase:2}],
 itemsByDocument:{[ne]:[{seq:1,historyChecked:true,movements:[event,event]}],
 [ne2]:[{seq:1,historyChecked:true,movements:[event]}]},
 relations:[{from:ob,to:ne,cents:1000},{from:ns,to:ne2,cents:0}]};
 const p=planTargetedRap([m],{historyLimit:2,impactLimit:2});
 assert.equal(p.counts.selectedDuplicateHistories,1);assert.equal(p.histories.length,2);
 assert.equal(p.impacts.length,2);assert.equal(p.impacts[0].phase,2);
 assert.equal(p.impacts[1].cohort,'linked_duplicate');
 assert.equal(planTargetedRap([m,m]).histories.length,0);
});
test('sondagem RAP distingue linhas brutas idênticas de linhas com identidade adicional',async()=>{
 const a=await auditTargetHistory(sample,{token:'fake',request:async u=>
  new URL(u).searchParams.get('pagina')==='1'?[raw,{...raw}]:[]});
 assert.equal(a.historyComparison,'same_multiset');assert.equal(a.rawIdenticalGroups,1);
 const b=await auditTargetHistory(sample,{token:'fake',request:async u=>
  new URL(u).searchParams.get('pagina')==='1'?[{...raw,idMovimentacao:1},{...raw,idMovimentacao:2}]:[]});
 assert.equal(b.rawDifferentGroups,1);assert.equal(b.extraIdentityFieldGroups,1);
 assert.equal(JSON.stringify(b).includes(ne),false);
});
test('sondagem RAP distingue multiplicidade alterada e paginação repetida sem concluir histórico',async()=>{
 const a=await auditTargetHistory(sample,{token:'fake',request:async u=>
  new URL(u).searchParams.get('pagina')==='1'?[raw]:[]});
 assert.equal(a.historyComparison,'changed_multiplicity');assert.equal(a.freshInscription.repeated,0);
 const b=await auditTargetHistory(sample,{token:'fake',request:async()=>[raw]});
 assert.deepEqual(b,{cohort:'duplicate',status:'unavailable',reason:'pagina_repetida'});
});
test('sondagem RAP compara pares interanuais e preserva diferença de zero e campo ausente',async()=>{
 const a=await auditTargetImpact({id:ob,phase:3,cohort:'linked_duplicate',links:[{to:ne,cents:10000}]},
  {token:'fake',request:async(_,p)=>p===1?[{empenho:ne,valorPago:'0,00',valorRestoPago:'100,00',valorRestoCancelado:'0,00'}]:[]});
 assert.equal(a.legacyMatches,1);assert.equal(a.fields.rpPaidCents.positive,1);
 assert.equal(a.fields.rpCancelledCents.zero,1);assert.equal(a.fields.rpInscribedCents.unavailable,1);
 assert.equal(JSON.stringify(a).includes(ne),false);
 const report=summarizeTargetAudits([], [a]);
 assert.equal(report.impacts.fields.rpPaidCents.positive,1);
 assert.equal(report.impacts.byPhase[3].fields.rpInscribedCents.unavailable,1);
});
test('sondagem RAP não converte falha de fonte em campos zerados',async()=>{
 const a=await auditTargetImpact({id:ns,phase:2,cohort:'linked_inscription',links:[{to:ne,cents:0}]},
  {token:'fake',request:async()=>{throw Error('CGU HTTP 429');}});
 assert.equal(a.status,'unavailable');assert.equal(a.fields,undefined);
 const r=summarizeTargetAudits([], [a]);assert.equal(r.impacts.unavailable,1);assert.equal(r.impacts.completed,0);
});

test('rodízio de inscrições repetidas abrange itens fora da primeira amostra e reserva origem 2025',()=>{
 const ids=Array.from({length:18},(_,i)=>'158459264222024NE'+String(i+1).padStart(6,'0'));
 const old='158459264222025NE000010';
 const m={documents:[...ids.map(id=>({id,phase:1})),{id:old,phase:1}],relations:[],
 itemsByDocument:Object.fromEntries([...ids.map(id=>[id,[{seq:1,historyChecked:true,movements:[event,event]}]]),
 [old,[{seq:1,historyChecked:true,movements:[]}]]])};
 const first=planTargetedRap([m],{historyLimit:10,window:0});
 const second=planTargetedRap([m],{historyLimit:10,window:1});
 assert.equal(first.counts.selectedSearch2025,1);
 assert.equal(second.counts.selectedSearch2025,1);
 assert.equal(first.histories.length,10);
 assert.equal(new Set([...first.histories,...second.histories].filter(x=>x.cohort==='duplicate').map(x=>x.id)).size,18);
});


test('descoberta reserva vagas para 2025, inclusive histórico não consultado de catálogo v2',()=>{
 const notes=Array.from({length:8},(_,i)=>'158459264222025NE'+String(i+1).padStart(6,'0'));
 const pay=Array.from({length:8},(_,i)=>'158459264222026OB'+String(i+1).padStart(6,'0'));
 const hint=normalizeMovement({...raw,operacao:'CANCELAMENTO DE RP'});
 const m={documents:[...notes.map(id=>({id,phase:1,itemsDetailVersion:2})),...pay.map(id=>({id,phase:3})),
  {id:ne,phase:1},{id:ne2,phase:1}],
  itemsByDocument:{...Object.fromEntries(notes.map((id,i)=>[id,[i%2?{seq:1,historyChecked:true,movements:[]}:{seq:1}]])),
   [ne]:[{seq:1,historyChecked:true,movements:[event,event]}],
   [ne2]:[{seq:1,historyChecked:true,movements:[event,hint]}]},
  relations:notes.map((id,i)=>({from:pay[i],to:id,cents:10000,impactComponents:{rpPaidCents:10000,repeatedRows:0}}))};
 const p=planTargetedRap([m],{historyLimit:10,impactLimit:6,discovery:true,window:0});
 assert.equal(p.counts.selectedSearch2025,6);
 assert.equal(p.counts.selectedSearch2025Notes,6);
 assert.ok(p.counts.selectedSearch2025Unchecked>0);
 assert.equal(p.counts.selectedAdjustmentHistories,1);
 assert.ok(p.counts.selectedDuplicateHistories>0);
 assert.equal(p.counts.selectedOrigin2025ImpactDocuments,6);
 assert.ok(p.histories.length<=10&&p.impacts.length<=6);
 assert.equal(new Set(p.histories.map(x=>x.id+'/'+x.seq)).size,p.histories.length);
 assert.ok(!JSON.stringify(p.counts).includes(notes[0]));
});
test('sondagem distingue rótulos de cancelamento, anulação e estorno sem presumir baixa',async()=>{
 const e=await auditTargetHistory({id:ne,seq:1,cohort:'search_2025_unchecked',stored:[],storedChecked:false},{
  token:'fake',request:async u=>new URL(u).searchParams.get('pagina')==='1'?
   ['CANCELAMENTO DE RP','ANULACAO','ESTORNO DE CANCELAMENTO DE RP','CANCELAMENTO','ESTORNO'].map(operacao=>({...raw,operacao})):[]});
 assert.equal(e.historyComparison,'not_checked');assert.equal(e.storedMovements,null);
 assert.equal(e.operationEvidence.qualified_cancellation.observations,1);
 assert.equal(e.operationEvidence.ordinary_annulment_label.observations,1);
 assert.equal(e.operationEvidence.qualified_reversal.observations,1);
 assert.equal(e.operationEvidence.unqualified_cancellation.observations,1);
 assert.equal(e.operationEvidence.unqualified_reversal.observations,1);
 assert.equal(e.additionalSignatures,0);
 const summary=summarizeTargetAudits([e],[]);
 assert.equal(summary.histories.notPreviouslyChecked,1);
 assert.equal(summary.histories.operationEvidence.qualified_cancellation.amountSigns.positive,1);
 assert.equal(summary.histories.byCohort.search_2025_unchecked.operationEvidence.qualified_reversal.years.following,1);
 assert.ok(!JSON.stringify(summary).includes(ne));
});


test('sondagem estrutural separa campo ausente, nulo, rótulo e conflito sem guardar valores',async()=>{
 const {summarizeRapSchema,emptyRapSchemaEvidence,mergeRapSchemaEvidence}=await import('../src/rap-schema-discovery.mjs');
 const report=summarizeRapSchema([{tipoRP:'RPP',codigoEvento:'123456',contaContabil:null,anoInscricao:2025},
  {modalidadeRP:'RPNP',empenho:{tipoRP:'RPP'}},
  {processado:true,descricao:'RPP CPF 123.456.789-00',valorRestoPago:'17,02',campoRestosAPagar:'PRIVATE'},
  {tipoRP:'99',idMovimentacao:'secret'}]);
 assert.equal(report.rows,4);assert.equal(report.fields.modality.present,3);
 assert.equal(report.modalityLabels.processed,1);assert.equal(report.modalityLabels.conflicting,1);
 assert.equal(report.modalityLabels.unrecognized,1);
 assert.equal(report.fields.account.present,1);assert.equal(report.fields.account.populated,0);
 assert.equal(report.fields.processedFlag.populated,1);assert.equal(report.otherRapNamedFields,1);
 assert.equal(report.fields.inscriptionYear.populated,1);
 assert.deepEqual(mergeRapSchemaEvidence(emptyRapSchemaEvidence(),report),report);
 for(const text of ['123456','123.456.789-00','17,02','PRIVATE','secret','campoRestosAPagar'])assert.ok(!JSON.stringify(report).includes(text));
});
test('sondagem de detalhes usa somente pagamentos explícitos, pares únicos e recorte temporal',async()=>{
 const {planRapDetailSamples,auditRapDetailSchema}=await import('../src/rap-schema-discovery.mjs');
 const ne25='158459264222025NE000010',ob26='158459264222026OB000010';
 const m={documents:[{id:ne,phase:1},{id:ne25,phase:1},{id:ob,phase:3},{id:ob26,phase:3}],
  relations:[{from:ob,to:ne,impactComponents:{rpPaidCents:100,repeatedRows:0}},
   {from:ob26,to:ne25,impactComponents:{rpPaidCents:100,repeatedRows:0}}]};
 const plan=planRapDetailSamples([m]);
 assert.equal(plan.length,4);assert.deepEqual([...new Set(plan.map(x=>x.originYear))],[2024,2025]);
 assert.equal(planRapDetailSamples([m,m]).length,0);
 const r=await auditRapDetailSchema(plan,{fetchDetail:async()=>({documento:'outro',tipoRP:'RPP'})});
 assert.equal(r.attempted,4);assert.equal(r.verified,0);assert.equal(r.unavailable,4);
 assert.equal(r.byKind.commitment.rows,0);
 assert.ok(!JSON.stringify(r).includes(ne));
 const stopped=await auditRapDetailSchema(plan,{budget:{stopped:()=>true},fetchDetail:async()=>{throw Error('não consultar');}});
 assert.equal(stopped.attempted,0);
});
test('histórico e impactos completos informam estrutura; resposta falha não informa campos',async()=>{
 const h=await auditTargetHistory(sample,{token:'fake',request:async u=>
  new URL(u).searchParams.get('pagina')==='1'?[{...raw,tipoRP:'RPP'}]:[]});
 assert.equal(h.schemaEvidence.modalityLabels.processed,1);
 const i=await auditTargetImpact({id:ob,phase:3,cohort:'linked_duplicate',links:[{to:ne,cents:10000}]},
  {token:'fake',request:async(_,p)=>p===1?[{empenho:ne,valorPago:'0,00',valorRestoPago:'100,00',tipoRP:'RPNP'}]:[]});
 assert.equal(i.schemaEvidence.modalityLabels.nonprocessed,1);
 const fail=await auditTargetImpact({id:ob,phase:3,cohort:'linked_duplicate',links:[]},
  {token:'fake',request:async()=>{throw Error('falha');}});
 assert.equal(fail.schemaEvidence,undefined);
});


test('sondagem alcança estruturas aninhadas e rótulos estruturados sem expor conteúdo',async()=>{
 const {summarizeRapSchema,emptyRapSchemaEvidence,mergeRapSchemaEvidence}=await import('../src/rap-schema-discovery.mjs');
 const r=summarizeRapSchema([
  {dados:{restosAPagar:{modalidade:{codigo:'007',descricao:'RPNP a liquidar'},anoInscricao:2025,contaContabil:'privada'}}},
  {detalhes:[{eventoContabil:{codigo:'0123'}},{tipoRP:'RPP'},{tipoRP:'RPNP'}]},
  {outra:{situacao:'RPP',descricao:'CPF privado'}},
  {empenho:{tipoRP:null}},
  {d1:{d2:{d3:{d4:{d5:{d6:{d7:{tipoRP:'RPP'}}}}}}}}
 ]);
 assert.equal(r.rows,5);
 assert.equal(r.fields.modality.present,3);
 assert.equal(r.fields.modality.populated,2);
 assert.equal(r.fields.account.populated,1);
 assert.equal(r.fields.event.populated,1);
 assert.equal(r.modalityLabels.nonprocessedToLiquidate,1);
 assert.equal(r.modalityLabels.conflicting,1);
 assert.equal(r.nestedCandidateRows,2);
 assert.equal(r.truncatedRows,1);
 assert.deepEqual(mergeRapSchemaEvidence(emptyRapSchemaEvidence(),r),r);
 for(const v of ['007','0123','privada','CPF privado','d7'])assert.ok(!JSON.stringify(r).includes(v));
});
test('sondagem informa teto de entradas em vez de presumir ausência',async()=>{
 const {summarizeRapSchema}=await import('../src/rap-schema-discovery.mjs');
 const fields=Object.fromEntries(Array.from({length:2100},(_,i)=>['campo'+i,'private']));
 const r=summarizeRapSchema([fields]);
 assert.equal(r.truncatedRows,1);
 assert.equal(r.fields.modality.present,0);
 assert.ok(!JSON.stringify(r).includes('private'));
});
test('detalhes incluem até duas NS interanuais corroboradas e verificam fase',async()=>{
 const {planRapDetailSamples,auditRapDetailSchema}=await import('../src/rap-schema-discovery.mjs');
 const a='158459264222025NE000010',b='158459264222026OB000010',
  n='158459264222026NS000010',other='158459264222026NS000011';
 const m={documents:[{id:a,phase:1},{id:b,phase:3},{id:n,phase:2},{id:other,phase:2},{id:ne,phase:1}],
  relations:[{from:b,to:a,impactComponents:{rpPaidCents:100,repeatedRows:0}},
   {from:n,to:a,impactComponents:{liquidatedCents:100,repeatedRows:0}},
   {from:other,to:ne,impactComponents:{liquidatedCents:100,repeatedRows:0}}]};
 const plan=planRapDetailSamples([m]);
 assert.deepEqual(plan.filter(x=>x.kind==='liquidation'),[{id:n,kind:'liquidation',originYear:2025}]);
 const samples=plan.filter(x=>x.kind==='liquidation');
 const raw={documento:n,codigoUg:'158459',data:'2026-11-20',fase:'Liquidacao',valor:'123,45',
  detalhes:{tipoRP:{descricao:'RPP'}}};
 const r=await auditRapDetailSchema(samples,{now:new Date('2026-11-23T19:00:00Z'),fetchDetail:async()=>raw});
 assert.equal(r.verified,1);assert.equal(r.byKind.liquidation.modalityLabels.processed,1);
 assert.equal(r.byOrigin[2025].liquidation.rows,1);
 const mismatch=await auditRapDetailSchema(samples,{now:new Date('2026-11-23T19:00:00Z'),fetchDetail:async()=>({...raw,fase:'Pagamento'})});
 assert.equal(mismatch.unavailable,1);assert.equal(mismatch.byKind.liquidation.rows,0);
 await assert.rejects(()=>auditRapDetailSchema([{id:b,kind:'liquidation',originYear:2025}]),/Amostra inválida/);
});


test('cancelamento explícito prioriza duas consultas e históricos de NEs distintas sem aumentar limites',()=>{
 const ne3='158459264222025NE000003',ns2='158459264222025NS000002',ns3='158459264222025NS000003';
 const c={rpCancelledCents:10,repeatedRows:0};
 const m={documents:[{id:ne,phase:1,itemsDetailVersion:2},{id:ne2,phase:1,itemsDetailVersion:2},
  {id:ne3,phase:1,itemsDetailVersion:2},{id:ns,phase:2},{id:ns2,phase:2},{id:ns3,phase:2},{id:ob,phase:3}],
  itemsByDocument:{[ne]:[{seq:1,historyChecked:true,movements:[event]},{seq:2}],
   [ne2]:[{seq:1}],[ne3]:[{seq:1}]},
  relations:[{from:ns,to:ne,cents:0,impactComponents:c},{from:ns2,to:ne2,cents:0,impactComponents:c},
   {from:ns3,to:ne3,cents:0,impactComponents:{...c,repeatedRows:1}},{from:ob,to:ne,cents:100}]};
 const p=planTargetedRap([m],{discovery:true});
 assert.equal(p.counts.cancellationComponentPairs,2);
 assert.equal(p.counts.selectedCancellationComponentHistories,2);
 assert.equal(p.counts.selectedCancellationHintImpactDocuments,2);
 assert.equal(new Set(p.histories.filter(x=>x.cohort==='cancellation_component').map(x=>x.id)).size,2);
 assert.ok(p.histories.length<=10&&p.impacts.length<=6);
 assert.equal(new Set(p.histories.map(x=>x.id+'/'+x.seq)).size,p.histories.length);
 assert.equal(planTargetedRap([m,m],{discovery:true}).counts.cancellationComponentPairs,0);
});
test('comparação distingue cancelamento confirmado, alteração, zero, ausência e par removido',async()=>{
 const ids=Array.from({length:7},(_,i)=>'158459264222024NE'+String(10+i).padStart(6,'0'));
 const links=ids.map((to,i)=>({to,cents:0,impactComponents:i===6?undefined:{rpCancelledCents:i===5?0:100,repeatedRows:0}}));
 const values=['1,00','-2,00','0,00',undefined,'missing','3,00','4,00'];
 const rows=ids.flatMap((empenho,i)=>values[i]==='missing'?[]:[{empenho,valorLiquidado:'0,00',valorRestoCancelado:values[i]}]);
 const r=await auditTargetImpact({id:ns,phase:2,cohort:'other_interannual',links},{token:'fake',request:async(_,p)=>p===1?rows:[]});
 assert.equal(r.legacyMatches,6);
 assert.deepEqual(r.cancellations,{storedNonzero:5,confirmed:1,differentNonzero:1,nowZero:1,nowUnavailable:1,missingPair:1,newNonzeroFromZero:1,newNonzeroFromUnavailable:1});
 const a=summarizeTargetAudits([], [r]);
 assert.deepEqual(a.impacts.cancellations,r.cancellations);assert.deepEqual(a.impacts.byPhase[2].cancellations,r.cancellations);
 assert.ok(!JSON.stringify(a).includes(ids[0]));
 const failed=await auditTargetImpact({id:ns,phase:2,cohort:'other_interannual',links},{request:async()=>rows});
 assert.equal(failed.status,'unavailable');assert.equal(failed.cancellations,undefined);
});
test('cancelamento no mesmo exercício é investigado sem inflar contagens interanuais',async()=>{
 const own='158459264222025NE000022',c={rpCancelledCents:100,repeatedRows:0};
 const m={documents:[{id:own,phase:1,itemsDetailVersion:2},{id:ns,phase:2}],
  itemsByDocument:{[own]:[{seq:1}]},relations:[{from:ns,to:own,cents:0,impactComponents:c}]};
 const p=planTargetedRap([m],{discovery:true});
 assert.equal(p.counts.cancellationComponentPairs,1);assert.equal(p.impacts.length,1);
 const r=await auditTargetImpact(p.impacts[0],{request:async(_,page)=>page===1?[{empenho:own,valorLiquidado:'0,00',valorRestoCancelado:'1,00'}]:[]});
 assert.equal(r.cancellations.confirmed,1);assert.equal(r.expectedPriorPairs,0);assert.equal(r.matchedPriorPairs,0);
 assert.equal(r.fields.rpCancelledCents.positive,0);
});

test('comparação de inscrições seleciona NEs distintas 2025 com RAP explícito e controles 2024',async()=>{
 const {planInscriptionComparison}=await import('../src/audit-rap-targeted.mjs');
 const ne25=n=>'158459264222025NE'+String(n).padStart(6,'0');
 const ne24=n=>'158459264222024NE'+String(n).padStart(6,'0');
 const ob26=n=>'158459264222026OB'+String(n).padStart(6,'0');
 const rows=[...Array.from({length:8},(_,i)=>[ne25(i+1),ob26(i+1)]),
  ...Array.from({length:5},(_,i)=>[ne24(i+1),ob26(i+21)])];
 const components={rowCount:1,repeatedRows:0,liquidatedCents:0,paidCents:0,rpInscribedCents:0,rpCancelledCents:0,rpPaidCents:10000};
 const months=[...['2024','2025'].map(y=>({month:y+'-12',unit:'158459',
  documents:rows.filter(([id])=>id.slice(11,15)===y).map(([id])=>({id,phase:1,date:y+'-12-01',itemsDetailVersion:2})),
  relations:[],itemsByDocument:Object.fromEntries(rows.filter(([id])=>id.slice(11,15)===y).map(([id])=>[id,
   [{seq:1,historyChecked:true,movements:y==='2024'?[event]:[]},{seq:2,historyChecked:true,movements:y==='2024'?[event,event]:[]}]]))})),
  {month:'2026-01',unit:'158459',documents:rows.map(([,id])=>({id,phase:3,date:'2026-01-02',paymentLinksChecked:true})),
   relations:rows.map(([to,from],i)=>({from,to,cents:i===0?0:10000,impactComponents:i===0?{...components,rpPaidCents:0}:components}))}];
 const p=planInscriptionComparison(months,{window:0});
 assert.equal(p.counts.origin_2025_missing_inscription.eligibleNotes,7);
 assert.equal(p.counts.origin_2024_control.eligibleNotes,5);
 assert.equal(p.histories.length,10);assert.equal(p.impacts.length,6);
 assert.equal(new Set(p.histories.map(x=>x.id)).size,10);
 assert.equal(new Set(p.impacts.map(x=>x.id)).size,6);
 assert.ok(p.histories.filter(x=>x.cohort==='origin_2024_control').every(x=>x.seq===1));
 assert.ok(!p.histories.some(x=>x.id===ne25(1)));
 assert.ok(!JSON.stringify(p.counts).includes(ne25(2)));
 assert.notDeepEqual(planInscriptionComparison(months,{window:1}).histories.map(x=>x.id),p.histories.map(x=>x.id));
 months[1].itemsByDocument[ne25(2)][0].historyChecked=false;
 assert.equal(planInscriptionComparison(months).counts.origin_2025_missing_inscription.eligibleNotes,6);
});
test('comparação registra cobertura, data posterior, rótulo bruto e impacto sem identificar NE',async()=>{
 const {summarizeInscriptionComparison}=await import('../src/audit-rap-targeted.mjs');
 const cohort='origin_2025_missing_inscription',control='origin_2024_control';
 const h=await auditTargetHistory({id:'158459264222025NE000001',seq:1,cohort,stored:[]},{token:'fake',request:async u=>
  new URL(u).searchParams.get('pagina')==='1'?[{...raw,data:'11/01/2026'}]:[]});
 const fail={cohort:control,status:'unavailable',reason:'consulta_indisponivel'};
 const p=await auditTargetImpact({id:ob,phase:3,cohort:control,links:[{to:ne,cents:10000}]},
  {token:'fake',request:async(_,page)=>page===1?[{empenho:ne,valorPago:'0,00',valorRestoPago:'100,00'}]:[]});
 const r=summarizeInscriptionComparison({counts:{[cohort]:{selectedHistories:2},[control]:{selectedHistories:1}}},[h,fail],[p]);
 assert.equal(r[cohort].historiesAttempted,1);assert.equal(r[cohort].withFreshQualifiedInscription,1);
 assert.equal(r[cohort].withRawQualifiedInscription,1);assert.equal(r[cohort].withRawNormalizedLabelDifference,0);
 assert.equal(r[cohort].withLaterMovement,1);assert.equal(r[control].historiesUnavailable,1);
 assert.equal(r[control].impactDocumentsWithFreshNonzeroRap,1);assert.equal(r[control].matchedTargetPairs,1);
 assert.ok(!JSON.stringify(r).includes(ne));
});
