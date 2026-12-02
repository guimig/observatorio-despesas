import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {CAMPUS_CNPJ,REITORIA_CNPJ,normalizePncp,HttpFailure,CatalogScanFailure}
 from '../src/procurement.mjs';
import {blankProcurement,mergeProcurement,validateProcurement}
 from '../src/procurement-store.mjs';
import {planPncpDelta,applyPncpDelta} from '../src/pncp-delta.mjs';
import {planPncpRecovery,recoverPncpPending,scanRecoveryMonth}
 from '../src/recover-pncp-publications.mjs';

const NOW=new Date('2026-11-23T16:00:00Z');
const OLD_ID=REITORIA_CNPJ+'-2-000123/2026';
const UNKNOWN_ID=REITORIA_CNPJ+'-2-000999/2026';
function raw(id,{published='2026-11-10',updated='2026-11-22'}={}){
 return {
   numeroControlePNCP:id,
   orgaoEntidade:{cnpj:id.slice(0,14)},
   dataPublicacaoPncp:published,
   dataAtualizacaoGlobal:updated,
   numeroContratoEmpenho:'123/2026',
   unidadeOrgao:{codigoUnidade:'158125'},
   processo:'23349.000123/2026-18',
   valorGlobal:1000,
   tipoContrato:{nome:'Contrato (termo inicial)'},
   tipoPessoa:'PJ',niFornecedor:'12.345.678/0001-90',
   nomeRazaoSocialFornecedor:'Fornecedor Teste'
 };
}
function original(){
 return mergeProcurement(blankProcurement(),[{
   source:'pncp',month:'2026-11',status:'complete',skipped:0,
   records:[normalizePncp(raw(OLD_ID))]
 }],NOW).data;
}
function queued(){
 const old=original(),p=planPncpDelta(old,{now:NOW});
 const scans=[
   {org:REITORIA_CNPJ,from:p.from,to:p.to,complete:true,pages:1,
     records:[normalizePncp(raw(UNKNOWN_ID,{published:'2026-09-08'}))]},
   {org:CAMPUS_CNPJ,from:p.from,to:p.to,complete:true,pages:1,records:[]}
 ];
 return applyPncpDelta(old,p,scans,{now:NOW});
}
async function withCatalog(catalog,fn){
 const root=await mkdtemp(join(tmpdir(),'pncp-pending-'));
 try{
   await mkdir(join(root,'data','procurement'),{recursive:true});
   const file=join(root,'data','procurement','contracts.json');
   await writeFile(file,JSON.stringify(catalog)+'\n','utf8');
   await fn(root,file);
 }finally{await rm(root,{recursive:true,force:true});}
}
const scanned=()=>({records:[normalizePncp(raw(UNKNOWN_ID,{
 published:'2026-09-08'}))],skipped:0});

test('ID desconhecido gera pendencia por mes sem criar instrumento/NE no catalogo',()=>{
 const x=queued();
 assert.equal(x.changed,true);
 assert.equal(x.summary.unmatched,1);
 assert.equal(x.summary.newlyQueued,1);
 assert.equal(x.summary.pendingPublications,1);
 assert.equal(x.data.contracts.length,1);
 assert.deepEqual(x.data.pncpDelta.pendingPublications,[{
   id:'pncp:'+UNKNOWN_ID,publishedMonth:'2026-09'
 }]);
 assert.deepEqual(planPncpRecovery(x.data,{now:NOW}),{
   status:'ready',month:'2026-09',pendingInMonth:1,scope:'reitoria'
 });
 assert.equal(JSON.stringify(x.summary).includes(UNKNOWN_ID),false);
 assert.doesNotThrow(()=>validateProcurement(x.data));
});
test('a mesma pendencia na janela seguinte nao duplica fila de publicacoes',()=>{
 const first=queued().data;
 const following=new Date('2026-11-24T16:00:00Z');
 const p=planPncpDelta(first,{now:following});
 const next=applyPncpDelta(first,p,[
   {org:REITORIA_CNPJ,from:p.from,to:p.to,complete:true,pages:1,
     records:[normalizePncp(raw(UNKNOWN_ID,{published:'2026-09-08',updated:'2026-11-23'}))]},
   {org:CAMPUS_CNPJ,from:p.from,to:p.to,complete:true,pages:1,records:[]}
 ],{now:following});
 assert.equal(next.summary.alreadyPending,1);
 assert.equal(next.summary.newlyQueued,0);
 assert.equal(next.data.pncpDelta.pendingPublications.length,1);
});
test('recuperacao do orgao confirma o ID oficial sem fechar a competencia',async()=>{
 await withCatalog(queued().data,async(root,file)=>{
   let scans=0;
   const scanFn=async(month,{maxPages,scope})=>{
     assert.equal(month,'2026-09');
     assert.equal(maxPages,25);
     assert.equal(scope,'reitoria');
     scans++;
     return scanned();
   };
   const dry=await recoverPncpPending({root,now:NOW,scanFn,dryRun:true});
   assert.equal(dry.status,'dry_run');
   assert.equal(scans,0);
   const result=await recoverPncpPending({root,now:NOW,scanFn});
   assert.equal(result.status,'recovered');
   assert.equal(result.recoveredIds,1);
   assert.equal(result.scope,'reitoria');
   assert.equal(result.remainingPending,0);
   const data=validateProcurement(JSON.parse(await readFile(file,'utf8')));
   assert.equal(data.contracts.length,2);
   assert.deepEqual(data.contracts.map(x=>x.pncpId).sort(),[OLD_ID,UNKNOWN_ID].sort());
   assert.equal(data.pncpDelta.through,'2026-11-22');
   assert.equal(data.pncpDelta.pendingPublications,undefined);
   assert.equal(data.coverage.find(x=>x.source==='pncp'&&x.month==='2026-09').status,'partial');
   assert.equal(data.coverage.find(x=>x.source==='pncp'&&x.month==='2026-09').closedMonth,undefined);
   assert.equal(data.coverage.find(x=>x.source==='pncp'&&x.month==='2026-11').count,1);
   const again=await recoverPncpPending({root,now:NOW,scanFn});
   assert.equal(again.status,'no_pending');
   assert.equal(scans,1);
 });
});
test('404, falha de rede e IDs ausentes nao removem pendencia nem mudam arquivo',async()=>{
 await withCatalog(queued().data,async(root,file)=>{
   const before=await readFile(file,'utf8');
   const network=await recoverPncpPending({root,now:NOW,
     scanFn:async()=>{throw Error('CPF 123.456.789-00 Token privado');}});
   assert.equal(network.status,'unavailable');
   assert.equal(JSON.stringify(network).includes('123.456.789-00'),false);
   const missing=await recoverPncpPending({root,now:NOW,
     scanFn:async()=>({records:[],skipped:0})});
   assert.equal(missing.status,'unresolved_publications');
   assert.equal(missing.missingCount,1);
   const partial=await recoverPncpPending({root,now:NOW,
     scanFn:async()=>({...scanned(),skipped:1})});
   assert.equal(partial.status,'invalid_month_scan');
   assert.equal(await readFile(file,'utf8'),before);
 });
});
test('fila tem identificador completo validado, ordem definida e limite de tamanho',()=>{
 const x=queued().data;
 x.pncpDelta.pendingPublications.push({
   id:'pncp:'+OLD_ID,publishedMonth:'2026-01'
 });
 assert.throws(()=>validateProcurement(x),/Fila PNCP/);
 x.pncpDelta.pendingPublications=[{id:'pncp:2026NE000123',
   publishedMonth:'2026-09'}];
 assert.throws(()=>validateProcurement(x),/Fila PNCP/);
 x.pncpDelta.pendingPublications=[];
 assert.doesNotThrow(()=>validateProcurement(x));
});
test('limite de pendencias impede perda silenciosa de novos IDs',()=>{
 const x=original();
 const p=planPncpDelta(x,{now:NOW});
 x.pncpDelta={since:p.from,through:p.from,
   pendingPublications:Array.from({length:500},(_,i)=>({
     id:'pncp:'+REITORIA_CNPJ+'-2-'+String(i+1).padStart(6,'0')+'/2026',
     publishedMonth:'2026-09'
   }))};
 const next={from:'2026-11-20',to:'2026-11-22',initial:false};
 assert.doesNotThrow(()=>validateProcurement(x));
 assert.throws(()=>applyPncpDelta(x,next,[
   {org:REITORIA_CNPJ,from:next.from,to:next.to,complete:true,pages:1,
     records:[normalizePncp(raw(UNKNOWN_ID,{published:'2026-09-08'}))]},
   {org:CAMPUS_CNPJ,from:next.from,to:next.to,complete:true,pages:1,records:[]}
 ],{now:NOW}),e=>e.code==='pending_limit');
});

test('mudanca do mes de publicacao de ID ainda pendente exige revisao',()=>{
 const first=queued().data,now=new Date('2026-11-24T16:00:00Z');
 const p=planPncpDelta(first,{now});
 assert.throws(()=>applyPncpDelta(first,p,[
   {org:REITORIA_CNPJ,from:p.from,to:p.to,complete:true,pages:1,
     records:[normalizePncp(raw(UNKNOWN_ID,{published:'2026-10-08',
       updated:'2026-11-23'}))]},
   {org:CAMPUS_CNPJ,from:p.from,to:p.to,complete:true,pages:1,records:[]}
 ],{now}),e=>e.code==='pending_month_changed');
 assert.equal(first.pncpDelta.pendingPublications[0].publishedMonth,'2026-09');
});

test('B1: recuperação de checkpoint não elimina identidade já observada no mês nem limpa fila',async()=>{
 const existing=mergeProcurement(queued().data,[{source:'pncp',month:'2026-09',status:'complete',
  records:[normalizePncp(raw(REITORIA_CNPJ+'-2-000777/2026',{published:'2026-09-08'}))]}],NOW).data;
 await withCatalog(existing,async(root,file)=>{
  const before=await readFile(file,'utf8');
  const result=await recoverPncpPending({root,now:NOW,scanFn:async()=>scanned()});
  assert.equal(result.status,'invalid_reconciliation');assert.equal(result.reason,'listing_regression');
  assert.equal(result.changed,false);assert.equal(await readFile(file,'utf8'),before);
 });
});

function rotatingQueue(){
 const data=queued().data;
 data.pncpDelta.pendingPublications.push(
  ...[['2026-07','000991'],['2026-08','000992'],['2026-08','000993'],['2026-12','000994']]
   .map(([publishedMonth,seq])=>({id:'pncp:'+REITORIA_CNPJ+'-2-'+seq+'/2026',publishedMonth}))
 );
 data.pncpDelta.pendingPublications.sort((a,b)=>a.publishedMonth.localeCompare(b.publishedMonth)||a.id.localeCompare(b.id));
 return validateProcurement(data);
}

test('I4: rodizio diario por competencia elegivel, sem ponderar pelo numero de IDs nem consultar mes futuro',()=>{
 const data=rotatingQueue();
 const dates=[23,24,25].map(day=>new Date('2026-11-'+day+'T16:00:00Z'));
 const plans=dates.map(now=>planPncpRecovery(data,{now}));
 assert.deepEqual(new Set(plans.map(x=>x.month)),new Set(['2026-07','2026-08','2026-09']));
 assert.equal(plans.find(x=>x.month==='2026-08').pendingInMonth,2);
 assert.deepEqual(planPncpRecovery(data,{now:new Date('2026-11-23T23:59:59Z')}),
  planPncpRecovery(data,{now:new Date('2026-11-24T02:59:59Z')}));
 const future=structuredClone(data);
 future.pncpDelta.pendingPublications=future.pncpDelta.pendingPublications.filter(x=>x.publishedMonth==='2026-12');
 assert.deepEqual(planPncpRecovery(future,{now:NOW}),{status:'future_month'});
 assert.throws(()=>planPncpRecovery(data,{now:new Date(NaN)}),/Relogio invalido/);
});

test('I4: mes indisponivel nao impede recuperar outro no dia seguinte; pendencias preservadas',async()=>{
 const data=rotatingQueue(),nextDay=new Date(NOW.getTime()+86400000);
 const first=planPncpRecovery(data,{now:NOW}),second=planPncpRecovery(data,{now:nextDay});
 assert.notEqual(first.month,second.month);
 await withCatalog(data,async(root,file)=>{
  const before=await readFile(file,'utf8');let calls=0;
  const failed=await recoverPncpPending({root,now:NOW,scanFn:async(month,{maxPages})=>{
   calls++;assert.equal(month,first.month);assert.equal(maxPages,25);
   throw Error('fonte indisponivel');
  }});
  assert.equal(failed.status,'unavailable');
  assert.equal(failed.month,first.month);
  assert.equal(await readFile(file,'utf8'),before);
  const selected=data.pncpDelta.pendingPublications.filter(x=>x.publishedMonth===second.month);
  const outcome=await recoverPncpPending({root,now:nextDay,scanFn:async(month,{maxPages})=>{
   calls++;assert.equal(month,second.month);assert.equal(maxPages,25);
   return {records:selected.map(x=>normalizePncp(raw(x.id.slice(5),{published:month+'-08'}))),skipped:0};
  }});
  assert.equal(outcome.status,'recovered');
  assert.equal(outcome.month,second.month);
  assert.equal(outcome.recoveredIds,selected.length);
  assert.equal(calls,2);
  const after=validateProcurement(JSON.parse(await readFile(file,'utf8')));
  assert.deepEqual(after.pncpDelta.pendingPublications,data.pncpDelta.pendingPublications.filter(x=>x.publishedMonth!==second.month));
  assert.equal(after.pncpDelta.through,data.pncpDelta.through);
  assert.ok(after.contracts.some(x=>x.pncpId===OLD_ID));
 });
});


test('I5: recuperacao mensal classifica falhas sem alterar fila nem divulgar excecao',async()=>{
 await withCatalog(queued().data,async(root,file)=>{
   const before=await readFile(file,'utf8');
   for(const [error,reason,httpStatus,failureReason] of [
     [new HttpFailure(0,'timeout_or_abort'),'timeout_or_abort',0,'timeout_or_abort'],
     [new HttpFailure(503),'http_503',503,'http'],
     [new CatalogScanFailure('page_limit','CPF 123.456.789-00 segredo'),'page_limit',0,'page_limit']
   ]){
     error.scope='reitoria';error.page=1;
     const result=await recoverPncpPending({root,now:NOW,scanFn:async()=>{throw error;}});
     assert.deepEqual(result,{status:'unavailable',reason,month:'2026-09',
       httpStatus,failureReason,failureScope:'reitoria',failurePage:1,changed:false,pendingInMonth:1});
     assert.equal(JSON.stringify(result).includes('segredo'),false);
     assert.equal(await readFile(file,'utf8'),before);
   }
 });
});

test('I5.2: recuperacao de um orgao conserva outro e reabre fechamento sem criar duplicata',async()=>{
 const campus=normalizePncp(raw(CAMPUS_CNPJ+'-2-000333/2026',{published:'2026-09-08'}));
 const existing=mergeProcurement(queued().data,[{source:'pncp',month:'2026-09',
   status:'complete',closedMonth:true,records:[campus]}],NOW).data;
 await withCatalog(existing,async(root,file)=>{
   let calls=0;
   const result=await recoverPncpPending({root,now:NOW,scanFn:async(month,{scope})=>{
     calls++;assert.equal(scope,'reitoria');return scanned();
   }});
   assert.equal(calls,1);assert.equal(result.status,'recovered');
   const after=validateProcurement(JSON.parse(await readFile(file,'utf8')));
   assert.deepEqual(after.contracts.find(r=>r.id===campus.id),campus);
   assert.equal(after.contracts.length,3);
   assert.equal(after.coverage.find(r=>r.month==='2026-09').status,'partial');
   assert.equal(after.coverage.find(r=>r.month==='2026-09').closedMonth,undefined);
   assert.equal(after.coverage.find(r=>r.month==='2026-09').count,2);
   assert.equal(after.pncpDelta.pendingPublications,undefined);
 });
});

test('I5.2: escopo divergente nao consome fila nem modifica acervo',async()=>{
 const campus=normalizePncp(raw(CAMPUS_CNPJ+'-2-000333/2026',{published:'2026-09-08'}));
 await withCatalog(queued().data,async(root,file)=>{
   const before=await readFile(file,'utf8');
   const result=await recoverPncpPending({root,now:NOW,scanFn:async()=>({
     records:[...scanned().records,campus],skipped:0
   })});
   assert.equal(result.status,'invalid_reconciliation');
   assert.equal(result.reason,'listing_scope_conflict');
   assert.equal(await readFile(file,'utf8'),before);
 });
});

test('I5.2: fila com os dois orgaos exige consulta integral e permite fechar mes',async()=>{
 const campus=normalizePncp(raw(CAMPUS_CNPJ+'-2-000333/2026',{published:'2026-09-08'}));
 const data=queued().data;
 data.pncpDelta.pendingPublications.push({id:campus.id,publishedMonth:'2026-09'});
 data.pncpDelta.pendingPublications.sort((a,b)=>a.id.localeCompare(b.id));
 assert.equal(planPncpRecovery(data,{now:NOW}).scope,'all');
 await withCatalog(data,async(root,file)=>{
   const result=await recoverPncpPending({root,now:NOW,scanFn:async(month,{scope})=>{
     assert.equal(scope,'all');return {records:[...scanned().records,campus],skipped:0};
   }});
   assert.equal(result.status,'recovered');assert.equal(result.recoveredIds,2);
   const after=validateProcurement(JSON.parse(await readFile(file,'utf8')));
   assert.equal(after.coverage.find(r=>r.month==='2026-09').closedMonth,true);
   assert.equal(after.pncpDelta.pendingPublications,undefined);
 });
});

test('I5.2: fila exclusivamente do campus seleciona apenas seu orgao',()=>{
 const data=queued().data;
 data.pncpDelta.pendingPublications[0].id='pncp:'+CAMPUS_CNPJ+'-2-000999/2026';
 assert.equal(planPncpRecovery(data,{now:NOW}).scope,'campus');
});

test('I5.2: adaptador consulta somente CNPJ selecionado e valida identidade por escopo',async()=>{
 const requests=[];
 const fetcher=async url=>{
   const org=new URL(url).searchParams.get('cnpjOrgao');requests.push(org);
   if(org===CAMPUS_CNPJ)throw new HttpFailure(0,'timeout_or_abort');
   return {data:[raw(UNKNOWN_ID,{published:'2026-09-08'})],totalPaginas:1,totalRegistros:1};
 };
 const result=await scanRecoveryMonth('2026-09',{maxPages:25,scope:'reitoria',fetcher});
 assert.deepEqual(requests,[REITORIA_CNPJ]);
 assert.equal(result.skipped,0);assert.equal(result.records[0].id,'pncp:'+UNKNOWN_ID);
 await assert.rejects(scanRecoveryMonth('2026-09',{maxPages:25,scope:'all',fetcher}),
   e=>e.reason==='timeout_or_abort'&&e.scope==='campus');
 assert.deepEqual(requests,[REITORIA_CNPJ,CAMPUS_CNPJ]);
 const mismatch=await scanRecoveryMonth('2026-09',{maxPages:25,scope:'campus',fetcher:async()=>({
   data:[raw(UNKNOWN_ID,{published:'2026-09-08'})],totalPaginas:1,totalRegistros:1
 })});
 assert.deepEqual(mismatch,{records:[],skipped:1});
});
