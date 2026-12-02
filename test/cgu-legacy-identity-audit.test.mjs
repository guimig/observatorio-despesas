import {test} from 'node:test';
import assert from 'node:assert/strict';
import {storedLegacyIdentityEvidence,inspectLegacyIdentity,auditLegacyIdentities} from '../src/cgu-legacy-identity-audit.mjs';
import {createCguBudget} from '../src/cgu-budget.mjs';
const now=new Date('2026-12-02T16:00:00Z'),today='2026-12-02';
const id='158459000012026NE000001',first='2026-10-09',last='2026-11-19';
const items=[{seq:1,cents:876,historyChecked:true,historyCheckedAt:'2026-11-25',
 movements:[{date:first,type:'original',cents:1000},{date:last,type:'annulment',cents:124}]}];
const make=(date,cents)=>({month:date.slice(0,7),doc:{id,date,phase:1,cents,itemsDetailVersion:2},items:structuredClone(items)});
const record={id,owners:[make(first,1000),make(last,876)],observations:[]};
const raw=(date,valor,other={})=>({documento:id,codigoUg:'158459',fase:'Empenho',data:date,valor,...other});
test('A8: evidencia temporal exige copias concordantes, historico integral e valores nas respectivas datas',()=>{
 const result=storedLegacyIdentityEvidence(record,{today});
 assert.equal(result.status,'temporal_pattern_supported');
 assert.ok(result.originalMatchesEarlier&&result.movementOnLaterDate&&result.updatedMatchesLater);
 const copy=structuredClone(record);copy.owners[1].items[0].movements[1].cents=123;
 assert.equal(storedLegacyIdentityEvidence(copy,{today}).status,'history_copies_differ');
 const unresolved=structuredClone(record);unresolved.owners[1].doc.cents=875;
 assert.equal(storedLegacyIdentityEvidence(unresolved,{today}).status,'pattern_unresolved');
 const partial=structuredClone(record);partial.owners[1].items[0].historyChecked=false;
 assert.equal(storedLegacyIdentityEvidence(partial,{today}).status,'history_pending');
});
test('A8: confronta detalhe e duas listagens sem promover origem, sem ID, valores ou datas no resultado',async()=>{
 const before=JSON.stringify(record);
 const result=await inspectLegacyIdentity(record,{now,token:'secret',
  requestDetail:async()=>raw(last,'8,76'),
  requestDay:async(d,p,page)=>page===1?[d==='09/10/2026'?raw(first,'10,00'):raw(last,'8,76')]:[]});
 assert.equal(result.detail.dateMatches,'later_owner');
 assert.equal(result.earlierListing.status,'verified');assert.equal(result.earlierListing.amountMatchesStored,true);
 assert.equal(result.laterListing.status,'verified');assert.equal(result.complete,true);
 assert.equal(JSON.stringify(record),before);
 for(const value of [id,first,last,'secret'])assert.ok(!JSON.stringify(result).includes(value));
});
test('A8: identidade divergente encerra sondagem; omissao completa nao implica exclusao; pagina repetida nao confirma',async()=>{
 let calls=0;
 const invalid=await inspectLegacyIdentity(record,{now,requestDetail:async()=>raw(first,'10,00',{codigoUg:'999999'}),
  requestDay:async()=>{calls++;return []}});
 assert.equal(invalid.detail.status,'identity_unverified');assert.equal(calls,0);
 const out=await inspectLegacyIdentity(record,{now,requestDetail:async()=>raw(first,'10,00'),
  requestDay:async d=>d==='09/10/2026'?[]:[raw(last,'8,76')]});
 assert.equal(out.earlierListing.status,'complete_no_match');
 assert.equal(out.laterListing.status,'repeated_page');assert.equal(out.complete,false);
});
test('A8: cache de sondagem usa orcamento pai e nao retira identidade da auditoria',async()=>{
 const months=record.owners.map(o=>({month:o.month,documents:[o.doc],itemsByDocument:{[id]:o.items}}));
 const state={},parent=createCguBudget({requests:20,spacingMs:0,durationMs:60000});
 const requestDetail=async(_,opts)=>{await opts.budget.beforeRequest();opts.budget.observe(200);return raw(first,'10,00');};
 const requestDay=async(d,p,page,opts)=>{await opts.budget.beforeRequest();opts.budget.observe(200);return page===1?[d==='09/10/2026'?raw(first,'10,00'):raw(last,'8,76')]:[];};
 const a=await auditLegacyIdentities(months,{now,token:'secret',parent,state,requestDetail,requestDay});
 assert.equal(a.attempted,1);assert.equal(a.result.complete,true);assert.equal(a.requests,5);
 assert.equal(parent.snapshot().requests,5);assert.equal(Object.keys(state).length,2);
 const b=await auditLegacyIdentities(months,{now,token:'secret',parent,state,requestDetail,requestDay});
 assert.equal(b.identities,1);assert.equal(b.attempted,0);assert.equal(parent.snapshot().requests,5);
 assert.ok(Object.keys(state).every(k=>/^[a-f0-9]{64}$/.test(k)));
});
