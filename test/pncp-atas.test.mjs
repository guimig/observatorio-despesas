import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ataUrl,normalizeAta,scanAtas} from '../src/pncp-atas.mjs';
import {mergeAtas,emptyAtas,validateAtas} from '../src/pncp-atas-store.mjs';
import {planAtas,summarizeAtaCollection,prioritizeMissingAtas,runAtaCollection,summarizeAtaRecoveryProgress} from '../src/collect-pncp-atas.mjs';
import {HttpFailure} from '../src/procurement.mjs';
const id='10635424000186-1-000001/2026';
const notice={pncpId:id,srp:true,published:'2026-11-10'};
test('ata vinculada ao ID oficial da compra, sem NE inferida',async()=>{
 assert.match(ataUrl(id),/\/compras\/2026\/1\/atas$/);
 const row={sequencialAta:3,numeroAtaRegistroPreco:'270/2026',
  dataVigenciaInicio:'2026-11-01',dataVigenciaFim:'2027-10-31',cancelado:false};
 const atas=await scanAtas(notice,{fetcher:async()=>[row]});
 assert.equal(atas[0].id,id+':ata:3');
 assert.equal(atas[0].ends,'2027-10-31');
 assert.equal('commitmentRefs' in atas[0],false);
 const merged=mergeAtas(emptyAtas(),[{procurementId:id,atas}],new Date('2026-11-20'));
 assert.equal(merged.checks[0].status,'complete');
 assert.equal(validateAtas(merged).atas.length,1);
});
test('SRP sem ata retornada e consulta valida, nao irregularidade',async()=>{
 const atas=await scanAtas(notice,{fetcher:async()=>[]});
 const merged=mergeAtas(emptyAtas(),[{procurementId:id,atas}],new Date('2026-11-20'));
 assert.equal(merged.atas.length,0);
 assert.equal(merged.checks.length,1);
});
test('resposta inesperada nao e interpretada como ausencia de ata',async()=>{
 await assert.rejects(scanAtas(notice,{fetcher:async()=>({data:[{sequencialAta:1}],totalPaginas:2,totalRegistros:2})}));
 assert.equal(normalizeAta({sequencialAta:0},id),null);
});
test('planejamento incremental prioriza compras nunca consultadas',()=>{
 const other={pncpId:'10635424000186-1-000002/2026',srp:true,published:'2026-11-09'};
 const checks=[{procurementId:id,status:'complete',checkedAt:'2026-10-01'}];
 assert.deepEqual(planAtas([notice,other],checks,new Date('2026-11-20'),1).map(n=>n.pncpId),[other.pncpId]);
 assert.equal(planAtas([notice],checks,new Date('2026-10-10')).length,0);
});

test('diagnostico separa SRP sem consulta de consultas vazias',()=>{
 const summary=summarizeAtaCollection({notices:[notice,{pncpId:'10635424000186-1-000002/2026',srp:true}],
  checks:[{procurementId:id,checkedAt:'2026-11-20',status:'complete'}],atas:[]},new Date('2026-11-21'));
 assert.deepEqual({srp:summary.srp,checked:summary.checked,unqueried:summary.unqueried,
  checkedWithoutAtas:summary.checkedWithoutAtas,atas:summary.atas},
  {srp:2,checked:1,unqueried:1,checkedWithoutAtas:1,atas:0});
});

test('aceita envelope PNCP completo, mas nao aceita resposta truncada',async()=>{
 const row={sequencialAta:7,numeroAtaRegistroPreco:'7/2026'};
 const atas=await scanAtas(notice,{fetcher:async()=>({data:[row],totalPaginas:1,totalRegistros:1})});
 assert.equal(atas[0].sequence,7);
 await assert.rejects(scanAtas(notice,{fetcher:async()=>({data:[],totalPaginas:1,totalRegistros:1})}));
});

test('envelope PNCP vazio com zero paginas e zero registros e resposta completa',async()=>{
 const result=await scanAtas(notice,{fetcher:async()=>({data:[],totalPaginas:0,totalRegistros:0})});
 assert.deepEqual(result,[]);
 await assert.rejects(scanAtas(notice,{fetcher:async()=>({data:[],totalPaginas:2,totalRegistros:0})}));
});
test('rotacao permite visitar SRPs posteriores mesmo com falhas persistentes',()=>{
 const notices=Array.from({length:5},(_,i)=>({pncpId:'10635424000186-1-'+String(i+1).padStart(6,'0')+'/2026',srp:true}));
 const first=planAtas(notices,[],new Date('2026-11-21'),2,0);
 const next=planAtas(notices,[],new Date('2026-11-21'),2,2);
 assert.equal(first.length,2);
 assert.equal(next.length,2);
 assert.equal(new Set([...first,...next].map(n=>n.pncpId)).size,4);
 assert.throws(()=>planAtas(notices,[],new Date(),2,-1));
});

test('HTTP 204 PNCP convertido em envelope dados vazio nao e erro',async()=>{
 const rows=await scanAtas(notice,{fetcher:async()=>({dados:[],totalPaginas:0})});
 assert.deepEqual(rows,[]);
});

import {effectiveAtaChecks} from '../src/collect-pncp-atas.mjs';
test('reconsulta identica preserva JSON e checkpoint operacional evita repeticao',()=>{
 const first=mergeAtas(emptyAtas(),[{procurementId:id,atas:[]}],new Date('2026-10-01'));
 const now=new Date('2026-11-24');
 assert.deepEqual(mergeAtas(first,[{procurementId:id,atas:[]}],now),first);
 const checks=effectiveAtaChecks(first.checks,{[id]:'2026-11-24'},now);
 assert.equal(planAtas([notice],checks,now).length,0);
 assert.equal(planAtas([notice],effectiveAtaChecks(first.checks,{[id]:'2099-01-01'},now),now).length,1);
 const ata=normalizeAta({sequencialAta:1,numeroAtaRegistroPreco:'1/2026'},id);
 assert.equal(mergeAtas(first,[{procurementId:id,atas:[ata]}],now).atas.length,1);
});

test('B2: armazenamento de atas não aceita desaparecimento nem substituição de sequencial',()=>{
 const first=normalizeAta({sequencialAta:1,numeroAtaRegistroPreco:'1/2026'},id);
 const second=normalizeAta({sequencialAta:2,numeroAtaRegistroPreco:'2/2026'},id);
 const third=normalizeAta({sequencialAta:3,numeroAtaRegistroPreco:'3/2026'},id);
 const original=mergeAtas(emptyAtas(),[{procurementId:id,atas:[first,second]}],new Date('2026-11-20'));
 for(const atas of [[],[first],[first,third],[first,first]])
  assert.throws(()=>mergeAtas(original,[{procurementId:id,atas}],new Date('2026-12-02')),{code:'ARP_LISTING_CONFLICT'});
 assert.equal(original.atas.length,2);assert.equal(original.checks[0].checkedAt,'2026-11-20');
 const cancelled={...first,cancelled:true,cancelledAt:'2026-11-30'};
 const next=mergeAtas(original,[{procurementId:id,atas:[cancelled,second,third]}],new Date('2026-12-02'));
 assert.equal(next.atas.length,3);assert.equal(next.atas[0].cancelled,true);
});


test('R30: fila ordinaria e dirigida nao consultam atas fora do recorte ou do orgao autorizado',()=>{
 const earlier={...notice,pncpId:id.replace('2026','2023')};
 const external={...notice,pncpId:id.replace('10635424000186','12345678000190')};
 const campus={...notice,pncpId:id.replace('10635424000186','10635424000348')};
 const malformed={...notice,pncpId:'invalid/2026'};
 const all=[notice,earlier,external,campus,malformed],now=new Date('2026-12-03T12:00:00Z');
 const ordinary=planAtas(all,[],now,24);
 assert.deepEqual(ordinary,[notice]);
 const contracts=all.map(n=>({ataControl:n.pncpId+'-000001'}));
 assert.deepEqual(prioritizeMissingAtas(all,all,[],contracts,24).plan,[notice]);
});
test('R30: restricao global conserva sucessos e distingue ata parcialmente recuperada de adiada',async()=>{
 const make=n=>({...notice,pncpId:id.replace('000001',String(n).padStart(6,'0'))});
 const a=make(1),b=make(2),c=make(3),plan=[a,b,c];
 const missing=new Map([[a.pncpId,new Set([a.pncpId+':ata:1',a.pncpId+':ata:2'])],
  [b.pncpId,new Set([b.pncpId+':ata:1'])],[c.pncpId,new Set([c.pncpId+':ata:1'])]]);
 for(const status of [401,403,429]){
  const calls=[];
  const r=await runAtaCollection(plan,{previousAtas:[],missing,scan:async n=>{
   calls.push(n.pncpId);
   if(n===a)return [normalizeAta({sequencialAta:1},a.pncpId)];
   throw new HttpFailure(status);
  }});
  assert.deepEqual(calls,[a.pncpId,b.pncpId]);assert.equal(r.attempted,2);
  assert.equal(r.failed,1);assert.equal(r.deferred,1);assert.equal(r.stopReason,'http_'+status);
  assert.deepEqual(r.failureReasons,{['http_'+status]:1});
  const persisted=mergeAtas(emptyAtas(),r.results,new Date('2026-12-03'));
  const report=summarizeAtaRecoveryProgress(plan,missing,r.attempted,persisted.atas);
  assert.deepEqual(report,{targetedPurchases:3,targetedReferences:4,attemptedTargetedPurchases:2,attemptedReferences:3,
   recoveredReferences:1,unresolvedAttemptedReferences:2,deferredTargetedPurchases:1,deferredReferences:1,
   fullyRecoveredPurchases:0,partiallyRecoveredPurchases:1,unresolvedPurchases:1});
  assert.ok(!JSON.stringify(report).includes(a.pncpId));
 }
});
test('R30: rejeita omissao de ata anterior e retorno sem referencia esperada; timeout nao vira HTTP 0',async()=>{
 const make=n=>({...notice,pncpId:id.replace('000001',String(n).padStart(6,'0'))});
 const a=make(1),b=make(2),c=make(3),d=make(4);
 const previous=normalizeAta({sequencialAta:1},a.pncpId);
 const missing=new Map([[b.pncpId,new Set([b.pncpId+':ata:1'])],[d.pncpId,new Set([d.pncpId+':ata:1'])]]);
 const r=await runAtaCollection([a,b,c,d],{previousAtas:[previous],missing,scan:async n=>{
  if(n===a||n===b)return [normalizeAta({sequencialAta:2},n.pncpId)];
  if(n===c)throw new HttpFailure(0,'timeout_or_abort');
  return [normalizeAta({sequencialAta:1},d.pncpId)];
 }});
 assert.equal(r.attempted,4);assert.equal(r.failed,3);assert.equal(r.results.length,1);
 assert.equal(r.stopReason,null);assert.deepEqual(r.failureReasons,{previous_ata_omitted:1,referenced_ata_not_returned:1,timeout_or_abort:1});
 const report=summarizeAtaRecoveryProgress([a,b,c,d],missing,4,[previous,...r.results[0].atas]);
 assert.equal(report.recoveredReferences,1);assert.equal(report.unresolvedAttemptedReferences,1);
 assert.equal(report.fullyRecoveredPurchases,1);assert.equal(report.unresolvedPurchases,1);
});
