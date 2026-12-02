import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planHistoricalReviews,prepareHistoricalReview,phaseKey,reviewHistoricalCgu,historicalEmptyCandidates} from '../src/review-cgu-history.mjs';
import {mergeMonth,emptyMonth,persistWindow,validatePublishedData} from '../src/store.mjs';
import {mkdtemp,rm,readFile,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const now=new Date('2026-11-24T16:00:00Z'),date='2024-01-02',id='158459264222024NE000001';
const ne={id,date,phase:1,cents:100};
const patch=(docs=[ne])=>({documents:docs,links:[],coverage:{date,phase:1,complete:true,count:docs.length,invalid:0}});
const m=mergeMonth(emptyMonth('2024-01'),'2024-01',[patch()],now).data;
test('prioriza NE antiga com impacto recente, preserva recorte e respeita intervalo',()=>{
 const ns={id:'158459264222026NS000001',date:'2026-11-20',phase:2,cents:50};
 const next={month:'2026-11',documents:[ns],relations:[{from:ns.id,to:id,cents:50}],coverage:[]};
 const outside={month:'2023-12',documents:[],relations:[],coverage:[{date:'2023-12-01',phase:1,complete:true,invalid:0}]};
 const selected=planHistoricalReviews([m,next,outside],{now});
 assert.equal(selected.eligible,1);assert.equal(selected.active,1);assert.equal(selected.selected[0].date,date);
 assert.equal(planHistoricalReviews([m,next],{now,state:{[phaseKey(date,1)]:'2026-11-23'}}).eligible,0);
 assert.equal(planHistoricalReviews([m,next],{now,state:{[phaseKey(date,1)]:'2026-11-19'}}).eligible,1);
});
test('revisao recusa vazio conflitante, data divergente e parcial; aceita variacao de um centavo',()=>{
 const task={date,phase:1};
 assert.equal(prepareHistoricalReview(m,task,patch([])).reason,'missing_confirmed_document');
 const incomplete=patch();incomplete.coverage.complete=false;
 assert.equal(prepareHistoricalReview(m,task,incomplete).reason,'incomplete');
 assert.equal(prepareHistoricalReview(m,task,patch([{...ne,cents:101}]),new Map([[id,'2024-01-03']])).reason,'identity_or_date_conflict');
 const good=prepareHistoricalReview(m,task,patch([{...ne,cents:101}]));
 assert.equal(good.ok,true);
 assert.equal(mergeMonth(m,'2024-01',[good.patch],now).data.documents[0].cents,101);
});
test('reconsulta identica nao regrava dados e cache impede repeticao; mudanca financeira e aplicada',async()=>{
 const root=await mkdtemp(join(tmpdir(),'review-cgu-'));
 const statePath=join(root,'state.json');
 try{
  await persistWindow(root,[patch()],new Date('2026-11-01'));
  const file=join(root,'data/months/2024-01.json'),before=await readFile(file,'utf8');
  let calls=0;
  const options={root,token:'test',now,statePath,collect:async()=>{calls++;return patch()}};
  const first=await reviewHistoricalCgu(options);
  assert.equal(first.completed,1);assert.equal(first.changedPhases,0);
  assert.equal(await readFile(file,'utf8'),before);
  assert.equal((await reviewHistoricalCgu(options)).planned,0);assert.equal(calls,1);
  const changed=await reviewHistoricalCgu({...options,statePath:undefined,collect:async()=>patch([{...ne,cents:101}])});
  assert.equal(changed.changedPhases,1);
  assert.equal((await validatePublishedData(root)).months[0].documents[0].cents,101);
 }finally{await rm(root,{recursive:true,force:true})}
});

const emptyPatch=(date,phase)=>({documents:[],links:[],coverage:{date,phase,complete:true,count:0,invalid:0}});
const emptyDay=date=>[1,2,3].map(phase=>emptyPatch(date,phase));
test('A7: sequencias de segunda a sexta atravessam fim de semana, sem presumir feriados ou coberturas parciais',()=>{
 const days=['2024-01-04','2024-01-05','2024-01-08','2024-01-10','2024-01-13'];
 const month=mergeMonth(null,'2024-01',days.flatMap(emptyDay),now).data;
 month.coverage.find(c=>c.date==='2024-01-10'&&c.phase===2).count=1;
 const map=historicalEmptyCandidates([month],{now});
 assert.deepEqual([...map],[['2024-01-04',3],['2024-01-05',3],['2024-01-08',3]]);
 const plan=planHistoricalReviews([month],{now,limit:4});
 assert.equal(plan.zeroAudit.candidateDays,3);
 assert.equal(plan.zeroAudit.eligiblePhases,9);
 assert.equal(plan.selected.filter(t=>t.emptyAudit).length,1);
 assert.equal(plan.selected.length,4);
 assert.equal(new Set(plan.selected.map(t=>t.date+'/'+t.phase)).size,4);
});
test('A7: reserva nao elimina NE ativa e nao reabre automaticamente incidente nem fim de semana',()=>{
 const auditMonth=mergeMonth(null,'2024-02',emptyDay('2024-02-01'),now).data;
 const ns={id:'158459264222026NS000001',date:'2026-11-20',phase:2,cents:50};
 const next={month:'2026-11',documents:[ns],relations:[{from:ns.id,to:id,cents:50}],coverage:[]};
 const future=mergeMonth(null,'2026-11',emptyDay('2026-11-26'),new Date('2026-12-20')).data;
 assert.equal(historicalEmptyCandidates([future],{now:new Date('2026-12-20')}).size,0);
 const plan=planHistoricalReviews([m,auditMonth,next],{now,limit:2});
 assert.equal(plan.selected.length,2);assert.ok(plan.selected.some(x=>x.active));assert.ok(plan.selected.some(x=>x.emptyAudit));
});
test('A7: vazio revisado pode revelar novo documento; reconsulta identica nao fabrica cobertura nem registro',async()=>{
 const root=await mkdtemp(join(tmpdir(),'review-empty-'));
 try{
  const d='2024-02-01';await persistWindow(root,emptyDay(d),now);
  const idByPhase={1:'158459264222024NE000021',2:'158459264222024NS000021',3:'158459264222024OB000021'};
  const result=await reviewHistoricalCgu({root,token:'fake',now,limit:2,statePath:join(root,'state.json'),
   collect:async(_,phase)=>({documents:[{id:idByPhase[phase],date:d,phase,cents:100}],links:[],coverage:{date:d,phase,complete:true,count:1,invalid:0}})});
  assert.equal(result.zeroAudit.attempted,1);assert.equal(result.zeroAudit.completed,1);
  assert.equal(result.zeroAudit.recoveredPhases,1);assert.equal(result.zeroAudit.observedDocuments,1);
  const {months}=await validatePublishedData(root);
  assert.equal(months[0].documents.length,2);
  assert.equal(historicalEmptyCandidates(months,{now}).size,0);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('A7: vagas de dias isolados e sequencias chegam aos tres exercicios mesmo sem cache',()=>{
 const months=[];
 for(const year of [2024,2025,2026]){
  const start=new Date(Date.UTC(year,1,1));
  while(start.getUTCDay()!==1)start.setUTCDate(start.getUTCDate()+1);
  const dates=[0,1,3].map(offset=>new Date(start.getTime()+offset*86400000).toISOString().slice(0,10));
  months.push(mergeMonth(null,year+'-02',dates.flatMap(emptyDay),now).data);
 }
 const yearsByKind={single:new Set(),repeated:new Set()};
 for(let offset=0;offset<18;offset++){
  const date=new Date(Date.parse('2026-12-01T15:00:00Z')+offset*86400000);
  const target=planHistoricalReviews(months,{now:date,limit:4}).selected.find(x=>x.emptyAudit);
  yearsByKind[target.emptyStreak===1?'single':'repeated'].add(target.date.slice(0,4));
 }
 assert.equal(yearsByKind.single.size,3);assert.equal(yearsByKind.repeated.size,3);
});

test('A8: revisão isola colisão canônica legada sem bloquear outras fases válidas',async()=>{
 const root=await mkdtemp(join(tmpdir(),'review-legacy-identity-'));
 try{
  const priorDate='2024-01-02',laterDate='2024-02-01';
  const original=mergeMonth(null,'2024-01',[patch()],now).data;
  const later={...ne,date:laterDate,cents:200};
  const latePatch={documents:[later],links:[],coverage:{date:laterDate,phase:1,complete:true,count:1,invalid:0}};
  const otherDate='2024-02-02',other={id:'158459264222024NS000021',date:otherDate,phase:2,cents:50};
  const otherPatch={documents:[other],links:[],coverage:{date:otherDate,phase:2,complete:true,count:1,invalid:0}};
  const feb=mergeMonth(null,'2024-02',[latePatch,otherPatch],now).data;
  await mkdir(join(root,'data','months'),{recursive:true});
  await writeFile(join(root,'data','manifest.json'),JSON.stringify({schema_version:1,unit:'158459',status:'dados_publicados',months:['2024-01','2024-02']}));
  for(const m of [original,feb])await writeFile(join(root,'data','months',m.month+'.json'),JSON.stringify(m));
  const out=await reviewHistoricalCgu({root,token:'fake',now,limit:4,statePath:join(root,'state.json'),
   collect:async(d)=>d==='02/01/2024'?patch():d==='01/02/2024'?latePatch:{...otherPatch,documents:[{...other,cents:51}]}});
  assert.equal(out.completed,1);assert.equal(out.changedPhases,1);
  assert.equal(out.failures.document_duplicate_other_date,2);
  const {months}=await validatePublishedData(root);
  assert.equal(months.flatMap(m=>m.documents).filter(d=>d.id===id).length,2);
  assert.equal(months[1].documents.find(d=>d.id===other.id).cents,51);
  assert.equal(months[0].documents[0].date,priorDate);
 }finally{await rm(root,{recursive:true,force:true});}
});
