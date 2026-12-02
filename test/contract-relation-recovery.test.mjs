import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildIntegratedIndex} from '../assets/integrated-trajectory.js';
import {buildContractRelationRecovery} from '../src/contract-relation-recovery.mjs';
import {planCommitmentChecks} from '../src/collect-pncp-commitments.mjs';
import {planCguIdentityDetails,collectCguContractEvidence} from '../src/cgu-contract-evidence.mjs';
const ne='158459264222026NE000001',p='23349.000001/2026-01',cnpj='12345678000190',now=new Date('2026-12-02T15:00:00Z');
const doc={id:ne,phase:1,date:'2026-11-01',cents:100,partyRef:cnpj,process:p};
const contract=(n,extra={})=>({id:'p'+n,pncpId:'10635424000186-2-'+String(n).padStart(6,'0')+'/2026',source:'pncp',kind:'Contrato (termo inicial)',
 number:n+'/2026',publishedMonth:'2026-11',unitCode:'158125',signed:'2026-10-01',...extra});
const cgu=(n,extra={})=>({id:n,reference:'2026-10-01',number:n+'/2026',signed:'2026-10-01',unitCode:'158125',refs:[ne],...extra});
test('R6 mede impedimentos entre fontes e conserva natureza de candidato',()=>{
 const c=contract(1),s=contract(2,{kind:'Empenho',process:p,supplierCnpj:cnpj}),local=contract(3,{process:p,supplierCnpj:cnpj});
 const months=[{unit:'158459',month:'2026-11',documents:[doc],relations:[]}];
 const index=buildIntegratedIndex({months,contracts:[c,s,local],cguContracts:[cgu(1)]});
 const r=buildContractRelationRecovery(index,[c,s,local]);
 assert.equal(r.report.cgu.status.corroboration_missing,1);
 assert.deepEqual(r.report.cgu.missingIdentityFields,{process:1,supplierCnpj:1});
 assert.equal(index.cguEvidence.byCgu.size,0);assert.equal(index.neEdges.get(ne)?.some(e=>e.level==='confirmed')||false,false);
 assert.equal(r.priority.get(c.id),2);assert.equal(r.priority.get(local.id),1);assert.ok(!r.priority.has(s.id));
 assert.equal(r.report.byKind.formal_contract.instruments,2);assert.equal(r.report.byKind.commitment_substitute.instruments,1);
 assert.ok(!JSON.stringify(r.report).includes(ne));assert.ok(!JSON.stringify(r.report).includes(cnpj));
});
test('R6 separa assinatura ausente, conflito e candidato único sem nova confirmação',()=>{
 const c=contract(1,{process:p,supplierCnpj:cnpj});
 const months=[{unit:'158459',month:'2026-11',documents:[doc],relations:[]}];
 const run=row=>buildIntegratedIndex({months,contracts:[c],cguContracts:[row]}).cguEvidence;
 assert.equal(run(cgu(2)).diagnostics.status.signature_not_found,1);
 assert.equal(run(cgu(1,{signed:undefined})).diagnostics.status.signature_incomplete,1);
 assert.equal(run(cgu(1,{process:'23349.000002/2026-01'})).diagnostics.status.signature_conflict,1);
 assert.equal(run(cgu(1,{process:p,supplierCnpj:cnpj})).diagnostics.status.unique_candidate,1);
});
test('R6 reserva dentro da cota dirigida e respeita revisões, exploração e cooldown',()=>{
 const pending=Array.from({length:12},(_,i)=>contract(i+1,{kind:'Empenho',process:p,supplierCnpj:cnpj}));
 const target=contract(20),fresh=contract(21,{commitmentStatus:'unavailable',commitmentAt:'2026-12-01'});
 const reviews=[contract(22,{commitmentStatus:'complete',commitmentAt:'2026-10-01'}),contract(23,{commitmentStatus:'complete',commitmentAt:'2026-10-01'})];
 let report;
 const result=planCommitmentChecks({contracts:[...pending,target,fresh,...reviews]},{count:8,now,documents:[doc],
  relationPriority:new Map([[target.id,1],[fresh.id,2],[reviews[1].id,2]]),report:r=>{report=r;}});
 assert.equal(result.length,8);assert.equal(result[0].id,target.id);assert.ok(result.some(r=>r.id===reviews[1].id));
 assert.ok(!result.some(r=>r.id===fresh.id));assert.equal(report.directed,1);assert.equal(report.reviewDirected,1);
 assert.equal(new Set(result.map(r=>r.id)).size,8);
});
test('R6 detalhe CGU incompleto inclui assinatura/unidade, falha individual entra em cooldown',async()=>{
 const row=cgu(1,{process:p,supplierCnpj:cnpj,signed:undefined});
 assert.equal(planCguIdentityDetails([row],{},now).length,1);
 const valid=cgu(1,{process:p,supplierCnpj:cnpj});
 assert.equal(planCguIdentityDetails([valid],{},now).length,0);
 const previous={schema_version:1,unit:'158459',contracts:[cgu(1)]};
 const failed=await collectCguContractEvidence({previous,token:'test',now,request:async()=>[],requestDetail:async()=>{throw Error('unavailable');}});
 assert.equal(failed.report.identityDetails,1);
 assert.equal(planCguIdentityDetails(previous.contracts,failed.state,now).length,0);
 assert.equal(planCguIdentityDetails(previous.contracts,failed.state,new Date('2026-12-10T15:00:00Z')).length,1);
});

test('D1: alvos de consulta para itens sem instrumento qualificado nao criam arestas',()=>{
 const purchase='10635424000186-1-000001/2026';
 const target=contract(1,{kind:'Empenho',number:'2026NE000001',process:p,supplierCnpj:cnpj,procurementId:purchase});
 const m={unit:'158459',month:'2026-11',documents:[doc],relations:[],itemsByDocument:{[ne]:[{seq:1,purchaseItem:'1',cents:50},{seq:2,purchaseItem:'2',cents:50}]}};
 const run=contracts=>{const index=buildIntegratedIndex({months:[m],contracts});
  return {index,recovery:buildContractRelationRecovery(index,contracts)};};
 const a=run([target]),r=a.recovery;
 assert.equal(r.report.blockedItemInstruments.items,2);
 assert.equal(r.report.blockedItemInstruments.byReason.unique_query_target,1);
 assert.equal(r.itemPriority.get(target.id),2);
 assert.equal(a.index.neEdges.get(ne)?.some(e=>['confirmed','high_confidence','contextual_candidate'].includes(e.level))||false,false);
 assert.equal(run([target,{...target,id:'p2',pncpId:contract(2).pncpId}]).recovery.report.blockedItemInstruments.byReason.competing_targets,1);
 const other=run([{...target,procurementId:'99999999000199-1-000001/2026'}]).recovery;
 assert.equal(other.report.blockedItemInstruments.byReason.purchase_outside_scope_or_missing,1);
 assert.equal(other.itemPriority.size,0);
 assert.equal(run([]).recovery.report.blockedItemInstruments.byReason.no_administrative_target,1);
 assert.ok(!JSON.stringify(r.report).includes(ne));assert.ok(!JSON.stringify(r.report).includes(cnpj));
});
test('D1: instrumento formal concorrente bloqueia reserva e NE sem contexto nao e inferida',()=>{
 const purchase='10635424000186-1-000001/2026',target=contract(1,{process:p,supplierCnpj:cnpj,procurementId:purchase});
 const short=contract(2,{kind:'Empenho',number:'2026NE000001',process:p,supplierCnpj:cnpj,procurementId:purchase});
 const run=(contracts,document=doc)=>buildContractRelationRecovery(buildIntegratedIndex({
  months:[{unit:'158459',month:'2026-11',documents:[document],relations:[],itemsByDocument:{[ne]:[{seq:1,purchaseItem:'2',cents:100}]}}],contracts}),contracts);
 assert.equal(run([target]).itemPriority.get(target.id),1);
 assert.equal(run([target,short]).itemPriority.size,0);
 assert.equal(run([target],{...doc,process:undefined}).report.blockedItemInstruments.byReason.local_context_missing,1);
});
test('D1: cota dirigida comporta um alvo de itens sem reduzir reserva formal ou cooldown',()=>{
 const common=Array.from({length:24},(_,i)=>contract(i+1,{kind:'Empenho'}));
 const formal=contract(30),itemTarget=contract(31,{kind:'Empenho'}),fresh=contract(32,{commitmentStatus:'unavailable',commitmentAt:'2026-12-01'});
 const reviews=[contract(33,{commitmentStatus:'complete',commitmentAt:'2026-10-01'}),contract(34,{commitmentStatus:'complete',commitmentAt:'2026-10-01'})];
 let report;
 const plan=planCommitmentChecks({contracts:[...common,formal,itemTarget,fresh,...reviews]},{count:20,now,documents:[doc],
  relationPriority:new Map([[formal.id,2],[reviews[0].id,2]]),itemPriority:new Map([[itemTarget.id,12],[fresh.id,99],[reviews[1].id,50]]),report:r=>report=r});
 assert.equal(plan.length,20);assert.equal(new Set(plan.map(x=>x.id)).size,20);
 assert.equal(plan[0].id,formal.id);assert.equal(plan[1].id,itemTarget.id);
 assert.ok(!plan.some(x=>x.id===fresh.id));assert.ok(plan.some(x=>x.id===reviews[0].id));
 assert.equal(report.itemDirected,1);assert.equal(report.itemReviewDirected,0);
});
