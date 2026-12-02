/** Validate syntax of all project JavaScript files, without executing them. */
import {readdirSync} from 'node:fs';
import {join,relative,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const ROOTS=['src','assets','scripts','test'];
const JS=/\.(?:js|mjs|cjs)$/;
export function listSyntaxFiles(root){
 const paths=[];
 const walk=dir=>{
  for(const entry of readdirSync(dir,{withFileTypes:true})){
   const path=join(dir,entry.name);
   if(entry.isSymbolicLink())throw Error('Unexpected symlink: '+relative(root,path));
   if(entry.isDirectory())walk(path);
   else if(entry.isFile()&&JS.test(entry.name))paths.push(relative(root,path));
  }
 };
 for(const name of ROOTS)walk(join(root,name));
 return paths.sort();
}
export function checkProjectSyntax(root){
 const paths=listSyntaxFiles(root),failures=[];
 if(!paths.length)throw Error('No JavaScript files found');
 for(const path of paths){
  const result=spawnSync(process.execPath,['--check',path],{cwd:root,encoding:'utf8',timeout:10000,maxBuffer:65536});
  if(result.status!==0||result.error)failures.push({path,detail:result.error?.message||result.stderr||'Syntax check failed'});
 }
 return {checked:paths.length,failures};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const report=checkProjectSyntax(process.cwd());
  for(const {path,detail} of report.failures)console.error(path+'\n'+detail);
  console.log('H2 syntax: '+report.checked+' files checked; '+report.failures.length+' failures');
  if(report.failures.length)process.exitCode=1;
 }catch(error){console.error(error.message);process.exitCode=1;}
}
