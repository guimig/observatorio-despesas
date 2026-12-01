import {test} from 'node:test';
import assert from 'node:assert/strict';
import {auditNdPilot} from '../src/audit-nd-pilot.mjs';
import {buildNdPilot,createNdPilotSession,formatNdCents} from '../assets/nd-pilot.js';
import {auditExpenseNature} from '../src/audit-expense-nature.mjs';
const today='2026-03-01';
const nature={economicCategory:'3 - Corrente',group:'3 - ODC',applicationMode:'90 - Direta',element:'39 - Serviços'};
const ne=(n,overrides={})=>({id:'158459000012025NE'+String(n).padStart(6,'0'),phase:1,date:'2025-01-02',cents:100,itemsDetailVersion:2,nature,...overrides});
const item=(seq,sub,cents,movements)=>({seq,sub,cents,historyChecked:true,historyCheckedAt:'2026-02-28',movements});
const m=(date,type,cents)=>({date,type,cents});
function fixture(){
 const a=ne(1),b=ne(2,{nature:{group:'3'}}),c=ne(3),nl={...a,phase:2,id:'158459000012025NS000001'};
 const items=[item(1,'01',60,[m('2025-01-02','original',50),m('2025-02-01','reinforcement',30),m('2026-01-02','cancellation',20)]),
 item(2,'00',40,[m('2025-01-02','original',40)])];
 const month={month:'2025-01',documents:[a,b,c,nl],itemsByDocument:{[a.id]:items,[b.id]:[item(1,'16',100,[m('2025-01-02','original',100)])]}};
 const later={month:'2026-01',documents:[],commitmentObservations:[]};
 const entries=[a,b,c,nl,a].map(doc=>({doc,data:month}));
 return {a,b,c,nl,items,month,later,entries,months:[month,later],expectedMonths:['2025-01','2026-01'],today};
}
test('piloto soma somente NEs elegíveis, sem duplicidade ou exigência de NDD',()=>{
 const f=fixture(),r=buildNdPilot(f);
 assert.equal(r.status,'available');assert.equal(r.commitments,3);assert.equal(r.eligible,1);assert.equal(r.items,2);
 assert.equal(r.excluded.classification_incomplete,1);assert.equal(r.excluded.not_collected,1);
 assert.equal(r.groups.length,1);
 const g=r.groups[0];assert.equal(g.year,'2025');assert.equal(g.code,'339039');assert.equal(g.initial,90n);
 assert.equal(g.issueYearNet,120n);assert.equal(g.priorYearCancellation,20n);assert.equal(g.updated,100n);
 assert.equal(g.members.length,1);assert.equal(g.members[0].referenceCents,100);
 assert.equal(r.months.find(m=>m.month==='2026-01').netMovement,-20n);
 assert.equal(r.months.reduce((n,m)=>n+m.netMovement,0n),g.updated);
 const index={docs:new Map(f.month.documents.map(d=>[d.id,d])),owners:new Map(f.month.documents.map(d=>[d.id,['a']])),
 byNe:new Map(Object.entries(f.month.itemsByDocument).map(([id,items])=>[id,{items}])),observations:new Map()};
 const audit=auditExpenseNature({index,today}).years[0].ndd.monetaryPreflight;
 assert.equal(audit.ndTechnicalCandidates,r.eligible);assert.equal(audit.ndTechnicalCandidateItems,r.items);
 assert.equal(audit.technicalCandidates,0);
});
test('piloto bloqueia fases, filtros de item e acervo publicado não carregado',()=>{
 const f=fixture();
 assert.equal(buildNdPilot({...f,filters:{ndd:['x']}}).status,'item_filter_active');
 assert.equal(buildNdPilot({...f,filters:{subelement:['x']}}).status,'item_filter_active');
 assert.equal(buildNdPilot({...f,phase:'2'}).status,'phase_not_applicable');
 assert.equal(buildNdPilot({...f,loading:true}).status,'loading');
 const incomplete=buildNdPilot({...f,months:[f.month]});
 assert.equal(incomplete.status,'catalog_not_loaded');assert.equal(incomplete.loaded,1);assert.equal(incomplete.expected,2);
 assert.deepEqual(incomplete.groups,[]);
});
test('piloto verifica identidades e referências também fora do recorte selecionado',()=>{
 const f=fixture();
 const duplicate=buildNdPilot({...f,months:[f.month,{...f.later,documents:[f.a]}]});
 assert.equal(duplicate.status,'no_eligible_commitments');assert.equal(duplicate.excluded.ambiguous_identity,1);
 const conflict=buildNdPilot({...f,months:[f.month,{...f.later,commitmentObservations:[{id:f.a.id,date:f.a.date,ownerDate:f.a.date,cents:99}]}]});
 assert.equal(conflict.status,'no_eligible_commitments');assert.equal(conflict.excluded.ambiguous_or_invalid_reference,1);
 const onlyExcluded=buildNdPilot({...f,entries:[{doc:f.b,data:f.month}]});
 assert.equal(onlyExcluded.status,'no_eligible_commitments');assert.deepEqual(onlyExcluded.groups,[]);
});
test('formata centavos BigInt sem perder precisão',()=>{
 assert.equal(formatNdCents(1234567890123456789n),'R$ 12.345.678.901.234.567,89');
 assert.equal(formatNdCents(-20n),'− R$ 0,20');
 assert.equal(formatNdCents(null),'Indisponível');
});

test('sessao reaproveita gates sem reutilizar resultado de filtros e bloqueios',()=>{
 const f=fixture(),session=createNdPilotSession(f);
 assert.equal(session.run({entries:f.entries,filters:{ndd:['x']}}).status,'item_filter_active');
 assert.equal(session.stats().evaluatedIdentities,0);
 const first=session.run({entries:f.entries});
 assert.deepEqual(first,buildNdPilot(f));
 assert.equal(session.stats().evaluatedIdentities,3);
 const partial=session.run({entries:[{doc:f.b,data:f.month}]});
 assert.equal(partial.status,'no_eligible_commitments');assert.equal(partial.commitments,1);
 assert.equal(session.stats().evaluatedIdentities,3);
 const filtered=session.run({entries:[{doc:f.a,data:f.month}]});
 assert.equal(filtered.eligible,1);assert.equal(filtered.groups[0].updated,100n);
 assert.equal(session.stats().evaluatedIdentities,3);
 const changed=createNdPilotSession({...f,months:[f.month,{...f.later,commitmentObservations:[{id:f.a.id,date:f.a.date,ownerDate:f.a.date,cents:99}]}]});
 assert.equal(changed.run({entries:f.entries}).eligible,0);
 assert.equal(session.run({entries:f.entries}).eligible,1);
});
test('auditoria real mede paridade e nao registra identificadores ou valores',()=>{
 const f=fixture(),index={docs:new Map(f.month.documents.map(d=>[d.id,d])),owners:new Map(f.month.documents.map(d=>[d.id,['a']])),
 byNe:new Map(Object.entries(f.month.itemsByDocument).map(([id,items])=>[id,{items}])),observations:new Map()};
 const natureAudit=auditExpenseNature({index,today});
 const r=auditNdPilot({months:f.months,natureAudit,today});
 assert.equal(r.parity,true);assert.equal(r.conservation,true);assert.equal(r.eligible,1);
 assert.equal(r.evaluatedIdentities,3);assert.equal(r.newEligibilityChecksOnYearQueries,0);
 assert.equal(r.publishedMonths,2);assert.ok(r.compactJsonBytes>0);
 assert.ok(r.timing.coldMs>=0);assert.ok(r.timing.warmYearQueriesMs>=0);
 assert.ok(!JSON.stringify(r).includes(f.a.id));
 assert.ok(!JSON.stringify(r).includes('referenceCents'));
 assert.throws(()=>auditNdPilot({months:f.months,natureAudit:{years:[]},today}));
 assert.equal(auditNdPilot({months:[],natureAudit,today}).parity,null);
});
