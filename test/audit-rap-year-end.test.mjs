import test from 'node:test';
import assert from 'node:assert/strict';
import {closingText,inClosingWindow,planClosingAudit,relatedClosingCandidates,auditClosingDocument,runClosingAudit,closingReviewed,closingRoundsUsed,MAX_CLOSING_ROUNDS} from '../src/audit-rap-year-end.mjs';
const ns=(y,n)=>'15845926422'+y+'NS'+String(n).padStart(6,'0');
const ne='158459264222025NE000001';
test('encerramento distingue mencao de inscricao de outros textos, sem reproduzi-los',()=>{
 assert.equal(closingText({observacao:'INSCRIÇÃO DE EMPENHOS EM RESTOS A PAGAR NÃO PROCESSADOS'}),'inscription_mention');
 assert.equal(closingText({observacao:'Pagamento de restos a pagar'}),'other_rap_mention');
 assert.equal(closingText({observacao:'Inscrição em curso'}),'other_text');
 assert.equal(closingText({}),'no_text');
 assert.ok(inClosingWindow('2026-01-15',2025));
 assert.ok(!inClosingWindow('2026-01-16',2025));
 assert.ok(!inClosingWindow('2025-02-30',2024));
});
test('plano prioriza 31 de dezembro, exclui identidades ambiguas e datas fora da janela',()=>{
 const docs=[{id:ns(2025,1),date:'2025-12-31',phase:2},{id:ns(2025,2),date:'2025-12-30',phase:2},
 {id:ns(2026,3),date:'2026-01-16',phase:2},{id:ns(2025,4),date:'2025-12-31',phase:2},
 {id:ns(2025,4),date:'2025-12-31',phase:2},{id:ne,date:'2025-12-01',phase:1}];
 const m=[{documents:docs,coverage:[{phase:2,date:'2025-12-31',complete:true}]}];
 const p=planClosingAudit(m,{comparison:{histories:[{id:ne}]}});
 assert.deepEqual(p.samples.map(x=>x.id),[ns(2025,1),ns(2025,2)]);
 assert.equal(p.counts[2025].completeListingDays,1);
 assert.equal(p.counts[2025].selectedNotes,1);
 assert.ok(!JSON.stringify(p.counts).includes(ne));
});
test('referencias relacionadas nao presumem data, excluem UG e duplicidade',()=>{
 const id=ns(2025,1),next=ns(2026,2),old=ns(2025,3);
 const owners=new Map([[old,[{phase:2,date:'2025-11-01'}]],[id,[{},{}]]]);
 assert.deepEqual(relatedClosingCandidates([{documento:id},{documento:old},{documento:next},{documento:next},{documento:'158125264222025NS000001'}],2025,owners,new Set()),[next]);
});
test('detalhe validado e impacto explicito nao viram saldo; falha nao vira zero',async()=>{
 const id=ns(2025,1),sample={id,originYear:2025,source:'closing_calendar'};
 const raw={documento:id,codigoUg:'158459',fase:'Liquidação',data:'31/12/2025',valor:'0,00',observacao:'INSCRICAO EM RESTOS A PAGAR'};
 const result=await auditClosingDocument(sample,{now:new Date('2026-11-30'),detail:async()=>raw,
 impacts:async()=>({ok:true,links:[{to:ne,impactComponents:{repeatedRows:0,rpInscribedCents:100,rpCancelledCents:0,rpPaidCents:null}}]}),targetNotes:new Set([ne])});
 assert.equal(result.detail,'verified');assert.equal(result.text,'inscription_mention');
 assert.equal(result.targetInscriptionNonzero,1);assert.equal(result.fields.rpPaidCents.unavailable,1);
 assert.ok(!JSON.stringify(result).includes(ne));assert.ok(!JSON.stringify(result).includes('INSCRICAO'));
 const fail=await auditClosingDocument(sample,{now:new Date('2026-11-30'),detail:async()=>raw,impacts:async()=>({ok:false})});
 assert.equal(fail.impacts,'unavailable');assert.equal(fail.fields,undefined);
 const wrong=await auditClosingDocument(sample,{now:new Date('2026-11-30'),detail:async()=>({...raw,codigoUg:'158125'}),impacts:async()=>{throw Error('must not query')}});
 assert.equal(wrong.detail,'unavailable');assert.equal(wrong.impacts,'not_checked');
});


test('auditoria de encerramento aguarda listagem integral e nao usa HTTP antes dela',async()=>{
 const budget={stopped:()=>false,snapshot:()=>({requests:0})};
 const state={};const r=await runClosingAudit([],{state,budget,comparison:{histories:[]},
  request:async()=>{throw Error('nao consultar');},detail:async()=>{throw Error('nao consultar');}});
 assert.equal(r.campaign.status,'waiting_for_listing');assert.equal(r.budget.requests,0);
 assert.equal(closingRoundsUsed(state),0);
});
test('auditoria amplia referencias, evita repetidos e limita campanha a tres rodadas',async()=>{
 const {createCguBudget}=await import('../src/cgu-budget.mjs');
 const {stateKey}=await import('../src/operational-state.mjs');
 const d=ns(2025,101),other=ns(2025,102),outside=ns(2025,103),unknown=ns(2026,104);
 const coverage=[2024,2025].flatMap(y=>Array.from({length:20},(_,i)=>({
  date:new Date(Date.UTC(y,11,27+i)).toISOString().slice(0,10),phase:2,complete:true,invalid:0,count:0})));
 const months=[{documents:[{id:d,phase:2,date:'2025-12-31'},{id:other,phase:2,date:'2025-12-30'},{id:ne,phase:1}],coverage}];
 const comparison={histories:[{id:ne}]},state={},queried=[];
 const budget=()=>createCguBudget({requests:48,spacingMs:0});
 const execute=()=>runClosingAudit(months,{comparison,state,budget:budget(),now:new Date('2026-11-30T15:00:00Z'),
  request:async(url,{budget:b})=>{await b.beforeRequest();b.observe(200);return [d,other,outside,unknown].map(documento=>({documento}));},
  detail:async(id,{budget:b})=>{await b.beforeRequest();b.observe(200);queried.push(id);
   return {documento:id,codigoUg:'158459',fase:'Liquidação',data:id===outside?'01/11/2025':id===unknown?'02/01/2026':'31/12/2025',valor:'0,00'};},
  impacts:async(id,{budget:b})=>{await b.beforeRequest();b.observe(200);return {ok:true,links:[]};}});
 const first=await execute();
 assert.equal(first.related.selected,2);assert.equal(first.documents.length,4);assert.equal(first.campaign.roundsUsed,1);
 assert.ok([d,other,outside,unknown].every(id=>closingReviewed(id,2025,state)));
 assert.equal(new Set(queried).size,4);
 const next=await execute();assert.equal(next.documents.length,0);assert.equal(queried.length,4);
 await execute();assert.equal(closingRoundsUsed(state),MAX_CLOSING_ROUNDS);
 const stopped=await execute();assert.equal(stopped.campaign.status,'round_limit');assert.equal(stopped.budget.requests,0);
 assert.ok(Object.keys(state).every(k=>/^[a-f0-9]{64}$/.test(k)));
 assert.ok(!JSON.stringify(first).includes(ne));
 // Marca de execucao nao substitui nenhum valor ou registro canonico.
 assert.ok(validKey(stateKey(['rap-closing-audit-v2','round',0])));
 function validKey(k){return typeof state[k]==='string';}
});
test('evidencia de inscricao encerra campanha para revisao, sem afirmar saldo',async()=>{
 const {createCguBudget}=await import('../src/cgu-budget.mjs');
 const id=ns(2025,200),state={},coverage=[2024,2025].flatMap(y=>Array.from({length:20},(_,i)=>({
  date:new Date(Date.UTC(y,11,27+i)).toISOString().slice(0,10),phase:2,complete:true,invalid:0,count:0})));
 const months=[{documents:[{id,phase:2,date:'2025-12-31'}],coverage}];
 const options={state,comparison:{histories:[]},now:new Date('2026-11-30T15:00:00Z'),
  detail:async(_, {budget})=>{await budget.beforeRequest();budget.observe(200);
   return {documento:id,codigoUg:'158459',fase:'Liquidação',data:'31/12/2025',valor:'0,00',observacao:'INSCRICAO EM RESTOS A PAGAR'};},
  impacts:async()=>({ok:true,links:[]})};
 const r=await runClosingAudit(months,{...options,budget:createCguBudget({requests:48,spacingMs:0})});
 assert.equal(r.campaign.status,'evidence_found');
 const next=await runClosingAudit(months,{...options,budget:createCguBudget({requests:48,spacingMs:0})});
 assert.equal(next.budget.requests,0);assert.equal(next.campaign.status,'evidence_found');
});


test('transicao do backfill para auditoria e temporaria, segura e sem cron',async()=>{
 const {readFile}=await import('node:fs/promises');
 const workflow=await readFile(new URL('../.github/workflows/diagnosticar-duplicidades-rap.yml',import.meta.url),'utf8');
 assert.match(workflow,/workflow_run:\n\s+workflows: \['Recuperar historico CGU - Observatorio'\]\n\s+types: \[completed\]\n\s+branches: \[main\]/);
 assert.match(workflow,/github\.event\.workflow_run\.conclusion == 'success'/);
 assert.match(workflow,/github\.event\.workflow_run\.head_repository\.full_name == github\.repository/);
 assert.match(workflow,/startsWith\(github\.event\.workflow_run\.updated_at, '2026-12-03'\)/);
 assert.doesNotMatch(workflow,/^\s+schedule:|^\s+- cron:/m);
 assert.match(workflow,/group: observatorio-coleta-cgu/);
 assert.match(workflow,/permissions:\n\s+contents: read/);
 assert.match(workflow,/ref: main\n\s+persist-credentials: false/);
 assert.match(workflow,/steps\.closing_state\.outputs\.changed == 'true'/);
});
