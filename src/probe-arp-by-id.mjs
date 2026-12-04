/** R41: confronto diagnostico das rotas de ARP por controle PNCP.
 * Manual HTML Compras.gov secoes 8.1.1 e 8.2.1; nao alterar coleta
 * ou persistir dados ate confirmar a resposta real. */
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {comprasAtaUrls,scanComprasArpById,arpFailureCategory,allPages,normalizeArpItem} from './arp-details.mjs';
import {referencedAtaIds,validateParticipantReferences} from './collect-pncp-ata-participants.mjs';
import {auditArpSupplierEvidence} from './arp-supplier-audit.mjs';
const MAX_BYTES=256*1024,MAX_ROWS=100;
export function planArpIdProbe({atas,notices,contracts,details,procedures=[]},{supplierDiagnostics=false,conflictDiagnostics=false}={}){
 const priority=referencedAtaIds(atas,contracts),byNotice=new Map(notices.map(n=>[n.pncpId,n]));
 const byDetail=new Map(details.map(d=>[d.ataId,d]));
 const candidates=[];
 for(const ata of atas){
  if(!priority.has(ata.id))continue;
  const notice=byNotice.get(ata.procurementId);
  try{comprasAtaUrls(ata,notice);}catch{continue;}
  const known=byDetail.get(ata.id)?.compras;
  if(known&&known.items.length>20)continue;
  candidates.push({ata,notice,known});
 }
 candidates.sort((a,b)=>b.ata.procurementId.slice(-4).localeCompare(a.ata.procurementId.slice(-4))||a.ata.id.localeCompare(b.ata.id));
 const pending=candidates.find(t=>!t.known);
 if(supplierDiagnostics||conflictDiagnostics){
  const byProcedure=new Map(procedures.map(p=>[p.pncpId,p]));
  const second=candidates.filter(t=>!t.known&&t.ata.procurementId!==pending?.ata.procurementId)
   .map(t=>({...t,procedure:byProcedure.get(t.ata.procurementId)}))
   .filter(t=>t.procedure?.items.some(i=>i.results?.length))
   .sort((a,b)=>Number(b.procedure.items.every(i=>Array.isArray(i.results)))-Number(a.procedure.items.every(i=>Array.isArray(i.results))))[0];
  if(conflictDiagnostics)return second?[{...second,kind:'pending_with_tender_results'}]:[];
  return [{...pending,procedure:pending&&byProcedure.get(pending.ata.procurementId),kind:'pending'},
   {...second,kind:'pending_with_tender_results'}].filter(t=>t.ata);
 }
 const control=candidates.find(t=>t.known&&t.ata.procurementId!==pending?.ata.procurementId);
 return [pending,control].filter(Boolean).map(t=>({...t,kind:t.known?'known_control':'pending'}));
}
async function boundedJson(response){
 if(!response.body)throw Error('unexpected_schema');
 if(Number(response.headers?.get('content-length'))>MAX_BYTES){await response.body.cancel();throw Error('response_too_large');}
 const reader=response.body.getReader(),decoder=new TextDecoder();let size=0,raw='';
 try{
  while(true){const {done,value}=await reader.read();if(done)break;
   size+=value.byteLength;if(size>MAX_BYTES){await reader.cancel();throw Error('response_too_large');}
   raw+=decoder.decode(value,{stream:true});}
  raw+=decoder.decode();
 }finally{reader.releaseLock();}
 try{return JSON.parse(raw);}catch{throw Error('unexpected_schema');}
}
const key=i=>[i.number,i.supplierCnpj||i.supplierCpfMasked||''].join('/');

// R47: lista fechada de campos documentados no manual HTML Compras.gov,
// secoes 8.2/8.2.1. Nunca emitir nomes de chaves desconhecidas ou valores.
const DOCUMENTED_ARP_FIELDS=new Set([
 'numeroAtaRegistroPreco','codigoUnidadeGerenciadora','numeroCompra','anoCompra','codigoModalidadeCompra',
 'dataAssinatura','dataVigenciaInicial','dataVigenciaFinal','numeroItem','codigoItem','descricaoItem','tipoItem',
 'quantidadeHomologadaItem','classificacaoFornecedor','niFornecedor','nomeRazaoSocialFornecedor',
 'quantidadeHomologadaVencedor','valorUnitario','valorTotal','maximoAdesao','nomeUnidadeGerenciadora',
 'nomeModalidadeCompra','idCompra','numeroControlePncpCompra','dataHoraInclusao','dataHoraAtualizacao',
 'quantidadeEmpenhada','percentualMaiorDesconto','situacaoSicaf','dataHoraExclusao','itemExcluido',
 'numeroControlePncpAta','codigoPdm','nomePdm'
]);
const jsonType=v=>v===null?'null':Array.isArray(v)?'array':typeof v;
export function summarizeArpFieldDifferences(rows){
 const groups=new Map();
 for(const row of rows){
  const k=key(normalizeArpItem(row));
  if(!groups.has(k))groups.set(k,[]);
  groups.get(k).push(row);
 }
 const result={status:'observed',duplicateGroups:0,groupsWithDifferences:0,
  groupsWithUnknownDifferences:0,unknownDifferingFields:0,documentedFields:{}};
 for(const g of groups.values()){
  if(g.length<2)continue;
  result.duplicateGroups++;
  let changed=false,unknown=false;
  const fields=new Set(g.flatMap(r=>Object.keys(r)));
  for(const f of fields){
   const present=g.filter(r=>Object.hasOwn(r,f)),missing=present.length!==g.length;
   const types=new Set(present.map(r=>jsonType(r[f])));
   if(!missing&&present.every(r=>isDeepStrictEqual(r[f],present[0][f])))continue;
   changed=true;
   if(!DOCUMENTED_ARP_FIELDS.has(f)){
    unknown=true;result.unknownDifferingFields++;continue;
   }
   const stat=result.documentedFields[f]??={groups:0,missingGroups:0,typeGroups:0};
   stat.groups++;
   if(missing)stat.missingGroups++;
   if(types.size>1)stat.typeGroups++;
  }
  if(changed)result.groupsWithDifferences++;
  if(unknown)result.groupsWithUnknownDifferences++;
 }
 return result;
}

export async function runArpIdProbe(input,{fetchFn=fetch,dryRun=false,supplierDiagnostics=false,conflictDiagnostics=false}={}){
 const plan=planArpIdProbe(input,{supplierDiagnostics,conflictDiagnostics});
 const maxCalls=plan.length*2;
 if(dryRun)return {samples:plan.map(t=>({kind:t.kind,year:t.ata.procurementId.slice(-4)})),maxCalls:plan.length*2,canonicalWriteAuthorized:false};
 const results=[];let calls=0,stopReason=null;
 for(const t of plan){
  const control=comprasAtaUrls(t.ata,t.notice).id;
  const stages=[],bodies=new Map();
  let outcome;
  const adapter=async directUrl=>{
   const url=new URL(directUrl),path=url.pathname;
   const stage=path==='/modulo-arp/1.1_consultarARP_Id'?'header':path==='/modulo-arp/2.1_consultarARPItem_Id'?'items':null;
   if(url.origin!=='https://dadosabertos.compras.gov.br'||url.searchParams.get('numeroControlePncpAta')!==control||
      [...url.searchParams.keys()].length!==1||!stage||stages.some(s=>s.stage===stage)||calls>=maxCalls)throw Error('probe_limit');
   calls++;
   const stat={stage,status:'network_or_unavailable'};stages.push(stat);
   const response=await fetchFn(url,{headers:{accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(15000)});
   if(response.status===204){await response.body?.cancel();stat.status='http_204';return {dados:[],totalPaginas:0};}
   if(!response.ok){
    await response.body?.cancel();stat.status='http_'+response.status;
    if([401,403,429].includes(response.status))stopReason=stat.status;
    throw Object.assign(Error('probe_http'),{status:response.status});
   }
   let body;
   try{body=await boundedJson(response);}catch(e){stat.status=['response_too_large','unexpected_schema'].includes(e.message)?e.message:'unexpected_schema';throw e;}
   const rows=body?.resultado??body?.data??body?.dados;
   if(!Array.isArray(rows)||rows.length>MAX_ROWS){stat.status='unexpected_schema';throw Error('unexpected_schema');}
   stat.rows=rows.length;stat.exactControl=rows.filter(r=>r?.numeroControlePncpAta===control).length;
   stat.total=Number.isSafeInteger(body.totalRegistros)&&body.totalRegistros>=0?body.totalRegistros:null;
   stat.pages=Number.isSafeInteger(body.totalPaginas)&&body.totalPaginas>=0?body.totalPaginas:null;
   stat.status=stat.exactControl===rows.length?'envelope_observed':'identity_conflict';
   if(stat.status==='identity_conflict')throw Error('identity_conflict');
   if(supplierDiagnostics||conflictDiagnostics)bodies.set(stage,body);
   return body;
  };
  try{
   const r=await scanComprasArpById(t.ata,t.notice,{fetcher:adapter});
   outcome={compatible:r.ok,reason:r.ok?'compatible':r.reason,...(r.itemConflict?{itemConflict:r.itemConflict}:{})};
   if(r.ok){
    outcome.items=r.data.items.length;
    if(t.known){
     const before=new Set(t.known.items.map(key)),after=new Set(r.data.items.map(key));
     outcome.priorItems=before.size;
     outcome.missingPriorItems=[...before].filter(k=>!after.has(k)).length;
     outcome.newItems=[...after].filter(k=>!before.has(k)).length;
     outcome.sameNumberAndManager=r.data.number===t.known.number&&r.data.manager===t.known.manager;
    }
   }
  }catch(e){outcome={compatible:false,reason:e.message==='identity_conflict'?'identity_conflict':arpFailureCategory(e),...(e.arpItemConflict?{itemConflict:e.arpItemConflict}:{})};}
  if(conflictDiagnostics&&outcome.itemConflict&&bodies.has('items')){
   // Apenas apos rejeicao pelas guardas produtivas, sobre a resposta ja lida.
   try{
    const rows=await allPages(()=>'',{fetcher:async()=>bodies.get('items'),maxPages:1});
    outcome.fieldDifferences=summarizeArpFieldDifferences(rows);
   }catch{outcome.fieldDifferences={status:'unavailable'};}
  }
  let supplierAudit;
  if(supplierDiagnostics){
   supplierAudit={status:'complete_identity_not_available',canonicalWriteAuthorized:false};
   if(bodies.has('header')&&bodies.has('items'))try{
    const headers=await allPages(()=>'',{fetcher:async()=>bodies.get('header'),maxPages:1});
    const rows=await allPages(()=>'',{fetcher:async()=>bodies.get('items'),maxPages:1});
    supplierAudit=auditArpSupplierEvidence({ata:t.ata,notice:t.notice,headers,rows,procedure:t.procedure});
   }catch{/* Diagnostico inconclusivo; nenhum conteudo bruto. */}
  }
  results.push({kind:t.kind,year:t.ata.procurementId.slice(-4),stages,...outcome,...(supplierDiagnostics?{supplierAudit}:{})});
  if(stopReason)break;
  if(results.length>=2&&results.slice(-2).every(r=>r.stages.every(s=>s.status==='network_or_unavailable'||/^http_5\d\d$/.test(s.status))))break;
 }
 return {plannedSamples:plan.length,executedSamples:results.length,calls,stopReason,results,canonicalWriteAuthorized:false,
  caution:'Diagnostico de identidade e completude, sem persistir itens, valores ou atribuicoes.'};
}
async function main(){
 const read=path=>readFile('data/procurement/'+path,'utf8').then(JSON.parse);
 const conflictDiagnostics=process.argv.includes('--conflict-diagnostics');
 const supplierDiagnostics=process.argv.includes('--supplier-diagnostics');
 const [{atas},{notices},{contracts},p,t]=await Promise.all(['atas.json','notices.json','contracts.json','ata-participants.json',...((supplierDiagnostics||conflictDiagnostics)?['tender-items.json']:[])].map(read));
 validateParticipantReferences(p,atas);
 console.log(JSON.stringify(await runArpIdProbe({atas,notices,contracts,details:p.details||[],procedures:t?.procedures||[]},{dryRun:process.argv.includes('--dry-run'),supplierDiagnostics,conflictDiagnostics}),null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 main().catch(()=>{console.error('Sondagem por identificador interrompida; nenhum dado persistido.');process.exitCode=1;});
