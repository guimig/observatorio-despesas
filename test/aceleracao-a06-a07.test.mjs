import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planItemResults} from '../src/pncp-item-results.mjs';
import {planCommitmentChecks} from '../src/collect-pncp-commitments.mjs';
import {createTenderRequestTelemetry,summarizeTenderStock} from '../src/collect-pncp-tender-items.mjs';
import {tenderResultTarget} from '../src/item-relation-recovery.mjs';
const now=new Date('2026-12-12T12:00:00Z');
const id='10635424000186-1-000001/2026';
const item=n=>({pncpId:id,number:n,description:'Material',quantity:1,scope:'ifc_tendered'});
test('A06: dobra reserva relacional com 60 vagas, conserva revisao, fila ordinaria e unicidade',()=>{
 const all=Array.from({length:120},(_,i)=>item(i+1));
 for(let i=100;i<120;i++)all[i].results=[];
 const procedures=[{pncpId:id,items:all}];
 const targets=new Set(all.slice(60,80).map(i=>tenderResultTarget(id,i.number)));
 let legacy,report;
 const old=planItemResults(procedures,{now,slot:0,limit:60,priorityTargets:targets,report:r=>legacy=r});
 const next=planItemResults(procedures,{now,slot:0,limit:60,priorityTargets:targets,priorityLimit:8,report:r=>report=r});
 assert.equal(legacy.guidedSelected,4);assert.equal(report.guidedSelected,8);
 for(const plan of [old,next]){
  assert.equal(plan.length,60);assert.equal(new Set(plan.map(i=>i.number)).size,60);
  assert.equal(plan.filter(i=>Object.hasOwn(i,'results')).length,12);
  assert.ok(plan.some(i=>!Object.hasOwn(i,'results')&&!targets.has(tenderResultTarget(id,i.number))));
 }
 assert.throws(()=>planItemResults(procedures,{now,priorityLimit:9}),/prioridade/);
});
test('A06: alvos novos para itens sem deslocar assinaturas CGU, revisoes ou cooldown',()=>{
 const contract=(n,extra={})=>({id:'p'+n,pncpId:'10635424000186-2-'+String(n).padStart(6,'0')+'/2026',source:'pncp',kind:'Contrato (termo inicial)',number:n+'/2026',publishedMonth:'2026-11',unitCode:'158125',...extra});
 const ordinary=Array.from({length:24},(_,i)=>contract(i+1));
 const a=contract(30),b=contract(31),target=contract(32),lower=contract(33);
 const cooling=contract(34,{commitmentStatus:'unavailable',commitmentAt:'2026-12-11'});
 const older=contract(35,{commitmentStatus:'unavailable',commitmentAt:'2026-10-01'});
 const review=contract(36,{commitmentStatus:'complete',commitmentAt:'2026-10-01'});
 let report;
 const plan=planCommitmentChecks({contracts:[...ordinary,a,b,target,lower,cooling,older,review]},{
  now,count:20,relationPriority:new Map([[a.id,2],[b.id,2],[review.id,2]]),
  itemPriority:new Map([[target.id,12],[lower.id,2],[cooling.id,99],[older.id,100]]),report:r=>report=r});
 assert.equal(plan.length,20);assert.equal(new Set(plan.map(i=>i.id)).size,20);
 assert.deepEqual(plan.slice(0,3).map(i=>i.id),[a.id,b.id,target.id]);
 assert.equal(report.directed,2);assert.equal(report.freshItemReserve,1);
 assert.ok(plan.some(i=>i.id===review.id));assert.ok(!plan.some(i=>i.id===cooling.id));
});
test('A07: contabilidade de tentativas inclui retries sem expor URL, corpo ou erro',async()=>{
 let tries=0,t=0;
 const telemetry=createTenderRequestTelemetry({clock:()=>t,wait:async ms=>{t+=ms},transport:async()=>{
  t+=10;tries++;
  if(tries===1)return {status:503,ok:false};
  if(tries===2)throw Error('private_marker');
  return {status:200,ok:true,json:async()=>({data:['private_payload']})};
 }});
 const request=telemetry.request('catalog');
 assert.deepEqual(await request('https://pncp.gov.br/api/pncp/v1/example'),{data:['private_payload']});
 const report=telemetry.snapshot();
 assert.equal(report.phases.catalog.queries,1);assert.equal(report.phases.catalog.attempts,3);
 assert.deepEqual(report.phases.catalog.responses,{'503':1,transport:1,'200':1});
 assert.equal(report.phases.result.attempts,0);assert.ok(report.elapsedMs>=30);
 assert.ok(!JSON.stringify(report).includes('private'));assert.ok(!JSON.stringify(report).includes('https'));
 assert.throws(()=>telemetry.request('private'),/Fase PNCP/);
});
test('A07: resultado consultado vazio nao entra no passivo, estoque nao exporta itens',()=>{
 const stock=summarizeTenderStock({procedures:[{pncpId:id,items:[item(1),{...item(2),results:[]},{...item(3),results:[{}]}]}]});
 assert.deepEqual(stock,{catalogs:1,items:3,resultsChecked:2,resultsPending:1,resultsWithRows:1});
 assert.ok(!JSON.stringify(stock).includes(id));
});
