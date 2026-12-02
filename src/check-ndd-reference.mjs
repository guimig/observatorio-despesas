/** R15: comparação local com referência oficial fornecida e normalizada por exercício.
 * Não autentica a fonte, vigência diária, classificação individual ou montantes. */
import {readFile,realpath,stat} from 'node:fs/promises';
import {relative,resolve,isAbsolute,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readFourFrontsInputs} from './audit-four-fronts.mjs';
import {buildIntegratedIndex} from '../assets/integrated-trajectory.js';
import {auditExpenseNature,normalizedDescription} from './audit-expense-nature.mjs';
import {FIRST_YEAR} from './collection-scope.mjs';

const MAX_BYTES=32*1024*1024;
const validDay=d=>typeof d==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
const code8=c=>typeof c==='string'&&/^\d{8}$/.test(c);
const shape=(o,keys)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const contained=(root,path)=>{const rel=relative(root,path);return rel===''||!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep);};
const rejected=reason=>({ok:false,reason,sourceAuthenticated:false,monetaryAggregationAuthorized:false,publishEligible:false});
export function validateNddReference(snapshot,asOf){
 if(!validDay(asOf)||Number(asOf.slice(0,4))<FIRST_YEAR)throw Error('invalid_audit_date');
 if(!shape(snapshot,['schemaVersion','source','years'])||snapshot.schemaVersion!==1||snapshot.source!=='SIAFI_CONNATSOF'||!Array.isArray(snapshot.years)||!snapshot.years.length)throw Error('invalid_reference');
 const years=new Map();
 for(const entry of snapshot.years){
  if(!shape(entry,['year','referenceDate','extractedOn','scope','rows'])||!Number.isInteger(entry.year)||entry.year<FIRST_YEAR||years.has(entry.year)||
   !validDay(entry.referenceDate)||Number(entry.referenceDate.slice(0,4))!==entry.year||
   !validDay(entry.extractedOn)||entry.extractedOn<entry.referenceDate||entry.extractedOn>asOf||
   !['partial','complete_declared'].includes(entry.scope)||!Array.isArray(entry.rows)||!entry.rows.length)throw Error('invalid_reference_year');
  const rows=new Map();
  for(const row of entry.rows){
   if(!shape(row,['code','description'])||!code8(row.code)||rows.has(row.code)||typeof row.description!=='string'||
    row.description.length>500||!normalizedDescription(row.description))throw Error('invalid_reference_row');
   rows.set(row.code,normalizedDescription(row.description));
  }
  years.set(entry.year,{scope:entry.scope,rows});
 }
 return years;
}
export async function readExternalNddReference(file,repositoryRoot,asOf){
 const [path,root]=await Promise.all([realpath(resolve(file)),realpath(repositoryRoot)]);
 if(contained(root,path))throw Error('input_inside_repository');
 const info=await stat(path);if(!info.isFile()||info.size>MAX_BYTES)throw Error('invalid_input_size_or_type');
 const raw=await readFile(path);if(raw.length>MAX_BYTES)throw Error('invalid_input_size_or_type');
 return validateNddReference(JSON.parse(raw.toString('utf8')),asOf);
}
const counts=()=>({yearCodes:0,items:0,technicalItems:0});
const add=(bucket,g)=>{bucket.yearCodes++;bucket.items+=g.items;bucket.technicalItems+=g.technicalItems;};
export function compareNddReferenceGroups(groups,reference=new Map()){
 const total=counts(),statuses={},years=new Map(),seen=new Set();
 for(const g of groups){
  if(!Number.isInteger(g.year)||g.year<FIRST_YEAR||!code8(g.code)||!Number.isSafeInteger(g.items)||g.items<1||
   !Number.isSafeInteger(g.technicalItems)||g.technicalItems<0||g.technicalItems>g.items||
   !Number.isSafeInteger(g.describedItems)||g.describedItems<0||g.describedItems>g.items||!Array.isArray(g.labels)||
   g.labels.some(l=>typeof l!=='string'||!l)||g.labels.length>g.describedItems||Boolean(g.labels.length)!==Boolean(g.describedItems))throw Error('invalid_candidate_group');
  const key=g.year+':'+g.code;if(seen.has(key))throw Error('duplicate_candidate_group');seen.add(key);
  const ref=reference.get(g.year),description=ref?.rows.get(g.code);
  const status=g.code.slice(4,6)==='00'?'parent_element_unspecified':!ref?'reference_year_missing':
   description===undefined?ref.scope==='complete_declared'?'code_not_observed_declared_complete':'code_not_observed_partial':
   !g.labels.length?'code_observed_description_missing':
   g.labels.some(label=>label!==description)?'code_observed_description_differs':
   g.describedItems<g.items?'code_observed_description_partial':'code_observed_description_agrees';
  const year=years.get(g.year)||{year:g.year,referenceScope:ref?.scope||'unavailable',referenceRows:ref?.rows.size||0,...counts(),statuses:{}};
  add(total,g);add(year,g);add(statuses[status]??=counts(),g);add(year.statuses[status]??=counts(),g);years.set(g.year,year);
 }
 for(const [year,ref] of reference)if(!years.has(year))years.set(year,{year,referenceScope:ref.scope,referenceRows:ref.rows.size,...counts(),statuses:{}});
 return {ok:true,scope:'identity_year_and_candidate_code_counts_only',referenceSupplied:reference.size>0,referenceYears:reference.size,
  ...total,statuses,years:[...years.values()].sort((a,b)=>a.year-b.year),sourceAuthenticated:false,independentReferenceValidated:false,
  classificationHomologated:false,monetaryAggregationAuthorized:false,publishEligible:false,
  caution:'Confronto de referência declarada; não prova vigência na data de cada lançamento, autoria, completude ou classificação contábil individual.'};
}
export function auditNddReference({index,dictionaries=[],years=[],asOf,reference=new Map()}){
 if(!validDay(asOf))throw Error('invalid_audit_date');
 const groups=[];
 const canonical=auditExpenseNature({index,dictionaries,years,today:asOf,onCandidateGroup:g=>groups.push(g)});
 const result=compareNddReferenceGroups(groups,reference);
 for(const field of ['yearCodes','items','technicalItems']){
  const auditField=field==='yearCodes'?'codes':field;
  if(result[field]!==canonical.years.reduce((sum,y)=>sum+y.ndd.descriptionEvidence[auditField],0))
   throw Error('NDD reference coverage mismatch');
 }
 return {asOf,...result};
}
export async function checkLocalNddReference({file,asOf,repositoryRoot=fileURLToPath(new URL('../',import.meta.url))}={}){
 if(!validDay(asOf)||Number(asOf.slice(0,4))<FIRST_YEAR||typeof file!=='string'||!file)return rejected('invalid_local_arguments');
 try{
  const reference=file==='--dry-run'?new Map():await readExternalNddReference(file,repositoryRoot,asOf);
  const inputs=await readFourFrontsInputs(repositoryRoot,new Date(asOf+'T12:00:00Z'));
  const index=buildIntegratedIndex({...inputs,totalMonths:inputs.months.length});
  return auditNddReference({index,dictionaries:inputs.dictionaries,asOf,reference});
 }catch{return rejected('reference_or_canonical_input_unavailable_or_invalid');}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2),result=args.length===2?await checkLocalNddReference({file:args[0],asOf:args[1]}):rejected('invalid_local_arguments');
 console.log(JSON.stringify(result));if(!result.ok)process.exitCode=1;
}
