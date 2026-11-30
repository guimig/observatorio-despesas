/** Interface carregada sob demanda; nenhum acesso direto a API ou duplicacao documental. */
import {BUDGET_METRIC_LABELS,buildHistoricalRows,commonReference} from './budget-history.js';
const $=id=>document.getElementById(id);
const money=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const format=v=>Number.isSafeInteger(v)?money.format(v/100):'Indisponível';
const period=p=>typeof p==='string'&&/^\d{6}$/.test(p)?p.slice(4)+'/'+p.slice(0,4):'indisponível';
const date=p=>typeof p==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(p)?p.split('-').reverse().join('/'):'indisponível';
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
const svgNode=(tag,attrs={},text)=>{const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));if(text!==undefined)n.textContent=text;return n;};
const yearNow=()=>Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/Sao_Paulo',year:'numeric'}).format(new Date()));
async function json(path){
 const r=await fetch('./'+path,{cache:'no-store',signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error('catalog_unavailable');
 return r.json();
}
let catalogs=null,pending=null,bound=false;
function drawChart(rows,deflator){
 const mount=$('budget-history-chart');mount.replaceChildren();
 const series=[{cls:'history-nominal',label:'Nominal',get:r=>r.nominal}];
 if(deflator!=='none')series.push({cls:'history-adjusted',label:deflator,get:r=>r.adjusted?.[deflator]});
 const values=rows.flatMap(r=>series.map(s=>s.get(r))).filter(Number.isSafeInteger);
 if(!values.length){mount.append(node('p','Nenhum valor disponível para o recorte.','small-muted'));return;}
 const low=Math.min(0,...values),high=Math.max(0,...values);
 const span=high-low||1,w=800,h=290,left=78,right=22,top=18,bottom=44;
 const x=i=>left+(w-left-right)*(rows.length===1?.5:i/Math.max(1,rows.length-1));
 const y=v=>top+(h-top-bottom)*(high-v)/span;
 const svg=svgNode('svg',{viewBox:'0 0 '+w+' '+h,role:'img','aria-label':'Série anual nominal e, quando selecionado, corrigida. Valores detalhados na tabela abaixo.'});
 for(let i=0;i<=4;i++){
  const v=low+span*i/4;
  svg.append(svgNode('line',{x1:left,x2:w-right,y1:y(v),y2:y(v),class:'history-grid'}));
  svg.append(svgNode('text',{x:left-8,y:y(v)+4,'text-anchor':'end'},(v/100000000).toLocaleString('pt-BR',{maximumFractionDigits:1})));
 }
 svg.append(svgNode('text',{x:8,y:11},'R$ mi'));
 rows.forEach((r,i)=>{if(rows.length<=12||i%2===0||i===rows.length-1)svg.append(svgNode('text',{x:x(i),y:h-18,'text-anchor':'middle'},r.year+(r.partial?'*':'')));});
 for(const s of series){
  let d='',connected=false;
  rows.forEach((r,i)=>{const v=s.get(r);if(!Number.isSafeInteger(v)){connected=false;return;}d+=(connected?' L':' M')+x(i)+' '+y(v);connected=true;});
  if(d)svg.append(svgNode('path',{d,class:s.cls}));
  rows.forEach((r,i)=>{
   const v=s.get(r);if(!Number.isSafeInteger(v))return;
   const circle=svgNode('circle',{cx:x(i),cy:y(v),r:3.4,class:s.cls});
   circle.append(svgNode('title',{},r.year+' · '+s.label+': '+format(v)));
   svg.append(circle);
  });
 }
 mount.append(svg);
}
function renderInstitutional(){
 const section=$('budget-institutional-summary'),select=$('budget-institutional-year');
 const rows=catalogs.annual?.years?.filter(r=>r.status!=='review_zero')||[];
 section.hidden=!rows.length;if(!rows.length)return;
 if(!select.options.length)for(const r of [...rows].reverse()){const o=node('option',String(r.year));o.value=String(r.year);select.append(o);}
 const row=rows.find(r=>String(r.year)===select.value)||rows.at(-1);
 $('budget-institutional-date').textContent='UO 26422 · atualização do SIOP '+date(row.sourceDate)+(row.year===yearNow()?' · exercício em andamento':' · exercício encerrado');
 const metrics=$('budget-institutional-metrics');metrics.replaceChildren();
 for(const [key,label] of Object.entries(BUDGET_METRIC_LABELS)){
  const card=node('div',undefined,'quality-metric');
  card.append(node('span',label),node('strong',format(row.cents?.[key])));metrics.append(card);
 }
}
function render(){
 const scope=$('budget-history-unit').value,metricSelect=$('budget-history-metric'),campus=scope==='campus';
 if(campus)metricSelect.value='committed';metricSelect.disabled=campus;
 const metric=metricSelect.value,deflator=$('budget-history-deflator').value;
 const series=catalogs.indices?.series,reference=commonReference(series);
 const rows=buildHistoricalRows({annual:catalogs.annual,legacy:catalogs.legacy,series,scope,metric,reference,currentYear:yearNow()});
 $('budget-history-scope').textContent=campus?'UG 158459 · movimentos mensais de empenho agregados (2014–2023)':'UO 26422 · '+BUDGET_METRIC_LABELS[metric]+' · valores anuais do SIOP';
 $('budget-history-method').textContent=campus?'Correção de cada competência mensal, seguida de consolidação anual. Série local legada; não representa saldos nem a série documental posterior.':'Correção anual aproximada pelo índice de dezembro; exercício corrente usa a competência comum disponível, limitada à data-base da fonte. Não equivale a corrigir fluxos mensais.';
 $('budget-history-reference').textContent=reference?'Preços de '+period(reference):'Índices indisponíveis';
 $('budget-history-real-key').hidden=deflator==='none';$('budget-history-real-key').textContent=deflator;
 $('budget-history-real-header').textContent=deflator==='none'?'Correção não selecionada':'Corrigido · '+deflator;
 $('budget-history-chart-note').textContent=campus?'Desde 2024, consulte Despesas. A equivalência entre as metodologias ainda não foi demonstrada.':'* Exercício corrente parcial. 2009 em revisão: dois itens no SIOP; não plotado. Lacunas não são valores zero. A referência de inflação pode ser anterior à atualização do SIOP.';
 drawChart(rows,deflator);
 const tbody=$('budget-history-rows');tbody.replaceChildren();
 for(const r of [...rows].reverse()){
  const tr=node('tr');
  const adjusted=deflator==='none'?'—':format(r.adjusted?.[deflator]);
  const status=r.review?'Em revisão':r.missing?'Não recuperado':campus?(r.months===12?'12 meses · legado CGU':'Incompleto'):(r.partial?'Em andamento · ':'')+date(r.sourceDate)+(deflator!=='none'&&r.origin?' · índice '+period(r.origin):'');
  tr.append(node('th',String(r.year)+(r.partial?'*':'')),node('td',format(r.nominal),'align-right'),node('td',adjusted,'align-right'),node('td',status));tr.firstChild.scope='row';tbody.append(tr);
 }
 renderInstitutional();
}
export async function initBudgetPanel({reload=false}={}){
 if(pending)return pending;
 if(catalogs&&!reload){render();return;}
 const status=$('budget-history-status'),retry=$('budget-history-retry');
 retry.hidden=true;status.className='notice';status.textContent='Carregando as séries históricas…';
 pending=(async()=>{
  try{
   const names=['annual','indices','legacy'],paths=['data/siop/annual.json','data/sidra/indices.json','data/historical/araquari-monthly.json'];
   const results=await Promise.allSettled(paths.map(json));
   const data=Object.fromEntries(names.map((n,i)=>[n,results[i].status==='fulfilled'?results[i].value:null]));
   if(!Array.isArray(data.annual?.years)||data.annual.uo!=='26422'||data.annual.source!=='SIOP')data.annual=null;
   if(!Array.isArray(data.legacy?.months)||data.legacy.unit!=='158459'||data.legacy.source!=='CGU_DOWNLOAD')data.legacy=null;
   if(data.indices?.source!=='SIDRA_IBGE'||!commonReference(data.indices.series))data.indices=null;
   if(!data.annual&&!data.legacy)throw Error('no_history');
   catalogs=data;$('budget-history-content').hidden=false;
   if(!bound){for(const id of ['budget-history-unit','budget-history-metric','budget-history-deflator'])$(id).addEventListener('change',render);
    $('budget-institutional-year').addEventListener('change',renderInstitutional);bound=true;}
   $('budget-history-unit').options[0].disabled=!data.annual;$('budget-history-unit').options[1].disabled=!data.legacy;
   if(!data.annual)$('budget-history-unit').value='campus';else if(!data.legacy)$('budget-history-unit').value='institution';
   for(const o of $('budget-history-deflator').options)o.disabled=o.value!=='none'&&!data.indices;
   if(!data.indices)$('budget-history-deflator').value='none';
   const complete=names.every(n=>!!data[n]);
   status.className=complete?'notice':'notice warning';
   status.textContent=complete?'Séries públicas verificadas tecnicamente. Valores informativos, sem conciliação contábil independente.':'Cobertura parcial: alguns catálogos estão indisponíveis. Valores ausentes não são zero.';
   retry.hidden=complete;render();
  }catch{
   catalogs=null;$('budget-history-content').hidden=true;status.className='notice warning';status.textContent='Séries históricas indisponíveis. Tente novamente.';retry.hidden=false;
  }finally{pending=null;}
 })();
 retry.onclick=()=>initBudgetPanel({reload:true});return pending;
}
