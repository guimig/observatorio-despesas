/** R48: fila derivada de revisao documental ARP, sem consultas externas.
 * PNCP 2.6 §§12.9/12.10. Metadado nao comprova conteudo ou fornecedor. */
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {ataUrl} from './pncp-atas.mjs';
import {officialAtaId} from './arp-details.mjs';
import {auditArpComparisonReadiness} from './arp-comparison-readiness.mjs';
import {referencedAtaIds,validateParticipantReferences} from './collect-pncp-ata-participants.mjs';
const ARP_DOCUMENT_TYPE=11;
const counts=()=>({pending:0,fileNotCollected:0,fileEmpty:0,onlyOtherTypes:0,
 withAtaDocument:0,ataDocumentRefs:0,withTenderResults:0,allTenderResultsChecked:0});
export function planArpDocumentReview({atas,contracts,details,procedures=[]},{limit=10,includeLinks=false,comparison=false,includeComparisonLinks=false}={}){
 if(!Number.isSafeInteger(limit)||limit<1||limit>20)throw Error('Limite de revisao invalido');
 const refs=referencedAtaIds(atas,contracts),byDetail=new Map(details.map(d=>[d.ataId,d]));
 const byProcedure=new Map(procedures.map(p=>[p.pncpId,p]));
 const summary=counts(),byYear={},candidates=[];
 for(const ata of atas){
  if(!refs.has(ata.id))continue;
  officialAtaId(ata);
  const d=byDetail.get(ata.id);
  if(d?.compras)continue;
  const year=ata.procurementId.slice(-4),annual=byYear[year]??=counts();
  const items=byProcedure.get(ata.procurementId)?.items||[];
  const some=items.some(i=>Array.isArray(i.results)&&i.results.length>0);
  const complete=items.length>0&&items.every(i=>Array.isArray(i.results));
  const files=d?.files,docs=(files||[]).filter(f=>f.type===ARP_DOCUMENT_TYPE);
  if(docs.some(f=>!Number.isSafeInteger(f.seq)||f.seq<1||f.seq>999999)||
    new Set(docs.map(f=>f.seq)).size!==docs.length)throw Error('Referencia documental ARP invalida');
  for(const stat of [summary,annual]){
   stat.pending++;
   if(some)stat.withTenderResults++;
   if(complete)stat.allTenderResultsChecked++;
   if(files===undefined)stat.fileNotCollected++;
   else if(!files.length)stat.fileEmpty++;
   else if(!docs.length)stat.onlyOtherTypes++;
   else{stat.withAtaDocument++;stat.ataDocumentRefs+=docs.length;}
  }
  if(docs.length)candidates.push({ata,docs,some,complete});
 }
 if(summary.pending!==summary.fileNotCollected+summary.fileEmpty+summary.onlyOtherTypes+summary.withAtaDocument)
  throw Error('Conservacao da fila documental ARP divergente');
 candidates.sort((a,b)=>Number(b.complete&&b.some)-Number(a.complete&&a.some)||
  Number(b.some)-Number(a.some)||b.ata.procurementId.slice(-4).localeCompare(a.ata.procurementId.slice(-4))||
  a.ata.id.localeCompare(b.ata.id));
 const selected=candidates.slice(0,limit);
 return {scope:'referenced_atas_without_accepted_items',priorityAtas:refs.size,summary,byYear,
  plannedAtas:selected.length,plannedDocuments:selected.reduce((n,c)=>n+c.docs.length,0),
  networkRequests:0,canonicalWriteAuthorized:false,
  ...(comparison||includeComparisonLinks?{comparisonReadiness:auditArpComparisonReadiness(candidates,contracts,procedures,
   {pendingAtas:summary.pending,limit,includeLinks:includeComparisonLinks})}:{}),
  ...(includeLinks?{review:selected.map(c=>({year:c.ata.procurementId.slice(-4),
   tenderResultsObserved:c.some,tenderResultsChecked:c.complete,
   documents:c.docs.slice().sort((a,b)=>a.seq-b.seq).map(f=>({
    url:ataUrl(c.ata.procurementId)+'/'+c.ata.sequence+'/arquivos/'+f.seq,
    ...(f.published?{published:f.published}:{}),type:ARP_DOCUMENT_TYPE
   }))}))}:{}),
  caution:'Referencias documentais; conteudo e assinatura nao verificados. Resultado licitatorio nao prova registro na ata.'};
}
async function main(){
 const read=p=>readFile('data/procurement/'+p+'.json','utf8').then(JSON.parse);
 const [{atas},{contracts},p,{procedures}]=await Promise.all(['atas','contracts','ata-participants','tender-items'].map(read));
 validateParticipantReferences(p,atas);
 console.log(JSON.stringify(planArpDocumentReview({atas,contracts,details:p.details||[],procedures},
  {includeLinks:process.argv.includes('--links'),comparison:process.argv.includes('--comparison'),
   includeComparisonLinks:process.argv.includes('--comparison-links')}),null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 main().catch(()=>{console.error('Planejamento documental ARP interrompido; nenhum dado persistido.');process.exitCode=1;});
