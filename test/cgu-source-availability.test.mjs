import test from 'node:test';
import assert from 'node:assert/strict';
import {SOURCE_URL,parseExpenseSourceHtml,observeExpenseSource} from '../src/cgu-source-availability.mjs';
const now=new Date('2026-12-02T14:00:00Z');
const row=(date='26/11/2026',processing='27/11/2026')=>'<tr><td>Tesouro Gerencial &ndash; Despesas Di&aacute;rias <span>Dados dispon&iacute;veis desde 01/2014</span></td><td>Secretaria do Tesouro Nacional &ndash; STN</td><td>Di&aacute;rio</td><td><strong>'+date+'</strong>'+(processing?'<span>Atualizando dados at&eacute; '+processing+'</span>':'')+'</td><td>Prevista para o dia 28/11/2026</td><td></td></tr>';
const html=(...rows)=>'<html><table>'+rows.join('')+'</table></html>';
const response=(body,type='text/html; charset=UTF-8')=>new Response(body,{headers:{'content-type':type}});
test('A2: separa data efetivamente publicada da data em processamento e da prevista',()=>{
 const unrelated='<tr><td>Tesouro Gerencial - Orçamento da Despesa</td><td>STN</td><td>Diário</td><td>01/12/2026</td></tr>';
 assert.deepEqual(parseExpenseSourceHtml(html(unrelated,row()),{now}),{source:'cgu_daily_expenses',status:'observed',observedAt:now.toISOString(),availableThrough:'2026-11-26',processingThrough:'2026-11-27'});
 assert.equal(parseExpenseSourceHtml(html(row('26/11/2026','')),{now}).processingThrough,null);
});
test('A2: ausência, duplicação, datas inválidas, futuras e processamento contraditório falham fechado',()=>{
 for(const [input,reason] of [[html('<tr><td>Outra fonte</td></tr>'),'source_row_missing'],[html(row(),row()),'source_row_ambiguous'],[html(row('31/11/2026','')),'invalid_date'],[html(row('03/12/2026','')),'invalid_date'],[html(row('26/11/2026','25/11/2026')),'inconsistent_dates']])
  assert.throws(()=>parseExpenseSourceHtml(input,{now}),{reason});
});
test('A2: fuso de Brasilia, sem promover o dia seguinte por UTC',()=>{
 assert.throws(()=>parseExpenseSourceHtml(html(row('02/12/2026','')),{now:new Date('2026-12-02T01:00:00Z')}),{reason:'invalid_date'});
});
test('A2: consulta unica fixa, sem credenciais, sem corpo bruto na saida',async()=>{
 let calls=0;
 const result=await observeExpenseSource({now,fetcher:async(url,options)=>{
  calls++;assert.equal(url,SOURCE_URL);assert.equal(options.redirect,'error');assert.deepEqual(options.headers,{Accept:'text/html'});return response(html(row()));
 }});
 assert.equal(calls,1);assert.equal(result.availableThrough,'2026-11-26');
 assert.ok(!JSON.stringify(result).includes('<td>'));
});
test('A2: indisponibilidade HTTP, transporte, timeout, pagina estranha e tamanho excessivo nao geram data',async()=>{
 for(const [fetcher,reason] of [
  [async()=>new Response('private sample',{status:403}),'http'],
  [async()=>{throw new TypeError('private sample')},'transport'],
  [async()=>{throw Object.assign(Error('private sample'),{name:'TimeoutError'})},'timeout'],
  [async()=>response('private sample','application/json'),'content_type'],
  [async()=>response('x'.repeat(1024*1024+1)),'body_limit'],
  [async()=>response('<html>private sample</html>'),'invalid_markup']
 ]){
  const result=await observeExpenseSource({now,fetcher});assert.equal(result.status,'unavailable');assert.equal(result.reason,reason);
  assert.equal(result.availableThrough,undefined);assert.ok(!JSON.stringify(result).includes('private sample'));
 }
});
