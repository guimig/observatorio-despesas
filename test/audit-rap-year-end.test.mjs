import test from 'node:test';
import assert from 'node:assert/strict';
import {closingText,inClosingWindow,planClosingAudit,relatedClosingCandidates,auditClosingDocument} from '../src/audit-rap-year-end.mjs';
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
