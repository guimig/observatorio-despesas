import {test} from 'node:test';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {emptyMonth,mergeMonth} from '../src/store.mjs';
import {refreshNarratives} from '../src/collect-public-narratives.mjs';
import assert from 'node:assert/strict';
import {compareEvidenceSnapshots,readRevisionInputs,comparePncpReferenceGaps,verifyIdenticalComparison} from '../src/compare-evidence-snapshots.mjs';
import {classificationAttemptKey,classificationAttemptCooling,planClassificationReview} from '../src/cgu-classification-review.mjs';
const now=new Date('2026-12-02T12:00:00Z');
const id=(p,n)=>'158459264222026'+p+String(n).padStart(6,'0');
const ne=id('NE',1),p=id('OB',1),q=id('OB',2),date='2026-11-01',nd={economicCategory:'3',group:'3',applicationMode:'90',element:'39'};
const doc=(id,phase,extra={})=>({id,phase,date,cents:100,...extra});
const cov=(date,phase,complete=true)=>({date,phase,complete,invalid:0});
const old={month:'2026-11',documents:[doc(ne,1,{nature:{group:'3'}}),doc(p,3)],relations:[],coverage:[cov(date,1),cov(date,2)]};
const fresh={...old,documents:[doc(ne,1,{nature:nd}),doc(p,3,{paymentLinksChecked:true}),doc(q,3)],relations:[{from:p,to:ne,cents:100}],coverage:[...old.coverage,cov(date,3),cov('2026-11-02',1)]};
const snap=(m,extra={})=>({months:[m],contracts:[],notices:[],atas:[],tender:{procedures:[]},...extra});
test('R11 distingue transições de cobertura, ND, impactos e elegibilidade em identidades comuns',()=>{
 const a=snap(old),b=snap(fresh),before=JSON.stringify([a,b]);
 const r=compareEvidenceSnapshots(a,b,{now,eligibleAfter:new Set([ne])});
 assert.deepEqual(r.coverage.days,{before:0,after:1,added:1,removed:0});
 assert.deepEqual(r.coverage.phases,{before:2,after:4,added:2,removed:0});
 assert.deepEqual(r.documents.ndByPhase,{1:{'partial>complete':1}});
 assert.deepEqual(r.documents.checkedByPhase,{3:{pending_to_checked:1}});
 assert.equal(r.documents.added,1);assert.equal(r.relations.added,1);assert.equal(r.ndEligible.added,1);
 assert.ok(!JSON.stringify(r).includes(ne));assert.equal(JSON.stringify([a,b]),before);
 const back=compareEvidenceSnapshots(b,a,{now,eligibleBefore:new Set([ne])});
 assert.equal(back.coverage.days.removed,1);assert.equal(back.documents.removed,1);assert.equal(back.relations.removed,1);
 assert.equal(back.ndEligible.removed,1);
});
test('R11 diferencia checkpoint, resultado vazio, perda e retificação de par',async()=>{
 const purchase='10635424000186-1-000001/2026',item={number:1};
 const tender=i=>({procedures:[{pncpId:purchase,items:[i]}]});
 const a=snap({...fresh,relations:[{from:p,to:ne,cents:100}]},{tender:tender(item),contracts:[{id:'c',commitmentStatus:'unavailable'}]});
 const b=snap({...fresh,relations:[{from:p,to:ne,cents:99,impactComponents:{rowCount:1}}]},{tender:tender({...item,results:[]}),contracts:[{id:'c',commitmentStatus:'complete'}]});
 const r=compareEvidenceSnapshots(a,b,{now});
 assert.equal(r.relations.changedCents,1);assert.equal(r.relations.componentsFirstObserved,1);
 assert.deepEqual(r.pncp.items.transitions,{'pending>empty':1});
 assert.deepEqual(r.pncp.contracts.transitions,{'unavailable>complete':1});
 assert.deepEqual(compareEvidenceSnapshots(b,b,{now}).pncp.items.transitions,{});
 await assert.rejects(readRevisionInputs('.', '--help',now),/SHA/);
});
test('R12 falha por data/fase tem cooldown curto sem bloquear outras fases e sem expor identidade',()=>{
 const a=doc(ne,1),b=doc(p,3),c=doc(q,3,{date:'2026-11-02'});
 const month={...old,documents:[a,b,c]};
 const state={[classificationAttemptKey(date,3)]:'2026-12-01'};
 let report;const plan=planClassificationReview([month],{now,batch:8,state,report:r=>report=r});
 assert.ok(!plan.some(x=>x.date===date&&x.phase===3));assert.ok(plan.some(x=>x.date===date&&x.phase===1));
 assert.ok(plan.some(x=>x.date===c.date&&x.phase===3));assert.equal(report.failedAttemptCooldownDates,1);
 assert.equal(classificationAttemptCooling(date,3,state,new Date('2026-12-03T12:00:00Z')),false);
 assert.equal(classificationAttemptCooling(date,3,{[classificationAttemptKey(date,3)]:'2026-12-10'},now),false);
 assert.ok(!JSON.stringify(report).includes(ne));
});

test('R12 registra falha individual real da rotina, não grava mês nem penaliza bloqueio global',async()=>{
 const root=await mkdtemp(join(tmpdir(),'observatorio-r12-')),statePath=join(root,'state.json');
 try{
  await mkdir(join(root,'data','months'),{recursive:true});
  const patch={documents:[doc(ne,1,{description:'Material de consumo para atividades acadêmicas.'})],links:[],coverage:{date,phase:1,complete:true,count:1,invalid:0}};
  const m=mergeMonth(emptyMonth('2026-11'),'2026-11',[patch],now).data;
  const file=join(root,'data','months','2026-11.json'),raw=JSON.stringify(m);
  await writeFile(file,raw);await writeFile(join(root,'data','manifest.json'),JSON.stringify({schema_version:1,unit:'158459',status:'dados_publicados',months:['2026-11']}));
  const opts={root,now,token:'dummy',scope:'cgu',commitmentDays:1,otherPhaseDays:1,classificationDays:1,statePath};
  const fail=await refreshNarratives({...opts,collect:async()=>{throw Error('indisponível')}});
  assert.equal(fail.classificationFailedAttempts,1);
  assert.equal(await readFile(file,'utf8'),raw);
  assert.equal((await refreshNarratives({...opts,dryRun:true})).classificationDates,0);
  const next={...opts,now:new Date('2026-12-04T12:00:00Z')};
  const block=await refreshNarratives({...next,collect:async()=>{throw Object.assign(Error('global'),{code:'CGU_BUDGET_STOP'})}});
  assert.equal(block.classificationFailedAttempts,0);
  assert.equal((await refreshNarratives({...next,dryRun:true})).classificationDates,1);
  const mismatch=await refreshNarratives({...next,collect:async()=>({...patch,documents:[{...patch.documents[0],cents:999}]})});
  assert.equal(mismatch.classificationUnmatchedDates,1);
  assert.equal(await readFile(file,'utf8'),raw);
  assert.equal((await refreshNarratives({...next,dryRun:true})).classificationDates,0);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('R19: pares por fase distinguem inclusões, remoções e reclassificação de identidade comum',()=>{
 const n=id('NS',2),amb=id('OB',3);
 const a=snap({...old,documents:[doc(ne,1),doc(p,3),doc(n,2),doc(amb,3),doc(amb,3)],
  relations:[{from:p,to:ne,cents:100},{from:n,to:ne,cents:100},{from:amb,to:ne,cents:100}]});
 const b=snap({...fresh,documents:[doc(ne,1),doc(p,3),doc(q,3),doc(n,2),doc(amb,3)],
  relations:[{from:q,to:ne,cents:100},{from:n,to:ne,cents:100},{from:amb,to:ne,cents:100}]});
 const r=compareEvidenceSnapshots(a,b,{now}).relations;
 assert.equal(r.added,1);assert.equal(r.removed,1);assert.equal(r.commonPhaseReclassified,1);
 assert.deepEqual(r.byPhase['3'],{before:1,after:2,added:1,removed:1,addedWithKnownOrigin:1,reclassifiedIn:1,reclassifiedOut:0});
 assert.equal(r.byPhase['2'].added,0);assert.equal(r.byPhase.other_or_ambiguous.reclassifiedOut,1);
 assert.ok(!JSON.stringify(r).includes(ne));
});
test('R19: checkpoints distinguem mês fechado, tentativa indisponível e vazio confirmado',()=>{
 const month='2025-11',later='2026-11',earlier='2025-10';
 const a=snap(old,{contractCoverage:[
  {month,source:'pncp',status:'unavailable'},
  {month:earlier,source:'compras',status:'complete',count:0,closedMonth:true}
 ],noticeCoverage:[{month,modality:6,status:'complete',count:1}]});
 const b=snap(old,{contractCoverage:[
  {month,source:'pncp',status:'complete',count:0,closedMonth:true},
  {month:later,source:'pncp',status:'unavailable'}
 ],noticeCoverage:[{month,modality:6,status:'complete',count:1,closedMonth:true},
  {month:later,modality:8,status:'partial',count:0}]});
 const r=compareEvidenceSnapshots(a,b,{now});
 assert.equal(r.pncp.contracts.added,0);
 const c=r.pncp.monthlyCoverage.contracts;
 assert.deepEqual(c.closedComplete,{before:1,after:1,added:1,removed:1});
 assert.deepEqual(c.confirmedClosedEmpty,{before:1,after:1,added:1,removed:1});
 assert.deepEqual(c.transitions,{'unavailable>closed_complete_empty':1,
  'closed_complete_empty>not_observed':1,'not_observed>unavailable':1});
 assert.equal(c.bySource.pncp.closedComplete.added,1);
 assert.equal(r.pncp.monthlyCoverage.notices.transitions['complete_unclosed>closed_complete_nonempty'],1);
 assert.equal(r.pncp.monthlyCoverage.notices.confirmedClosedEmpty.after,0);
 assert.ok(!JSON.stringify(c).includes(month));
});
test('R19: comparação de cobertura falha fechada sob ausência ou identidade duplicada',()=>{
 const a=snap(old),b=snap(old,{noticeCoverage:[]});
 assert.deepEqual(compareEvidenceSnapshots(a,b,{now}).pncp.monthlyCoverage.notices,{available:false});
 const row={month:'2026-11',modality:6,status:'complete',count:0,closedMonth:true};
 assert.throws(()=>compareEvidenceSnapshots(snap(old,{noticeCoverage:[row,row]}),b,{now}),/duplicada/);
 assert.throws(()=>compareEvidenceSnapshots(snap(old,{noticeCoverage:[{...row,count:null}]}),b,{now}),/invalido/);
});

test('I12: distingue identidade catalogada, referencia desaparecida e bloqueio liberado',()=>{
 const p='10635424000186-1-000001/2025',q='10635424000186-1-000002/2025';
 const i='10635424000186-2-000001/2025';
 const a={contracts:[{procurementId:p,ataControl:p+'-000001'},{procurementId:q}],
  notices:[],atas:[{id:q+':ata:1'}],arpDetails:[{ataId:q+':ata:1',instruments:[{pncpId:i}]}]};
 const b={contracts:[{procurementId:p,ataControl:p+'-000001'},{pncpId:i}],
  notices:[{pncpId:p,srp:true}],atas:a.atas,arpDetails:a.arpDetails};
 const r=comparePncpReferenceGaps(a,b);
 assert.equal(r.available,true);
 assert.deepEqual(r.purchases,{before:2,after:0,persistent:0,cataloged:1,referenceNotObserved:1,newReferences:0,catalogIdentityLost:0,statusTransitions:{}});
 assert.equal(r.atas.persistent,1);
 assert.deepEqual(r.atas.statusTransitions,{'blockedNotice>eligible':1});
 assert.equal(r.instruments.cataloged,1);
 assert.ok(!JSON.stringify(r).includes(p));
 assert.ok(!JSON.stringify(r).includes(i));
});
test('I12: uma nova lacuna por perda do catalogo nao e novo vinculo observado',()=>{
 const p='10635424000186-1-000001/2025',q='10635424000186-1-000002/2025';
 const a={contracts:[{procurementId:p}],notices:[{pncpId:p}],atas:[],arpDetails:[]};
 const b={contracts:[...a.contracts,{procurementId:q}],notices:[],atas:[],arpDetails:[]};
 const r=comparePncpReferenceGaps(a,b);
 assert.equal(r.purchases.catalogIdentityLost,1);
 assert.equal(r.purchases.newReferences,1);
 assert.equal(r.purchases.after,2);
 assert.deepEqual(comparePncpReferenceGaps(a,{...b,arpDetails:undefined}),{available:false});
 const same=comparePncpReferenceGaps(b,b);
 assert.equal(same.purchases.persistent,2);
 assert.equal(same.purchases.cataloged,0);
});

test('R20: distingue referências direcionais, reciprocidade, vazio e presença do documento',()=>{
 const n=id('NS',1),missing=id('OB',9);
 const a=snap({...old,documents:[doc(ne,1,{relatedIds:[n]}),doc(n,2),doc(p,3,{relatedIds:[]})]});
 const b=snap({...old,documents:[doc(ne,1,{relatedIds:[n,missing]}),doc(n,2,{relatedIds:[ne]}),doc(p,3,{relatedIds:[]})]});
 const r=compareEvidenceSnapshots(a,b,{now});
 const e=r.relatedDocuments;
 assert.deepEqual(e.directedReferences,{before:1,after:3,added:2,removed:0});
 assert.deepEqual(e.reciprocalIdentities,{before:0,after:1,added:1,removed:0});
 assert.deepEqual(e.documents.beforeStates,{not_checked:1,checked_empty:1,checked_with_refs:1,ambiguous_identity:0});
 assert.deepEqual(e.documents.transitions,{'not_checked>checked_with_refs':1});
 assert.equal(e.targetPresence.missing.added,1);assert.equal(e.targetPresence.unique.after,2);
 assert.equal(e.byDirection.ne_to_payment.added,1);assert.equal(e.byDirection.liquidation_to_ne.added,1);
 assert.equal(r.relations.added,0);
 assert.ok(!JSON.stringify(e).includes(ne));
});
test('R20: duplicação e perda de referência não viram evidência financeira nem consulta vazia',()=>{
 const n=id('NS',1);
 const a=snap({...old,documents:[doc(ne,1,{relatedIds:[n]}),doc(n,2),doc(n,2)]});
 const b=snap({...old,documents:[doc(ne,1),doc(n,2)]});
 const e=compareEvidenceSnapshots(a,b,{now}).relatedDocuments;
 assert.equal(e.documents.beforeStates.ambiguous_identity,1);
 assert.deepEqual(e.documents.transitions,{'checked_with_refs>not_checked':1,'ambiguous_identity>not_checked':1});
 assert.equal(e.directedReferences.removed,1);assert.equal(e.targetPresence.ambiguous.removed,1);
 assert.throws(()=>compareEvidenceSnapshots(a,snap({...old,documents:[doc(ne,1,{relatedIds:[ne]})]}),{now}),/Referencia documental invalida/);
});

test('R21: autocomparação exige ausência de deltas e conserva lacunas por identidade',()=>{
 const purchase='10635424000186-1-000001/2025';
 const a=snap({...old,documents:[doc(ne,1,{relatedIds:[p]}),doc(p,3)]},
  {contracts:[{id:'c',procurementId:purchase}],arpDetails:[]});
 const sha='a'.repeat(40);
 const report={schemaVersion:1,asOf:'2026-12-02',beforeRevision:sha,afterRevision:sha,
  before:{financial:{documents:2}},after:{financial:{documents:2}},
  transitions:compareEvidenceSnapshots(a,a,{now}),causalityEstablished:false,accountingReconciled:false};
 const r=verifyIdenticalComparison(report);
 assert.equal(r.ok,true);assert.equal(r.documents,2);assert.equal(r.relatedReferences,1);
 assert.deepEqual(r.pncpGaps,{purchases:1,atas:0,instruments:0});
 assert.ok(!JSON.stringify(r).includes(ne));
 for(const mutate of [
  x=>{x.afterRevision='b'.repeat(40);},
  x=>{x.after.financial.documents=3;},
  x=>{x.transitions.relatedDocuments.directedReferences.added=1;},
  x=>{x.transitions.pncp.referenceGaps.purchases.persistent=0;},
  x=>{x.transitions.documents.changes.listing_relocated=1;},
  x=>{x.accountingReconciled=true;}
 ]){
  const broken=structuredClone(report);mutate(broken);
  assert.throws(()=>verifyIdenticalComparison(broken),/Autocomparacao/);
 }
});


test('R24: distingue novos pares por origem anterior ao recorte, ausente, ambigua, incompativel e unica',()=>{
 const beforeCutoff='158459264222023NE000001',missing=id('NE',2),amb=id('NE',3),wrong=id('NE',4),bad='invalid';
 const a=snap({...old,documents:[doc(ne,1),doc(p,3),doc(amb,1),doc(amb,1),doc(wrong,2)],relations:[]});
 const b=snap({...a.months[0],relations:[ne,beforeCutoff,missing,amb,wrong,bad].map(to=>({from:p,to,cents:100}))});
 const r=compareEvidenceSnapshots(a,b,{now}).relations;
 const states={local_unique:1,before_cutoff:1,local_missing:1,local_ambiguous:1,local_incompatible:1,invalid_identity:1};
 assert.deepEqual(r.originPresence.addedStates,states);
 assert.deepEqual(r.originPresence.addedByPhase,{'3':states});
 assert.equal(r.byPhase['3'].addedWithKnownOrigin,1);
 assert.equal(r.added,6);
 assert.ok(!JSON.stringify(r).includes(beforeCutoff));assert.ok(!JSON.stringify(r).includes(ne));
});
test('R24: recuperacao de NE muda origem de par persistente, nao cria novo par',()=>{
 const missing=id('NE',2),amb=id('NE',3);
 const rel=[{from:p,to:missing,cents:100},{from:p,to:amb,cents:100},{from:p,to:ne,cents:100}];
 const a=snap({...old,documents:[doc(ne,1),doc(p,3),doc(amb,1),doc(amb,1)],relations:rel});
 const b=snap({...a.months[0],documents:[doc(ne,1),doc(p,3),doc(missing,1),doc(amb,1)],relations:rel.slice(0,2)});
 const r=compareEvidenceSnapshots(a,b,{now}).relations;
 assert.equal(r.added,0);assert.equal(r.removed,1);
 assert.deepEqual(r.originPresence.beforeStates,{local_missing:1,local_ambiguous:1,local_unique:1});
 assert.deepEqual(r.originPresence.afterStates,{local_unique:2});
 assert.deepEqual(r.originPresence.statusTransitions,{'local_missing>local_unique':1,'local_ambiguous>local_unique':1});
 assert.deepEqual(r.originPresence.removedStates,{local_unique:1});
 const back=compareEvidenceSnapshots(b,a,{now}).relations;
 assert.deepEqual(back.originPresence.statusTransitions,{'local_unique>local_missing':1,'local_unique>local_ambiguous':1});
 assert.deepEqual(back.originPresence.addedByPhase,{'3':{local_unique:1}});
});


test('R25: duas fases com a mesma NE ausente constituem uma lacuna distinta',()=>{
 const missing=id('NE',2),n=id('NS',1),earlier='158459264222023NE000001';
 const a=snap({...old,documents:[doc(p,3),doc(n,2),doc(ne,1)],relations:[]});
 const b=snap({...a.months[0],relations:[{from:p,to:missing,cents:100},{from:n,to:missing,cents:100},{from:p,to:earlier,cents:100}]});
 const r=compareEvidenceSnapshots(a,b,{now}).relations;
 assert.equal(r.originPresence.addedStates.local_missing,2);
 const g=r.distinctOriginGaps;
 assert.equal(g.after,1);assert.equal(g.newReferences,1);assert.equal(g.added,1);
 assert.deepEqual(g.distinctReferenced,{before:0,after:1,added:1,removed:0});
 assert.ok(!JSON.stringify(g).includes(missing));
 const c=snap({...b.months[0],documents:[...b.months[0].documents,doc(missing,1)]});
 const recovered=compareEvidenceSnapshots(b,c,{now}).relations.distinctOriginGaps;
 assert.equal(recovered.cataloged,1);assert.equal(recovered.after,0);
 assert.equal(compareEvidenceSnapshots(b,b,{now}).relations.distinctOriginGaps.persistent,1);
});
test('R25: desaparecimento de referencia ou perda de identidade nao equivale a recuperacao',()=>{
 const missing=id('NE',2),amb=id('NE',3),lost=id('NE',4),lostNew=id('NE',5);
 const row=to=>({from:p,to,cents:100});
 const a=snap({...old,documents:[doc(p,3),doc(lost,1),doc(lostNew,1)],relations:[row(missing),row(amb),row(lost)]});
 const b=snap({...old,documents:[doc(p,3),doc(amb,1),doc(amb,1)],relations:[row(amb),row(lost),row(lostNew)]});
 const g=compareEvidenceSnapshots(a,b,{now}).relations.distinctOriginGaps;
 assert.equal(g.before,2);assert.equal(g.after,2);assert.equal(g.referenceNotObserved,1);
 assert.equal(g.changedToUnresolved,1);assert.equal(g.cataloged,0);assert.equal(g.catalogIdentityLost,2);
 assert.equal(g.newReferences,0);
 const c=snap({...b.months[0],documents:[doc(p,3)],relations:[row(amb),row(lost),row(lostNew)]});
 const next=compareEvidenceSnapshots(b,c,{now}).relations.distinctOriginGaps;
 assert.equal(next.previouslyUnresolved,1);assert.equal(next.persistent,2);
});
