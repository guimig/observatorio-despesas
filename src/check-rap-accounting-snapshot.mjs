/** R10: execução exclusivamente local de preflight de extrato autorizado.
 * Entrada normalizada proposta, fora do repositório; nunca publicar ou escrever.
 * Não valida autenticidade, proveniência independente nem regra contábil. */
import {readFile,realpath,stat} from 'node:fs/promises';
import {relative,resolve,isAbsolute,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {preflightRapAccountingSnapshot} from './rap-accounting-preflight.mjs';
const MAX_BYTES=32*1024*1024;
const failed=reason=>({ok:false,reason,recordsValidated:0,controlGroupsValidated:0,publishEligible:false});
const contained=(root,path)=>{
 const rel=relative(root,path);return rel===''||!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep);
};
export async function checkLocalAccountingSnapshot({file,asOf,years,repositoryRoot=fileURLToPath(new URL('../',import.meta.url))}={}){
 if(typeof file!=='string'||!file||typeof asOf!=='string'||typeof years!=='string'||
    !/^20\d{2}(?:,20\d{2})*$/.test(years))return failed('invalid_local_arguments');
 let path,root;
 try{[path,root]=await Promise.all([realpath(resolve(file)),realpath(repositoryRoot)]);}
 catch{return failed('input_unavailable');}
 if(contained(root,path))return failed('input_inside_repository');
 try{
   const info=await stat(path);
   if(!info.isFile()||info.size>MAX_BYTES)return failed('invalid_input_size_or_type');
   const raw=await readFile(path);
   if(raw.length>MAX_BYTES)return failed('invalid_input_size_or_type');
   let snapshot;try{snapshot=JSON.parse(raw.toString('utf8'));}
   catch{return failed('invalid_json');}
   return preflightRapAccountingSnapshot(snapshot,{
     expectedAsOf:asOf,expectedInscriptionYears:years.split(',').map(Number)});
 }catch{return failed('input_unavailable_or_invalid');}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2);
 const result=args.length===3?await checkLocalAccountingSnapshot({file:args[0],asOf:args[1],years:args[2]}):failed('invalid_local_arguments');
 console.log(JSON.stringify(result));if(!result.ok)process.exitCode=1;
}
