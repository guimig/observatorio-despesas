/** ARP: chaves oficiais PNCP, dados Compras.gov e instrumentos associados.
 * Fontes: PNCP 2.6 §§6.6,12.12; Compras.gov 2.0 §§11.1–11.4.
 * Nunca igualar homologacao, registro, saldo de item e execucao SIAFI.
 */
import {isDeepStrictEqual} from 'node:util';
import {requestPublicJSON,describeCatalogFailure,CAMPUS_CNPJ,REITORIA_CNPJ} from './procurement.mjs';
import {ataUrl} from './pncp-atas.mjs';
import {inScopePurchaseId,inScopeDate} from './collection-scope.mjs';
import {validDay,stateKey} from './operational-state.mjs';
import {assertPublicSafe,maskCpf} from './privacy.mjs';
const BASE='https://dadosabertos.compras.gov.br/modulo-arp/';
const PURCHASE=/^10635424000186-1-\d{6}\/20\d{2}$/;
const CONTROL=/^(\d{14})-2-\d{6}\/(20\d{2})$/;
const pos=n=>Number.isSafeInteger(n)&&n>0;
const day=v=>typeof v==='string'&&validDay(v.slice(0,10))?v.slice(0,10):null;
const text=v=>typeof v==='string'||typeof v==='number'?String(v).trim():'';
const decimal=v=>{
 if(typeof v!=='number'&&typeof v!=='string')return null;
 const s=String(v);
 if(!/^\d{1,13}(?:\.\d{1,8})?$/.test(s)||!Number.isFinite(Number(s)))return null;
 return s.includes('.')?s.replace(/0+$/,'').replace(/\.$/,''):s;
};
export function officialAtaId(ata){
 if(!PURCHASE.test(ata?.procurementId)||!inScopePurchaseId(ata.procurementId)||!pos(ata.sequence)||
   ata.sequence>999999||ata.id!==ata.procurementId+':ata:'+ata.sequence)throw Error('Ata fora do recorte ou identidade invalida');
 return ata.procurementId+'-'+String(ata.sequence).padStart(6,'0');
}
const query=(path,params)=>BASE+path+'?'+new URLSearchParams(params);
export function comprasAtaUrls(ata,notice){
 const id=officialAtaId(ata);
 if(notice?.pncpId!==ata.procurementId||!['158125','158459'].includes(notice.unitCode)||
   !inScopeDate(ata.starts)||!validDay(ata.starts)||!/^\d{1,8}$/.test(text(notice.number)))
   throw Error('Faltam parametros oficiais para pesquisa da ata');
 const filters={codigoUnidadeGerenciadora:notice.unitCode,dataVigenciaInicialMin:ata.starts,
  dataVigenciaInicialMax:ata.starts,tamanhoPagina:'100'};
 return {id,manager:notice.unitCode,header:page=>query('1_consultarARP',{...filters,pagina:String(page)}),
  items:page=>query('2_consultarARPItem',{...filters,numeroCompra:text(notice.number),pagina:String(page)})};
}
const PAGINATION_FAILURES=new Set(['pagination_invalid_envelope','pagination_missing_totals',
 'pagination_invalid_totals','pagination_totals_changed','pagination_page_changed',
 'pagination_remaining_changed','pagination_empty_page','pagination_count_exceeded',
 'pagination_count_mismatch','page_limit']);
const REMAINING_PATTERNS=new Set([
 'empty_zero_negative_one_confirmed','empty_zero_negative_one_unflagged',
 'empty_zero_other','empty_zero_contradictory_flag','empty_other_totals',
 'nonempty_offset_plus_one','nonempty_offset_minus_one','nonempty_negative',
 'nonempty_other','remaining_invalid_type'
]);
class ArpPaginationFailure extends Error {
 constructor(category,remainingPattern){
  super('Paginacao ARP nao conciliada');this.category=category;
  if(REMAINING_PATTERNS.has(remainingPattern))this.remainingPattern=remainingPattern;
 }
}
const paginationFailure=(category,pattern)=>new ArpPaginationFailure(category,pattern);
function remainingPattern(body,rows,n,p,page){
 const raw=body.paginasRestantes;
 if(typeof raw!=='number'&&!(typeof raw==='string'&&/^-?\d+$/.test(raw)))
  return 'remaining_invalid_type';
 const value=Number(raw);
 if(!Number.isSafeInteger(value))return 'remaining_invalid_type';
 if(!rows.length){
  if(n===0&&p===0&&page===1){
   if(body.empty!==undefined&&body.empty!==true)return 'empty_zero_contradictory_flag';
   if(value===-1)return body.empty===true?'empty_zero_negative_one_confirmed':'empty_zero_negative_one_unflagged';
   return 'empty_zero_other';
  }
  return 'empty_other_totals';
 }
 if(value<0)return 'nonempty_negative';
 const expected=Math.max(0,p-page);
 if(value===expected+1)return 'nonempty_offset_plus_one';
 if(value===expected-1)return 'nonempty_offset_minus_one';
 return 'nonempty_other';
}
export function arpRemainingPattern(error){
 return error instanceof ArpPaginationFailure&&REMAINING_PATTERNS.has(error.remainingPattern)?
  error.remainingPattern:null;
}
/** Completeness: reject missing totals, changed pagination and partial pages.
 * Fixed diagnostic categories, never upstream payload or identifiers. */
export async function allPages(url,{fetcher=requestPublicJSON,maxPages=8}={}){
 if(!pos(maxPages)||maxPages>20)throw Error('Limite invalido');
 const out=[];let total=null,pages=null;
 for(let page=1;page<=maxPages;page++){
  const b=await fetcher(url(page));
  const rows=b?.resultado??b?.data??b?.dados;
  const n=b?.totalRegistros, p=b?.totalPaginas;
  // requestPublicJSON maps HTTP 204 to this exact empty envelope.
  if(page===1&&Array.isArray(rows)&&!rows.length&&p===0&&n===undefined&&Array.isArray(b?.dados)&&Object.keys(b).every(k=>['dados','totalPaginas'].includes(k)))return [];
  // Explicitly empty result may use page zero or one; never accept nonempty data with zero totals.
  if(page===1&&Array.isArray(rows)&&!rows.length&&n===0&&[0,1].includes(p)&&
   (b.numeroPagina===undefined||[0,1].includes(Number(b.numeroPagina)))&&
   (b.paginasRestantes===undefined||Number(b.paginasRestantes)===0)&&b.empty!==false)return [];
  if(!Array.isArray(rows))throw paginationFailure('pagination_invalid_envelope');
  if(n===undefined||p===undefined)throw paginationFailure('pagination_missing_totals');
  if(!Number.isSafeInteger(n)||n<0||!Number.isSafeInteger(p)||p<0)
   throw paginationFailure('pagination_invalid_totals');
  if((total!==null&&n!==total)||(pages!==null&&p!==pages))
   throw paginationFailure('pagination_totals_changed');
  if(b.numeroPagina!==undefined&&Number(b.numeroPagina)!==page)
   throw paginationFailure('pagination_page_changed');
  if(b.paginasRestantes!==undefined&&Number(b.paginasRestantes)!==Math.max(0,p-page))
   throw paginationFailure('pagination_remaining_changed',remainingPattern(b,rows,n,p,page));
  total=n;pages=p;
  if(p<page||!rows.length)throw paginationFailure('pagination_empty_page');
  // If declared pages already exceed the budget, no later page can close it.
  if(p>maxPages)throw paginationFailure('page_limit');
  out.push(...rows);
  if(out.length>n)throw paginationFailure('pagination_count_exceeded');
  if(page===p){if(out.length!==n)throw paginationFailure('pagination_count_mismatch');return out}
 }
 throw paginationFailure('page_limit');
}
function match(row,ata,manager){
 return row?.numeroControlePncpAta===officialAtaId(ata)&&row.numeroControlePncpCompra===ata.procurementId&&
  text(row.codigoUnidadeGerenciadora)===manager&&day(row.dataVigenciaInicial)===ata.starts;
}
/** R59.4.3: diagnostico de cabecalho rejeitado, apenas contagens.
 * Divergencias entre campos podem coexistir; nunca usar como novo match. */
function summarizeArpHeaderMismatch(headers,matches,ata,manager){
 const id=officialAtaId(ata);
 const r={scans:1,emptyScans:headers.length?0:1,rows:headers.length,
  exactControlRows:0,missingControlRows:0,otherControlRows:0,
  exactControlPurchaseMismatchRows:0,exactControlManagerMismatchRows:0,
  exactControlStartMismatchRows:0,fullMatchRows:matches.length,
  noExactControlScans:headers.length?1:0,ambiguousScans:matches.length>1?1:0};
 for(const row of headers){
  if(row?.numeroControlePncpAta!==id){
   if(!text(row?.numeroControlePncpAta))r.missingControlRows++;
   else r.otherControlRows++;
   continue;
  }
  r.exactControlRows++;
  if(row.numeroControlePncpCompra!==ata.procurementId)r.exactControlPurchaseMismatchRows++;
  if(text(row.codigoUnidadeGerenciadora)!==manager)r.exactControlManagerMismatchRows++;
  if(day(row.dataVigenciaInicial)!==ata.starts)r.exactControlStartMismatchRows++;
 }
 if(r.exactControlRows)r.noExactControlScans=0;
 return r;
}
function vendor(row){
 const v=text(row.niFornecedor);
 if(/^\d{14}$/.test(v))return {supplierCnpj:v};
 if(/^\d{11}$/.test(v)||/^\*\*\*\.\d{3}\.\d{3}-\*\*$/.test(v))return {supplierCpfMasked:maskCpf(v)};
 return {};
}
const itemKey=i=>[i.number,i.supplierCnpj||i.supplierCpfMasked||''].join('/');
export function normalizeArpItem(row){
 const item={number:Number(row.numeroItem),...vendor(row)};
 if(!pos(item.number)||(!item.supplierCnpj&&!item.supplierCpfMasked))throw Error('Item sem identidade de fornecedor');
 for(const [src,dst] of [['quantidadeHomologadaItem','homologatedItem'],['quantidadeHomologadaVencedor','homologatedSupplier'],
  ['quantidadeEmpenhada','committedQuantity'],['valorUnitario','unitPrice'],['valorTotal','totalPrice']]){
  const value=decimal(row[src]);if(value!==null)item[dst]=value;
 }
 if(typeof row.itemExcluido==='boolean')item.excluded=row.itemExcluido;
 if(Object.keys(item).length<=2)throw Error('Item sem dados materiais');
 return assertPublicSafe(item);
}
/** R45: explicar rejeicoes de duplicidade e contagem sem deduplicar.
 * Valores brutos usados exclusivamente em memoria; saida so contagens. */
export function summarizeArpItemConflicts(rows,items,headerCount){
 if(!Array.isArray(rows)||!Array.isArray(items)||rows.length!==items.length)throw Error('Diagnostico ARP invalido');
 const groups=new Map();
 for(let i=0;i<items.length;i++){
  const k=itemKey(items[i]);
  if(!groups.has(k))groups.set(k,[]);
  groups.get(k).push({raw:rows[i],item:items[i]});
 }
 const distinct=new Set(items.map(i=>i.number)).size;
 const count=Number(headerCount),validCount=Number.isSafeInteger(count)&&count>0;
 const r={scans:1,rows:rows.length,distinctItemNumbers:distinct,supplierItemKeys:groups.size,
  duplicateGroups:0,duplicateRows:0,identicalRawGroups:0,identicalProjectionRawDifferentGroups:0,
  divergentProjectionGroups:0,rawSupplierVariantGroups:0,headerInvalid:validCount?0:1,
  headerMatchesDistinctItems:validCount&&count===distinct?1:0,
  headerMatchesRows:validCount&&count===rows.length?1:0,
  headerMatchesSupplierItemKeys:validCount&&count===groups.size?1:0,headerMatchesNone:0};
 r.headerMatchesNone=validCount&&!r.headerMatchesDistinctItems&&!r.headerMatchesRows&&!r.headerMatchesSupplierItemKeys?1:0;
 for(const g of groups.values()){
  if(g.length<2)continue;
  r.duplicateGroups++;r.duplicateRows+=g.length-1;
  if(new Set(g.map(x=>text(x.raw.niFornecedor))).size>1)r.rawSupplierVariantGroups++;
  if(g.every(x=>isDeepStrictEqual(x.raw,g[0].raw)))r.identicalRawGroups++;
  else if(g.every(x=>isDeepStrictEqual(x.item,g[0].item)))r.identicalProjectionRawDifferentGroups++;
  else r.divergentProjectionGroups++;
 }
 if(r.duplicateGroups!==r.identicalRawGroups+r.identicalProjectionRawDifferentGroups+r.divergentProjectionGroups||
   r.duplicateRows!==r.rows-r.supplierItemKeys)throw Error('Conservacao do diagnostico de duplicidade ARP divergente');
 return r;
}
export async function scanComprasArp(ata,notice,{fetcher=requestPublicJSON,maxPages=8}={}){
 const urls=comprasAtaUrls(ata,notice);
 const headers=await allPages(urls.header,{fetcher,maxPages});
 const matches=headers.filter(r=>match(r,ata,urls.manager));
 if(matches.length!==1)return {ok:false,reason:matches.length?'ambiguous_header':'unmatched_header',rows:headers.length,
  headerMismatch:summarizeArpHeaderMismatch(headers,matches,ata,urls.manager)};
 const header=matches[0],number=text(header.numeroAtaRegistroPreco);
 if(!/^\d{1,10}(?:\/20\d{2})?$/.test(number))return {ok:false,reason:'unsupported_ata_number'};
 const raw=await allPages(urls.items,{fetcher,maxPages});
 const matching=raw.filter(r=>match(r,ata,urls.manager)&&text(r.numeroAtaRegistroPreco)===number);
 if(!matching.length)return {ok:false,reason:'unmatched_items',rows:raw.length};
 const normalized=matching.map(normalizeArpItem);
 const count=Number(header.quantidadeItens);
 if(new Set(normalized.map(itemKey)).size!==normalized.length)
  throw Object.assign(Error('Itens duplicados ou fornecedores indistinguiveis'),
   {arpItemConflict:summarizeArpItemConflicts(matching,normalized,header.quantidadeItens)});
 if(!Number.isSafeInteger(count)||count<1||new Set(normalized.map(x=>x.number)).size!==count)
  return {ok:false,reason:'item_count_conflict',rows:matching.length,
   itemConflict:summarizeArpItemConflicts(matching,normalized,header.quantidadeItens)};
 const items=normalized.sort((a,b)=>a.number-b.number||itemKey(a).localeCompare(itemKey(b)));
 return {ok:true,data:{control:urls.id,number,manager:urls.manager,items},rows:matching.length};
}
/** R42: rota direta homologada por sondagem R41; mesmos criterios
 * de identidade e completude, sem fallback na mesma vaga de coleta. */
export async function scanComprasArpById(ata,notice,{fetcher=requestPublicJSON}={}){
 const {id,manager}=comprasAtaUrls(ata,notice);
 const seen=new Set();
 let headerNumber=null;
 const adapter=async ordinaryUrl=>{
  const p=new URL(ordinaryUrl).pathname;
  const kind=p.endsWith('/1_consultarARP')?'header':p.endsWith('/2_consultarARPItem')?'items':null;
  if(!kind||seen.has(kind))throw Error('Limite de consultas diretas ARP');
  seen.add(kind);
  const body=await fetcher(query(kind==='header'?'1.1_consultarARP_Id':'2.1_consultarARPItem_Id',{numeroControlePncpAta:id}));
  const rows=body?.resultado??body?.data??body?.dados;
  if(!Array.isArray(rows))throw paginationFailure('pagination_invalid_envelope');
  if(rows.length>100)throw paginationFailure('page_limit');
  // Uma rota especifica por controle nao pode misturar registros contraditorios.
  // Nao permitir que o filtro ordinario descarte silenciosamente essas linhas.
  if(rows.some(r=>!match(r,ata,manager)))throw Error('Identidade de controle direto ARP divergente');
  if(kind==='header'&&rows.length===1)headerNumber=text(rows[0].numeroAtaRegistroPreco);
  if(kind==='items'&&rows.some(r=>headerNumber===null||text(r.numeroAtaRegistroPreco)!==headerNumber))
   throw Error('Identidade de controle direto ARP divergente');
  return body;
 };
 return scanComprasArp(ata,notice,{fetcher:adapter,maxPages:1});
}
/** A reserva utiliza somente tarefas do lote ordinario ainda sem itens.
 * Uma tentativa direta por ata em 30 dias; demais vagas seguem a rota usual. */
export const arpDirectAttemptKey=ata=>stateKey(['arp-compras-direct-v1',ata.id]);
export function planArpDirectIds(plan,details,{priorityIds=new Set(),state={},now=new Date()}={}){
 const known=new Set(details.filter(d=>Object.hasOwn(d,'compras')).map(d=>d.ataId));
 const today=now.toISOString().slice(0,10),limit=Math.min(2,Math.floor(plan.length/3));
 return new Set(plan.filter(a=>{
  if(!priorityIds.has(a.id)||known.has(a.id))return false;
  const last=state[arpDirectAttemptKey(a)];
  return !(validDay(last)&&last<=today&&now.getTime()-Date.parse(last+'T00:00:00Z')<30*86400000);
 }).slice(0,limit).map(a=>a.id));
}
/** Sondagem conservadora: os endpoints de saldo/unidade nao devolvem o controle PNCP.
 * Exigir numero de ata com exercicio. Nao persistir respostas nem afirmar saldo por nome.
 */
export async function inspectArpBalances(ata,compras,{fetcher=requestPublicJSON}={}){
 if(compras.control!==officialAtaId(ata)||!/^\d{1,10}\/20\d{2}$/.test(compras.number)||
   Number(compras.number.slice(-4))<2024||!['158125','158459'].includes(compras.manager))
  return {eligible:false,reason:'unqualified_ata_number'};
 const params={numeroAta:compras.number,unidadeGerenciadora:compras.manager,pagina:'1',tamanhoPagina:'100'};
 const inspect=async url=>{
  const body=await fetcher(url);
  const rows=body?.resultado??body?.data??body?.dados;
  if(!Array.isArray(rows))throw Error('Resposta nao reconhecida');
  return {rows:rows.length,pages:body.totalPaginas??null,fields:Object.keys(Object.fromEntries(rows.flatMap(r=>Object.keys(r||{}).filter(k=>/^[a-zA-Z][a-zA-Z0-9]{0,60}$/.test(k)).map(k=>[k,true])))).sort(),
   exactCampus:rows.filter(r=>text(r.codigoUnidade)==='158459').length,
   exactReitoria:rows.filter(r=>text(r.codigoUnidade)==='158125').length};
 };
 const result={eligible:true};
 for(const [key,url] of [['units',query('3_consultarUnidadesItem',{...params,numeroItem:String(compras.items[0].number)})],
  ['balances',query('4_consultarEmpenhosSaldoItem',params)]]){
  try{result[key]=await inspect(url)}catch(e){result[key]={error:e.status?'http_'+e.status:'format'}}
 }
 return result;
}
/** Somente registros de unidades administrativas identificadas no cadastro Compras.gov.
 * quantidadeRegistrada pertence ao registro retornado, nao comprova reserva interna.
 * unidade no endpoint de saldo e unidade de medida; nunca interpretar como UASG.
 */
export function unitProbeUrl(ata,compras,number){
 if(compras.control!==officialAtaId(ata)||!/^\d{1,10}\/20\d{2}$/.test(compras.number)||
  Number(compras.number.slice(-4))<2024||!['158125','158459'].includes(compras.manager)||
  !pos(number)||!compras.items.some(i=>i.number===number))throw Error('Identidade de item de ata nao comprovada');
 return page=>query('3_consultarUnidadesItem',{numeroAta:compras.number,unidadeGerenciadora:compras.manager,
  numeroItem:String(number),pagina:String(page),tamanhoPagina:'100'});
}
export async function scanArpUnit(ata,compras,number,{fetcher=requestPublicJSON,maxPages=4}={}){
 const rows=await allPages(unitProbeUrl(ata,compras,number),{fetcher,maxPages});
 if(!rows.length)return {ok:false,reason:'empty'};
 const out=[],seen=new Set();
 for(const row of rows){
  if(text(row.numeroAta)!==compras.number||text(row.unidadeGerenciadora)!==compras.manager||
    Number(row.numeroItem)!==number)return {ok:false,reason:'identity_mismatch'};
  const code=text(row.codigoUnidade);
  if(!['158125','158459'].includes(code))continue;
  const registered=decimal(row.quantidadeRegistrada);
  if(registered===null||seen.has(code))return {ok:false,reason:'ambiguous_quantity'};
  seen.add(code);
  const item={unitCode:code,registered};
  const updated=day(row.dataHoraAtualizacao);
  if(updated&&inScopeDate(updated))item.sourceUpdatedAt=updated;
  out.push(item);
 }
 if(!out.length)return {ok:false,reason:'no_verified_ifc_unit'};
 return {ok:true,data:{number,units:out.sort((a,b)=>a.unitCode.localeCompare(b.unitCode))}};
}
export const unitProbeKey=(ata,compras,number)=>stateKey(['arp-unit-v2',ata.id,compras.control,compras.number,compras.manager,number]);
/** R39: universo estrutural e elegibilidade operacional, sem inferir ausencia. */
function arpUnitProbeCandidates(atas,details,{state={},now=new Date()}={}){
 const byId=new Map(atas.map(a=>[a.id,a])),today=now.toISOString().slice(0,10),tasks=[];
 for(const d of details){
  const ata=byId.get(d.ataId),c=d.compras;
  if(!ata||!c||!Array.isArray(c.items))continue;
  const observed=new Set((d.unitItems||[]).filter(x=>x.units?.length>0).map(x=>x.number));
  for(const number of [...new Set(c.items.map(i=>i.number))]){
   try{unitProbeUrl(ata,c,number);}catch{continue;}
   const key=unitProbeKey(ata,c,number),raw=state[key];
   const last=validDay(raw)&&raw<=today?raw:'',known=observed.has(number);
   const eligible=!last||now.getTime()-Date.parse(last+'T00:00:00Z')>=(known?30:7)*86400000;
   tasks.push({ata,compras:c,number,key,last,known,eligible});
  }
 }
 return tasks.sort((a,b)=>Number(a.known)-Number(b.known)||a.last.localeCompare(b.last)||a.ata.id.localeCompare(b.ata.id)||a.number-b.number);
}
function chooseArpUnitTasks(tasks,limit,out=[]){
 const used=new Set(out.map(t=>t.ata.id)),keys=new Set(out.map(t=>t.key));
 for(const t of tasks){
  if(out.length>=limit)break;
  if(used.has(t.ata.id)||keys.has(t.key))continue;
  out.push(t);used.add(t.ata.id);keys.add(t.key);
 }
 for(const t of tasks){
  if(out.length>=limit)break;
  if(keys.has(t.key))continue;
  out.push(t);keys.add(t.key);
 }
 return out;
}
export function planArpUnitProbes(atas,details,{state={},now=new Date(),limit=6,priorityIds=new Set()}={}){
 if(!pos(limit)||limit>6)throw Error('Limite de sondagem de unidades invalido');
 const tasks=arpUnitProbeCandidates(atas,details,{state,now}).filter(t=>t.eligible);
 // Até um terço das vagas existentes para atas referenciadas sem registro
 // positivo por item. Não significa participação comprovada.
 const out=chooseArpUnitTasks(tasks.filter(t=>priorityIds.has(t.ata.id)&&!t.known),Math.floor(limit/3));
 return chooseArpUnitTasks(tasks,limit,out);
}
/** Fotografia do mesmo universo de itens, antes/depois da sondagem. */
export function summarizeArpUnitCoverage({atas,priorityIds=new Set(),beforeDetails,afterDetails=beforeDetails,plan=[],state={},now=new Date()}){
 const tasks=arpUnitProbeCandidates(atas,beforeDetails,{state,now});
 const after=arpUnitProbeCandidates(atas,afterDetails,{state,now});
 const afterKeys=new Set(after.map(t=>t.key)),positiveAfter=new Set(after.filter(t=>t.known).map(t=>t.key));
 const selected=new Set(plan.map(t=>t.key)),eligible=new Set(tasks.filter(t=>t.eligible).map(t=>t.key));
 if(selected.size!==plan.length||[...selected].some(k=>!eligible.has(k))||
    afterKeys.size!==tasks.length||tasks.some(t=>!afterKeys.has(t.key)))
  throw Error('Universo da sondagem de unidades divergente');
 const summarize=rows=>{
  const missing=rows.filter(t=>!t.known),positive=rows.length-missing.length;
  const gained=missing.filter(t=>positiveAfter.has(t.key));
  const result={qualifiedAtas:new Set(rows.map(t=>t.ata.id)).size,qualifiedItems:rows.length,
   positiveBefore:positive,noPositiveBefore:missing.length,eligibleWithoutPositive:missing.filter(t=>t.eligible).length,
   deferredWithoutPositive:missing.filter(t=>!t.eligible).length,
   selected:rows.filter(t=>selected.has(t.key)).length,selectedWithoutPositive:missing.filter(t=>selected.has(t.key)).length,
   newlyPositive:gained.length,newlyPositiveSelected:gained.filter(t=>selected.has(t.key)).length,
   positiveAfter:rows.filter(t=>positiveAfter.has(t.key)).length,noPositiveAfter:rows.filter(t=>!positiveAfter.has(t.key)).length};
  if(result.noPositiveBefore!==result.eligibleWithoutPositive+result.deferredWithoutPositive||
   result.positiveAfter!==result.positiveBefore+result.newlyPositive||
   result.selectedWithoutPositive>result.eligibleWithoutPositive||result.newlyPositive!==result.newlyPositiveSelected)
   throw Error('Conservacao da sondagem de unidades divergente');
  return result;
 };
 return {all:summarize(tasks),referenced:summarize(tasks.filter(t=>priorityIds.has(t.ata.id))),
  caveat:'Sem registro positivo pode significar consulta vazia, inconclusiva, adiada ou nao realizada; nao e saldo zero.'};
}
export function applyArpUnit(detail,ata,entry){
 const old=detail.unitItems||[],previous=old.find(x=>x.number===entry.number);
 if(previous?.units.some(u=>!entry.units.some(v=>v.unitCode===u.unitCode)))throw Error('Unidade confirmada ausente');
 const next={...detail,unitItems:old.filter(x=>x.number!==entry.number).concat(entry).sort((a,b)=>a.number-b.number)};
 validateArpDetails([next],[ata]);
 return JSON.stringify(next)===JSON.stringify(detail)?detail:next;
}
/** Observed PNCP /atas/{ata}/contratos response (I6.2, 46983670185):
 * zero rows, zero totals, empty=true, remaining=-1 on the first page.
 * Normalize only this redundant counter, only in this endpoint adapter.
 * Other envelopes and later pages retain strict validation. */
async function fetchAtaInstrumentPage(fetcher,url,onNormalizedEmpty){
 const body=await fetcher(url);
 const aliases=['resultado','data','dados'].filter(k=>Object.hasOwn(body??{},k));
 const rows=aliases.length===1?body[aliases[0]]:null;
 if(new URL(url).searchParams.get('pagina')==='1'&&Array.isArray(rows)&&rows.length===0&&
  body.totalRegistros===0&&body.totalPaginas===0&&body.empty===true&&
  (body.paginasRestantes===-1||body.paginasRestantes==='-1')&&
  (body.numeroPagina===undefined||body.numeroPagina===1||body.numeroPagina==='1')){
  onNormalizedEmpty?.();
  return {...body,paginasRestantes:0};
 }
 return body;
}
export async function scanAtaInstruments(ata,{fetcher=requestPublicJSON,maxPages=8,onNormalizedEmpty}={}){
 officialAtaId(ata);
 const rows=await allPages(page=>ataUrl(ata.procurementId)+'/'+ata.sequence+'/contratos?pagina='+page+'&tamanhoPagina=100',
  {fetcher:url=>fetchAtaInstrumentPage(fetcher,url,onNormalizedEmpty),maxPages});
 const ids=new Set(),out=[];
 for(const row of rows){
  const id=text(row.numeroControle),m=CONTROL.exec(id);
  if(!m||Number(row.sequencialContrato)!==Number(id.slice(17,23))||text(row.orgaoEntidade?.cnpj)!==m[1])
   throw Error('Instrumento sem identidade oficial');
  if(ids.has(id))throw Error('Instrumento duplicado');ids.add(id);
  if(Number(m[2])<2024||![CAMPUS_CNPJ,REITORIA_CNPJ].includes(m[1]))continue;
  const r={pncpId:id};
  const unit=text(row.unidadeExecutora?.codigo);
  if(/^\d{6}$/.test(unit))r.unitCode=unit;
  if(typeof row.frutoAdesao==='boolean')r.adhesion=row.frutoAdesao;
  out.push(r);
 }
 return assertPublicSafe(out.sort((a,b)=>a.pncpId.localeCompare(b.pncpId)));
}
/** PNCP manual 2.6 §§12.9–12.10: list metadata only. Never request the binary endpoint. */
export async function scanAtaFiles(ata,{fetcher=requestPublicJSON}={}){
 officialAtaId(ata);
 const body=await fetcher(ataUrl(ata.procurementId)+'/'+ata.sequence+'/arquivos');
 const rows=Array.isArray(body)?body:body?.data??body?.dados;
 if(!Array.isArray(rows)||rows.length>1000)throw Error('Lista de arquivos ARP invalida');
 if(!Array.isArray(body)){
  const n=body.totalRegistros,p=body.totalPaginas;
  const synthetic=rows.length===0&&p===0&&n===undefined&&Array.isArray(body.dados)&&Object.keys(body).every(k=>['dados','totalPaginas'].includes(k));
  if(!synthetic&&!(Number.isSafeInteger(n)&&n===rows.length&&((p===0&&n===0)||p===1)))throw Error('Lista de arquivos ARP incompleta');
 }
 const seen=new Set(),files=[];
 for(const row of rows){
  const seq=Number(row?.sequencialDocumento);
  if(!pos(seq)||seq>999999||seen.has(seq))throw Error('Sequencial de arquivo ARP invalido ou duplicado');
  seen.add(seq);const f={seq};
  const type=Number(row.tipoDocumentoId);if(pos(type)&&type<=9999)f.type=type;
  const published=day(row.dataPublicacaoPncp);if(published&&inScopeDate(published))f.published=published;
  files.push(f);
 }
 return files.sort((a,b)=>a.seq-b.seq);
}
/** Per-run memoization only. Failed requests are not retained. Bounded by URL count. */
export function memoizedArpFetcher(fetcher=requestPublicJSON,limit=40){
 const cache=new Map();
 return async url=>{
  if(cache.has(url))return cache.get(url);
  const response=await fetcher(url);
  if(cache.size>=limit)cache.delete(cache.keys().next().value);
  cache.set(url,response);return response;
 };
}
export function arpFailureCategory(e){
 if(e instanceof ArpPaginationFailure&&PAGINATION_FAILURES.has(e.category))return e.category;
 if(Number.isInteger(e?.status)&&e.status>=400&&e.status<=599)return 'http_'+e.status;
 const {failureReason}=describeCatalogFailure(e);
 if(['timeout_or_abort','transport','invalid_json'].includes(failureReason))return failureReason;
 const msg=e?.message||'';
 const checks=[
  [/Paginacao divergente/,'pagination_conflict'],[/Pagina vazia|Contagem excedente|Lista incompleta|incompleta/,'incomplete_response'],
  [/Limite de paginas/,'page_limit'],[/identidade oficial/,'instrument_identity_conflict'],
  [/Identidade de controle direto ARP/,'direct_identity_conflict'],
  [/Instrumento duplicado/,'duplicate_instrument'],[/Item sem identidade/,'item_supplier_missing'],
  [/Item sem dados/,'item_data_missing'],[/Itens duplicados/,'duplicate_item'],
  [/Faltam parametros/,'missing_query_parameters'],[/ausente/,'previous_evidence_conflict'],
  [/arquivo ARP|arquivos ARP/,'file_metadata_conflict'],[/timeout|aborted/i,'timeout']
 ];
 return checks.find(([p])=>p.test(msg))?.[1]||'validation_or_conflict';
}
export function validateArpDetails(details,atas){
 if(!Array.isArray(details))throw Error('Detalhes ARP invalidos');
 const byId=new Map(atas.map(a=>[a.id,a])),seen=new Set();
 for(const d of details){
  const ata=byId.get(d.ataId);
  if(!ata||seen.has(d.ataId)||Object.keys(d).some(k=>!['ataId','compras','instruments','unitItems','files'].includes(k))||
    (!d.compras&&!Object.hasOwn(d,'instruments')&&!Object.hasOwn(d,'files')))throw Error('Evidencia de ata invalida');
  seen.add(d.ataId);officialAtaId(ata);
  if(d.compras){
   const c=d.compras;
   if(Object.keys(c).some(k=>!['control','number','manager','items'].includes(k))||c.control!==officialAtaId(ata)||
    !/^\d{1,10}(?:\/20\d{2})?$/.test(c.number)||!['158125','158459'].includes(c.manager)||!Array.isArray(c.items)||!c.items.length)
    throw Error('Vinculo Compras invalido');
   const keys=new Set();
   for(const i of c.items){
    if(!pos(i.number)||keys.has(itemKey(i))||(!i.supplierCnpj&&!i.supplierCpfMasked)||
     (i.supplierCnpj!==undefined&&!/^\d{14}$/.test(i.supplierCnpj))||
     (i.supplierCpfMasked!==undefined&&!/^\*\*\*\.\d{3}\.\d{3}-\*\*$/.test(i.supplierCpfMasked))||
     (i.supplierCnpj&&i.supplierCpfMasked)||Object.keys(i).some(k=>!['number','supplierCnpj','supplierCpfMasked','homologatedItem','homologatedSupplier','committedQuantity','unitPrice','totalPrice','excluded'].includes(k))||
     (i.excluded!==undefined&&typeof i.excluded!=='boolean')||
     ['homologatedItem','homologatedSupplier','committedQuantity','unitPrice','totalPrice'].some(k=>i[k]!==undefined&&(typeof i[k]!=='string'||decimal(i[k])!==i[k])))
      throw Error('Item ARP invalido');
    keys.add(itemKey(i));
   }
  }
  if(Object.hasOwn(d,'unitItems')){
   if(!d.compras||!Array.isArray(d.unitItems)||!d.unitItems.length)throw Error('Registro de unidade sem ata');
   const items=new Set();
   for(const entry of d.unitItems){
    if(!pos(entry.number)||items.has(entry.number)||!d.compras.items.some(i=>i.number===entry.number)||
     Object.keys(entry).some(k=>!['number','units'].includes(k))||!Array.isArray(entry.units)||!entry.units.length)
      throw Error('Unidade sem item identificado');
    items.add(entry.number);const codes=new Set();
    for(const u of entry.units){
     if(!['158125','158459'].includes(u.unitCode)||codes.has(u.unitCode)||typeof u.registered!=='string'||decimal(u.registered)!==u.registered||
      Object.keys(u).some(k=>!['unitCode','registered','sourceUpdatedAt'].includes(k))||
      (u.sourceUpdatedAt!==undefined&&(!validDay(u.sourceUpdatedAt)||!inScopeDate(u.sourceUpdatedAt))))throw Error('Quantidade de unidade invalida');
     codes.add(u.unitCode);
    }
   }
  }
  if(Object.hasOwn(d,'files')){
   if(!Array.isArray(d.files)||d.files.length>1000)throw Error('Arquivos ARP invalidos');
   const seqs=new Set();
   for(const f of d.files){
    if(!pos(f.seq)||f.seq>999999||seqs.has(f.seq)||Object.keys(f).some(k=>!['seq','type','published'].includes(k))||
     (f.type!==undefined&&(!pos(f.type)||f.type>9999))||
     (f.published!==undefined&&(!validDay(f.published)||!inScopeDate(f.published))))throw Error('Metadado de arquivo ARP invalido');
    seqs.add(f.seq);
   }
  }
  if(Object.hasOwn(d,'instruments')){
   if(!Array.isArray(d.instruments))throw Error('Instrumentos ARP invalidos');
   const keys=new Set();
   for(const i of d.instruments){
    const m=CONTROL.exec(i.pncpId);
    if(!m||Number(m[2])<2024||![CAMPUS_CNPJ,REITORIA_CNPJ].includes(m[1])||keys.has(i.pncpId)||
     Object.keys(i).some(k=>!['pncpId','unitCode','adhesion'].includes(k))||
     (i.unitCode!==undefined&&!/^\d{6}$/.test(i.unitCode))||(i.adhesion!==undefined&&typeof i.adhesion!=='boolean'))
      throw Error('Instrumento vinculado invalido');
    keys.add(i.pncpId);
   }
  }
 }
 return assertPublicSafe(details);
}
export function applyArpDetail(previous,ata,kind,value){
 const old=previous||{ataId:ata.id};
 if(!['compras','instruments','files'].includes(kind))throw Error('Tipo de evidencia invalido');
 // An incomplete or transiently empty list must not erase previously observed file links.
 if(kind==='files'&&old.files?.some(f=>!value.some(v=>v.seq===f.seq)))throw Error('Arquivo confirmado ausente; revalidar na fonte');
 if(kind==='instruments'&&old.instruments?.some(i=>!value.some(v=>v.pncpId===i.pncpId)))
  throw Error('Instrumento confirmado ausente; nao presumir cancelamento');
 if(kind==='compras'&&old.compras?.items.some(i=>!value.items.some(v=>itemKey(v)===itemKey(i))))
  throw Error('Item confirmado ausente; nao presumir exclusao');
 const next={...old,[kind]:value};
 // Se a identidade do numero da ata mudou, nao manter dados de unidade antigos.
 if(kind==='compras'&&old.compras&&(old.compras.number!==value.number||old.compras.manager!==value.manager))delete next.unitItems;
 validateArpDetails([next],[ata]);
 return JSON.stringify(next)===JSON.stringify(old)?old:next;
}
export const arpKey=(ata,kind)=>stateKey(['arp-details',kind,ata]);
export const arpFailureKey=(ata,kind)=>stateKey(['arp-failure',kind,ata.id]);
/** R32: a elegibilidade operacional e a reserva usam o mesmo universo. */
function arpDetailCandidates(atas,details,{kind,state,now}){
 const by=new Map(details.map(d=>[d.ataId,d])),today=now.toISOString().slice(0,10);
 const eligible=atas.filter(a=>{
  if(!inScopePurchaseId(a.procurementId))return false;
  const stamp=state[arpKey(a,kind)],known=Object.hasOwn(by.get(a.id)||{},kind);
  if(state[arpFailureKey(a,kind)]===today)return false;
  if(validDay(stamp)&&stamp<=today&&now.getTime()-Date.parse(stamp+'T00:00:00Z')<(known?30:7)*86400000)return false;
  return true;
 });
 return {by,eligible};
}
function diverseArpDetails(rows,limit,offset){
 const groups=new Map();
 for(const a of rows){
  if(!groups.has(a.procurementId))groups.set(a.procurementId,[]);
  groups.get(a.procurementId).push(a);
 }
 const lists=[...groups.entries()].sort(([a],[b])=>a.localeCompare(b))
  .map(([,g])=>g.sort((a,b)=>a.sequence-b.sequence));
 const start=offset%Math.max(1,lists.length),ordered=lists.slice(start).concat(lists.slice(0,start)),out=[];
 while(out.length<limit&&ordered.some(g=>g.length))
  for(const g of ordered){if(g.length)out.push(g.shift());if(out.length===limit)break}
 return out;
}
export function planArpDetails(atas,details,{kind,state={},now=new Date(),limit=5,slot=Math.floor(now.getTime()/14400000),priorityIds=new Set()}={}){
 if(!['compras','instruments','files'].includes(kind)||!pos(limit)||limit>(kind==='files'?50:10))throw Error('Plano invalido');
 if(!Number.isSafeInteger(slot)||slot<0)throw Error('Rodizio invalido');
 const {by,eligible}=arpDetailCandidates(atas,details,{kind,state,now});
 const unknown=a=>!Object.hasOwn(by.get(a.id)||{},kind);
 // Até um terço para referências integrais ainda sem evidência canônica.
 // Vagas restantes mantêm a ordem de pendências antes das revisões.
 const out=diverseArpDetails(eligible.filter(a=>unknown(a)&&priorityIds.has(a.id)),Math.floor(limit/3),slot);
 const used=new Set(out.map(a=>a.id));
 for(const known of [false,true]){
  const extra=diverseArpDetails(eligible.filter(a=>!used.has(a.id)&&unknown(a)!==known),
   limit-out.length,slot*limit);
  out.push(...extra);
  for(const a of extra)used.add(a.id);
 }
 return out;
}
/** Cobertura da mesma coorte, sem IDs no relatório. Listas vazias
 * são evidência de consulta, não existência positiva de vínculo. */
export function summarizeReferencedArpDetails({kind,priorityIds,eligibleAtas,beforeDetails,afterDetails=beforeDetails,plan=[],state={},now=new Date()}){
 const known=rows=>new Set(rows.filter(d=>Object.hasOwn(d,kind)).map(d=>d.ataId));
 const before=known(beforeDetails),after=known(afterDetails);
 const pending=new Set([...priorityIds].filter(id=>!before.has(id)));
 const structural=new Set(eligibleAtas.filter(a=>inScopePurchaseId(a.procurementId)).map(a=>a.id));
 const {eligible}=arpDetailCandidates(eligibleAtas,beforeDetails,{kind,state,now});
 const due=new Set(eligible.map(a=>a.id)),selected=new Set(plan.map(a=>a.id));
 const count=(ids,predicate)=>[...ids].filter(predicate).length;
 const report={referenced:priorityIds.size,observedBefore:priorityIds.size-pending.size,pendingBefore:pending.size,
  blockedPrerequisites:count(pending,id=>!structural.has(id)),
  deferredOperational:count(pending,id=>structural.has(id)&&!due.has(id)),
  eligiblePending:count(pending,id=>due.has(id)),
  selectedPending:count(pending,id=>selected.has(id)),
  newlyObserved:count(pending,id=>after.has(id)),
  newlyObservedSelected:count(pending,id=>selected.has(id)&&after.has(id)),
  observedAfter:count(priorityIds,id=>after.has(id)),pendingAfter:count(priorityIds,id=>!after.has(id))};
 if(report.pendingBefore!==report.blockedPrerequisites+report.deferredOperational+report.eligiblePending||
  report.selectedPending>report.eligiblePending||report.observedAfter!==report.observedBefore+report.newlyObserved||
  report.pendingBefore!==report.pendingAfter+report.newlyObserved)
  throw Error('Conservacao da coorte de detalhes ARP divergente');
 return report;
}
