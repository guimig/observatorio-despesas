import {test} from 'node:test';
import assert from 'node:assert/strict';
import {R51_PURCHASE as id,focalPurchase,prioritizeFocalCatalog,prioritizeFocalResults,focalReport} from '../src/r51-focal-tender.mjs';
import {pncpAttemptKey} from '../src/pncp-recovery-control.mjs';
const now=new Date('2026-12-05T12:00:00Z'),target={pncpId:id};
const notice=n=>({pncpId:'10635424000186-1-'+String(n).padStart(6,'0')+'/2026'});
const item=(n,number=1)=>({pncpId:n.pncpId,number});
const procedure=(n,items=[])=>({pncpId:n.pncpId,items});
function fixture(){return {notices:[target],atas:[{id:id+':ata:1',procurementId:id,sequence:1}],
 details:[{ataId:id+':ata:1',files:[{seq:1,type:11}]}],
 contracts:[{source:'pncp',procurementId:id,ataControl:id+'-000001'}]};}
test('R51 exige ata, edital, documento e vinculo oficial; nao substitui amostra',()=>{
 assert.equal(focalPurchase(fixture()),target);
 for(const mutate of [
  f=>f.notices=[],f=>f.notices.push(target),f=>f.atas[0].sequence=2,
  f=>f.details[0].compras=[],f=>f.details[0].files[0].type=1,
  f=>f.details[0].files.push({seq:1,type:11}),f=>f.contracts[0].source='other',
  f=>f.contracts[0].procurementId=notice(12).pncpId,f=>f.contracts[0].ataControl='wrong'
 ]){const f=fixture();mutate(f);assert.equal(focalPurchase(f),null);}
});
test('R51 ocupa uma vaga nova sem deslocar revisoes, ampliar ou duplicar fila',()=>{
 const a=notice(1),b=notice(2),c=notice(3),plan=[a,b,c],known=[procedure(c)];
 assert.deepEqual(prioritizeFocalCatalog(plan,known,target,{now}),[a,target,c]);
 assert.deepEqual(plan,[a,b,c]);
 assert.equal(prioritizeFocalCatalog([c],known,target,{now})[0],c);
 const withTarget=[target,c];assert.equal(prioritizeFocalCatalog(withTarget,known,target,{now}),withTarget);
 assert.equal(prioritizeFocalCatalog(plan,[procedure(target)],target,{now}),plan);
});
test('R51 respeita cooldown e modo sem alvo',()=>{
 const plan=[notice(1)],state={[pncpAttemptKey('catalog',id)]:'2026-12-04'};
 assert.equal(prioritizeFocalCatalog(plan,[],target,{state,now}),plan);
 assert.equal(prioritizeFocalCatalog(plan,[],null,{state,now}),plan);
 assert.deepEqual(prioritizeFocalCatalog(plan,[],target,{state,now:new Date('2026-12-06T12:00:00Z')}),[target]);
});
test('R51 resultados pendentes reservam ate quatro vagas dentro da fila e preservam revisoes',()=>{
 const others=Array.from({length:20},(_,i)=>item(notice(100+i)));
 const review={...others[19],results:[]};others[19]=review;
 const focalItems=Array.from({length:8},(_,i)=>item(target,i+1));
 const state={[pncpAttemptKey('result',id,1)]:'2026-12-04'};
 focalItems[1]={...focalItems[1],results:[]};
 const p=[procedure(target,focalItems)],out=prioritizeFocalResults(others,p,target,{state,now});
 assert.equal(out.length,others.length);assert.equal(out.at(-1),review);
 assert.deepEqual(out.filter(i=>i.pncpId===id).map(i=>i.number).sort((a,b)=>a-b),[3,4,5,6]);
 assert.equal(new Set(out.map(i=>i.pncpId+':'+i.number)).size,out.length);
 assert.equal(others.filter(i=>i.pncpId===id).length,0);
});
test('R51 nao repete resultado confirmado nem desloca revisao quando nao ha vaga',()=>{
 const a=item(target,1),b={...item(target,2),results:[]},review={...item(notice(1)),results:[]};
 const p=[procedure(target,[a,b])];
 assert.deepEqual(prioritizeFocalResults([review],p,target,{now}),[review]);
 assert.deepEqual(prioritizeFocalResults([a,review],p,target,{now}),[a,review]);
 assert.deepEqual(prioritizeFocalResults([item(notice(2))],[procedure(target,[b])],target,{now}),[item(notice(2))]);
 assert.deepEqual(focalReport(target,p,[target],[a,review]),{eligible:true,catalogObserved:true,catalogSelected:true,
  items:2,pendingResults:1,selectedPendingResults:1,itemSupplierAttributionAuthorized:false});
});
