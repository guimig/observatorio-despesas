import {test} from 'node:test';
import assert from 'node:assert/strict';
import {officialAtaId,unitProbeKey,planArpUnitProbes,summarizeArpUnitCoverage} from '../src/arp-details.mjs';
const make=(n,items=[1,2])=>{
 const p='10635424000186-1-'+String(n).padStart(6,'0')+'/2026';
 const ata={id:p+':ata:1',procurementId:p,sequence:1};
 const compras={control:officialAtaId(ata),number:String(n).padStart(5,'0')+'/2026',manager:'158125',items:items.map(number=>({number,supplierCnpj:'11111111000111'}))};
 return {ata,detail:{ataId:ata.id,compras}};
};
const now=new Date('2026-12-03T12:00:00Z');
test('R39: reserva de dois itens no lote de seis preserva diversidade e nao duplica fornecedores de item',()=>{
 const sample=Array.from({length:8},(_,i)=>make(i+1,[1,1,2]));
 const atas=sample.map(x=>x.ata),details=sample.map(x=>x.detail),priorityIds=new Set(atas.slice(6).map(a=>a.id));
 const plan=planArpUnitProbes(atas,details,{now,priorityIds});
 assert.equal(plan.length,6);assert.equal(new Set(plan.map(t=>t.ata.id)).size,6);
 assert.ok(plan.slice(0,2).every(t=>priorityIds.has(t.ata.id)));
 assert.equal(new Set(plan.map(t=>t.key)).size,6);
 const r=summarizeArpUnitCoverage({atas,priorityIds,beforeDetails:details,plan,now});
 assert.equal(r.all.qualifiedItems,16);assert.equal(r.referenced.qualifiedItems,4);
 assert.equal(r.referenced.selected,2);assert.equal(r.referenced.positiveBefore,0);
 assert.equal(r.referenced.noPositiveAfter,4);
 assert.ok(!JSON.stringify(r).includes(atas[0].id));
 assert.throws(()=>planArpUnitProbes(atas,details,{limit:7,now}));
});
test('R39: intervalo operacional distingue ausencia de evidencia e revisao de unidade observada',()=>{
 const {ata,detail}=make(1,[1,2,3]);
 detail.unitItems=[{number:1,units:[{unitCode:'158125',registered:'1'}]}];
 const state={[unitProbeKey(ata,detail.compras,1)]:'2026-11-15',[unitProbeKey(ata,detail.compras,2)]:'2026-12-02',
  [unitProbeKey(ata,detail.compras,3)]:'2099-01-01'};
 const priorityIds=new Set([ata.id]),plan=planArpUnitProbes([ata],[detail],{now,state,priorityIds});
 assert.deepEqual(plan.map(t=>t.number),[3]);
 const after={...detail,unitItems:[...detail.unitItems,{number:3,units:[{unitCode:'158459',registered:'2'}]}]};
 const r=summarizeArpUnitCoverage({atas:[ata],priorityIds,beforeDetails:[detail],afterDetails:[after],plan,state,now});
 assert.deepEqual(r.referenced,{qualifiedAtas:1,qualifiedItems:3,positiveBefore:1,noPositiveBefore:2,eligibleWithoutPositive:1,
  deferredWithoutPositive:1,selected:1,selectedWithoutPositive:1,newlyPositive:1,newlyPositiveSelected:1,positiveAfter:2,noPositiveAfter:1});
 assert.equal(summarizeArpUnitCoverage({atas:[ata],beforeDetails:[detail],plan,state,now}).all.newlyPositive,0);
 assert.throws(()=>summarizeArpUnitCoverage({atas:[ata],beforeDetails:[detail],afterDetails:[{...after,unitItems:after.unitItems.slice(1)}],plan,state,now}),/Conservacao/);
 assert.throws(()=>summarizeArpUnitCoverage({atas:[ata],beforeDetails:[detail],afterDetails:[after],state,now}),/Conservacao/);
});
test('R39: identidade invalida nao consome vaga e a reserva nao reduz o lote geral',()=>{
 const sample=Array.from({length:4},(_,i)=>make(i+1,[1,2]));
 const atas=sample.map(x=>x.ata),details=sample.map(x=>x.detail);
 details[0]={...details[0],compras:{...details[0].compras,number:'00001'}};
 const priorityIds=new Set([atas[0].id]);
 const plan=planArpUnitProbes(atas,details,{now,priorityIds});
 assert.equal(plan.length,6);assert.equal(new Set(plan.map(t=>t.key)).size,6);
 assert.ok(plan.every(t=>t.ata.id!==atas[0].id));
 const r=summarizeArpUnitCoverage({atas,priorityIds,beforeDetails:details,plan,now});
 assert.equal(r.all.qualifiedAtas,3);assert.equal(r.referenced.qualifiedAtas,0);
 assert.equal(r.referenced.selected,0);assert.equal(r.all.noPositiveAfter,6);
});
