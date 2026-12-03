/** Painel carregado sob demanda, apenas um JSON agregado. */
import {RAP_REASON_LABELS} from './rap-trajectory.js';
const fmt=n=>new Intl.NumberFormat('pt-BR').format(n);
const dt=v=>v?String(v).slice(0,10).split('-').reverse().join('/'):'Não registrado';
const freshnessReason={not_recorded:'Sem observação registrada',http_405:'Página oficial inacessível à rotina (HTTP 405)',date_regression:'Regressão da data declarada',stale_or_invalid_metadata:'Observação vencida ou inválida',transport_or_timeout:'Falha de comunicação'};
const stamp=v=>v?new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'}).format(new Date(v))+' (Brasília)':'Não registrado';
const status={complete:'Encerrado conferido',open:'Consulta no mês aberto',unsealed:'Fechamento pendente',partial:'Parcial',unavailable:'Indisponível',missing:'Não consultado'};
const elem=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n};
function metricGrid(container,items){
 const grid=elem('div','quality-grid');for(const [label,value] of items){const box=elem('div','quality-metric');box.append(elem('strong','',value),elem('span','',label));grid.append(box)}container.append(grid);
}
function table(container,headers,rows){
 const wrap=elem('div','table-scroll');wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label',headers[0]==='Exercício'?'Cobertura por exercício':'Cobertura por competência');
 const t=elem('table'),head=elem('thead'),tr=elem('tr');
 for(const h of headers){const th=elem('th','',h);th.scope='col';tr.append(th)}head.append(tr);t.append(head);
 const body=elem('tbody');
 for(const values of rows){const row=elem('tr');for(const [i,v] of values.entries()){const cell=elem(i===0?'th':'td');if(i===0)cell.scope='row';if(v instanceof Node)cell.append(v);else cell.textContent=v;row.append(cell)}body.append(row)}t.append(body);wrap.append(t);container.append(wrap);
}
function fraction(n,d){return fmt(n)+' / '+fmt(d)}
function eligibleFraction(n,d,empty='Sem elegíveis'){return d===0?empty:fraction(n,d)}
function bar(n,d,unit='dias completos'){const box=elem('div');const p=elem('progress');p.max=d||1;p.value=n;p.setAttribute('aria-label',fraction(n,d)+' '+unit);box.append(elem('span','',fraction(n,d)),p);return box}
let indexPromise=null;
export function loadCoverageIndex(){
 if(!indexPromise)indexPromise=fetch('./data/coverage-index.json',{cache:'no-store'}).then(async response=>{
  if(!response.ok)throw Error('http');
  const x=await response.json();
  if(x.schemaVersion!==1||x.unit!=='158459'||x.from!=='2024-01-01'||!Array.isArray(x.months)||!Array.isArray(x.years)||!x.cgu||!x.procurement)throw Error('schema');
  return x;
 }).catch(e=>{indexPromise=null;throw e;});
 return indexPromise;
}
function showFreshnessNotice(x){
 const node=document.getElementById('cgu-freshness-notice');if(!node)return;
 const f=x.cgu.freshness;
 if(!f){node.textContent='Atualidade oficial da CGU não registrada neste índice. Consulte Cobertura e fontes; ausência de documentos não significa despesa zero.';node.className='notice warning';node.hidden=false;return;}
 if(f.status==='observed'&&!f.pendingDays){node.hidden=true;return;}
 const headline=f.status==='observed'?'CGU declarou dados até '+dt(f.declaredThrough)+'.':'Atualidade oficial da CGU não confirmada.';
 const pending=f.pendingDays?fmt(f.pendingDays)+' dia(s) encerrado(s) pendente(s) desde '+dt(f.incidentStart)+'. ':'';
 node.textContent=headline+' '+pending+'Último documento recuperado: '+dt(x.cgu.lastDocumentDate)+'. Ausência de documentos não significa despesa zero. Consulte Cobertura e fontes para detalhes.';
 node.className='notice warning';node.hidden=false;
}
function render(root,x){
 const c=x.cgu,p=x.procurement;
 root.replaceChildren(elem('p','helper','Referência: '+dt(x.asOf)+' · UG 158459 (CGU). PNCP inclui publicações do IFC; não presume execução por Araquari. Dias encerrados no fuso de Brasília.'));
 metricGrid(root,[['Dias completos (três fases)',fraction(c.completeDays,c.days)],['Cobertura diária',c.completePercent===null?'—':fmt(c.completePercent)+'%'],['Dias parcialmente consultados',fmt(c.partialDays)],['Dias sem consulta',fmt(c.missingDays)],['NEs ausentes em impactos (desde 2024)',fmt(c.missingOrigins)],['Documentos recuperados',fmt(c.documents)]]);
 if(c.freshness){
  const f=c.freshness;
  root.append(elem('h3','','Disponibilidade temporal da CGU'));
  root.append(elem('p','helper',f.status==='observed'?'Data geral declarada pela fonte: '+dt(f.declaredThrough)+' (não comprova por si só a cobertura da UG).':'Atualidade não confirmada: '+(freshnessReason[f.reason]||'Metadados indisponíveis ou inválidos')+'. Nenhuma data nova é confirmada por esta observação.'));
  metricGrid(root,[['Último documento recuperado',dt(c.lastDocumentDate)],['Último dia com três fases completas',dt(c.lastFullyCoveredDate)],['Última data geral declarada',dt(f.lastDeclaredThrough)],['Dias encerrados pendentes desde '+dt(f.incidentStart),fmt(f.pendingDays)],['Fases pendentes no intervalo',fmt(f.pendingPhases)],['Dias elegíveis pela data declarada',fmt(f.eligibleDays)],['Dias sem autorização temporal',fmt(f.deferredDays)],['Fases consultadas provisoriamente (dias encerrados)',fmt(f.provisionalPhases)]]);
  root.append(elem('p','helper','Observação registrada: '+stamp(f.checkedAt)+'. Última observação positiva: '+stamp(f.lastObservedAt)+'. O dia corrente não entra no denominador de dias encerrados; '+fmt(f.openPhases)+' fase(s) provisória(s) registrada(s) neste dia. Os indicadores refletem a referência do índice publicado, não uma consulta em tempo real.'));
  if(f.nextPlannedDate||f.processingThrough)root.append(elem('p','helper','Na última observação positiva: próxima atualização prevista '+dt(f.nextPlannedDate)+' · dados em processamento até '+dt(f.processingThrough)+'. Nenhuma dessas datas confirma disponibilização.'));
  const source=elem('a','inline-link','Consultar a página oficial de origem dos dados da CGU');source.href='https://portaldatransparencia.gov.br/origem-dos-dados';source.target='_blank';source.rel='noopener noreferrer';root.append(source);
 }
 root.append(elem('h3','','Cobertura por exercício'));
 table(root,['Exercício','Dias completos','Empenhos (dias)','Liquidações (dias)','Pagamentos (dias)','Pendências de enriquecimento'],x.years.map(y=>[y.year,bar(y.completeDays,y.days),fraction(y.completePhases[0],y.days),fraction(y.completePhases[1],y.days),fraction(y.completePhases[2],y.days),fmt(y.pending)]));
 root.append(elem('h3','','Pendências de detalhamento CGU'));
 if(c.originRecovery){
  const o=c.originRecovery;
  root.append(elem('p','helper','NEs ausentes são documentos de origem distintos. Uma NE pode estar referenciada por várias liquidações e pagamentos. A elegibilidade para recuperação considera também referências documentais e contratuais.'));
  metricGrid(root,[['Pares de impacto com NE ausente',fmt(o.missingImpactPairs)],['NEs distintas elegíveis à recuperação',fmt(o.eligibleDistinct)],['Alvos adicionais de outras fontes',fmt(o.eligibleOutsideFinancialBaseline)],['NEs ausentes em impactos sem elegibilidade',fmt(o.financialNotEligible)]]);
  root.append(elem('p','helper','Elegibilidade calculada sobre o acervo publicado, antes dos limites e intervalos operacionais. Não confirma que a API devolverá o documento nem que a despesa está conciliada.'));
 }

 metricGrid(root,[['Liquidações com impactos a consultar',fmt(c.pendingLiquidations)],['Pagamentos com impactos a consultar',fmt(c.pendingPayments)],['Itens de empenho / revisão v2',fmt(c.pendingItems)],['Históricos de itens conhecidos',fmt(c.pendingHistories)],['Documentos sem descrição publicada',fmt(c.missingDescriptions)],['Liquidações para conferência de valor',fmt(c.liquidationReviews)]]);
 root.append(elem('p','helper','Referências a NEs anteriores ao corte: '+fmt(c.originsBeforeCutoff)+'. Não entram na fila de origem. Sobreposições entre fases: '+fmt(c.phaseObservations)+'. Nenhum destes indicadores constitui saldo ou conclusão de irregularidade.'));
 if(x.budgetCrosswalk?.catalogYears?.length){
  const b=x.budgetCrosswalk,phaseLabels={1:'Empenhos',2:'Liquidações',3:'Pagamentos'};
  root.append(elem('h3','','Correspondência SIOP × CGU'));
  root.append(elem('p','helper','Documentos canônicos por ano da data documental e fase. Classificação direta usa o exercício do identificador; origem usa a NE explícita e impactos consultados. A referência SIOP é institucional (UO 26422), não dotação de Araquari.'));
  const reference=b.catalogYears.map(y=>y.year+' ('+dt(y.sourceDate)+')').join(' · ');
  root.append(elem('p','helper','Referência das classificações SIOP: '+reference+'.'));
  const rows=b.years.flatMap(y=>Object.entries(y.phases).map(([phase,p])=>[
    y.year+' · '+phaseLabels[phase],fmt(p.documents),
    p.documents?bar(p.direct.matched||0,p.documents,'documentos com classificação direta compatível'):'—',
    p.documents?bar(p.origin.matched||0,p.documents,'documentos com classificação de origem compatível'):'—',
    phase==='1'?'—':fmt(p.originEvidence.impacts_pending||0),
    fmt(p.referencesBeforeCutoff+(p.origin.document_before_cutoff||0)),
    fmt(p.missingOriginDocuments),fmt(p.multipleOrigins)
  ]));
  table(root,['Exercício / fase','Documentos','Direta','Pela origem','Impactos pendentes','Referências anteriores a 2024','Origem não localizada','Múltiplas NEs'],rows);
  const causes={missing:'Classificação ausente',multiple:'Classificação múltipla',invalid_code:'Código não reconhecido',code_not_in_catalog:'Código não observado no SIOP',combination_not_in_catalog:'Combinação não observada no SIOP',catalog_unavailable:'Exercício sem catálogo de detalhe'};
  const pending={};
  for(const y of b.years)for(const p of Object.values(y.phases))for(const [k,n] of Object.entries(p.direct))if(k!=='matched')pending[k]=(pending[k]||0)+n;
  const entries=Object.entries(pending).sort((a,b)=>b[1]-a[1]);
  if(entries.length)table(root,['Motivo da não correspondência direta','Documentos'],entries.map(([k,n])=>[causes[k]||'Classificação não verificada',fmt(n)]));
  root.append(elem('p','helper','As colunas de pendências podem se sobrepor. Referência a NE antiga não prova inscrição em restos a pagar. Correspondência é uma contagem de classificações compatíveis, não vínculo monetário ou percentual de execução institucional. Não somar fases.'));
 }
 if(x.commitmentChronology){
  const n=x.commitmentChronology;
  root.append(elem('h3','','Conciliação cronológica dos empenhos'));
  metricGrid(root,[['NEs conciliadas',fraction(n.reconciled,n.identities)],['Pendentes de conciliação',fmt(n.pending)],['Identidades duplicadas para revisão',fmt(n.duplicateIdentities)],['Reaparições em outras datas',fmt(n.dateObservations)],['NEs anteriores a 2024 (fora da fila)',fmt(n.beforeCutoffIdentities||0)]]);
  if(n.byYear?.length)table(root,['Exercício da NE','Conciliadas','Pendentes'],n.byYear.map(y=>[y.year,bar(y.reconciled,y.identities,'NEs conciliadas'),fmt(y.pending)]));
  const labels={reference_amount_pending:'Valor documental de referência ausente',items_not_collected:'Catálogo de itens pendente',empty_item_catalog:'Catálogo retornado vazio',histories_pending:'Históricos de itens incompletos',history_older_than_listing:'Históricos anteriores à última listagem',duplicate_identity:'Identidade duplicada',catalog_amount_mismatch:'Soma dos itens difere do valor documental',current_value_divergence:'Divergência aritmética ou de valor',no_movement_evidence:'Sem movimentos retornados',item_amount_invalid:'Valor atual de item inválido',ambiguous_movement:'Movimento ambíguo',multiple_originals:'Mais de uma inclusão original',original_year_mismatch:'Inclusão em exercício divergente',movement_before_original:'Movimento anterior à inclusão',arithmetic_or_sequence_invalid:'Sequência ou aritmética inválida',original_missing:'Inclusão não identificada',cancellation_year_unverified:'Exercício do cancelamento não verificado',aggregate_overflow:'Total fora do limite numérico',movement_outside_window:'Movimento fora da janela histórica'};
  const reasons=Object.entries(n.pendingReasons||{}).sort((a,b)=>b[1]-a[1]);
  if(reasons.length)table(root,['Motivo principal da pendência','NEs'],reasons.map(([reason,count])=>[labels[reason]||'Outras evidências insuficientes',fmt(count)]));
  root.append(elem('p','helper','Uma NE é contada uma única vez, pelo primeiro impedimento identificado. A conciliação dos movimentos é parcial e não comprova a data de emissão nem o saldo contábil. Os motivos podem mudar com as reconsultas. Referências a NEs anteriores a 2024 são mantidas, mas ficam fora da fila de recuperação e do denominador da conciliação.'));
 }
 if(x.commitmentValues){
  const v=x.commitmentValues;
  root.append(elem('h3','','Valores documentais e reconstruções dos itens'));
  metricGrid(root,[['NEs com reconstrução interna disponível',fraction(v.internal,v.identities)],['Reconstrução coincide com referência documental',fmt(v.documentMatching)],['Reconstrução difere da referência documental',fmt(v.documentDifferent)],['Reconstrução sem valor documental comparável',fmt(v.documentUnavailable)],['Reconstrução independente indisponível',fmt(v.notReady)]]);
  if(v.byYear?.length)table(root,['Exercício','Reconstruções internas','Coincidentes','Divergentes','Sem valor documental'],v.byYear.map(y=>[y.year,fraction(y.internal,y.identities),fmt(y.documentMatching),fmt(y.documentDifferent),fmt(y.documentUnavailable)]));
  root.append(elem('p','helper','Reconstrução independente exige catálogo válido e histórico de todos os itens aritmeticamente conciliado. Não altera os valores CGU, os subtotais cronológicos ou a classificação de conciliação documental. Divergência não comprova erro ou irregularidade.'));
 }
 if(x.rapReadiness){
  const r=x.rapReadiness;
  root.append(elem('h3','','Restos a pagar · prontidão documental'));
  metricGrid(root,[['NEs candidatas',fmt(r.candidates)],['Referências a investigar',fmt(r.reference_only)],
   ['Evidências com pendências',fmt(r.gaps)],['Documentação apta à revisão',fmt(r.reviewable)]]);
  if(r.byYear.length)table(root,['Exercício','Candidatas','Referências','Com pendências','Aptas à revisão'],
   r.byYear.map(y=>[y.year,fmt(y.candidates),fmt(y.reference_only),fmt(y.gaps),fmt(y.reviewable)]));
  const reasons=Object.entries(r.reasons).sort((a,b)=>b[1]-a[1]);
  if(reasons.length)table(root,['Impedimentos (podem coexistir)','NEs'],reasons.map(([k,n])=>[RAP_REASON_LABELS[k],fmt(n)]));
  root.append(elem('p','helper','Contagens por NE, sem saldo. A prontidão exige histórico e vínculos conhecidos completos e consultas diárias das três fases desde o início do exercício da NE até o último dia encerrado. Não comprova universo SIAFI completo nem homologação contábil. Consulte Trajetória para as pendências individuais.'));
 }
 const arp=p.arpDetailCoverage;
 const participation=arp?eligibleFraction(arp.participation.checked,arp.eligible):fraction(p.ataParticipationChecked,p.atas);
 const matchedItems=arp?eligibleFraction(arp.items.matched,arp.items.eligible):fraction(p.arpItemsMatched||0,p.atas);
 root.append(elem('h3','','Contratações e instrumentos'));
 metricGrid(root,[['Meses encerrados conferidos PNCP',fraction(p.pncpMonths,p.closedMonths)],['Meses encerrados conferidos Compras.gov',fraction(p.comprasMonths,p.closedMonths)],['Modalidades / meses encerrados PNCP',fraction(p.modalitiesComplete,p.modalitiesTotal)],['Contratos e instrumentos com consulta de NE pendente',fmt(p.commitmentLinksPending)],['Instrumentos sem contratação vinculada',fmt(p.purchaseLinksPending)],['Publicações SRP com atas consultadas',fraction(p.srpAtasChecked,p.srp)],['Publicações SRP com itens consultados',fraction(p.srpItemsChecked,p.srp)],['Atas com participação consultada',participation],['Itens com resultados consultados',fraction(p.itemResultsChecked||0,p.tenderItems||0)],['Resultados PNCP recuperados',fmt(p.itemResults||0)],['Atas com itens Compras.gov identificados',matchedItems],['Atas com instrumentos consultados',fraction(p.arpInstrumentChecks||0,p.arpInstrumentEligible??p.atas)],['Vínculos ata–instrumento identificados',fmt(p.arpInstrumentLinks||0)],['Instrumentos decorrentes de adesões do IFC',fmt(p.ifcAdhesionInstruments||0)],['Instrumentos PNCP sem informação de adesão',fmt(p.adhesionUnknown||0)],['Itens com registros de unidade identificados',fmt(p.arpUnitItems||0)],['Itens com registro da UASG Araquari',fmt(p.arpCampusUnitItems||0)]]);
 root.append(elem('h3','','Atas de registro de preços · cobertura específica'));
 metricGrid(root,[['Atas catalogadas',fmt(p.atas)],['Atas com itens recuperados',matchedItems],['Consultas de instrumentos',fraction(p.arpInstrumentChecks||0,p.arpInstrumentEligible??p.atas)],...(Number.isInteger(p.arpInstrumentWithLinks)&&Number.isInteger(p.arpInstrumentEmpty)&&Number.isInteger(p.arpInstrumentUnchecked)&&Number.isInteger(p.arpInstrumentOutsideScope)?[['Atas com vínculos retornados',fmt(p.arpInstrumentWithLinks)],['Consultas sem instrumentos do IFC retornados',fmt(p.arpInstrumentEmpty)],['Atas elegíveis ainda sem consulta de instrumentos concluída',fmt(p.arpInstrumentUnchecked)],['Atas de compras anteriores ao recorte de detalhe',fmt(p.arpInstrumentOutsideScope)]]:[]),['Listas de arquivos consultadas',arp?eligibleFraction(arp.files.checked,arp.eligible):fraction(p.arpFilesChecked||0,p.atas)],['Atas elegíveis com arquivos oficiais',fmt(arp?arp.files.withFiles:p.arpFilesAvailable||0)],['Links individuais PNCP',fmt(p.arpFileLinks||0)],['Registros item/fornecedor',fmt(p.arpItemRows||0)],...(arp?[
  ['Participações elegíveis ainda sem consulta',fmt(arp.participation.pending)],
  ['Listas consultadas sem arquivos retornados',fmt(arp.files.empty)],
  ['Listas de arquivos elegíveis ainda sem consulta',fmt(arp.files.pending)],
  ['Atas elegíveis sem itens identificados',fmt(arp.items.pending)],
  ['Atas no recorte sem parâmetros para pesquisar itens',fmt(Object.values(arp.items.blocked).reduce((n,v)=>n+v,0))]
 ]:[['Atas sem detalhamento de itens (catálogo total)',fmt(p.atas-(p.arpItemsMatched||0))]])]);
 if(p.arpByYear?.length)table(root,['Exercício da compra','Atas','Participação','Itens','Instrumentos','Arquivos'],p.arpByYear.map(y=>{
  const d=y.detailCoverage,empty=d?.eligible===0?'Fora do recorte':'Sem elegíveis';
  return [y.year,fmt(y.atas),d?eligibleFraction(d.participation.checked,d.eligible,empty):fraction(y.participants,y.atas),
   d?eligibleFraction(d.items.matched,d.items.eligible,empty):fraction(y.items,y.atas),
   y.instrumentsEligible===0?'Fora do recorte':fraction(y.instruments,y.instrumentsEligible??y.atas),
   d?eligibleFraction(d.files.checked,d.eligible,empty):fraction(y.files,y.atas)];
 }));
 if(arp){
  const blockedLabels={missingStart:'Sem início de vigência',missingNotice:'Sem contratação no catálogo',missingBoth:'Sem início de vigência nem contratação',invalidParameters:'Parâmetros oficiais não validados'};
  const blocked=Object.entries(arp.items.blocked).filter(([,n])=>n>0);
  if(blocked.length)table(root,['Impedimento para pesquisa dos itens','Atas'],blocked.map(([k,n])=>[blockedLabels[k],fmt(n)]));
  const preserved=[['Participações fora do recorte',arp.participation.preservedOutsideScope],['Listas de arquivos fora do recorte',arp.files.preservedOutsideScope],['Atas com itens fora da elegibilidade atual',arp.items.preservedOutsideEligible]].filter(([,n])=>n>0);
  if(preserved.length)table(root,['Evidências anteriores preservadas (fora do denominador)','Atas'],preserved.map(([label,n])=>[label,fmt(n)]));
  root.append(elem('p','helper','Participação, arquivos e instrumentos consideram compras desde 2024. Para itens Compras.gov, exige-se também início de vigência e contratação localizados, com parâmetros oficiais válidos. A elegibilidade não garante consulta nesta rodada nem retorno positivo; itens não identificados não significam ausência de itens ou saldo.'));
 }
 root.append(elem('p','helper','Última consulta de lista de atas gravada: '+dt(p.lastAtaCheck)+' · participação: '+dt(p.lastParticipationCheck)+'. Consultas completas vazias contam como consultadas, não como arquivos ou instrumentos disponíveis. Uma consulta sem instrumentos do IFC retornados não exclui vínculos identificados em outras fontes, nem comprova ausência de despesa. A cobertura de instrumentos considera compras a partir de 2024; atas catalogadas de compras anteriores ficam fora do passivo de instrumentos. PDFs permanecem exclusivamente no PNCP.'));
 if(x.integrated){
  const g=x.integrated;
  root.append(elem('h3','','Rastreabilidade integrada · acervo publicado'));
  metricGrid(root,[['NEs com referência integral PNCP conferida',fraction(g.confirmedCommitments,g.commitments)],['Contratos com NEs integrais declaradas pela CGU',fmt(g.cguDirectContracts||0)],['Pares contrato–NE declarados pela CGU',fmt(g.cguDirectPairs||0)],['NEs CGU localizadas no acervo',fraction(g.cguDirectNePresent||0,g.cguDirectNe||0)],['Contratos CGU candidatos a correspondência PNCP',fmt(g.cguPncpCandidates||0)],['NEs de contratos CGU com histórico conciliado',fraction(g.cguContractReconciledNe||0,g.cguContractEligibleNe||0)],['NEs contratuais com reconstrução interna',fraction(g.cguContractInternalItemNe||0,g.cguContractEligibleNe||0)],['NEs contratuais com reconstrução interna divergente da referência',fmt(g.cguContractDifferentItemNe||0)],['NEs compartilhadas entre contratos CGU (não alocadas)',fmt(g.cguContractAmbiguousNe||0)],['Impactos de pagamento com valor em contratos CGU',fraction(g.cguContractKnownPaymentPairs||0,(g.cguContractKnownPaymentPairs||0)+(g.cguContractUnknownPaymentPairs||0))],['Impactos de pagamento sem valor em contratos CGU',fmt(g.cguContractUnknownPaymentPairs||0)],['Impactos de liquidação com valor em contratos CGU',fraction(g.cguContractKnownLiquidationPairs||0,(g.cguContractKnownLiquidationPairs||0)+(g.cguContractUnknownLiquidationPairs||0))],['Candidatos por NE integral comum',fmt(g.cguCandidatesByBasis?.shared_ne||0)],['Candidatos por identidade administrativa',fmt(g.cguCandidatesByBasis?.administrative_identity||0)],['Candidatos por contexto de NE',fmt(g.cguCandidatesByBasis?.ne_context||0)],
   ['Consultas CGU de documentos relacionados',fmt(g.relatedDocumentsChecked||0)],
   ['NEs com consulta de relacionados',fmt(g.relatedNeChecked||0)],
   ['Pares declarados pela CGU (relacionados)',fmt(g.cguRelatedPairs||0)],
   ['Vínculos documentais adicionais sem valor por NE',fmt(g.cguRelatedOnlyPairs||0)],['NEs referenciadas por identidade ainda ausentes',fmt(g.relatedMissingNe||0)],
   ['NEs somente com indícios',fmt(g.indicatedCommitments)],['Candidatos com evidência contextual forte',fmt(g.highConfidenceCandidates||0)],['Pagamentos com impacto recuperado',fraction(g.paymentDocumentsWithImpact||0,g.paymentDocuments||0)],['Liquidações com impacto recuperado',fraction(g.liquidationDocumentsWithImpact||0,g.liquidationDocuments||0)],...(!p.referenceRecovery?[['Contratações referenciadas ausentes',fmt(g.missingPurchases||0)],['Atas específicas ausentes',fmt(g.missingSpecificAtas||0)]]:[]),['Itens de vínculos administrativos candidatos',fmt(g.candidateItemRefs||0)],['NEs com instrumentos concorrentes (sem alocação)',fmt(g.ambiguousCommitments)],
   ['Liquidações com origem NE confirmada',fmt(g.liquidationsWithConfirmedOrigin)],['Pagamentos com origem NE confirmada',fmt(g.paymentsWithConfirmedOrigin)],
   ['Instrumentos com contratação presente',fmt(g.instrumentsWithLocalPurchase)],
   ['Instrumentos com ata específica presente',fmt(g.instrumentsWithLocalAta)],
   ['Instrumentos com múltiplas atas declaradas',fmt(g.instrumentsWithMultipleAtas)],
   ['Itens NE com referência candidata de catálogo',fmt(g.neItemCandidates||0)],['Itens NE com ata e fornecedor coincidentes',fmt(g.neItemsWithAta||0)],
   ['Registros de item/fornecedor ARP com item licitado localizado',fmt(g.arpItemRowsWithTenderDescription||0)]]);
  root.append(elem('p','helper','Contagens únicas no acervo de '+fmt(g.loadedMonths)+' competências publicadas. Ausência de relação não prova inexistência de execução; não são saldos de contratos ou atas.'));
 }
 if(p.referenceRecovery){
  const recovery=p.referenceRecovery;
  root.append(elem('h3','','Referências PNCP ausentes · possibilidade de recuperação'));
  table(root,['Referência','Ausentes no catálogo','Elegíveis para consulta','Aguardam contratação','SRP não confirmado','Antes de 2024','Órgão fora da rota'],[
   ['Contratações de origem',recovery.purchases],
   ['Atas específicas',recovery.atas],
   ['Instrumentos referenciados por atas',recovery.instruments]
  ].map(([label,row])=>[label,fmt(row.total),fmt(row.eligible),row.blockedNotice===undefined?'—':fmt(row.blockedNotice),row.blockedSrp===undefined?'—':fmt(row.blockedSrp),fmt(row.beforeCutoff),fmt(row.outsideOrg)]));
  root.append(elem('p','helper','Contagens de identidades distintas ausentes: as contratações incluem tanto a origem direta do instrumento quanto a origem declarada da ata. O recorte de coleta começa em 2024; referências anteriores e de órgãos fora das rotas autorizadas são preservadas, mas não são passivo de consulta. As atas institucionais exigem contratação catalogada e SRP confirmado. As rotas de instrumentos incluem o IFC, não apenas a UG 158459. Elegibilidade estrutural não comprova disponibilidade da fonte, prioridade nesta rodada, vínculo financeiro ou existência de despesa.'));
 }
 root.append(elem('h3','','Atualidade e procedência'));
 const meta=elem('div','coverage-meta');
 for(const line of ['CGU · data documental mais recente com fase completa: '+dt(c.lastCoveredDate),'CGU · última gravação canônica: '+dt(c.lastDataWrite),'PNCP · janela de atualizações globais até '+dt(p.deltaThrough)+'; '+fmt(p.pendingPublications)+' publicações pendentes de recuperação.','PNCP · última revisão individual registrada: contratos '+dt(p.lastContractRevisionRecorded)+'; licitações '+dt(p.lastNoticeRevisionRecorded),'PNCP/Compras · última gravação contratual: '+dt(p.lastContractsWrite)+'; publicações: '+dt(p.lastNoticesWrite)])meta.append(elem('div','',line));
 root.append(meta,elem('p','helper','Datas de gravação não são datas da última consulta bem-sucedida. Consultas sem mudança podem ficar apenas no cache operacional; a atualidade de cada registro ainda não é garantida. Consulte os registros das rotinas para tempos, falhas e reconsultas.'));
 const link=elem('a','inline-link','Acompanhar coletas e falhas no GitHub Actions');link.href='https://github.com/guimig/observatorio-despesas/actions';root.append(link);
 root.append(elem('h3','','Detalhamento por competência'));
 const control=elem('div','coverage-controls'),label=elem('label','field-label','Exercício'),select=elem('select');select.id='coverage-year';label.htmlFor=select.id;
 for(const y of [...x.years].reverse()){const option=elem('option','',y.year);option.value=y.year;select.append(option)}control.append(label,select);root.append(control);
 const target=elem('div');root.append(target);
 const show=()=>{target.replaceChildren();table(target,['Competência','Dias completos','NE / NS / PG (dias)','Dias parciais','Dias ausentes','PNCP contratos','Compras.gov','Modalidades PNCP concluídas'],x.months.filter(m=>m.month.startsWith(select.value)).slice().reverse().map(m=>[m.month,bar(m.completeDays,m.days),m.completePhases.map(fmt).join(' / '),fmt(m.partialDays),fmt(m.missingDays),status[m.pncp]||'Desconhecido',status[m.compras]||'Desconhecido',fmt(m.modalities.complete+m.modalities.open)+' / '+fmt(Object.values(m.modalities).reduce((n,v)=>n+v,0))]))};select.addEventListener('change',show);show();
}
const panel=document.getElementById('historical-coverage'),root=document.getElementById('coverage-content');let loaded=false,loading=false;
async function load(){
 if(loaded||loading||!panel?.open||!root)return;
 loading=true;root.replaceChildren(elem('p','helper','Carregando resumo de cobertura…'));
 try{const x=await loadCoverageIndex();render(root,x);showFreshnessNotice(x);loaded=true;
 }catch{const retry=elem('button','button button-secondary','Tentar novamente');retry.type='button';retry.addEventListener('click',load);root.replaceChildren(elem('p','helper','Resumo de cobertura indisponível. Os dados mensais continuam acessíveis.'),retry)}
 finally{loading=false}
}
panel?.addEventListener('toggle',load);if(panel?.open)load();

if(document.getElementById('cgu-freshness-notice'))loadCoverageIndex().then(showFreshnessNotice).catch(()=>{
 const node=document.getElementById('cgu-freshness-notice');node.textContent='Índice de cobertura indisponível. Os documentos publicados permanecem consultáveis, sem garantia de atualidade.';node.className='notice warning';node.hidden=false;
});
