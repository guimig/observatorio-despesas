import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseCguFreshness,fetchCguFreshness,freshnessSummary,SOURCE_URL} from '../src/cgu-freshness.mjs';
const now=new Date('2026-12-02T14:00:00Z');
const daily=(date='26/11/2026')=>'<tr><td>Tesouro Gerencial &ndash; Despesas Di&aacute;rias <small>Dados disponíveis desde 01/2014</small></td><td>Secretaria do Tesouro Nacional – STN</td><td>Diário</td><td>'+date+'</td><td>Prevista para o dia 28/11/2026 <br>Atualizando dados até 27/11/2026</td><td></td></tr>';
const budget='<tr><td>Tesouro Gerencial - Orçamento da Despesa</td><td>Secretaria do Tesouro Nacional – STN</td><td>Diário</td><td>25/11/2026</td><td>Prevista para o dia 27/11/2026</td></tr>';
const fixture=rows=>'<html><table>'+rows+'</table></html>';
test('seleciona somente despesas diárias, sem confundir atualização planejada, em processamento ou orçamento',()=>{
 const result=parseCguFreshness(fixture(budget+daily()),{now});
 assert.equal(result.status,'observed');assert.equal(result.declaredThrough,'2026-11-26');
 assert.equal(result.nextPlannedDate,'2026-11-28');assert.equal(result.processingThrough,'2026-11-27');
 assert.deepEqual(freshnessSummary(result,{now}),{status:'observed',declaredThrough:'2026-11-26',delayDays:6,plannedOverdue:true});
});
test('linha ausente ou duplicada, datas inválidas ou futuras falham de modo conservador',()=>{
 for(const body of [budget,daily()+daily(),daily('31/11/2026'),daily('03/12/2026'),daily().replace('<td>Diário</td>','<td>Mensal</td>')])assert.equal(parseCguFreshness(fixture(body),{now}).status,'unknown');
});
test('metadado vencido ou regressivo nunca autoriza conclusão nova',()=>{
 const current=parseCguFreshness(fixture(daily()),{now});
 assert.equal(freshnessSummary(current,{now:new Date('2026-12-04T14:00:00Z')}).status,'unknown');
 assert.equal(freshnessSummary(current,{now,previous:{...current,declaredThrough:'2026-11-27'}}).reason,'date_regression');
});
test('consulta pública sem credencial limita origem e valida resposta',async()=>{
 let called=0;
 const good=await fetchCguFreshness({now,fetcher:async(url,opts)=>{
  called++;assert.equal(url,SOURCE_URL);assert.equal(opts.redirect,'error');assert.deepEqual(opts.headers,{Accept:'text/html'});
  return new Response(fixture(daily()),{headers:{'Content-Type':'text/html; charset=utf-8'}});
 }});
 assert.equal(called,1);assert.equal(good.status,'observed');
 for(const fetcher of [async()=>new Response('bloqueio',{status:403}),async()=>new Response('{}',{headers:{'Content-Type':'application/json'}}),async()=>new Response('x'.repeat(2*1024*1024+1),{headers:{'Content-Type':'text/html'}}),async()=>{throw Error('segredo externo')} ]){
  const result=await fetchCguFreshness({now,fetcher});assert.equal(result.status,'unknown');assert.ok(!JSON.stringify(result).includes('segredo externo'));
 }
});
