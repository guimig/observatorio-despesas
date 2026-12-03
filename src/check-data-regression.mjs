/** B5: barreira de identidades para commits automáticos de dados.
 * Analisa somente arquivos alterados, sem API, nova base ou IDs no log.
 * Relações financeiras podem ser retificadas: contabilizar, não bloquear.
 * B6: proteger referências documentais e evidências positivas das atas,
 * coerentemente com as guardas dos próprios enriquecedores. */
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const protectedKeys=new Set(['documents','duplicateDocumentCopies','contracts','notices','atas','ataChecks','tenderProcedures','tenderItems','tenderResults','cguContracts','cguContractRefs','cguRelatedRefs','arpInstrumentRefs','arpFileRefs','arpItemRefs','arpConfirmedRoles','arpObservedRoles','arpCandidateChecks','arpVersionedChecks']);
const groups=[...protectedKeys,'financialPairs'];
const createSets=()=>({...Object.fromEntries(groups.map(k=>[k,new Set()])),documentMultiplicity:new Map()});
function rows(value,optional=false){
 if(optional&&value===undefined)return [];
 if(!Array.isArray(value))throw Error('Colecao invalida');
 return value;
}
function add(sets,group,...identity){
 if(identity.some(k=>!(typeof k==='string'&&k.length>0)&&!Number.isSafeInteger(k)))throw Error('Identidade invalida');
 sets[group].add(JSON.stringify(identity));
}
/** A uniao de IDs permite realocacao, mas nao pode esconder perda de
 * uma ocorrencia legada quando o mesmo ID consta em dois meses alterados.
 * Contar apenas copias alem da primeira conserva a metrica original. */
function addDocument(sets,id){
 add(sets,'documents',id);
 const key=JSON.stringify([id]),n=(sets.documentMultiplicity.get(key)||0)+1;
 sets.documentMultiplicity.set(key,n);
 if(n>1)add(sets,'duplicateDocumentCopies',id,n);
}
function collect(sets,path,data){
 if(!data||typeof data!=='object'||Array.isArray(data))throw Error('JSON invalido');
 if(/^data\/months\/\d{4}-\d{2}\.json$/.test(path)){
  for(const d of rows(data.documents)){
   addDocument(sets,d.id);
   // A identidade da origem é direcional: NE -> NS não substitui NS -> NE.
   for(const ref of rows(d.relatedIds,true))add(sets,'cguRelatedRefs',d.id,ref);
  }
  for(const r of rows(data.relations))add(sets,'financialPairs',r.from,r.to);
 }else if(path==='data/procurement/contracts.json'){
  for(const c of rows(data.contracts))add(sets,'contracts',c.id);
 }else if(path==='data/procurement/notices.json'){
  for(const n of rows(data.notices))add(sets,'notices',n.id);
 }else if(path==='data/procurement/atas.json'){
  for(const a of rows(data.atas))add(sets,'atas',a.id);
 }else if(path==='data/procurement/ata-participants.json'){
  for(const c of rows(data.checks)){
   add(sets,'ataChecks',c.ataId);
   // R38: preservar papeis observados; candidato pode evoluir para confirmado.
   // A presenca do campo e da versao e evidencia de consulta, mesmo sem papeis.
   const confirmed=rows(c.campusRoles,true),candidates=rows(c.candidateRoles,true);
   for(const role of confirmed){
    add(sets,'arpConfirmedRoles',c.ataId,role);
    add(sets,'arpObservedRoles',c.ataId,role);
   }
   for(const role of candidates)add(sets,'arpObservedRoles',c.ataId,role);
   if(c.candidateRoles!==undefined)add(sets,'arpCandidateChecks',c.ataId);
   if(c.candidateRuleVersion!==undefined)add(sets,'arpVersionedChecks',c.ataId);
  }
  for(const d of rows(data.details,true)){
   for(const i of rows(d.instruments,true))add(sets,'arpInstrumentRefs',d.ataId,i.pncpId);
   for(const f of rows(d.files,true))add(sets,'arpFileRefs',d.ataId,f.seq);
   // Identidade equivalente à utilizada em applyArpDetail: número e fornecedor.
   // A chave interna nunca sai do conjunto de comparação.
   for(const i of rows(d.compras?.items,true))
    add(sets,'arpItemRefs',d.ataId,i.number,i.supplierCnpj||i.supplierCpfMasked);
  }
 }else if(path==='data/procurement/tender-items.json'){
  for(const p of rows(data.procedures)){
   add(sets,'tenderProcedures',p.pncpId);
   for(const i of rows(p.items)){
    add(sets,'tenderItems',p.pncpId,i.number);
    for(const r of rows(i.results,true))add(sets,'tenderResults',p.pncpId,i.number,r.sequence);
   }
  }
 }else if(path==='data/procurement/cgu-contract-links.json'){
  for(const c of rows(data.contracts)){
   add(sets,'cguContracts',c.id);
   for(const r of rows(c.refs))add(sets,'cguContractRefs',c.id,r);
  }
 }
}
export function compareChangedData(changes){
 const before=createSets(),after=createSets();
 if(!Array.isArray(changes)||!changes.length)throw Error('Commit sem dados');
 for(const {path,status,oldData,newData} of changes){
  if(!/^data\/[a-zA-Z0-9_./-]+\.json$/.test(path)||path.split('/').includes('..')||!['A','M'].includes(status))throw Error('Alteracao fora do escopo automatico');
  if(status==='M')collect(before,path,oldData);
  collect(after,path,newData);
 }
 const counts=Object.fromEntries(groups.map(k=>[k,{
  before:before[k].size,after:after[k].size,
  added:[...after[k]].filter(x=>!before[k].has(x)).length,
  removed:[...before[k]].filter(x=>!after[k].has(x)).length
 }]));
 const blocked=[...protectedKeys].filter(k=>counts[k].removed>0);
 return {ok:blocked.length===0,files:changes.length,blocked,counts};
}
export function checkDataRegression(root,base,head){
 const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe']});
 const revision=ref=>{
  const sha=git('rev-parse','--verify','--end-of-options',ref+'^{commit}').trim();
  if(!/^[0-9a-f]{40,64}$/.test(sha))throw Error('Revisao invalida');
  return sha;
 };
 const a=revision(base),b=revision(head);
 const diff=git('diff','--name-status','-z','--no-renames',a,b,'--').split('\0');
 if(diff.pop()!==''||diff.length%2!==0)throw Error('Diff invalido');
 const changes=[];
 for(let i=0;i<diff.length;i+=2){
  const [status,path]=diff.slice(i,i+2);
  if(!/^data\/[a-zA-Z0-9_./-]+\.json$/.test(path)||path.split('/').includes('..')||!['A','M'].includes(status))throw Error('Alteracao fora do escopo automatico');
  const read=sha=>JSON.parse(git('show',sha+':'+path));
  changes.push({path,status,oldData:status==='M'?read(a):undefined,newData:read(b)});
 }
 return compareChangedData(changes);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  if(process.argv.length!==4)throw Error('Revisoes obrigatorias');
  const result=checkDataRegression(process.cwd(),process.argv[2],process.argv[3]);
  console.log('B5 '+JSON.stringify(result));
  if(!result.ok)process.exitCode=1;
 }catch{
  console.error('B5: nao foi possivel validar o diff de dados; push bloqueado.');
  process.exitCode=1;
 }
}
