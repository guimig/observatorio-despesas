import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {correctedCents,commonReference,historicalAnnual,canonicalIndex,institutionalAnnual,buildHistoricalRows} from '../assets/budget-history.js';
import {validateLegacy,validateAnnual,validateIndices,ANNUAL_PATH,DETAIL_PATH,INDEX_PATH,LEGACY_PATH,emptyAnnual} from '../src/budget-history-store.mjs';
import {plannedYears,parseIndices,parseAggregateIndices,fetchIndices,collectBudgetHistory} from '../src/collect-budget-history.mjs';
import {DECIMAL_METHOD,validateDetailCatalog,emptyDetails} from '../src/siop-detail-data.mjs';
import {FIRST_YEAR} from '../src/collection-scope.mjs';
const now=new Date('2026-11-30T15:00:00Z');
const values={initial:100,updated:200,committed:150,liquidated:120,paid:90};
const sample=year=>({source:'SIOP',uo:'26422',year,sourceDate:'2026-11-29',items:2,cents:values,status:'observed_not_homologated'});
const sampleDetail=year=>({source:'SIOP',uo:'26422',year,sourceDate:'2026-11-29',rows:[{action:'20RL',program:'5112',group:'3',items:2,cents:values}]});
const indexes={'200912':'100.25','201001':'200.50'};
const canonical=series=>Object.fromEntries(Object.entries(series).map(([p,v])=>[p,canonicalIndex(v)]));
test('correcao em centavos sem persistir derivados; arredondamento simetrico',()=>{
 assert.equal(correctedCents(100,'100.25','200.50'),200);
 assert.equal(correctedCents(-1,'2','3'),-2);
 assert.equal(correctedCents(12,null,'3'),null);
 assert.equal(commonReference({IPCA:indexes,INPC:{'200912':'100','202611':'200'}}),'200912');
});
test('legado contem apenas 120 agregados anteriores ao corte e consolida uma vez',async()=>{
 const legacy=validateLegacy(JSON.parse(await readFile(LEGACY_PATH,'utf8')));
 assert.equal(legacy.months.length,120);
 const result=historicalAnnual(legacy.months,2014,{},null);
 assert.equal(result.nominal,884064644);
 assert.equal(result.adjusted.IPCA,null);
 assert.equal(historicalAnnual(legacy.months,2024,{},null),null);
 assert.equal(historicalAnnual(legacy.months.slice(1),2014,{},null),null);
 assert.throws(()=>validateLegacy({...legacy,months:[...legacy.months,{month:'202401',cents:1,records:1}]}));
 assert.equal(FIRST_YEAR,2024);
});
test('planejamento anual nao altera recorte documental; valida catalogos separados',()=>{
 assert.deepEqual(plannedYears(emptyAnnual(),now),Array.from({length:18},(_,i)=>2026-i));
 const r={year:2026,sourceDate:'2026-11-29',items:2,cents:values,status:'observed_not_homologated'};
 assert.equal(validateAnnual({...emptyAnnual(),years:[r]},now).years.length,1);
 assert.throws(()=>validateAnnual({...emptyAnnual(),years:[{...r,year:2008}]},now));
 assert.throws(()=>validateAnnual({...emptyAnnual(),years:[r,r]},now));
 assert.throws(()=>validateAnnual({...emptyAnnual(),years:[{...r,cents:{...values,paid:null}}]},now));
 assert.throws(()=>validateAnnual({...emptyAnnual(),years:[{...r,year:2009,cents:{...values,committed:0}}]},now));
 assert.throws(()=>validateIndices({schemaVersion:1,source:'SIDRA_IBGE',series:{IPCA:{'202612':'100'},INPC:indexes}},now));
});
test('SIDRA rejeita lacunas e duplicidade divergente',()=>{
 const row=(p,v)=>({D3C:p,V:v});
 const rows=[{},row('200912','100.0'),row('201001','100.5')];
 assert.deepEqual(parseIndices(rows,now),canonical({'200912':'100.0','201001':'100.5'}));
 assert.throws(()=>parseIndices([{},row('200912','100'),row('201002','101')],now));
 assert.throws(()=>parseIndices([...rows,row('201001','200')],now),/divergent_sidra/);
});
test('coleta idempotente; preserva ultimo dado valido em falha ou regressao',async()=>{
 const root=await mkdtemp(join(tmpdir(),'budget-history-'));
 try{
  const args={root,now,query:async y=>sample(y),getDetail:async y=>sampleDetail(y),getIndices:async()=>indexes};
  const first=await collectBudgetHistory(args);
  assert.equal(first.yearsStored,18);assert.equal(first.changed,true);
  const annual=await readFile(join(root,ANNUAL_PATH),'utf8'),indices=await readFile(join(root,INDEX_PATH),'utf8');
  const again=await collectBudgetHistory(args);
  assert.equal(again.changed,false);assert.equal(again.yearsAttempted,3);
  const failed=await collectBudgetHistory({...args,query:async()=>({status:'network_or_unavailable'}),getIndices:async()=>{throw Error('network');}});
  assert.equal(failed.changed,false);assert.equal(failed.yearsAttempted,2);
  assert.equal(await readFile(join(root,ANNUAL_PATH),'utf8'),annual);
  assert.equal(await readFile(join(root,INDEX_PATH),'utf8'),indices);
  const regressed=await collectBudgetHistory({...args,query:async y=>({...sample(y),sourceDate:'2026-11-01'}),getIndices:async()=>({'200912':'100'})});
  assert.equal(regressed.changed,false);
  const dry=await collectBudgetHistory({...args,dryRun:true,query:async()=>{throw Error('must not call');}});
  assert.equal(dry.changed,false);
  const restricted=await collectBudgetHistory({...args,query:async()=>({status:'http_429'})});
  assert.equal(restricted.yearsAttempted,1);assert.equal(restricted.changed,false);
 }finally{await rm(root,{recursive:true,force:true});}
});

const aggregate=(id='2266',local='1',series=indexes)=>[{id,resultados:[{classificacoes:[],series:[{localidade:{id:local,nivel:{id:'N1'}},serie:series}]}]}];
test('fallback IBGE exige a mesma variavel, Brasil e serie mensal sem lacunas',()=>{
 assert.deepEqual(parseAggregateIndices(aggregate(),'IPCA',now),canonical(indexes));
 assert.throws(()=>parseAggregateIndices(aggregate('2289'),'IPCA',now),/sidra_identity/);
 assert.throws(()=>parseAggregateIndices(aggregate('2266','2'),'IPCA',now),/sidra_identity/);
 assert.throws(()=>parseAggregateIndices(aggregate('2266','1',{'200912':'1','201002':'2'}),'IPCA',now),/sidra_incomplete/);
 const rows=[{},...Object.entries(indexes).map(([p,V])=>({D1C:'1',D1N:'Brasil',D2C:'2266',D3C:p,V}))];
 assert.deepEqual(parseIndices(rows,now,'IPCA'),canonical(indexes));
 assert.throws(()=>parseIndices(rows,now,'INPC'),/sidra_identity/);
});
test('alternativa oficial limitada, diagnósticos seguros e sem contornar HTTP 429',async()=>{
 const events=[],calls=[];
 const result=await fetchIndices('IPCA',{now,report:e=>events.push(e),fetchFn:async url=>{
  calls.push(url);return calls.length===1?new Response('not logged',{status:503}):new Response(JSON.stringify(aggregate()));
 }});
 assert.deepEqual(result,canonical(indexes));assert.equal(calls.length,2);
 assert.match(calls[1],/servicodados\.ibge\.gov\.br\/api\/v3\/agregados\/1737\/periodos\/all\/variaveis\/2266/);
 assert.equal(events[0].reason,'sidra_http_503');assert.equal(events[1].api,'agregados_v3');
 assert.ok(!JSON.stringify(events).includes('not logged'));
 let requests=0;
 await assert.rejects(fetchIndices('IPCA',{now,fetchFn:async()=>{requests++;return new Response('secret',{status:429});}}),/sidra_http_429/);
 assert.equal(requests,1);
});
test('campanha indices-only nao reconsulta nem sobrescreve catalogo SIOP',async()=>{
 const root=await mkdtemp(join(tmpdir(),'indices-only-'));
 try{
  await collectBudgetHistory({root,now,query:async y=>sample(y),getDetail:async y=>sampleDetail(y),getIndices:async()=>{throw Error('network');}});
  const annual=await readFile(join(root,ANNUAL_PATH),'utf8');
  let called=0;
  const result=await collectBudgetHistory({root,now,indicesOnly:true,query:async()=>{called++;throw Error('must not call');},getIndices:async()=>indexes});
  assert.equal(called,0);assert.equal(result.yearsAttempted,0);assert.equal(result.changedAnnual,false);
  assert.equal(result.changedIndices,true);assert.equal(result.reference,'201001');
  assert.equal(await readFile(join(root,ANNUAL_PATH),'utf8'),annual);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('numeros-indices com 13 casas decimais preservam a precisao no calculo e na validacao',()=>{
 const series={'200912':'100.0000000000000','201001':'100.0000000000100'};
 const exact=canonical(series);
 assert.deepEqual(parseAggregateIndices(aggregate('2266','1',series),'IPCA',now),exact);
 assert.equal(correctedCents(10000000000000,series['200912'],series['201001']),10000000000001);
 assert.equal(correctedCents(-10000000000000,series['200912'],series['201001']),-10000000000001);
 // Forma decimal canonica: zeros finais nao mudam o valor nem acionam
 // falsos positivos do filtro de CPF para uma fracao de 11 digitos.
 const a=canonicalIndex('1234.12345678901');
 assert.equal(a,'1234.123456789010000000');
 assert.doesNotThrow(()=>validateIndices({schemaVersion:1,source:'SIDRA_IBGE',series:{IPCA:{'200912':a},INPC:{'200912':a}}},now));
 assert.equal(canonicalIndex('0'),null);
 assert.equal(canonicalIndex('1.1234567890123456789'),null);
});
test('marcadores finais nao viram zero e lacuna interna bloqueia a serie',()=>{
 const last={...indexes,'201002':'...','201003':'..'};
 assert.deepEqual(parseAggregateIndices(aggregate('2266','1',last),'IPCA',now),canonical(indexes));
 assert.throws(()=>parseAggregateIndices(aggregate('2266','1',{...last,'201004':'201'}),'IPCA',now),/sidra_missing_period/);
 assert.throws(()=>parseAggregateIndices(aggregate('2266','1',{...indexes,'201002':'0'}),'IPCA',now),/sidra_value_format/);
 const rows=[{}, {D3C:'200912',V:'100.0'},{D3C:'200912',V:'100.0000000000000'},{D3C:'201001',V:'101'}];
 assert.deepEqual(parseIndices(rows,now),canonical({'200912':'100','201001':'101'}));
});
test('diagnostico de precisao inclui somente competencia e escala, nunca valor bruto',async()=>{
 const events=[];
 await assert.rejects(fetchIndices('IPCA',{now,report:e=>events.push(e),fetchFn:async url=>new Response(JSON.stringify(
  url.includes('agregados')?aggregate('2266','1',{'200912':'123.1234567890123456789'}):[{}, {D1C:'1',D1N:'Brasil',D2C:'2266',D3C:'200912',V:'123.1234567890123456789'}]
 ))}),/sidra_precision/);
 assert.equal(events.length,2);
 assert.ok(events.every(e=>e.reason==='sidra_precision'&&e.period==='200912'&&e.scale===19));
 assert.ok(!JSON.stringify(events).includes('123.1234567890123456789'));
});

test('historico institucional diferencia ano corrente, revisao e lacuna',()=>{
 const series={IPCA:{'202412':'100','202512':'125','202609':'140','202610':'150'},INPC:{'202412':'100','202512':'120','202609':'130','202610':'140'}};
 const r={year:2024,sourceDate:'2026-11-17',cents:{committed:10000},status:'observed_not_homologated'};
 const old=institutionalAnnual(r,'committed',series,'202610',2026);
 assert.equal(old.nominal,10000);assert.equal(old.adjusted.IPCA,15000);assert.equal(old.origin,'202412');assert.equal(old.partial,false);
 const current=institutionalAnnual({...r,year:2026,sourceDate:'2026-11-29'},'committed',series,'202610',2026);
 assert.equal(current.adjusted.IPCA,10000);assert.equal(current.origin,'202610');assert.equal(current.partial,true);
 const september=institutionalAnnual({...r,year:2026,sourceDate:'2026-09-30'},'committed',series,'202610',2026);
 assert.equal(september.adjusted.IPCA,10714);assert.equal(september.origin,'202609');
 assert.equal(institutionalAnnual({...r,year:2009,status:'review_zero'},'committed',series,'202610',2026).nominal,null);
 assert.equal(institutionalAnnual(r,'paid',series,'202610',2026).adjusted.IPCA,null);
 assert.equal(institutionalAnnual(r,'committed',{},null,2026).nominal,10000);
 const rows=buildHistoricalRows({annual:{years:[r]},series,currentYear:2026});
 assert.equal(rows.length,18);assert.equal(rows.find(x=>x.year===2025).missing,true);
 assert.equal(rows.find(x=>x.year===2025).nominal,null);
 assert.equal(rows.find(x=>x.year===2024).nominal,10000);
});
test('historico local termina em 2023 sem duplicar acervo atual',async()=>{
 const legacy=JSON.parse(await readFile(LEGACY_PATH,'utf8'));
 const rows=buildHistoricalRows({scope:'campus',legacy,series:{},currentYear:2026});
 assert.equal(rows.length,10);assert.equal(rows[0].year,2014);assert.equal(rows.at(-1).year,2023);
 assert.equal(rows[0].nominal,884064644);assert.equal(rows[0].adjusted.IPCA,null);
});

test('migracao decimal 2009+ e detalhe 2024+ em par canonico, idempotente e sem repetir SIDRA',async()=>{
 const root=await mkdtemp(join(tmpdir(),'decimal-migration-'));
 try{
  const old={...emptyAnnual(),years:Array.from({length:18},(_,i)=>{const {year,sourceDate,items,cents,status}=sample(2009+i);return {year,sourceDate,items,cents,status};})};
  const {mkdir,writeFile}=await import('node:fs/promises');
  await mkdir(join(root,'data','siop'),{recursive:true});await mkdir(join(root,'data','sidra'),{recursive:true});
  await writeFile(join(root,ANNUAL_PATH),JSON.stringify(old));
  await writeFile(join(root,INDEX_PATH),JSON.stringify({schemaVersion:1,source:'SIDRA_IBGE',series:{IPCA:indexes,INPC:indexes}}));
  const annualCalls=[],detailCalls=[];
  const args={root,now,migrationOnly:true,query:async(y,opts)=>{assert.equal(opts.decimal,true);assert.equal(opts.historical,true);annualCalls.push(y);return sample(y);},
   getDetail:async y=>{detailCalls.push(y);return sampleDetail(y);},getIndices:async()=>{throw Error('must not call');}};
  const result=await collectBudgetHistory(args);
  assert.equal(result.decimalYears,18);assert.equal(result.remainingMigration,0);
  assert.equal(result.detailYears,3);assert.equal(result.detailGroups,3);assert.equal(result.changed,true);
  assert.equal(annualCalls.length,18);assert.deepEqual(detailCalls,[2026,2025,2024]);
  const a=JSON.parse(await readFile(join(root,ANNUAL_PATH),'utf8')),d=JSON.parse(await readFile(join(root,DETAIL_PATH),'utf8'));
  assert.ok(a.years.every(r=>r.method===DECIMAL_METHOD));assert.deepEqual(d.years.map(y=>y.year),[2024,2025,2026]);
  assert.deepEqual(validateDetailCatalog(d,a),d);
  assert.throws(()=>validateDetailCatalog(null,a));
  assert.throws(()=>validateDetailCatalog({...d,years:d.years.slice(1)},a));
  const bad=structuredClone(d);bad.years[0].rows[0].cents.paid++;assert.throws(()=>validateDetailCatalog(bad,a));
  const dup=structuredClone(d);dup.years[0].rows.push(dup.years[0].rows[0]);assert.throws(()=>validateDetailCatalog(dup,a));
  const again=await collectBudgetHistory(args);assert.equal(again.changed,false);assert.equal(again.yearsAttempted,0);assert.equal(annualCalls.length,18);
  const failure=await collectBudgetHistory({...args,migrationOnly:false,getDetail:async y=>({...sampleDetail(y),rows:[{...sampleDetail(y).rows[0],cents:{...values,paid:91}}]}),getIndices:async()=>indexes});
  assert.equal(failure.changed,false);assert.ok(failure.statuses.every(r=>r.reason==='totals_mismatch'));
  assert.deepEqual(JSON.parse(await readFile(join(root,ANNUAL_PATH),'utf8')),a);
  assert.deepEqual(JSON.parse(await readFile(join(root,DETAIL_PATH),'utf8')),d);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('falha no detalhe impede a primeira migracao do total daquele exercicio',async()=>{
 const root=await mkdtemp(join(tmpdir(),'decimal-partial-'));
 try{
  const result=await collectBudgetHistory({root,now,migrationOnly:true,query:async y=>sample(y),
   getDetail:async y=>{if(y===2026)throw Error('http_429');return sampleDetail(y);},getIndices:async()=>indexes});
  assert.equal(result.decimalYears,0);assert.equal(result.detailYears,0);assert.equal(result.yearsAttempted,1);
  assert.equal(result.statuses[0].reason,'http_429');
  await assert.rejects(readFile(join(root,ANNUAL_PATH),'utf8'),{code:'ENOENT'});
  await assert.rejects(readFile(join(root,DETAIL_PATH),'utf8'),{code:'ENOENT'});
 }finally{await rm(root,{recursive:true,force:true});}
});
