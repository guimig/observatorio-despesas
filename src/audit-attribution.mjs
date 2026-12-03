/** Auditoria agregada de atribuicao documental, sem persistencia nem dados pessoais. */
import {readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {assessContractAttribution,assessNoticeAttribution} from '../assets/procurement-links.js';
import {classifyPncpInstrument} from '../assets/instrument-types.js';
import {auditReferencedArpCoverage} from './arp-coverage-audit.mjs';

const LEVELS=['confirmed','ne_indication','context','process_indication','unverified'];
const INSTRUMENTS=['formal_contract','commitment_substitute','other_substitute','unclassified'];
const blank=keys=>Object.fromEntries(keys.map(k=>[k,0]));
const count=(target,key)=>{if(!Object.hasOwn(target,key))throw Error('Categoria inesperada');target[key]++;};

export function auditAttribution({contracts=[],notices=[],documents=[],atas,arpDetails,arpChecks}={}){
 if(!Array.isArray(contracts)||!Array.isArray(notices)||!Array.isArray(documents))
  throw Error('Catalogos de auditoria invalidos');
 const commitmentDocs=documents.filter(d=>d.phase===1);
 const contractCounts=blank(LEVELS),noticeCounts=blank(LEVELS),instrumentCounts=blank(INSTRUMENTS);
 const bySource={};
 const contractEvidence=new Map();
 for(const contract of contracts){
  const level=assessContractAttribution(contract,commitmentDocs).level;
  count(contractCounts,level);
  count(instrumentCounts,classifyPncpInstrument(contract));
  const source=contract.source||'unknown';
  if(!Object.hasOwn(bySource,source))bySource[source]=blank(LEVELS);
  count(bySource[source],level);
  contractEvidence.set(contract.id,level);
 }
 let relatedNotices=0,confirmedNotices=0;
 const srpCounts={published:0,withoutPublishedInstrument:0,withPublishedInstrument:0};
 let otherNoticesWithoutInstrument=0;
 const relatedIds=new Set(contracts.map(c=>c.procurementId).filter(Boolean));
 for(const notice of notices){
  const level=assessNoticeAttribution(notice,contracts,commitmentDocs).level;
  count(noticeCounts,level);
  const hasInstrument=relatedIds.has(notice.pncpId);
  if(hasInstrument)relatedNotices++;
  if(notice.srp===true){
   srpCounts.published++;
   if(hasInstrument)srpCounts.withPublishedInstrument++;
   else srpCounts.withoutPublishedInstrument++;
  }else if(!hasInstrument)otherNoticesWithoutInstrument++;
  if(level==='confirmed')confirmedNotices++;
 }
 const referencedNes=new Set(contracts.flatMap(c=>c.commitmentRefs||[]));
 const knownNes=new Set(commitmentDocs.map(d=>d.id));
 const fullRefs=[...referencedNes].filter(id=>/^158459\d{5}20\d{2}NE\d{6}$/.test(id));
 return {
  schemaVersion:1,unit:'158459',
  contracts:{total:contracts.length,attribution:contractCounts,bySource,
   instrumentTypes:instrumentCounts,withOfficialPurchaseId:contracts.filter(c=>c.procurementLinkStatus==='linked'&&c.procurementId).length,
   purchaseIdReported:contracts.filter(c=>Boolean(c.procurementId)).length,
   withCommitmentRefs:contracts.filter(c=>Array.isArray(c.commitmentRefs)&&c.commitmentRefs.length>0).length,
   completeCommitmentQueries:contracts.filter(c=>c.commitmentStatus==='complete').length},
  notices:{total:notices.length,attribution:noticeCounts,withRelatedContract:relatedNotices,confirmedWithEvidence:confirmedNotices,
   srp:srpCounts,otherWithoutPublishedInstrument:otherNoticesWithoutInstrument},
  documents:{collectedCommitments:knownNes.size,uniqueFullNeRefs:fullRefs.length,
   fullNeRefsWithCguDocument:fullRefs.filter(id=>knownNes.has(id)).length},
  ...(Array.isArray(atas)&&Array.isArray(arpDetails)?{arpCoverage:auditReferencedArpCoverage({atas,contracts,arpDetails,arpChecks})}:{}),
  cautions:[
   'Atribuicao confirmada nao representa valor pago nem cobertura integral da contratacao.',
   'Publicacao centralizada da Reitoria nao identifica automaticamente o campus beneficiario.',
   'Processo e fornecedor coincidentes nao comprovam vinculacao contratual.',
   'Amostra corresponde exclusivamente aos registros atualmente armazenados; ausencia nao significa zero.',
   'Licitacao e ata de registro de precos nao exigem empenho imediato; ausencia de NE nao e irregularidade.',
   'SRP sem instrumento publicado nao demonstra pendencia: a ata pode nunca gerar contratacao. Cobertura das ARPs deve ser avaliada separadamente.',
   'Contratos PNCP ausentes no acervo nao demonstram inexistencia de contratos, atas ou empenhos na origem.'
  ]
 };
}

/** Markdown a partir do mesmo diagnostico agregado; sem executar JS inline no shell. */
export function formatAttributionSummary(r){
 const row=(title,values)=>'| '+title+' | '+Object.entries(values).map(([k,v])=>k+': '+v).join('; ')+' |';
 const lines=['## AUD-05 — Diagnóstico do acervo versionado','',
  'Revisão: '+r.revision+'; competências examinadas: '+r.monthsExamined.join(', '),'',
  '| Dimensão | Contagem |','| --- | --- |',
  row('Contratos por evidência',r.contracts.attribution),
  row('Instrumentos por tipo',r.contracts.instrumentTypes),
  row('Licitações por evidência',r.notices.attribution),'',
  'Contratos com ID de compra reportado: '+r.contracts.purchaseIdReported,
  'Contratos com vínculo oficial validado: '+r.contracts.withOfficialPurchaseId,
  'Contratos com referências de NE: '+r.contracts.withCommitmentRefs,
  'Licitações com instrumento publicado relacionado: '+r.notices.withRelatedContract,
  'SRP publicados: '+r.notices.srp.published,
  'SRP sem instrumento identificado na base: '+r.notices.srp.withoutPublishedInstrument,
  'SRP com instrumento identificado: '+r.notices.srp.withPublishedInstrument,
  'NEs integrais referenciadas com documento CGU: '+r.documents.fullNeRefsWithCguDocument+'/'+r.documents.uniqueFullNeRefs,''];
 if(r.arpCoverage){
  const c=r.arpCoverage;
  lines.push('### Cobertura de atas no recorte','',
   'Atas catalogadas: '+c.all.atas+'; referenciadas por instrumentos: '+c.referenced.atas+'; demais: '+c.other.atas+'; fora do recorte: '+c.outsideScope+'.','',
   '| Coorte / dimensão | Contagem |','| --- | --- |');
  for(const [label,g] of [['Total',c.all],['Referenciadas',c.referenced],['Demais',c.other]]){
   if(g.participation)lines.push(row(label+' — participação',g.participation));
   else lines.push('| '+label+' — participação | indisponível |');
   if(g.candidateCriterion)lines.push(row(label+' — critério de candidatura',g.candidateCriterion));
   for(const [title,key] of [['itens','compras'],['instrumentos','instruments'],['arquivos','files']])lines.push(row(label+' — '+title,g[key]));
   lines.push(row(label+' — registros positivos por unidade',{observados:g.unitItemsObserved}));
  }
  lines.push('', '> '+c.caveat);
 }else lines.push('Cobertura das atas: indisponível nesta execução.');
 lines.push('',...r.cautions.map(c=>'> '+c));
 return lines.join('\n');
}

async function main(){
 const root=process.cwd();
 const [catalog,notices,atas,arp,files]=await Promise.all([
  readFile(join(root,'data/procurement/contracts.json'),'utf8').then(JSON.parse),
  readFile(join(root,'data/procurement/notices.json'),'utf8').then(JSON.parse),
  readFile(join(root,'data/procurement/atas.json'),'utf8').then(JSON.parse),
  readFile(join(root,'data/procurement/ata-participants.json'),'utf8').then(JSON.parse),
  readdir(join(root,'data/months'))
 ]);
 const names=files.filter(name=>/^20\d{2}-(0[1-9]|1[0-2])\.json$/.test(name)).sort();
 const months=await Promise.all(names.map(name=>readFile(join(root,'data/months',name),'utf8').then(JSON.parse)));
 const result=auditAttribution({
  contracts:catalog.contracts,notices:notices.notices,
  documents:months.flatMap(m=>m.documents),atas:atas.atas,arpDetails:arp.details||[],arpChecks:arp.checks
 });
 const report={...result,revision:process.env.GITHUB_SHA||'unknown',monthsExamined:names.map(name=>name.slice(0,7))};
 console.log(process.argv.includes('--summary')?formatAttributionSummary(report):JSON.stringify(report,null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 main().catch(error=>{console.error('Auditoria quantitativa indisponivel: '+error.message);process.exitCode=1;});
