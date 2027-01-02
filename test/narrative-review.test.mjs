import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {planNarrativeReviews,applyNarrativeReview,reviewDue,narrativeKey,
  planCommitmentNarratives,planOtherDocumentNarratives,applyDocumentNarrativePatch,narrativeOwnerCounts,planCguNarrativeWork,narrativeDayKey,narrativeDetailKey,applyIndividualNarrative} from '../src/narrative-review.mjs';
import {refreshNarratives} from '../src/collect-public-narratives.mjs';
import {normalizeNotice} from '../src/pncp-notices.mjs';
import {mergeNotices,blankNotices,validateNotices} from '../src/pncp-notices-store.mjs';
import {normalizePncp} from '../src/procurement.mjs';
import {mergeProcurement,blankProcurement,validateProcurement} from '../src/procurement-store.mjs';
import {emptyMonth,mergeMonth,validateMonth,indexCommitmentOwners} from '../src/store.mjs';

const now=new Date('2026-11-22T18:00:00Z');
const object='Fornecimento de materiais e equipamentos para atividades administrativas.\n\n'+
 'Critérios técnicos: '+('compatibilidade e qualidade documental. '.repeat(18)).trimEnd();
const pncpId='10635424000186-1-000123/2026';
const contractId='10635424000186-2-000123/2026';
const notice=()=>normalizeNotice({
 numeroControlePNCP:pncpId,numeroCompra:'90024/2026',
 dataPublicacaoPncp:'2026-11-19T12:00:00',modalidadeId:6,
 orgaoEntidade:{cnpj:'10635424000186'},unidadeOrgao:{codigoUnidade:'158125'},
 processo:'23349.000111/2026-18'
},6);
const contract=()=>normalizePncp({
 numeroControlePNCP:contractId,orgaoEntidade:{cnpj:'10635424000186'},
 dataPublicacaoPncp:'2026-11-19',numeroContratoEmpenho:'22/2026',
 tipoContrato:{nome:'Contrato (termo inicial)'},
 processo:'23349.000111/2026-18'
});
const noticeCatalog=()=>mergeNotices(blankNotices(),[
 {month:'2026-11',modality:6,status:'complete',records:[notice()]}
],now).data;
const contractCatalog=()=>mergeProcurement(blankProcurement(),[
 {month:'2026-11',source:'pncp',status:'complete',records:[contract()]}
],now).data;

test('planejamento prioriza objetos ausentes e respeita prazo entre consultas',()=>{
 const catalog=noticeCatalog();
 assert.deepEqual(planNarrativeReviews(catalog,{kind:'notice',now,batch:5}),
  [{id:'pncp:'+pncpId,pncpId}]);
 const first=applyNarrativeReview(catalog,'pncp:'+pncpId,null,{kind:'notice',now});
 assert.equal(first.changed,true);
 assert.equal(first.data.notices[0].object,undefined);
 assert.equal(first.data.notices[0].objectCheckedAt,'2026-11-22');
 assert.equal(planNarrativeReviews(first.data,{kind:'notice',now}).length,0);
 assert.equal(reviewDue('2026-11-22',now),false);
 assert.equal(reviewDue('2026-10-01',now),true);
});

test('reconsulta oficial incorpora objeto extenso sem apagar outros campos',()=>{
 const before=noticeCatalog();
 const outcome=applyNarrativeReview(before,'pncp:'+pncpId,object,{kind:'notice',now});
 assert.equal(outcome.data.notices[0].object,object);
 assert.equal(outcome.data.notices[0].process,before.notices[0].process);
 assert.doesNotThrow(()=>validateNotices(outcome.data));
 const again=applyNarrativeReview(outcome.data,'pncp:'+pncpId,object,{kind:'notice',now});
 assert.equal(again.changed,false);
 assert.deepEqual(planNarrativeReviews(outcome.data,{kind:'notice',now}),[]);
});

test('contrato rejeita texto sensível e mantém objeto antigo após nova listagem',()=>{
 let catalog=contractCatalog();
 const first=applyNarrativeReview(catalog,'pncp:'+contractId,object,
  {kind:'contract',now}).data;
 assert.equal(first.contracts[0].object,object);
 assert.doesNotThrow(()=>validateProcurement(first));
 const merged=mergeProcurement(first,[{
  month:'2026-11',source:'pncp',status:'complete',records:[contract()]
 }],new Date('2026-11-23T00:00:00Z')).data;
 assert.equal(merged.contracts[0].object,object);
 assert.equal(merged.contracts[0].objectCheckedAt,'2026-11-22');
 const unsafe=applyNarrativeReview(catalog,'pncp:'+contractId,
  'Solicitar user@example.com CPF 000.123.456-78',{kind:'contract',now});
 assert.equal(unsafe.data.contracts[0].object,undefined);
 assert.equal(unsafe.data.contracts[0].objectCheckedAt,'2026-11-22');
});

test('recoleta de listagem de aviso não apaga objeto ja seguro',()=>{
 const initial=applyNarrativeReview(noticeCatalog(),'pncp:'+pncpId,object,
  {kind:'notice',now}).data;
 const again=mergeNotices(initial,[{month:'2026-11',modality:6,
  status:'complete',records:[notice()]}],new Date('2026-11-23T00:00:00Z')).data;
 assert.equal(again.notices[0].object,object);
 assert.equal(again.notices[0].objectCheckedAt,'2026-11-22');
});

test('seleção de NEs sem descrição não se repete após revisão recente',()=>{
 const id='158459000012026NE000001';
 const m=mergeMonth(emptyMonth('2026-11'),'2026-11',[{
  documents:[{id,date:'2026-11-18',phase:1,cents:100}],
  links:[],coverage:{date:'2026-11-18',phase:1,complete:true,count:1,invalid:0}
 }]).data;
 assert.deepEqual(planCommitmentNarratives([m],{now}),['2026-11-18']);
 m.documents[0].descriptionCheckedAt='2026-11-22';
 assert.deepEqual(planCommitmentNarratives([m],{now}),[]);
 assert.doesNotThrow(()=>validateMonth(m));
});

test('integração retroativa publica somente catálogo validado em lote sem token CGU',async()=>{
 const root=await mkdtemp(join(tmpdir(),'observatorio-narrativas-'));
 try{
  await mkdir(join(root,'data','procurement'),{recursive:true});
  await writeFile(join(root,'data','manifest.json'),JSON.stringify({
   schema_version:1,unit:'158459',status:'aguardando_primeira_coleta',months:[]
  }));
  await writeFile(join(root,'data','procurement','notices.json'),JSON.stringify(noticeCatalog()));
  await writeFile(join(root,'data','procurement','contracts.json'),JSON.stringify(contractCatalog()));
  const preview=await refreshNarratives({root,now,token:'',dryRun:true});
  assert.equal(preview.notices,1);
  assert.equal(preview.contracts,1);
  const result=await refreshNarratives({root,now,token:'',
   noticeDetail:async id=>({pncpId:id,object}),
   contractDetail:async id=>({numeroControlePNCP:id,objetoContrato:object})
  });
  assert.equal(result.reviewedNotices,1);
  assert.equal(result.reviewedContracts,1);
  const n=JSON.parse(await readFile(join(root,'data','procurement','notices.json')));
  const c=JSON.parse(await readFile(join(root,'data','procurement','contracts.json')));
  assert.equal(n.notices[0].object,object);
  assert.equal(c.contracts[0].object,object);
  assert.equal((await refreshNarratives({root,now,token:'',dryRun:true})).notices,0);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('CGU incrementa descrições de NE e registra consulta sem repetir proximo dia',async()=>{
 const root=await mkdtemp(join(tmpdir(),'observatorio-narrativas-ne-'));
 try{
  await mkdir(join(root,'data','months'),{recursive:true});
  const id='158459000012026NE000002';
  const patch={documents:[{id,date:'2026-11-18',phase:1,cents:100}],
    links:[],coverage:{date:'2026-11-18',phase:1,complete:true,count:1,invalid:0}};
  const month=mergeMonth(emptyMonth('2026-11'),'2026-11',[patch],now).data;
  await writeFile(join(root,'data','manifest.json'),JSON.stringify({
    schema_version:1,unit:'158459',status:'dados_publicados',months:['2026-11']
  }));
  await writeFile(join(root,'data','months','2026-11.json'),JSON.stringify(month));
  const result=await refreshNarratives({root,now,token:'dummy',
    collect:async()=>({documents:[{...patch.documents[0],description:object}],
      links:[],coverage:patch.coverage})
  });
  assert.equal(result.reviewedCommitmentDates,1);
  const saved=JSON.parse(await readFile(join(root,'data','months','2026-11.json')));
  assert.equal(saved.documents[0].description,object);
  assert.equal(saved.documents[0].descriptionCheckedAt,'2026-11-22');
  assert.doesNotThrow(()=>validateMonth(saved));
  const preview=await refreshNarratives({root,now,token:'dummy',dryRun:true});
  assert.equal(preview.commitmentDates,0);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('planeja recuperacao por fase de observacao NS OB DF sem confundir emissao NE',()=>{
 const monthly=mergeMonth(emptyMonth('2026-11'),'2026-11',[
  {documents:[{id:'158459264222026NS000019',phase:2,date:'2026-11-18',cents:100}],
   links:[],coverage:{date:'2026-11-18',phase:2,complete:true,count:1,invalid:0}},
  {documents:[{id:'158459264222026OB000011',phase:3,date:'2026-11-18',cents:100}],
   links:[],coverage:{date:'2026-11-18',phase:3,complete:true,count:1,invalid:0}}
 ]).data;
 const plan=planOtherDocumentNarratives([monthly],{now,batch:2});
 assert.deepEqual(plan,[{date:'2026-11-18',phase:3},{date:'2026-11-18',phase:2}]);
 monthly.documents.find(x=>x.phase===3).descriptionCheckedAt='2026-11-22';
 assert.deepEqual(planOtherDocumentNarratives([monthly],{now,batch:2}),
  [{date:'2026-11-18',phase:2}]);
});

test('rotina de descricao atualiza documento de pagamento sem valor estimado',async()=>{
 const root=await mkdtemp(join(tmpdir(),'observatorio-narrativa-ob-'));
 try{
  await mkdir(join(root,'data','months'),{recursive:true});
  const id='158459264222026OB000011';
  const patch={documents:[{id,phase:3,date:'2026-11-18',cents:100}],
   links:[],coverage:{date:'2026-11-18',phase:3,complete:true,count:1,invalid:0}};
  const monthly=mergeMonth(emptyMonth('2026-11'),'2026-11',[patch]).data;
  await writeFile(join(root,'data','manifest.json'),JSON.stringify({
   schema_version:1,unit:'158459',status:'dados_publicados',months:['2026-11']
  }));
  await writeFile(join(root,'data','months','2026-11.json'),JSON.stringify(monthly));
  const result=await refreshNarratives({root,token:'dummy',now,commitmentDays:1,
   otherPhaseDays:1,collect:async()=>({
    documents:[{...patch.documents[0],description:'PAGAMENTO DE SERVICOS DE APOIO'}],
    links:[],coverage:patch.coverage
   })});
  assert.equal(result.reviewedOtherDocumentDates,1);
  const stored=JSON.parse(await readFile(join(root,'data','months','2026-11.json')));
  assert.equal(stored.documents[0].description,'PAGAMENTO DE SERVICOS DE APOIO');
  assert.equal(stored.documents[0].descriptionCheckedAt,'2026-11-22');
  assert.doesNotThrow(()=>validateMonth(stored));
 }finally{await rm(root,{recursive:true,force:true});}
});

test('escopo narrativo invalido e recusado antes de ler fontes',async()=>{
 await assert.rejects(refreshNarratives({root:'/nao-existe',scope:'outro'}),/Escopo narrativo invalido/);
});

test('revisao textual sem texto novo usa cache, preserva primeira evidencia e publica texto alterado',()=>{
 const cat=noticeCatalog(),id=cat.notices[0].id;
 const first=applyNarrativeReview(cat,id,null,{kind:'notice',now:new Date('2026-10-01'),operational:true}).data;
 const old=first.notices[0],next=new Date('2026-11-26T12:00:00Z');
 assert.equal(applyNarrativeReview(first,id,null,{kind:'notice',now:next,operational:true}).changed,false);
 assert.equal(planNarrativeReviews(first,{kind:'notice',now:next,state:{[narrativeKey('notice',old)]:'2026-11-26'}}).length,0);
 assert.equal(applyNarrativeReview(first,id,'Fornecimento de materiais de consumo',{kind:'notice',now:next,operational:true}).changed,true);
});

test('A06.2: reserva uma reconsulta de contexto antes de narrativas esgotarem orçamento CGU',async()=>{
 const root=await mkdtemp(join(tmpdir(),'observatorio-a062-budget-'));
 try{
  await mkdir(join(root,'data','months'),{recursive:true});
  await mkdir(join(root,'data','procurement'),{recursive:true});
  const contextId='158459264222026NE000321',narrativeId='158459264222026NE000322';
  const contextDate='2026-11-01',narrativeDate='2026-11-02';
  const contextDoc={id:contextId,date:contextDate,phase:1,cents:100,description:'Material administrativo'};
  const narrativeDoc={id:narrativeId,date:narrativeDate,phase:1,cents:200};
  const makePatch=(doc)=>({documents:[doc],links:[],
   coverage:{date:doc.date,phase:1,complete:true,count:1,invalid:0}});
  const month=mergeMonth(emptyMonth('2026-11'),'2026-11',
   [makePatch(contextDoc),makePatch(narrativeDoc)],new Date('2026-11-03T12:00:00Z')).data;
  month.itemsByDocument={[contextId]:[{seq:1,purchaseItem:'1',cents:100}]};
  validateMonth(month);
  await writeFile(join(root,'data','manifest.json'),JSON.stringify({
   schema_version:1,unit:'158459',status:'dados_publicados',months:['2026-11']
  }));
  await writeFile(join(root,'data','months','2026-11.json'),JSON.stringify(month));
  await writeFile(join(root,'data','procurement','contracts.json'),JSON.stringify(blankProcurement()));
  let calls=0;const observed=[];
  const budget={stopped:()=>calls>=1,snapshot:()=>({requests:calls,stopReason:calls>=1?'request_budget':null})};
  const result=await refreshNarratives({
   root,now:new Date('2026-12-12T12:00:00Z'),token:'synthetic',scope:'cgu',
   commitmentDays:1,otherPhaseDays:1,classificationDays:8,budget,
   collect:async(date,phase)=>{
    observed.push(date+'/'+phase);calls++;
    const iso=date.split('/').reverse().join('-');
    if(iso!==contextDate)throw Error('Narrativa consumiu a primeira consulta');
    return makePatch({...contextDoc,process:'23349.000001/2026-01',
     beneficiary:{type:'pj',id:'12345678000190'}});
   }
  });
  assert.deepEqual(observed,['01/11/2026/1']);
  assert.equal(result.administrativeContext.reviewedDates,1);
  assert.equal(result.administrativeContext.documentsRecovered,1);
  assert.equal(result.reviewedCommitmentDates,0);
  assert.equal(result.telemetry.stopReason,'request_budget');
  const after=JSON.parse(await readFile(join(root,'data','months','2026-11.json')));
  assert.equal(after.documents.find(d=>d.id===contextId).process,'23349.000001/2026-01');
  assert.equal(after.documents.find(d=>d.id===contextId).partyRef,'12345678000190');
  assert.equal(after.documents.length,2);
  assert.equal(after.documents.find(d=>d.id===narrativeId).description,undefined);
  assert.doesNotThrow(()=>validateMonth(after));
 }finally{await rm(root,{recursive:true,force:true});}
});

test('A06.2 conserva falhas e distingue pagina repetida, valores invalidos e parada sem expor dados',async()=>{
 const root=await mkdtemp(join(tmpdir(),'observatorio-a062-failures-'));
 try{
  await mkdir(join(root,'data','months'),{recursive:true});
  const patches=[18,19,20].map(n=>({documents:[{id:'158459000012026NE0000'+n,date:'2026-11-'+n,phase:1,cents:100}],links:[],
   coverage:{date:'2026-11-'+n,phase:1,complete:true,count:1,invalid:0}}));
  const month=mergeMonth(emptyMonth('2026-11'),'2026-11',patches,now).data;
  await writeFile(join(root,'data','manifest.json'),JSON.stringify({schema_version:1,unit:'158459',status:'dados_publicados',months:['2026-11']}));
  const path=join(root,'data','months','2026-11.json'),before=JSON.stringify(month);
  await writeFile(path,before);
  const report=await refreshNarratives({root,now,token:'synthetic',scope:'cgu',commitmentDays:3,
   collect:async date=>{
    if(date.startsWith('20'))return {...patches[2],coverage:{...patches[2].coverage,complete:false,reason:'pagina_repetida'}};
    if(date.startsWith('19'))return {...patches[1],coverage:{...patches[1].coverage,invalid:1}};
    throw Object.assign(Error('private@example.com'),{code:'CGU_BUDGET_STOP'});
   }});
  assert.equal(report.failures,3);
  assert.deepEqual(report.failureReasons,{commitment_repeated_page:1,commitment_invalid_values:1,commitment_budget_stop:1});
  assert.equal(report.reviewedCommitmentDates,0);
  assert.equal(await readFile(path,'utf8'),before);
  assert.ok(!JSON.stringify(report).includes('private@example.com'));
 }finally{await rm(root,{recursive:true,force:true});}
});

test('A06.2.1 omissao de NE bloqueia merge integral mas nao patch textual conservativo',()=>{
 const date='2026-11-18',a='158459000012026NE000011',b='158459000012026NE000012',ob='158459000012026OB000013';
 const make=(phase,documents,links=[])=>({documents,links,coverage:{date,phase,complete:true,count:documents.length,invalid:0}});
 const docs=[{id:a,date,phase:1,cents:100,process:'23349.000001/2026-01'},{id:b,date,phase:1,cents:200}];
 const month=mergeMonth(emptyMonth('2026-11'),'2026-11',[
  make(1,docs),make(3,[{id:ob,date,phase:3,cents:100,paymentLinksChecked:true}],[{from:ob,to:a,cents:100}])
 ],now).data;
 month.itemsByDocument={[a]:[{seq:1,purchaseItem:'1',cents:100}]};
 const patch=make(1,[{...docs[0],description:object,nature:{nd:'339030'}},
  {id:'158459000012026NE000014',date,phase:1,cents:900,description:object}]);
 assert.throws(()=>mergeMonth(month,month.month,[patch],now,{commitmentOwners:indexCommitmentOwners([month])}),{code:'CGU_NE_LISTING_CHANGED'});
 const owners=narrativeOwnerCounts([month]);
 const r=applyDocumentNarrativePatch(month,patch,{date,phase:1,now,owners});
 assert.equal(r.stats.matched,1);assert.equal(r.stats.notObserved,1);
 assert.equal(r.stats.knownOmitted,1);assert.equal(r.stats.sourceOnly,1);
 assert.equal(r.data.documents.find(d=>d.id===a).description,object);
 assert.equal(r.data.documents.find(d=>d.id===b).descriptionCheckedAt,undefined);
 const strip=data=>{const c=structuredClone(data);delete c.updated_at;for(const d of c.documents){delete d.description;delete d.descriptionCheckedAt;}return c;};
 assert.deepEqual(strip(r.data),strip(month));
 assert.equal(applyDocumentNarrativePatch(r.data,patch,{date,phase:1,now,owners}).changed,false);
});

test('A06.2.2 patch rejeita escopo, valor, concorrencia e contexto; texto inseguro nao vaza',()=>{
 const date='2026-11-18',ids=[1,2,3,4,5].map(n=>'158459000012026NE00002'+n);
 const docs=ids.map(id=>({id,date,phase:1,cents:100,process:'23349.000001/2026-01'}));
 const patch=documents=>({documents,links:[],coverage:{date,phase:1,complete:true,count:documents.length,invalid:0}});
 const month=mergeMonth(emptyMonth('2026-11'),'2026-11',[patch(docs)],now).data;
 const owners=narrativeOwnerCounts([month]);owners.set(ids[2],2);
 const incoming=docs.map(d=>({...d,description:object}));
 incoming[0].cents=999;incoming[1].process='23349.000002/2026-01';
 incoming[3].description='private@example.com';delete incoming[4].description;
 const args={date,phase:1,now,owners};
 const r=applyDocumentNarrativePatch(month,patch(incoming),args);
 assert.equal(r.stats.amountConflict,1);assert.equal(r.stats.contextConflict,1);assert.equal(r.stats.ambiguousOwner,1);
 assert.equal(r.stats.checkedWithoutText,2);assert.equal(r.stats.recovered,0);
 assert.ok(!JSON.stringify(r.data).includes('private@example.com'));
 assert.deepEqual(r.data.documents.map(d=>d.descriptionCheckedAt),[undefined,undefined,undefined,'2026-11-22','2026-11-22']);
 assert.throws(()=>applyDocumentNarrativePatch(month,patch([incoming[0],incoming[0]]),args),{code:'NARRATIVE_IDENTITY'});
 assert.throws(()=>applyDocumentNarrativePatch(month,patch(incoming),{...args,phase:2}),{code:'NARRATIVE_COVERAGE'});
 assert.throws(()=>applyDocumentNarrativePatch(month,patch([{...incoming[0],cents:null}]),args),{code:'NARRATIVE_IDENTITY'});
 assert.equal(month.documents.every(d=>!d.descriptionCheckedAt),true);
});

test('A06.2.2 valores invalidos financeiros conservam documento e referencia, sem publicar texto',async()=>{
 const root=await mkdtemp(join(tmpdir(),'observatorio-narrative-invalid-'));
 try{
  await mkdir(join(root,'data','months'),{recursive:true});
  const date='2026-11-18',id='158459264222026NS000014';
  const patch={documents:[{id,date,phase:2,cents:100,liquidationLinksChecked:true}],links:[{from:id,to:'158459264222026NE000014',cents:100}],coverage:{date,phase:2,complete:true,count:1,invalid:0}};
  const month=mergeMonth(emptyMonth('2026-11'),'2026-11',[patch],now).data;
  const path=join(root,'data','months','2026-11.json'),before=JSON.stringify(month);
  await writeFile(path,before);
  await writeFile(join(root,'data','manifest.json'),JSON.stringify({schema_version:1,unit:'158459',status:'dados_publicados',months:['2026-11']}));
  const r=await refreshNarratives({root,now,token:'dummy',scope:'cgu',collect:async()=>({...patch,documents:[{...patch.documents[0],cents:null,description:object}],coverage:{...patch.coverage,invalid:1}})});
  assert.deepEqual(r.failureReasons,{financial_invalid_values:1});
  assert.deepEqual(r.narrativeReview.invalidValueRows,{commitment:0,liquidation:1,payment:0});
  assert.equal(await readFile(path,'utf8'),before);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('A06.2.3 descanso temporario substitui vaga por detalhe, ignora proprietario ambiguo e valor ausente',()=>{
 const docs=[{id:'158459000012026NE000031',date:'2026-11-20',phase:1,cents:100},
  {id:'158459000012026NE000032',date:'2026-11-19',phase:1,cents:200},
  {id:'158459000012026NE000033',date:'2026-11-18',phase:1,cents:300},
  {id:'158459000012026NE000034',date:'2026-11-17',phase:1,cents:null}];
 const months=[{documents:docs},{documents:[{...docs[2],date:'2026-10-18'}]}];
 const state={[narrativeDayKey(docs[0].date,1)]:'2026-11-22'};
 const p=planCguNarrativeWork(months,{now,batch:1,state,allowDetail:true});
 assert.deepEqual(p.dates,[]);assert.equal(p.details[0].id,docs[0].id);
 assert.deepEqual(p.report,{eligibleDates:1,coolingDates:1,ambiguous:2,amountUnavailable:1,selectedDates:0,selectedDetails:1,detailCandidates:1,detailUnsupported:0,detailCooling:0,detailEligible:1});
 state[narrativeDetailKey(docs[0])]='2026-11-22';
 assert.equal(planCguNarrativeWork(months,{now,batch:1,state,allowDetail:true}).dates[0].date,docs[1].date);
 assert.equal(planCguNarrativeWork(months,{now:new Date('2026-11-29T18:00:00Z'),batch:1,state,allowDetail:true}).dates[0].date,docs[0].date);
});

test('A06.2.3/A06.2.4 liquidacao invalida descansa e detalhe oficial preserva valor e referencia',async()=>{
 const root=await mkdtemp(join(tmpdir(),'observatorio-narrative-cooldown-'));
 try{
  await mkdir(join(root,'data','months'),{recursive:true});
  const date='2026-11-18',id='158459264222026NS000015';
  const patch={documents:[{id,date,phase:2,cents:100,liquidationLinksChecked:true}],links:[{from:id,to:'158459264222026NE000015',cents:100}],coverage:{date,phase:2,complete:true,count:1,invalid:0}};
  const month=mergeMonth(emptyMonth('2026-11'),'2026-11',[patch],now).data;
  const path=join(root,'data','months','2026-11.json'),before=JSON.stringify(month),statePath=join(root,'cache.json');
  await writeFile(path,before);await writeFile(join(root,'data','manifest.json'),JSON.stringify({schema_version:1,unit:'158459',status:'dados_publicados',months:['2026-11']}));
  let calls=0;const budget={stopped:()=>false,snapshot:()=>({requests:calls})};
  const base={root,now,token:'dummy',scope:'cgu',statePath,budget,otherPhaseDays:1};
  const r=await refreshNarratives({...base,collect:async(date,phase,opts)=>{
   calls++;assert.equal(opts.deferLiquidationValues,true);
   return {...patch,documents:[{...patch.documents[0],cents:null}],coverage:{...patch.coverage,invalid:1}};
  }});
  assert.equal(r.narrativeReview.cooldownRecorded.financial,1);
  assert.equal(r.narrativeReview.requestsByStage.financial,1);
  assert.equal(await readFile(path,'utf8'),before);
  const raw=JSON.parse(await readFile(statePath,'utf8'));assert.deepEqual(Object.keys(raw),[narrativeDayKey(date,2)]);
  const second=await refreshNarratives({...base,collect:async()=>{throw Error('lista em cooldown')},
   documentDetail:async target=>{calls++;assert.equal(target,id);return {documento:id,codigoUg:'158459',fase:'Liquidacao',data:'18/11/2026',valor:1,observacao:object};}});
  assert.equal(second.otherDocumentDates,0);assert.equal(second.reviewedIndividualDocuments,1);
  const saved=JSON.parse(await readFile(path,'utf8'));
  assert.equal(saved.documents[0].description,object);assert.equal(saved.documents[0].cents,100);
  assert.deepEqual(saved.relations,month.relations);assert.deepEqual(saved.coverage,month.coverage);
  assert.equal(calls,2);
  const wrong=applyIndividualNarrative(month,{...patch.documents[0],cents:101,description:object},{target:patch.documents[0],now,owners:narrativeOwnerCounts([month])});
  assert.equal(wrong.status,'amountConflict');assert.equal(wrong.changed,false);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('A06.2.4 detalhe prioriza checkpoint antigo e não repete identidade em cooldown',()=>{
 const docs=[{id:'158459000012026NE000041',date:'2026-11-20',phase:1,cents:100},
  {id:'158459000012026NE000042',date:'2026-11-19',phase:1,cents:200},
  {id:'158459000012026NE000043',date:'2026-11-19',phase:1,cents:300}];
 const state={[narrativeDayKey(docs[0].date,1)]:'2026-11-22',[narrativeDayKey(docs[1].date,1)]:'2026-11-21'};
 const run=()=>planCguNarrativeWork([{documents:docs}],{now,batch:1,state,allowDetail:true});
 assert.equal(run().details[0].id,docs[1].id);assert.equal(run().report.detailEligible,3);
 state[narrativeDetailKey(docs[1])]='2026-11-22';
 assert.equal(run().details[0].id,docs[2].id);assert.equal(run().report.detailCooling,1);
 assert.equal(run().dates.length+run().details.length,1);
 assert.ok(!JSON.stringify(run().report).includes(docs[1].id));
});

test('A06.2.4.1 diagnóstico individual fechado não aceita fase inferida e não divulga campos',async()=>{
 const {summarizeNarrativeDetailFields,normalizeOriginalDetail}=await import('../src/recover-cgu-originals.mjs');
 const id='158459000012026NE000041',target={id,phase:1};
 const raw={documento:id,codigoUg:'158459',data:'18/11/2026',observacao:'texto privado sintético'};
 assert.deepEqual(summarizeNarrativeDetailFields(target,raw),{identity:'confirmed',phase:'not_provided'});
 assert.throws(()=>normalizeOriginalDetail(id,raw,{now}),{code:'phase_unverified'});
 assert.deepEqual(summarizeNarrativeDetailFields(target,{...raw,fase:'Liquidação'}),{identity:'confirmed',phase:'other_known_phase'});
 assert.deepEqual(summarizeNarrativeDetailFields(target,{...raw,fase:'Empenho',codigoUg:null}),{identity:'ug_not_provided',phase:'confirmed'});
 const result=summarizeNarrativeDetailFields(target,{...raw,documento:'divergente',fase:'texto privado sintético'});
 assert.deepEqual(result,{identity:'document_mismatch',phase:'unrecognized'});
 assert.ok(!JSON.stringify(result).includes('privado'));
});

test('A06.2.4.2 divergencias individuais classificadas sem alterar documento nem divulgar valores',()=>{
 const date='2026-11-18',id='158459264222026NS000015';
 const patch={documents:[{id,date,phase:2,cents:100,liquidationLinksChecked:true}],links:[{from:id,to:'158459264222026NE000015',cents:100}],coverage:{date,phase:2,complete:true,count:1,invalid:0}};
 const month=mergeMonth(emptyMonth('2026-11'),'2026-11',[patch],now).data;
 const before=structuredClone(month),target=patch.documents[0],owners=narrativeOwnerCounts([month]);
 for(const [fields,status,comparison] of [
  [{date:'2026-11-17'},'identity_unverified','date_same_month'],
  [{date:'2026-10-18'},'identity_unverified','date_other_month_same_year'],
  [{date:'2025-11-18'},'identity_unverified','date_other_year'],
  [{date:null},'identity_unverified','date_unavailable'],
  [{cents:0},'amountConflict','amount_zero_vs_nonzero'],
  [{cents:-100},'amountConflict','amount_opposite_same_magnitude'],
  [{cents:-200},'amountConflict','amount_opposite_different_magnitude'],
  [{cents:125},'amountConflict','amount_same_sign_different_magnitude'],
  [{cents:null},'amountConflict','amount_unavailable']
 ]){
  const out=applyIndividualNarrative(month,{...target,...fields,description:object},{target,now,owners});
  assert.equal(out.comparison,comparison);assert.equal(out.status,status);assert.equal(out.changed,false);
  assert.deepEqual(out.data,before);assert.deepEqual(month,before);
  assert.ok(!JSON.stringify(out.comparison).includes(id));
 }
});

test('A06.2.4.3 proveniencia de data distingue campos oficiais e aparicao local sem divulgar a data',async()=>{
 const {summarizeNarrativeProvenance}=await import('../src/recover-cgu-originals.mjs');
 const target={id:'158459000012026NE000041',date:'2026-11-18',phase:1,cents:100};
 const row={...target,date:'2026-10-18'};
 const month={documents:[target],coverage:[{date:target.date,phase:1,complete:true}]};
 const raw={data:'18/10/2026',dataEmissao:'18/10/2026',dataDocumento:'18/11/2026'};
 const months=[month,{commitmentObservations:[{id:target.id,ownerDate:target.date,date:row.date}]}];
 const before=structuredClone([target,row,month,raw,months]);
 const result=summarizeNarrativeProvenance({target,payload:raw,row,month,months,comparison:'date_other_month_same_year'});
 assert.deepEqual(result,{localCoverage:'listing_complete',sourceData:'matches_detail',sourceEmission:'matches_detail',sourceDocument:'matches_local',alternateListing:'detail_date_observed',alternateCoverage:'listing_not_complete_or_absent'});
 assert.deepEqual([target,row,month,raw,months],before);
 assert.ok(!JSON.stringify(result).includes(target.id));assert.ok(!JSON.stringify(result).includes(target.date));
 assert.equal(summarizeNarrativeProvenance({target,payload:{data:raw.data},row,month,comparison:'date_other_month_same_year'}).sourceEmission,'not_provided');
});
test('A06.2.4.3 valor indisponivel distingue lado, ausencia e falha de normalizacao, zero fica conhecido',async()=>{
 const {summarizeNarrativeProvenance}=await import('../src/recover-cgu-originals.mjs');
 const target={id:'158459264222026NS000015',date:'2026-11-18',phase:2,cents:0,valueSource:'impactos_cgu'};
 const month={documents:[target],coverage:[{date:target.date,phase:2,complete:false,reason:'consulta_individual'}]};
 const run=(payload,row,local=target)=>summarizeNarrativeProvenance({target,payload,row,month:{...month,documents:[local]},comparison:'amount_unavailable'});
 assert.deepEqual(run({}, {...target,cents:null}),{localCoverage:'partial_individual_marker',amountSide:'remote_unavailable',remoteValue:'not_provided',localValueSource:'impactos_cgu',remoteInputKind:'missing'});
 assert.equal(run({valor:'invalido'}, {...target,cents:null}).remoteValue,'not_normalized');
 assert.equal(run({valor:0},target,{...target,cents:null,valueSource:undefined}).amountSide,'local_unavailable');
 assert.equal(run({valor:null},{...target,cents:null},{...target,cents:null,valueSource:undefined}).amountSide,'both_unavailable');
});
