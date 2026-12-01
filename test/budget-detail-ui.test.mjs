import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {BUDGET_METRIC_LABELS,detailMatchesAnnual,filterDetailRows,detailFacets,groupDetailRows,detailLabel,summarizeDetailRows,safeBudgetSum} from '../assets/budget-history.js';
const metrics=Object.keys(BUDGET_METRIC_LABELS);
const cents=v=>Object.fromEntries(metrics.map(k=>[k,v]));
const row=(action,program,group,items,value)=>({action,program,group,items,cents:cents(value)});
const rows=[row('20RL','5112','3',5,101),row('20RL','5112','4',3,202),row('20RG','5112','4',2,303),row('20TP','0032','1',4,404),row(null,'0032','3',1,-5)];
const total=summarizeDetailRows(rows);
const detail={year:2026,sourceDate:'2026-11-29',rows};
const annual={year:2026,sourceDate:detail.sourceDate,method:'sparql_decimal',...total};
const dictionary={dictionaries:[{year:2026,rows:[{kind:'action',code:'20RL',label:'Funcionamento'},{kind:'group',code:'3',label:'Outras Despesas Correntes'}]},{year:2025,rows:[{kind:'action',code:'20RL',label:'Outro exercício'}]}]};
test('combinações OR internas e AND entre dimensões; vazio explícito não significa todos',()=>{
 assert.equal(filterDetailRows(rows).length,5);
 assert.deepEqual(filterDetailRows(rows,{action:['20RL','20RG'],group:['4'],program:['5112']}),rows.slice(1,3));
 assert.equal(filterDetailRows(rows,{action:[]}).length,0);
 assert.equal(filterDetailRows(rows,{group:['1'],program:['5112']}).length,0);
 assert.deepEqual(filterDetailRows(rows,{action:[null]}),[rows[4]]);
});
test('facetas preservam opções e calculam compatibilidade sem perder seleção',()=>{
 const f=detailFacets(rows,{action:['20RL'],group:['4']},'action',dictionary,2026);
 assert.equal(f.find(x=>x.code==='20RL').compatible,1);
 assert.equal(f.find(x=>x.code==='20RG').compatible,1);
 assert.equal(f.find(x=>x.code==='20TP').compatible,0);
 assert.equal(f.find(x=>x.code==='20RL').label,'20RL · Funcionamento');
 assert.equal(detailLabel(dictionary,2025,'action','20RL'),'20RL · Outro exercício');
 assert.match(detailLabel(dictionary,2024,'action','20RL'),/descrição indisponível/);
 assert.equal(detailLabel(dictionary,2026,'action',null),'Não informado');
});
test('agrupamentos são partições alternativas; cada dimensão soma o mesmo recorte em centavos',()=>{
 for(const dimension of ['action','program','group','combination']){
  const filtered=filterDetailRows(rows,{program:['5112']});
  const grouped=groupDetailRows(filtered,dimension,dictionary,2026);
  assert.deepEqual(summarizeDetailRows(grouped),summarizeDetailRows(filtered));
  assert.ok(grouped.every((g,i)=>i===0||g.cents.committed<=grouped[i-1].cents.committed));
 }
 assert.equal(safeBudgetSum([101,-1,2]),102);
 assert.throws(()=>safeBudgetSum([Number.MAX_SAFE_INTEGER,1]),/invalid_detail_totals/);
 assert.throws(()=>safeBudgetSum([null]),/invalid_detail_totals/);
});
test('navegador bloqueia detalhe divergente, duplicado, legado ou de outra data',()=>{
 assert.equal(detailMatchesAnnual(detail,annual),true);
 assert.equal(detailMatchesAnnual(detail,{...annual,method:undefined}),false);
 assert.equal(detailMatchesAnnual(detail,{...annual,sourceDate:'2026-11-28'}),false);
 assert.equal(detailMatchesAnnual({...detail,rows:[...rows,rows[0]]},annual),false);
 assert.equal(detailMatchesAnnual(detail,{...annual,cents:{...total.cents,paid:total.cents.paid+1}}),false);
 assert.equal(detailMatchesAnnual({...detail,year:2023},{...annual,year:2023}),false);
 assert.equal(detailMatchesAnnual({...detail,rows:[...rows.slice(0,4),{...rows[4],group:'INVALID'}]},annual),false);
 assert.equal(detailMatchesAnnual(null,annual),false);
});
test('catálogos reais conferem e permitem filtros nas três dimensões',async()=>{
 const a=JSON.parse(await readFile('data/siop/annual.json','utf8'));
 const d=JSON.parse(await readFile('data/siop/details.json','utf8'));
 const dict=JSON.parse(await readFile('data/siop/dictionaries.json','utf8'));
 for(const y of d.years){
  const baseline=a.years.find(r=>r.year===y.year);
  assert.ok(detailMatchesAnnual(y,baseline));
  for(const dimension of ['action','program','group','combination']){
   assert.deepEqual(summarizeDetailRows(groupDetailRows(y.rows,dimension,dict,y.year)),{items:baseline.items,cents:baseline.cents});
  }
  const selected=filterDetailRows(y.rows,{action:['20RL'],program:['5112'],group:['3']});
  assert.ok(selected.length>0);
  const groups=groupDetailRows(selected,'combination',dict,y.year);
  assert.equal(groups.length,1);
  assert.deepEqual(summarizeDetailRows(groups),summarizeDetailRows(selected));
  assert.ok(summarizeDetailRows(selected).cents.committed>0);
  if(y.granularity==='nd6'){
   assert.deepEqual(summarizeDetailRows(groupDetailRows(y.rows,'nd4',dict,y.year)),{items:baseline.items,cents:baseline.cents});
   const execution=groupDetailRows(y.rows,'nd6',dict,y.year);
   for(const k of ['committed','liquidated','paid'])assert.equal(safeBudgetSum(execution.map(r=>r.cents[k])),baseline.cents[k]);
   assert.ok(execution.every(r=>r.cents.initial===null&&r.cents.updated===null));
  }
  assert.ok(detailLabel(dict,y.year,'action','20RL').includes('Funcionamento'));
 }
});
test('controles da interface têm IDs exclusivos e são ligados aos eventos',async()=>{
 const html=await readFile('index.html','utf8'),panel=await readFile('assets/budget-panel.js','utf8');
 for(const id of ['budget-detail-status','budget-detail-filters','budget-detail-facets','budget-detail-selection','budget-detail-reset','budget-detail-results','budget-detail-group','budget-detail-metric','budget-detail-note','budget-detail-rows']){
  assert.equal(html.split('id="'+id+'"').length,2);
  assert.ok(panel.includes("'"+id+"'"));
 }
 assert.ok(panel.includes("json('data/siop/details.json')"));
 assert.ok(panel.includes("detailMatchesAnnual(detail,row)"));
});
