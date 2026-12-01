/** Interface do piloto ND; nenhuma consulta externa e nenhum dado persistido. */
import {formatNdCents} from './nd-pilot.js';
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
 const groups=result.groups,months=result.months;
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
 host.append(bars,node('h3','Movimentações por mês efetivo — histórico das NEs selecionadas'));
 host.append(node('p','A série inclui os movimentos de todo o histórico reconstruído dessas NEs, inclusive fora da janela de listagem usada na consulta. Não representa a execução integral de cada mês. Meses sem movimento observado não são preenchidos com zero.','helper'));
 const {scroll,body}=tableFor(['Mês',...fields.map(([,label])=>label),'Fluxo líquido observado'],'Movimentações mensais das NEs elegíveis');
 for(const m of months){
  const tr=node('tr');const th=node('th',m.month.slice(5)+'/'+m.month.slice(0,4));th.scope='row';tr.append(th);
  for(const [key] of fields)moneyCell(tr,m[key]);moneyCell(tr,m.netMovement);body.append(tr);
 }
 host.append(scroll);
}
