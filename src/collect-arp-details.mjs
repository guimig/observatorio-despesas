/** Atualiza somente evidencias canonicas novas no catalogo de participacao. */
import {readFile,writeFile,rename,unlink} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {readOperationalState,saveOperationalState} from './operational-state.mjs';
import {validateParticipantReferences,referencedAtaIds} from './collect-pncp-ata-participants.mjs';
import {applyArpDetail,planArpDetails,summarizeReferencedArpDetails,comprasAtaUrls,arpKey,scanComprasArp,scanComprasArpById,planArpDirectIds,arpDirectAttemptKey,scanAtaInstruments,inspectArpBalances,planArpUnitProbes,summarizeArpUnitCoverage,scanArpUnit,applyArpUnit,scanAtaFiles,memoizedArpFetcher,arpFailureCategory,arpRemainingPattern,arpFailureKey} from './arp-details.mjs';
const path='data/procurement/ata-participants.json';
async function main(){
 const {atas}=JSON.parse(await readFile('data/procurement/atas.json','utf8'));
 const {notices}=JSON.parse(await readFile('data/procurement/notices.json','utf8'));
 const byNotice=new Map(notices.map(n=>[n.pncpId,n]));
 const {contracts}=JSON.parse(await readFile('data/procurement/contracts.json','utf8'));
 const priorityIds=referencedAtaIds(atas,contracts);
 let data;
 try{data=JSON.parse(await readFile(path,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e;data={schema_version:1,checks:[]}}
 validateParticipantReferences(data,atas);
 const details=new Map((data.details||[]).map(d=>[d.ataId,d]));
 const statePath=process.env.ARP_DETAIL_STATE_PATH,state=await readOperationalState(statePath);
 const now=new Date(),today=now.toISOString().slice(0,10);
 const report={compras:{},instruments:{},files:{},units:{},balanceProbe:[],paginationRemaining:{},referenced:{},comprasRoutes:{direct:{planned:0,attempted:0,success:0,failed:0,items:0,reasons:{},itemConflicts:{},headerMismatches:{}},ordinary:{planned:0,attempted:0,success:0,failed:0,items:0,reasons:{},itemConflicts:{},headerMismatches:{}}}};
 const comprasFetcher=memoizedArpFetcher();
 const start=Date.now(),count=(kind,reason)=>{const r=report[kind];r[reason]=(r[reason]||0)+1};
 const countFailure=(kind,error)=>{
  count(kind,arpFailureCategory(error));
  const pattern=arpRemainingPattern(error);
  if(pattern){
   const stats=report.paginationRemaining[kind]??(report.paginationRemaining[kind]={});
   stats[pattern]=(stats[pattern]||0)+1;
  }
 };
 const recordItemConflict=(route,diagnostic)=>{
  if(!route||!diagnostic)return;
  for(const [key,value] of Object.entries(diagnostic))route.itemConflicts[key]=(route.itemConflicts[key]||0)+value;
 };
 let changed=false,probeCount=0;
 for(const kind of ['compras','instruments','files']){
  const started=Date.now(),budget=kind==='compras'?150000:kind==='instruments'?120000:90000;
  // Validacao pura do adaptador: nao ocupar vagas com parametros ausentes.
  const eligible=kind==='compras'?atas.filter(a=>{
   try{comprasAtaUrls(a,byNotice.get(a.procurementId));return true;}catch{return false;}
  }):atas;
  const beforeDetails=[...details.values()],beforeState={...state};
  const plan=planArpDetails(eligible,beforeDetails,{kind,state,now,limit:kind==='files'?40:10,priorityIds});
  report[kind].planned=plan.length;
  const directIds=kind==='compras'?planArpDirectIds(plan,beforeDetails,{priorityIds,state,now}):new Set();
  if(kind==='compras'){
   report.comprasRoutes.direct.planned=directIds.size;
   report.comprasRoutes.ordinary.planned=plan.length-directIds.size;
  }
  for(const ata of plan){
   if(Date.now()-started>budget){count(kind,'deferred');break}
   const direct=kind==='compras'&&directIds.has(ata.id);
   const route=kind==='compras'?report.comprasRoutes[direct?'direct':'ordinary']:null;
   if(route)route.attempted++;
   if(direct)state[arpDirectAttemptKey(ata)]=today;
   try{
    const result=kind==='compras'?(direct?await scanComprasArpById(ata,byNotice.get(ata.procurementId),{fetcher:comprasFetcher}):await scanComprasArp(ata,byNotice.get(ata.procurementId),{fetcher:comprasFetcher,maxPages:12})):
     {ok:true,data:kind==='files'?await scanAtaFiles(ata):await scanAtaInstruments(ata,{onNormalizedEmpty:()=>count('instruments','normalized_explicit_empty')})};
    if(!result.ok){recordItemConflict(route,result.itemConflict);
     if(route&&result.headerMismatch)for(const [key,value] of Object.entries(result.headerMismatch))
      route.headerMismatches[key]=(route.headerMismatches[key]||0)+value;if(route){route.failed++;route.reasons[result.reason]=(route.reasons[result.reason]||0)+1;}count(kind,result.reason);state[arpFailureKey(ata,kind)]=today;continue}
    const before=details.get(ata.id);
    const next=applyArpDetail(before,ata,kind,result.data);
    if(next!==before){details.set(ata.id,next);changed=true;count(kind,'changed')}
    state[arpKey(ata,kind)]=today;count(kind,'success');
    if(kind==='compras'){
     route.success++;route.items+=result.data.items.length;
     report.compras.items=(report.compras.items||0)+result.data.items.length;
     if(process.env.ARP_BALANCE_PROBE==='1'&&probeCount<2){probeCount++;report.balanceProbe.push(await inspectArpBalances(ata,result.data))}
    }else if(kind==='instruments')report.instruments.links=(report.instruments.links||0)+result.data.length;
    else report.files.links=(report.files.links||0)+result.data.length;
   }catch(e){recordItemConflict(route,e.arpItemConflict);if(route){route.failed++;const reason=arpFailureCategory(e);route.reasons[reason]=(route.reasons[reason]||0)+1;}countFailure(kind,e);state[arpFailureKey(ata,kind)]=today;if([401,403,429].includes(e.status))break}
  }
  if(kind==='compras')for(const r of Object.values(report.comprasRoutes)){
   r.deferred=r.planned-r.attempted;
   if(r.deferred<0||r.attempted!==r.success+r.failed)throw Error('Conservacao das rotas ARP divergente');
  }
  report.referenced[kind]=summarizeReferencedArpDetails({kind,priorityIds,eligibleAtas:eligible,
   beforeDetails,afterDetails:[...details.values()],plan,state:beforeState,now});
 }
 // Sondagem independente: usa atas ja identificadas, mesmo sem novos itens.
 const beforeUnitDetails=[...details.values()],beforeUnitState={...state};
 const unitPlan=planArpUnitProbes(atas,beforeUnitDetails,{state,now,priorityIds});
 report.units.planned=unitPlan.length;
 report.units.attempted=0;
 report.units.stopReason=null;
 for(const task of unitPlan){
  if(Date.now()-start>420000){report.units.stopReason='time_budget';break;}
  report.units.attempted++;
  try{
   const result=await scanArpUnit(task.ata,task.compras,task.number);
   if(!result.ok){count('units',result.reason);state[task.key]=today;continue}
   const before=details.get(task.ata.id),next=applyArpUnit(before,task.ata,result.data);
   if(next!==before){details.set(task.ata.id,next);changed=true;count('units','changed')}
   state[task.key]=today;count('units','success');
   for(const u of result.data.units)count('units',u.unitCode==='158459'?'campusRows':'reitoriaRows');
  }catch(e){
   countFailure('units',e);
   if([401,403,429].includes(e.status)){report.units.stopReason='http_'+e.status;break}
   // Falha ordinaria nao deve consumir a mesma vaga a cada rodada.
   // Cache descartavel: nao cria evidencia de consulta ou quantidade.
   state[task.key]=today;
  }
 }
 report.units.deferred=unitPlan.length-report.units.attempted;
 report.unitCoverage=summarizeArpUnitCoverage({atas,priorityIds,beforeDetails:beforeUnitDetails,
  afterDetails:[...details.values()],plan:unitPlan,state:beforeUnitState,now});
 if(changed){
  data.details=[...details.values()].sort((a,b)=>a.ataId.localeCompare(b.ataId));
  validateParticipantReferences(data,atas);
  try{await writeFile(path+'.tmp',JSON.stringify(data)+'\n');await rename(path+'.tmp',path)}
  catch(e){await unlink(path+'.tmp').catch(()=>{});throw e}
 }
 await saveOperationalState(statePath,state);
 console.log('Detalhes ARP (somente contagens e campos): '+JSON.stringify(report));
 const all=[...details.values()];
 console.log('Cobertura ARP apos coleta: '+JSON.stringify({total:atas.length,items:all.filter(d=>d.compras).length,
  instruments:all.filter(d=>Object.hasOwn(d,'instruments')).length,files:all.filter(d=>Object.hasOwn(d,'files')).length,
  fileLinks:all.reduce((n,d)=>n+(d.files?.length||0),0),units:all.filter(d=>d.unitItems?.length).length}));
}
if(process.argv[1]===fileURLToPath(import.meta.url))
 main().catch(()=>{console.error('Coleta de detalhes ARP interrompida; dados anteriores preservados.');process.exitCode=1});
