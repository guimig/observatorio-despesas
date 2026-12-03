import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildCoverageIndex} from '../src/coverage-index.mjs';
import {mergeMonth,emptyMonth} from '../src/store.mjs';
const now=new Date('2024-02-03T12:00:00Z');
test('indice inclui meses sem arquivo e separa fases, referencias anteriores e lacunas',()=>{
 const date='2024-01-01',doc={id:'158459264222024NS000001',date,phase:2,cents:100};
 const m=mergeMonth(emptyMonth('2024-01'),'2024-01',[{documents:[doc],links:[{from:doc.id,to:'158459264222023NE000001',cents:50},{from:doc.id,to:'158459264222024NE000002',cents:50}],coverage:{date,phase:2,complete:true,count:1,invalid:0}}],now).data;
 const index=buildCoverageIndex({months:[m],now,procurement:{coverage:[{month:'2024-01',source:'pncp',status:'complete'}]}});
 assert.equal(index.months.length,2);assert.equal(index.cgu.days,33);assert.equal(index.cgu.completeDays,0);
 assert.equal(index.cgu.partialDays,1);assert.equal(index.cgu.missingDays,32);assert.deepEqual(index.cgu.completePhases,[0,1,0]);
 assert.equal(index.cgu.missingOrigins,1);assert.equal(index.cgu.originsBeforeCutoff,1);assert.equal(index.cgu.pendingLiquidations,1);
 assert.equal(index.months[0].pncp,'unsealed');assert.equal(index.procurement.pncpMonths,0);
 assert.equal(index.months[1].compras,'missing');
 assert.ok(!JSON.stringify(index).includes(doc.id));
});
test('cobertura encerrada exige prova de fechamento e não inclui mes aberto no denominador PNCP',()=>{
 const index=buildCoverageIndex({months:[],now,procurement:{coverage:[{month:'2024-01',source:'pncp',status:'complete',closedMonth:true},{month:'2024-02',source:'pncp',status:'complete'}]}});
 assert.equal(index.procurement.closedMonths,1);assert.equal(index.procurement.pncpMonths,1);
 assert.equal(index.months[1].pncp,'open');assert.equal(index.cgu.missingDays,33);
});

test('cobertura de ARP separa consultas vazias, itens e links sem criar base duplicada',()=>{
 const p='10635424000186-1-000001/2024',a={id:p+':ata:1',procurementId:p,sequence:1},b={...a,id:p+':ata:2',sequence:2};
 const index=buildCoverageIndex({months:[],now,atas:{atas:[a,b],checks:[]},participants:{checks:[],details:[{ataId:a.id,files:[]},{ataId:b.id,files:[{seq:1}]}]}});
 assert.equal(index.procurement.arpFilesChecked,2);assert.equal(index.procurement.arpFilesAvailable,1);
 assert.equal(index.procurement.arpFileLinks,1);assert.equal(index.procurement.arpByYear[0].files,2);
 assert.equal(index.procurement.arpItemsMatched,0);
});

test('cobertura publica C4 apenas quando há catálogo validado, com mesmo grafo e sem IDs',()=>{
 const cents={initial:100,updated:100,committed:100,liquidated:100,paid:100};
 const annual={source:'SIOP',uo:'26422',years:[{year:2024,sourceDate:'2024-02-01',items:1,cents,method:'sparql_decimal'}]};
 const details={source:'SIOP',uo:'26422',method:'sparql_decimal',years:[{year:2024,sourceDate:'2024-02-01',rows:[{action:'20RL',program:'5112',group:'3',items:1,cents}]}]};
 const date='2024-01-01',doc={id:'158459264222024NE000001',date,phase:1,cents:100,nature:{action:'20RL',program:'5112',group:'3'}};
 const m=mergeMonth(emptyMonth('2024-01'),'2024-01',[{documents:[doc],links:[],coverage:{date,phase:1,complete:true,count:1,invalid:0}}],now).data;
 const index=buildCoverageIndex({months:[m],now,budgetHistory:{annual,details}});
 const b=index.budgetCrosswalk;
 assert.equal(b.catalogYears.length,1);assert.equal(b.years[0].phases[1].origin.matched,1);
 assert.equal(b.years[0].coverage.closedDays,index.years[0].days);
 assert.equal(b.monetaryComparisonAuthorized,false);assert.ok(!JSON.stringify(b).includes(doc.id));
 assert.equal(buildCoverageIndex({months:[m],now}).budgetCrosswalk,undefined);
});

test('A6 distingue documento, fase completa e dia integral; reabre visualmente legado sem alterar acervo',()=>{
 const now=new Date('2026-12-02T15:00:00.000Z'),date='2026-11-25';
 const m=mergeMonth(emptyMonth('2026-11'),'2026-11',[1,2,3].map(phase=>({documents:[],links:[],coverage:{date,phase,complete:true,count:0,invalid:0}})),now).data;
 const affected=mergeMonth(m,'2026-11',[{documents:[{id:'158459264222026NE000001',date:'2026-11-26',phase:1,cents:100}],links:[],coverage:{date:'2026-11-26',phase:1,complete:true,count:1,invalid:0}}],now).data;
 const before=JSON.stringify(affected);
 const index=buildCoverageIndex({months:[affected],now});
 assert.equal(index.cgu.lastDocumentDate,'2026-11-26');
 assert.equal(index.cgu.lastFullyCoveredDate,date);
 assert.equal(index.cgu.lastCoveredDate,date);
 assert.equal(index.cgu.freshness.status,'unknown');
 assert.equal(index.cgu.freshness.pendingDays,6);
 assert.equal(index.cgu.freshness.pendingPhases,18);
 assert.equal(index.cgu.freshness.provisionalPhases,1);
 assert.equal(index.cgu.freshness.eligibleDays,0);
 assert.equal(JSON.stringify(affected),before);
 assert.equal(index.months.find(r=>r.month==='2026-11').completeDays,1);
});
test('A6 checkpoint vencido ou falho conserva ultima declaracao sem promover disponibilidade',()=>{
 const freshnessState={schemaVersion:1,dataset:'tesouro_gerencial_despesas_diarias',source:'https://portaldatransparencia.gov.br/origem-dos-dados',status:'unknown',reason:'http_405',checkedAt:'2026-12-02T12:00:00.000Z',lastObserved:{checkedAt:'2026-12-01T12:00:00.000Z',declaredThrough:'2026-11-30'}};
 const x=buildCoverageIndex({months:[],now:new Date('2026-12-02T15:00:00.000Z'),freshnessState}).cgu.freshness;
 assert.equal(x.declaredThrough,null);assert.equal(x.lastDeclaredThrough,'2026-11-30');
 assert.equal(x.reason,'http_405');assert.equal(x.deferredDays,6);assert.equal(x.eligibleDays,0);
 const state={...freshnessState,status:'observed',checkedAt:'2026-12-01T12:00:00.000Z'};delete state.reason;
 const y=buildCoverageIndex({months:[],now:new Date('2026-12-03T15:00:00.000Z'),freshnessState:state}).cgu.freshness;
 assert.equal(y.status,'unknown');assert.equal(y.lastDeclaredThrough,'2026-11-30');
});


test('I7 distingue consultas de instrumentos positivas, vazias e ainda não concluídas por ata e exercício',()=>{
 const make=(year,sequence)=>{const p='10635424000186-1-000001/'+year;return {id:p+':ata:'+sequence,procurementId:p,sequence}};
 const a=make(2024,1),b=make(2024,2),c=make(2024,3),d=make(2025,1),e=make(2025,2),old=make(2023,1);
 const details=[{ataId:a.id,instruments:[{pncpId:'10635424000186-2-000001/2024'},{pncpId:'10635424000186-2-000002/2024'}]},
  {ataId:b.id,instruments:[]},{ataId:c.id,files:[]},
  {ataId:d.id,instruments:[{pncpId:'10635424000186-2-000001/2025'}]}];
 const asOf=new Date('2025-02-03T12:00:00Z');
 const index=buildCoverageIndex({months:[],now:asOf,atas:{atas:[old,a,b,c,d,e]},participants:{checks:[],details}});
 const p=index.procurement;
 assert.equal(p.arpInstrumentChecks,3);assert.equal(p.arpInstrumentWithLinks,2);
 assert.equal(p.arpInstrumentEmpty,1);assert.equal(p.arpInstrumentUnchecked,2);assert.equal(p.arpInstrumentLinks,3);
 assert.equal(p.arpInstrumentWithLinks+p.arpInstrumentEmpty,p.arpInstrumentChecks);
 assert.equal(p.arpInstrumentChecks+p.arpInstrumentUnchecked,p.arpInstrumentEligible);
 assert.equal(p.arpInstrumentEligible+p.arpInstrumentOutsideScope,p.atas);
 assert.equal(p.arpInstrumentEligible,5);assert.equal(p.arpInstrumentOutsideScope,1);
 assert.deepEqual(p.arpByYear.map(y=>[y.year,y.instruments,y.instrumentsWithLinks,y.instrumentsEmpty,y.instrumentsUnchecked,y.instrumentsEligible,y.instrumentsOutsideScope]),
  [['2023',0,0,0,0,0,1],['2024',2,1,1,1,3,0],['2025',1,1,0,1,2,0]]);
 assert.ok(!JSON.stringify(p).includes(a.id));
});

test('I7 sem evidência de consulta não presume retorno vazio e exclui detalhe órfão do denominador',()=>{
 const p='10635424000186-1-000001/2024',a={id:p+':ata:1',procurementId:p,sequence:1};
 const opts={months:[],now,atas:{atas:[a]}};
 for(const participants of [undefined,{details:[{ataId:p+':ata:2',instruments:[]}]}]){
  const result=buildCoverageIndex({...opts,participants}).procurement;
  assert.equal(result.arpInstrumentChecks,0);assert.equal(result.arpInstrumentEmpty,0);
  assert.equal(result.arpInstrumentWithLinks,0);assert.equal(result.arpInstrumentUnchecked,1);
  assert.equal(result.arpInstrumentLinks,0);
 }
 const empty=buildCoverageIndex({months:[],now}).procurement;
 assert.equal(empty.arpInstrumentUnchecked,0);assert.equal(empty.arpInstrumentChecks,0);
});

test('I8 separa participação, arquivos vazios e pré-requisitos de itens ARP sem perder evidência antiga',()=>{
 const p='10635424000186-1-000001/2024',q='10635424000186-1-000002/2024',r='10635424000186-1-000003/2024',oldP=p.replace('2024','2023');
 const make=(procurementId,sequence,starts)=>({id:procurementId+':ata:'+sequence,procurementId,sequence,...(starts?{starts}:{})});
 const a=make(p,1,'2024-01-15'),b=make(p,2,'2024-01-15'),c=make(p,3),d=make(q,1,'2024-01-15'),e=make(q,2),f=make(r,1,'2024-01-15'),old=make(oldP,1,'2024-01-15');
 const orphan=make(q,99,'2024-01-15');
 const compras={items:[]},details=[{ataId:a.id,compras,files:[{seq:1}]},{ataId:b.id,files:[]},
  {ataId:c.id,compras},{ataId:old.id,compras,files:[{seq:1}]},{ataId:orphan.id,compras,files:[]}];
 const index=buildCoverageIndex({months:[],now,atas:{atas:[a,b,c,d,e,f,old]},participants:{checks:[{ataId:a.id},{ataId:old.id},{ataId:orphan.id}],details},
  notices:{notices:[{pncpId:p,unitCode:'158125',number:'1'},{pncpId:r,unitCode:'999999',number:'2'}]}});
 const data=index.procurement.arpDetailCoverage;
 assert.equal(data.eligible,6);assert.equal(data.outsideScope,1);
 assert.deepEqual(data.participation,{checked:1,pending:5,preservedOutsideScope:1});
 assert.deepEqual(data.files,{checked:2,withFiles:1,empty:1,pending:4,preservedOutsideScope:1});
 assert.deepEqual(data.items,{eligible:2,matched:1,pending:1,preservedOutsideEligible:2,
  blocked:{missingStart:1,missingNotice:1,missingBoth:1,invalidParameters:1}});
 assert.equal(data.eligible,data.items.eligible+Object.values(data.items.blocked).reduce((n,v)=>n+v,0));
 assert.equal(data.items.eligible,data.items.matched+data.items.pending);
 assert.equal(data.files.checked,data.files.withFiles+data.files.empty);
 assert.equal(data.eligible,data.files.checked+data.files.pending);
 assert.equal(data.eligible,data.participation.checked+data.participation.pending);
 assert.equal(index.procurement.arpByYear[0].detailCoverage.outsideScope,1);
 assert.equal(index.procurement.arpByYear[0].detailCoverage.items.eligible,0);
 assert.equal(index.procurement.arpByYear[1].detailCoverage.items.eligible,2);
 assert.ok(!JSON.stringify(data).includes(p));
});
test('I8 catálogo vazio ou ausência de detalhes não vira consulta concluída',()=>{
 const empty=buildCoverageIndex({months:[],now}).procurement.arpDetailCoverage;
 assert.equal(empty.eligible,0);assert.equal(empty.files.empty,0);assert.equal(empty.items.matched,0);
 const p='10635424000186-1-000001/2024',a={id:p+':ata:1',procurementId:p,sequence:1,starts:'2024-01-15'};
 const detail=buildCoverageIndex({months:[],now,atas:{atas:[a]},notices:{notices:[{pncpId:p,unitCode:'158125',number:'1'}]}}).procurement.arpDetailCoverage;
 assert.equal(detail.participation.pending,1);assert.equal(detail.files.pending,1);
 assert.equal(detail.files.empty,0);assert.equal(detail.items.pending,1);
});

test('I9 distingue referências ausentes elegíveis, bloqueadas e fora do recorte, sem publicar identidades',()=>{
 const p='10635424000186-1-000001/2024',q='10635424000186-1-000002/2024',r='10635424000186-1-000003/2024';
 const s='10635424000186-1-000004/2024',old=p.replace('2024','2023'),external=p.replace('10635424000186','12345678000190');
 const a={id:p+':ata:1',procurementId:p,sequence:1,starts:'2024-01-15'};
 const inst='10635424000186-2-000001/2024',rev='10635424000348-2-000002/2024',other='12345678000190-2-000002/2024',legacy=rev.replace('2024','2023');
 const make=(n,purchase,control)=>({id:'c'+n,source:'pncp',pncpId:'10635424000186-2-'+String(n).padStart(6,'0')+'/2024',procurementId:purchase,ataControl:control});
 const contracts=[make(1,p,p+'-000001'),make(2,p,p+'-000002'),make(3,q,q+'-000001'),make(4,r,r+'-000001'),
  make(5,old,old+'-000001'),make(6,external,external+'-000001'),make(7,p,s+'-000001'),make(8,q,q+'-000001')];
 const notices=[{pncpId:p,srp:true},{pncpId:r,srp:false}];
 const details=[{ataId:a.id,instruments:[{pncpId:inst},{pncpId:rev},{pncpId:rev},{pncpId:other},{pncpId:legacy}]},
  {ataId:p+':ata:99',instruments:[{pncpId:'10635424000348-2-000099/2024'}]}];
 const options={months:[],now,procurement:{contracts},notices:{notices},atas:{atas:[a]},participants:{details}};
 const result=buildCoverageIndex(options).procurement.referenceRecovery;
 assert.deepEqual(result.purchases,{total:4,eligible:2,beforeCutoff:1,outsideOrg:1});
 assert.deepEqual(result.atas,{total:6,eligible:1,beforeCutoff:1,outsideOrg:1,blockedNotice:2,blockedSrp:1});
 assert.deepEqual(result.instruments,{total:3,eligible:1,beforeCutoff:1,outsideOrg:1});
 for(const row of Object.values(result))assert.equal(row.total,Object.entries(row).filter(([k])=>k!=='total').reduce((n,[,v])=>n+v,0));
 assert.ok(!JSON.stringify(result).includes(p));
 const recovered=buildCoverageIndex({...options,notices:{notices:[...notices,{pncpId:q,srp:true}]}}).procurement.referenceRecovery;
 assert.equal(recovered.purchases.eligible,1);assert.equal(recovered.atas.eligible,2);
 assert.equal(recovered.atas.blockedNotice,1);assert.equal(recovered.atas.total,6);
});
test('I9 catálogo vazio não presume lacunas nem altera os indicadores legados',()=>{
 const index=buildCoverageIndex({months:[],now});
 for(const row of Object.values(index.procurement.referenceRecovery))assert.equal(row.total,0);
 assert.equal(index.integrated.missingPurchases,0);assert.equal(index.integrated.missingSpecificAtas,0);
});


test('R29: painel distingue NEs ausentes, pares de impacto e alvos de outras fontes',()=>{
 const ne='158459264222024NE000002',extra='158459264222024NE000003',outside='158459264222023NE000004';
 const date='2024-01-01',ns={id:'158459264222024NS000001',date,phase:2,cents:100};
 const ob={id:'158459264222024OB000001',date,phase:3,cents:100};
 const m=mergeMonth(emptyMonth('2024-01'),'2024-01',[
  {documents:[ns],links:[{from:ns.id,to:ne,cents:50},{from:ns.id,to:outside,cents:50}],coverage:{date,phase:2,complete:true,count:1,invalid:0}},
  {documents:[ob],links:[{from:ob.id,to:ne,cents:100}],coverage:{date,phase:3,complete:true,count:1,invalid:0}}
 ],now).data;
 const before=JSON.stringify(m);
 const index=buildCoverageIndex({months:[m],now,cguContracts:[{refs:[ne,extra],id:'fixture',number:'1/2024'}]});
 const r=index.cgu.originRecovery;
 assert.equal(index.cgu.missingOrigins,1);assert.equal(index.cgu.originsBeforeCutoff,1);
 assert.equal(r.financialMissing,1);assert.equal(r.missingImpactPairs,2);
 assert.equal(r.eligibleDistinct,2);assert.equal(r.eligibleOutsideFinancialBaseline,1);
 assert.equal(r.financialNotEligible,0);assert.equal(r.byEvidence.cguContracts,2);
 assert.deepEqual(r.evidenceCombinations,{'impacts+cguContracts':1,cguContracts:1});
 assert.ok(!JSON.stringify(r).includes(ne));assert.ok(!JSON.stringify(r).includes(extra));assert.equal(JSON.stringify(m),before);
});
test('R29: índice vazio não inventa lacunas ou tentativas de recuperação',()=>{
 const r=buildCoverageIndex({months:[],now}).cgu.originRecovery;
 assert.equal(r.financialMissing,0);assert.equal(r.missingImpactPairs,0);
 assert.equal(r.eligibleDistinct,0);assert.equal(r.eligibleOutsideFinancialBaseline,0);
 assert.equal(r.financialNotEligible,0);assert.deepEqual(r.evidenceCombinations,{});
});
