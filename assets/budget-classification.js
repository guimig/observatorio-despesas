/** Classificacao documental, nao saldo nem dotacao. SIOP e apenas referencia. */
const BASE_DIMENSIONS=Object.freeze({
 action:'Ação orçamentária',program:'Programa',function:'Função',subfunction:'Subfunção',
 budgetPlan:'Plano orçamentário (PO)',locator:'Localizador',subtitle:'Subtítulo',
 economicCategory:'Categoria econômica',group:'Grupo de despesa',applicationMode:'Modalidade de aplicação',
 element:'Elemento de despesa',pi:'Plano interno (PI) confirmado · PNCP'
});
export const BUDGET_DIMENSIONS=Object.freeze({...BASE_DIMENSIONS,nd:'Natureza da despesa (ND)',subelement:'Subelemento observado (itens de NE)',ndd:'Natureza detalhada (NDD candidata)'});
export const SIOP_DIMENSIONS=Object.freeze({...BASE_DIMENSIONS,
 sphere:'Esfera',fundingSource:'Fonte de recursos',primaryResult:'Resultado primário',
 useIdentifier:'Identificador de uso'});
const context=new Set(['budgetPlan','locator']);
const patterns={action:/^[A-Z0-9]{4}$/,program:/^\d{4}$/,function:/^\d{2}$/,subfunction:/^\d{3}$/,
 budgetPlan:/^[A-Z0-9]{4}$/,locator:/^\d{4}$/,subtitle:/^[A-Z0-9]{8}$/,
 economicCategory:/^\d$/,group:/^\d$/,applicationMode:/^\d{2}$/,element:/^\d{2}$/};
export function observedCode(value,kind){
 if(typeof value!=='string')return null;
 const m=/^([A-Z0-9]+)(?:\s+[-–—]\s*.*)?$/i.exec(value.trim());
 return m&&patterns[kind]?.test(m[1].toUpperCase())?m[1].toUpperCase():null;
}
function yearOf(doc){return /^20\d{2}-/.test(doc?.date||'')?doc.date.slice(0,4):null;}
function sentinel(value){
 if(typeof value!=='string'||!value.trim()||/^-\d+(?:\s|$)/.test(value.trim())&&!/m[úu]ltipl/i.test(value))return 'missing';
 if(/(?:^|\s|-\s*)m[úu]ltipl[oa](?:\s|$)/i.test(value))return 'multiple';
 return null;
}
const missing=()=>({key:'missing',label:'Não recuperado / não informado',kind:'missing'});
const multiple=()=>({key:'multiple',label:'Múltiplas classificações (sem rateio)',kind:'multiple'});
export const ND_COMPONENTS=Object.freeze(['economicCategory','group','applicationMode','element']);

export function documentNature(doc){
 const components={},states={};
 const hasYear=!!yearOf(doc);
 for(const dimension of ND_COMPONENTS){
  const raw=hasYear?doc?.nature?.[dimension]:undefined;
  const marker=sentinel(raw),code=marker?null:observedCode(raw,dimension);
  const state=marker||(code?'observed':'invalid');
  states[dimension]=state;
  if(state==='observed')components[dimension]=code;
 }
 const values=Object.values(states);
 const status=values.includes('multiple')?'multiple':values.includes('invalid')?'invalid':
  values.every(v=>v==='observed')?'complete':values.every(v=>v==='missing')?'missing':'partial';
 return {status,components,states,code:status==='complete'?ND_COMPONENTS.map(d=>components[d]).join(''):null};
}

export const ND_STATUS_LABELS=Object.freeze({
 complete:'Completa estruturalmente',partial:'ND incompleta',missing:'Não recuperada / não informada',
 multiple:'Múltiplas classificações (sem rateio)',invalid:'ND com código inválido'
});
export function budgetBucket(doc,dimension,{confirmedPi=[]}={}){
 if(!Object.hasOwn(BUDGET_DIMENSIONS,dimension))return missing();
 const year=yearOf(doc);if(!year)return missing();
 if(isItemNatureDimension(dimension))return missing();
 if(dimension==='nd'){
  const nd=documentNature(doc);
  if(nd.status!=='complete')return {key:nd.status,label:ND_STATUS_LABELS[nd.status],kind:nd.status};
  const elementLabel=doc.nature.element.replace(/^\s*\d{2}\s*[-–—]\s*/,'').trim();
  return {key:JSON.stringify([year,'nd',null,nd.code]),label:year+' · '+nd.code+
   (elementLabel&&elementLabel!==nd.components.element?' — '+elementLabel:''),kind:'observed',year,code:nd.code};
 }
 if(dimension==='pi'){
  if(doc.phase!==1)return missing();
  const pi=[...new Set(confirmedPi.filter(v=>typeof v==='string'&&v.trim()))].sort();
  if(!pi.length)return missing();if(pi.length>1)return multiple();
  return {key:JSON.stringify([year,'pi',null,pi[0]]),label:year+' · '+pi[0],kind:'observed',year,code:pi[0]};
 }
 const raw=doc.nature?.[dimension],status=sentinel(raw);
 if(status==='missing')return missing();if(status==='multiple')return multiple();
 const code=observedCode(raw,dimension);
 const action=context.has(dimension)?observedCode(doc.nature?.action,'action'):null;
 if(context.has(dimension)&&!action)return {key:'context_missing',label:'PO/localizador sem ação inequívoca',kind:'missing'};
 const key=JSON.stringify([year,dimension,action,code||raw]);
 return {key,label:year+' · '+(action?action+' / ':'')+raw,kind:'observed',year,code,action};
}
export function referenceFor(catalog,bucket,dimension){
 if(bucket?.kind!=='observed'||!bucket.code||dimension==='pi'||dimension==='subtitle'||dimension==='nd'||isItemNatureDimension(dimension))return null;
 const dictionary=catalog?.dictionaries?.find(d=>String(d.year)===bucket.year);
 const rows=dictionary?.rows?.filter(r=>r.kind===dimension&&r.code===bucket.code&&
  (!context.has(dimension)||r.action===bucket.action))||[];
 return rows.length===1?rows[0].label:null;
}
/** A fonte registra subelemento do item (dois dígitos), não ND completa do item.
 * Não interpretar código do item de compra ou texto livre como subelemento.
 * 00 é preservado como observado sem detalhamento específico. */
export function itemSubelement(item){
 const raw=item?.sub;
 if(raw===undefined||raw===null||raw==='')return {status:'missing',code:null};
 if(typeof raw!=='string'||!/^\d{2}$/.test(raw))return {status:'unsupported_format',code:null};
 return {status:raw==='00'?'zero_unspecified':'observed',code:raw};
}
export function candidateDetailedNature(nd,item){
 const sub=itemSubelement(item);
 if(sub.status!=='observed')return {status:sub.status,code:null};
 if(nd?.status!=='complete'||typeof nd.code!=='string'||!/^\d{6}$/.test(nd.code))
  return {status:'parent_nd_unavailable',code:null};
 return {status:'derived_candidate',code:nd.code+sub.code};
}


export const ITEM_NATURE_DIMENSIONS=Object.freeze(['subelement','ndd']);
export const ITEM_NATURE_STATUS_LABELS=Object.freeze({
 not_collected:'Itens ainda não coletados',legacy_catalog:'Catálogo de itens anterior à versão atual',
 empty_catalog:'Nenhum item informado',ambiguous_sequence:'Sequências de itens ambíguas',
 ambiguous_identity:'Identidade da NE ambígua',missing:'Subelemento não informado',
 unsupported_format:'Formato de subelemento não reconhecido',zero_unspecified:'00 · Subelemento não especificado',
 parent_nd_unavailable:'Subelemento disponível, ND da NE incompleta ou ambígua'
});
export const isItemNatureDimension=d=>ITEM_NATURE_DIMENSIONS.includes(d);
export function itemNatureCatalogStatus(doc,items,{ambiguousIdentity=false}={}){
 if(doc?.phase!==1||!/^158459\d{5}20\d{2}NE\d{6}$/.test(doc.id||'')||
    Number(doc.id.slice(11,15))<2024||!yearOf(doc)||yearOf(doc)<'2024')return 'not_applicable';
 if(ambiguousIdentity)return 'ambiguous_identity';
 if(!Array.isArray(items))return 'not_collected';
 if(doc.itemsDetailVersion!==2)return 'legacy_catalog';
 if(!items.length)return 'empty_catalog';
 if(items.some(i=>!Number.isSafeInteger(i?.seq)||i.seq<1)||new Set(items.map(i=>i.seq)).size!==items.length)return 'ambiguous_sequence';
 return 'observed_catalog';
}
const itemState=status=>({key:status,kind:status,label:ITEM_NATURE_STATUS_LABELS[status]});
function normalizedSubLabel(label){return typeof label==='string'?label.trim().replace(/\s+/g,' '):'';}
/** Subelemento isolado não é uma NDD: manter contexto do elemento e descrição,
 * inclusive quando o elemento não é conhecido. */
export function itemNatureRows(doc,{items,ambiguousIdentity=false}={}){
 const catalog=itemNatureCatalogStatus(doc,items,{ambiguousIdentity});
 if(catalog==='not_applicable')return [];
 if(catalog!=='observed_catalog')return [{seq:null,subelement:itemState(catalog),ndd:itemState(catalog)}];
 const year=yearOf(doc),nd=documentNature(doc),element=nd.components.element??null;
 return items.map(item=>{
  const sub=itemSubelement(item),candidate=candidateDetailedNature(nd,item);
  const description=normalizedSubLabel(item.subdesc);
  const subelement=sub.status==='observed'?{
   key:JSON.stringify([year,'subelement',element,sub.code,description.toLocaleLowerCase('pt-BR')]),
   label:year+' · '+sub.code+(description?' — '+description:'')+' · '+(element?'Elemento '+element:'Elemento não confirmado'),
   kind:'observed',year,code:sub.code
  }:itemState(sub.status);
  const ndd=candidate.code?{
   key:JSON.stringify([year,'ndd',null,candidate.code]),label:year+' · '+candidate.code,
   kind:'observed',year,code:candidate.code,description
  }:itemState(candidate.status);
  return {seq:item.seq,subelement,ndd};
 });
}
/** As duas dimensões de item precisam coincidir no mesmo item, não apenas na mesma NE. */
export function matchingItemNatureRows(doc,filters,options={}){
 const {except=null}=options;
 return itemNatureRows(doc,options).filter(row=>ITEM_NATURE_DIMENSIONS.every(d=>
  d===except||!filters?.[d]?.length||filters[d].includes(row[d].key)));
}
export function itemNatureCoverage(entries,dimension,filters={},options={}){
 const result={documents:0,withCode:0,withoutCode:0,notApplicable:0,withPartial:0};
 for(const entry of entries){
  const rows=matchingItemNatureRows(entry.doc,filters,{...itemContext(entry,options),except:dimension});
  if(!rows.length){result.notApplicable++;continue;}
  result.documents++;
  const known=rows.some(r=>r[dimension].kind==='observed');
  if(known){result.withCode++;if(rows.some(r=>r[dimension].kind!=='observed'))result.withPartial++;}
  else result.withoutCode++;
 }
 return result;
}
function itemContext(entry,{itemsFor=e=>e.data?.itemsByDocument?.[e.doc.id]}={}){
 return {items:itemsFor(entry),ambiguousIdentity:entry.ambiguousIdentity===true};
}
/** OR dentro da dimensão, E entre dimensões; filtros de item no mesmo item. */
export function matchesBudgetFilters(doc,filters,{confirmedPi=[],except=null,items,ambiguousIdentity=false}={}){
 const entries=Object.entries(filters||{}).filter(([d,keys])=>d!==except&&keys.length);
 if(!entries.filter(([d])=>!isItemNatureDimension(d)).every(([dimension,keys])=>
  keys.includes(budgetBucket(doc,dimension,{confirmedPi}).key)))return false;
 return !entries.some(([d])=>isItemNatureDimension(d))||
  matchingItemNatureRows(doc,filters,{items,ambiguousIdentity,except}).length>0;
}
export function summarizeBudget(entries,dimension,{confirmedPi=()=>[],filters={},itemsFor}={}){
 const groups=new Map(),itemDimension=isItemNatureDimension(dimension);
 const countOnly=dimension==='nd'||itemDimension||['nd',...ITEM_NATURE_DIMENSIONS].some(d=>filters[d]?.length);
 for(const entry of entries||[]){
  const doc=entry.doc,local=new Map();
  if(itemDimension){
   for(const row of matchingItemNatureRows(doc,filters,{...itemContext(entry,{itemsFor}),except:dimension})){
    const b=row[dimension],v=local.get(b.key)||{bucket:b,items:0,descriptions:new Set()};
    if(row.seq!==null)v.items++;
    if(b.description)v.descriptions.add(b.description);
    local.set(b.key,v);
   }
  }else{
   const b=budgetBucket(doc,dimension,{confirmedPi:confirmedPi(doc)});
   local.set(b.key,{bucket:b});
  }
  for(const {bucket,items,descriptions} of local.values()){
   let g=groups.get(bucket.key);
   if(!g){g={...bucket,count:0,phase:Object.fromEntries([1,2,3].map(p=>[p,{count:0,known:0,unknown:0,cents:countOnly?null:0}]))};
    if(itemDimension){g.itemCount=0;g._descriptions=new Set();}
    groups.set(bucket.key,g);}
   g.count++;
   if(itemDimension){g.itemCount+=items;for(const d of descriptions)g._descriptions.add(d);}
   const phase=g.phase[doc.phase];if(!phase)continue;
   phase.count++;
   if(countOnly)continue;
   if(Number.isSafeInteger(doc.cents)&&Number.isSafeInteger(phase.cents+doc.cents)){phase.known++;phase.cents+=doc.cents;}
   else phase.unknown++;
  }
 }
 return [...groups.values()].map(({_descriptions,description,...g})=>{
  if(_descriptions?.size){
   const labels=[..._descriptions].sort((a,b)=>a.localeCompare(b,'pt-BR'));
   g.searchLabels=labels.join(' ');
   g.label+=' — '+labels.slice(0,2).join(' / ')+(labels.length>2?' / +'+(labels.length-2)+' descrições':'');
  }
  return g;
 }).sort((a,b)=>b.count-a.count||a.label.localeCompare(b.label,'pt-BR'));
}
export function budgetFacetOptions(entries,dimension,filters,{confirmedPi=()=>[],itemsFor}={}){
 const groups=summarizeBudget(entries,dimension,{confirmedPi,itemsFor});
 const contextGroups=summarizeBudget(entries.filter(entry=>matchesBudgetFilters(entry.doc,filters,
  {confirmedPi:confirmedPi(entry.doc),except:dimension,...itemContext(entry,{itemsFor})})),
  dimension,{confirmedPi,itemsFor,filters});
 const counts=new Map(contextGroups.map(g=>[g.key,g]));
 return groups.map(g=>({...g,compatible:counts.get(g.key)?.count||0,
  ...(isItemNatureDimension(dimension)?{compatibleItems:counts.get(g.key)?.itemCount||0}:{})}));
}

export function toggleVisibleBudgetOptions(selected,visible){
 const keys=[...new Set(visible)],all=keys.length>0&&keys.every(k=>selected.includes(k));
 return all?selected.filter(k=>!keys.includes(k)):[...new Set([...selected,...keys])];
}
export function budgetValueMetricAllowed(dimension,filters,phase){
 return ['1','2','3'].includes(String(phase))&&!['nd',...ITEM_NATURE_DIMENSIONS].includes(dimension)&&!['nd',...ITEM_NATURE_DIMENSIONS].some(d=>filters?.[d]?.length);
}
