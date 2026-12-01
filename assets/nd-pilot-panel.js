/** Interface do piloto ND; nenhuma consulta externa e nenhum dado persistido. */
import {formatNdCents,selectNdMovementScope,buildNdComparison,ND_COMPARISON_METRICS} from './nd-pilot.js';
const count=n=>n.toLocaleString('pt-BR');
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
const money=formatNdCents;
const fields=[
 ['initial','Inclusões iniciais'],['issueYearReinforcement','Reforços do exercício'],
 ['issueYearAnnulment','Anulações do exercício'],['priorYearReinforcement','Reforços interanuais'],
 ['priorYearAnnulment','Anulações interanuais'],['priorYearCancellation','Cancelamentos interanuais']
];
const reasons={
 ambiguous_identity:'Identidade ambígua ou não localizada',classification_incomplete:'ND incompleta ou ambígua',
 not_collected:'Itens não coletados',legacy_catalog:'Catálogo de itens legado',empty_catalog:'Catálogo vazio',
 ambiguous_sequence:'Sequência de itens ambígua',reference_not_confirmed:'Referência monetária não confirmada',
 ambiguous_or_invalid_reference:'Referência documental ambígua ou inválida',
 history_reference_date_unverified:'Atualidade do histórico não comprovada',movement_window_unverified:'Janela de movimentos não comprovada',
 history_partial:'Histórico parcial',history_different:'Histórico divergente',audit_date_unavailable:'Data de auditoria indisponível'
};
const blocked={
 item_filter_active:'Remova os filtros de subelemento e NDD para consultar valores por ND. Não há rateio dos empenhos.',
 phase_not_applicable:'Selecione Todos ou Empenhos para utilizar o piloto.',
 loading:'Carregando as competências publicadas…',
 catalog_not_loaded:'Carregue todas as competências publicadas para verificar identidades e referências interanuais. O recorte documental não será alterado.',
 no_eligible_commitments:'Nenhum empenho da consulta atende aos critérios de elegibilidade. Ausência de evidência não equivale a valor zero.'
};
const sum=(rows,key)=>rows.reduce((n,r)=>n+r[key],0n);
function moneyCell(row,v){row.append(node('td',money(v),'align-right'));}
function tableFor(headers,label){
 const scroll=node('div',undefined,'table-scroll nd-pilot-table');
 scroll.tabIndex=0;scroll.setAttribute('role','region');scroll.setAttribute('aria-label',label);
 const table=node('table');const head=node('thead'),tr=node('tr');
 for(const h of headers){const th=node('th',h);th.scope='col';tr.append(th);}
 head.append(tr);const body=node('tbody');table.append(head,body);scroll.append(table);
 return {scroll,body};
}
const localDate=d=>d?d.split('-').reverse().join('/'):'Não comprovada';
function description(g){
 const labels=[...new Set(g.members.map(m=>m.doc.nature?.element?.replace(/^\s*\d{2}\s*[-–—]\s*/,'').trim()).filter(v=>v&&v!==g.code.slice(-2)))];
 return labels.length===1?labels[0]:'';
}
function scopeSelect(label){
 const field=node('label',undefined,'filter'),select=node('select');
 field.append(node('span',label),select);return {field,select};
}
function setScopeOptions(select,options,preferred='all'){
 select.replaceChildren(...options.map(([value,label])=>{
  const option=node('option',label);option.value=value;return option;
 }));
 select.value=options.some(([value])=>value===preferred)?preferred:'all';
}
function renderComparison(host,result){
 const section=node('details',undefined,'nd-comparison');
 section.append(node('summary','Comparar naturezas entre exercícios'));
 section.addEventListener('toggle',()=>{
  if(!section.open||section.childElementCount>1)return;
  const content=node('div',undefined,'nd-comparison-content');
  content.append(node('p','Comparação nominal dos empenhos elegíveis da consulta atual. Cada coluna usa o exercício da identidade da NE, com cobertura documental própria; referências atualizadas podem ter datas diferentes. Não são totais anuais de execução, saldo ou medida de variação real.','helper'));
  const controls=node('div',undefined,'advanced-fields budget-filters');
  const metric=scopeSelect('Medida monetária'),code=scopeSelect('Natureza (ND6)');
  setScopeOptions(metric.select,Object.entries(ND_COMPARISON_METRICS),'issueYearNet');
  const codes=[...new Set(result.groups.map(g=>g.code))].sort();
  setScopeOptions(code.select,[['all','8 maiores no conjunto'],...codes.map(c=>{
   const labels=[...new Set(result.groups.filter(g=>g.code===c).map(description).filter(Boolean))];
   return [c,c+(labels.length===1?' — '+labels[0]:'')];
  })]);
  controls.append(metric.field,code.field);content.append(controls);
  const output=node('div'),note=node('p',undefined,'small-muted');
  note.setAttribute('role','status');note.setAttribute('aria-live','polite');
  content.append(note,output);
  const percentage=new Intl.NumberFormat('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
  function render(){
   const comparison=buildNdComparison(result,metric.select.value);
   output.replaceChildren();
   if(comparison.status!=='available'){note.textContent='Comparação indisponível.';return;}
   const coverage=node('div',undefined,'quality-grid nd-comparison-coverage');
   for(const y of comparison.years){
    const block=node('div',undefined,'quality-metric');
    block.append(node('span',y.year+' · NEs elegíveis'),node('strong',count(y.eligible)+'/'+count(y.commitments)),
     node('span',y.value===null?'Sem valor elegível':money(y.value)+' · total elegível da medida','small-muted'));
    coverage.append(block);
   }
   output.append(coverage);
   const rows=code.select.value==='all'?comparison.rows.slice(0,8):comparison.rows.filter(r=>r.code===code.select.value);
   note.textContent=code.select.value==='all'?'Mostrando '+count(rows.length)+' de '+count(comparison.rows.length)+' naturezas, ordenadas pela soma da medida nos exercícios.':'Natureza selecionada: '+code.select.value+'.';
   const {scroll,body}=tableFor(['ND6',...comparison.years.map(y=>y.year)],'Comparação nominal da medida por ND e exercício da NE');
   scroll.classList.add('nd-comparison-chart');
   for(const r of rows){
    const tr=node('tr'),th=node('th',r.code);th.scope='row';
    const labels=[...new Set(result.groups.filter(g=>g.code===r.code).map(description).filter(Boolean))];
    if(labels.length===1)th.append(node('span',labels[0],'small-muted'));
    tr.append(th);
    for(const c of r.cells){
     const td=node('td',undefined,'nd-comparison-cell');
     if(c.value===null){td.append(node('span','Sem evidência elegível','small-muted'));}
     else{
      td.append(node('strong',money(c.value)),node('span',count(c.commitments)+' NEs'+
       (c.shareBasisPoints===null?'':' · '+percentage.format(c.shareBasisPoints/100)+'% do total elegível'),'small-muted'));
      const bar=node('progress',undefined,'budget-bar-progress');bar.max=100;
      bar.value=comparison.maxCents>0n?Number(c.value*10000n/comparison.maxCents)/100:0;
      bar.setAttribute('aria-label',c.year+' · '+r.code+' · proporção do maior valor elegível da medida');
      td.append(bar);
     }
     tr.append(td);
    }
    body.append(tr);
   }
   output.append(scroll,node('p','Barras na mesma escala para todos os exercícios e naturezas da medida. Participação calculada sobre todo o valor elegível do respectivo exercício (truncada a duas casas decimais), não sobre as naturezas exibidas. Ausência de evidência não significa zero.','helper'));
  }
  metric.select.addEventListener('change',render);code.select.addEventListener('change',render);
  section.append(content);render();
 });
 host.append(section);
}
function renderMovementScope(host,result){
 const controls=node('div',undefined,'advanced-fields budget-filters');
 const year=scopeSelect('Exercício da NE'),code=scopeSelect('Natureza da despesa (ND6)');
 controls.append(year.field,code.field);
 setScopeOptions(year.select,[['all','Todos os exercícios'],...[...new Set(result.groups.map(g=>g.year))].sort().map(y=>[y,y])]);
 const note=node('p',undefined,'small-muted');note.setAttribute('role','status');note.setAttribute('aria-live','polite');
 const content=node('div');
 function updateCodes(){
  const candidates=result.groups.filter(g=>year.select.value==='all'||g.year===year.select.value);
  const options=[...new Set(candidates.map(g=>g.code))].sort().map(c=>{
   const labels=[...new Set(candidates.filter(g=>g.code===c).map(description).filter(Boolean))];
   return [c,c+(labels.length===1?' — '+labels[0]:'')];
  });
  setScopeOptions(code.select,[['all','Todas as naturezas'],...options],code.select.value);
 }
 function render(){
  const scope=selectNdMovementScope(result,{year:year.select.value,code:code.select.value});
  content.replaceChildren();
  if(scope.status!=='available'){
   note.textContent='Nenhuma movimentação elegível neste recorte. Ausência de evidência não equivale a zero.';return;
  }
  note.textContent=count(scope.commitments)+' NEs · '+count(scope.groups)+' grupos ND/exercício · '+count(scope.months.length)+' meses com movimentos observados';
  const {scroll,body}=tableFor(['Mês',...fields.map(([,label])=>label),'Fluxo líquido observado'],'Movimentações mensais do recorte ND/exercício');
  for(const m of scope.months){
   const tr=node('tr');const th=node('th',m.month.slice(5)+'/'+m.month.slice(0,4));th.scope='row';tr.append(th);
   for(const [key] of fields)moneyCell(tr,m[key]);moneyCell(tr,m.netMovement);body.append(tr);
  }
  content.append(scroll);
 }
 year.select.addEventListener('change',()=>{updateCodes();render();});
 code.select.addEventListener('change',render);
 host.append(controls,note,content);updateCodes();render();
}
export function renderNdPilotView(host,result,{openDocument=()=>{}}={}){
 host.replaceChildren();
 if(result.status!=='available'){
  const message=blocked[result.status]||'Não foi possível verificar os valores. Nenhum total foi exibido.';
  const loaded=result.status==='catalog_not_loaded'?' ('+count(result.loaded)+'/'+count(result.expected)+' competências).':'';
  host.append(node('p',message+loaded,'helper'));
 }
 if(Number.isInteger(result.commitments)){
  const coverage=node('div',undefined,'nd-pilot-coverage');
  const stats=node('div',undefined,'quality-grid');
  for(const [label,value] of [['NEs elegíveis',count(result.eligible)+'/'+count(result.commitments)],['NEs excluídas',count(result.commitments-result.eligible)],['Itens elegíveis',count(result.items)]]){
   const metric=node('div',undefined,'quality-metric');metric.append(node('span',label),node('strong',value));stats.append(metric);
  }
  coverage.append(stats);
  if(Object.keys(result.excluded).length){
   const details=node('details',undefined,'nd-pilot-reasons');details.append(node('summary','Motivos de exclusão (podem coexistir)'));
   const ul=node('ul');
   for(const [reason,n] of Object.entries(result.excluded).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])))ul.append(node('li',(reasons[reason]||(reason.startsWith('history_')?'Reconstrução do histórico não aprovada ('+reason.slice(8)+')':reason))+': '+count(n)));
   details.append(ul);coverage.append(details);
  }
  host.append(coverage);
 }
 if(result.status!=='available')return;
 const groups=result.groups;
 const totals=node('div',undefined,'nd-pilot-totals');
 for(const [key,label] of [...fields,['issueYearNet','Líquido nos exercícios de emissão'],['updated','Valor atualizado reconstruído']]){
  const block=node('div',undefined,'quality-metric');
  block.append(node('span',label),node('strong',money(sum(groups,key))));totals.append(block);
 }
 host.append(totals,node('h3','Distribuição do valor atualizado por ND e exercício da NE'));
 const ranking=[...groups].sort((a,b)=>a.updated===b.updated?a.code.localeCompare(b.code):a.updated>b.updated?-1:1);
 const max=ranking.reduce((v,g)=>g.updated>v?g.updated:v,0n);
 const bars=node('div',undefined,'budget-bars');
 for(const g of ranking){
  const group=node('details',undefined,'nd-pilot-group');
  const summary=node('summary',undefined,'nd-pilot-group-title');
  const label=node('span',g.year+' · '+g.code,'budget-bar-label'),desc=description(g);
  if(desc)label.append(node('span',desc,'small-muted'));
  const v=node('span',money(g.updated)+' · '+count(g.members.length)+' NEs','budget-bar-value');
  const progress=node('progress',undefined,'budget-bar-progress');progress.max=100;progress.value=max>0n?Number(g.updated*10000n/max)/100:0;
  progress.setAttribute('aria-label','Proporção do maior agregado por ND');
  summary.append(label,v,progress);group.append(summary);
  group.addEventListener('toggle',()=>{
   if(!group.open||group.childElementCount>1)return;
   const list=node('div',undefined,'nd-pilot-members');
   for(const member of g.members){
    const row=node('div',undefined,'nd-pilot-member');
    const button=node('button',member.doc.id,'relation-link');button.type='button';
    button.addEventListener('click',()=>openDocument(member.doc,member.data));
    row.append(button,node('span',money(BigInt(member.referenceCents))+' · referência '+localDate(member.referenceDate),'small-muted'));list.append(row);
   }
   group.append(list);
  });bars.append(group);
 }
 host.append(bars);renderComparison(host,result);
 host.append(node('h3','Movimentações por mês efetivo — histórico das NEs selecionadas'));
 host.append(node('p','Os filtros abaixo atuam somente nesta série. Exercício refere-se à identidade da NE; mês refere-se à data efetiva de cada movimento, inclusive fora da janela de listagem usada na consulta. Os indicadores e a distribuição acima permanecem no recorte documental original. A série não representa a execução integral de cada mês; meses sem movimento observado não são preenchidos com zero.','helper'));
 renderMovementScope(host,result);
}
