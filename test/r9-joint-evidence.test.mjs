import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createJointEvidenceAudit} from '../src/joint-evidence-audit.mjs';
import {collectReliableImpactOrigins} from '../src/financial-relation-audit.mjs';
import {planMissingNotices} from '../src/pncp-notices-detail.mjs';
const ne=n=>({id:'158459264222024NE'+String(n).padStart(6,'0'),phase:1,date:'2024-05-01',cents:100});
const phase=(n,p,extra={})=>({id:'158459264222024'+(p===2?'NS':'OB')+String(n).padStart(6,'0'),phase:p,date:'2024-05-02',cents:100,...(p===2?{liquidationLinksChecked:true}:{paymentLinksChecked:true}),...extra});
const a=ne(1),b=ne(2),c=ne(3),d=ne(4);
const l=phase(1,2),p=phase(1,3),l2=phase(2,2),p2=phase(2,3);
const docs=[a,b,c,d,l,p,l2,p2];
const edge=(x,y,cents=100)=>({from:x.id,to:y.id,cents});
const m={month:'2024-05',documents:docs,relations:[edge(l,a),edge(p,a),edge(l2,b),edge(p2,b,99)]};
function index(){
 return {owners:new Map(docs.map(x=>[x.id,['2024-05']])),byNe:new Map([a,b,c,d].map(x=>[x.id,{issues:[]}])),
  neEdges:new Map([[a.id,[{level:'high_confidence',instrumentId:'private-marker-formal'}]],[b.id,[{level:'confirmed',instrumentId:'private-marker-formal'}]],[c.id,[{level:'confirmed',instrumentId:'private-marker-formal'},{level:'confirmed',instrumentId:'private-marker-other'}]]]),
  instruments:new Map([['private-marker-formal',{source:'pncp',kind:'Contrato'}],['private-marker-other',{source:'pncp',kind:'Empenho'}]]),
  cguEvidence:{byNe:new Map([[a.id,[{id:12}]],[b.id,[{id:12},{id:13}]]])}};
}
test('R9 conserva interseção sem converter indícios em contrato ou montante',()=>{
 const i=index();i.owners.set(d.id,['2024-05','2024-06']);
 const j=createJointEvidenceAudit({months:[m],index:i,ndEligible:new Set([a.id,b.id])});
 for(const doc of [a,b,c,d])j.observe({doc,listedYear:2024,ownYear:2024,ndResults:{nd6:{status:'matched'}}});
 const r=j.report();assert.equal(r.total.commitments,4);assert.equal(r.total.ndEligible,2);assert.equal(r.total.siopNd6SameYear,3);
 assert.equal(r.total.ndEligibleAndSiopNd6,2);assert.equal(r.total.plusBothImpactPhases,1);
 assert.deepEqual(r.total.procurementOnIntersection,{indication_only:1});
 assert.deepEqual(r.total.cguOnIntersection,{unique_cgu_contract:1});
 assert.equal(r.total.procurement.multiple_confirmed_instruments,1);
 assert.equal(r.accountingReconciled,false);assert.equal(r.monetaryAttributionAuthorized,false);
 assert.ok(!JSON.stringify(r).includes(a.id));assert.ok(!JSON.stringify(r).includes('private-marker'));
 assert.throws(()=>j.observe({doc:a,listedYear:2024,ownYear:2024,ndResults:{nd6:{status:'matched'}}}),/duplicate/);
});
test('R9 rejeita pista sem impacto, valor divergente e origem ambígua na coleta estrita',()=>{
 const copy={...m,documents:docs.map(x=>x===p?{...x,relatedIds:[c.id]}:x)};
 const s=collectReliableImpactOrigins([copy],{arithmetic:true});
 assert.deepEqual(s.get(a.id),{liquidation:1,payment:0});assert.deepEqual(s.get(b.id),{liquidation:1,payment:0});
 const reverse={...m,documents:docs.map(x=>x===c?{...x,relatedIds:[p.id]}:x)};
 assert.equal(collectReliableImpactOrigins([reverse],{arithmetic:true}).get(a.id).payment,0);
 assert.equal(collectReliableImpactOrigins([m],{arithmetic:true}).get(a.id).payment,1);
});
test('R9 reserva editais elegíveis sem ultrapassar metade dirigida nem mudar CNPJ ou recorte',()=>{
 const id=n=>'10635424000186-1-'+String(n).padStart(6,'0')+'/2024';
 const cs={contracts:Array.from({length:10},(_,i)=>({procurementId:id(i+1),process:i<5?'23349.00':'00000.00'}))};
 const targets=new Map([[id(9),10],[id(10),9],[id(8),8],['10635424000348-1-000001/2024',99]]);
 const notices={notices:[{pncpId:id(10)}]};
 const plan=planMissingNotices(cs,notices,{count:8,slot:0,relationTargets:targets});
 assert.equal(plan.length,8);assert.equal(new Set(plan).size,8);
 assert.deepEqual(plan.slice(0,2),[id(9),id(8)]);
 assert.ok(!plan.includes(id(10)));assert.ok(!plan.some(x=>x.startsWith('10635424000348')));
 assert.deepEqual(planMissingNotices(cs,notices,{count:2,slot:0,relationTargets:targets}),planMissingNotices(cs,notices,{count:2,slot:0}));
});
