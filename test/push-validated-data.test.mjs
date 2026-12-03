import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync,spawnSync} from 'node:child_process';
const script=fileURLToPath(new URL('../scripts/push-validated-data.sh',import.meta.url));
const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
async function fixture(t,{scripts={}}={}){
 const root=await mkdtemp(join(tmpdir(),'safe-push-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const bare=join(root,'remote.git'),seed=join(root,'seed'),a=join(root,'a'),b=join(root,'b');
 git(root,'init','--bare','--initial-branch=main',bare);
 git(root,'clone',bare,seed);
 const configure=cwd=>{git(cwd,'config','user.name','Test');git(cwd,'config','user.email','test@example.invalid')};
 configure(seed);
 await mkdir(join(seed,'data','procurement'),{recursive:true});
 await mkdir(join(seed,'data','months'),{recursive:true});
 await writeFile(join(seed,'data/months/2024-01.json'),JSON.stringify({revision:'initial',documents:[{id:'NE001'}],relations:[]}));
 await writeFile(join(seed,'data/procurement/contracts.json'),JSON.stringify({revision:'initial',contracts:[{id:'PNCP001'}]}));
 await writeFile(join(seed,'package.json'),JSON.stringify({scripts:{test:'node -e "process.exit(0)"','check:data':'node -e "process.exit(0)"',...scripts}}));
 git(seed,'add','.');git(seed,'commit','-m','initial');git(seed,'push','origin','HEAD:main');
 git(root,'clone',bare,a);git(root,'clone',bare,b);configure(a);configure(b);
 return {bare,a,b};
}
async function commit(cwd,file,value,override={}){
 const data=file.includes('/months/')?{documents:[{id:'NE001'}],relations:[]}:{contracts:[{id:'PNCP001'}]};
 await writeFile(join(cwd,file),JSON.stringify({...data,revision:value,...override}));git(cwd,'add',file);git(cwd,'commit','-m','data update');
}
const revision=(bare,file)=>JSON.parse(git(bare,'show','main:'+file)).revision;
test('dois coletores com arquivos disjuntos preservam ambos os commits apos rebase',async t=>{
 const {bare,a,b}=await fixture(t),cgu='data/months/2024-01.json',pncp='data/procurement/contracts.json';
 await commit(a,cgu,'cgu');await commit(b,pncp,'pncp');
 git(b,'push','origin','HEAD:main');
 const r=spawnSync('bash',[script],{cwd:a,encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);
 assert.equal(revision(bare,cgu),'cgu');
 assert.equal(revision(bare,pncp),'pncp');
});
test('alteracoes concorrentes no mesmo arquivo nao sobrescrevem o remoto',async t=>{
 const {bare,a,b}=await fixture(t),file='data/months/2024-01.json';
 await commit(a,file,'local');await commit(b,file,'remote');
 git(b,'push','origin','HEAD:main');
 const r=spawnSync('bash',[script],{cwd:a,encoding:'utf8'});
 assert.notEqual(r.status,0);
 assert.equal(revision(bare,file),'remote');
});

test('coleta com outro arquivo de dados nao staged nao publica commit parcial',async t=>{
 const {bare,a}=await fixture(t),file='data/months/2024-01.json';
 await commit(a,file,'local');await writeFile(join(a,'data/procurement/contracts.json'),'pendente\n');
 const r=spawnSync('bash',[script],{cwd:a,encoding:'utf8'});assert.notEqual(r.status,0);assert.match(r.stderr,/pendentes de stage/);assert.equal(revision(bare,file),'initial');
});

test('B5 bloqueia primeira tentativa com substituicao de identidade e mesma contagem',async t=>{
 const {bare,a}=await fixture(t),file='data/months/2024-01.json';
 await commit(a,file,'regression',{documents:[{id:'NE002'}]});
 const r=spawnSync('bash',[script],{cwd:a,encoding:'utf8'});
 assert.notEqual(r.status,0);assert.match(r.stdout,/"blocked":\["documents"\]/);
 assert.doesNotMatch(r.stdout,/NE001|NE002/);assert.equal(revision(bare,file),'initial');
});
test('B5 permite retificacao de atributos da mesma identidade',async t=>{
 const {bare,a}=await fixture(t),file='data/months/2024-01.json';
 await commit(a,file,'rectified',{documents:[{id:'NE001',cents:42}]});
 const r=spawnSync('bash',[script],{cwd:a,encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);assert.equal(revision(bare,file),'rectified');
});
test('B5 rejeita arquivo nao pertencente ao acervo antes do primeiro push',async t=>{
 const {bare,a}=await fixture(t),oldHead=git(bare,'rev-parse','main');
 await writeFile(join(a,'outside.txt'),'test');git(a,'add','outside.txt');git(a,'commit','-m','outside');
 const r=spawnSync('bash',[script],{cwd:a,encoding:'utf8'});
 assert.notEqual(r.status,0);assert.equal(git(bare,'rev-parse','main'),oldHead);
});

test('A8/B5 bloqueia perda de uma copia legada mesmo com os dois meses no commit',async t=>{
 const {bare,a}=await fixture(t),first='data/months/2024-01.json',second='data/months/2024-02.json';
 await writeFile(join(a,second),JSON.stringify({revision:'initial',documents:[{id:'NE001'}],relations:[]}));
 git(a,'add',second);git(a,'commit','-m','legacy duplicated identity');git(a,'push','origin','HEAD:main');
 const oldHead=git(bare,'rev-parse','main');
 await writeFile(join(a,first),JSON.stringify({revision:'modified',documents:[{id:'NE001'},{id:'NE002'}],relations:[]}));
 await writeFile(join(a,second),JSON.stringify({revision:'modified',documents:[],relations:[]}));
 git(a,'add',first,second);git(a,'commit','-m','would drop one occurrence');
 const r=spawnSync('bash',[script],{cwd:a,encoding:'utf8'});
 assert.notEqual(r.status,0);assert.match(r.stdout,/"blocked":\["duplicateDocumentCopies"\]/);
 assert.doesNotMatch(r.stdout,/NE001|NE002/);assert.equal(git(bare,'rev-parse','main'),oldHead);
});

test('B6 impede push que troca referência relacionada positiva sem perder documentos',async t=>{
 const {bare,a}=await fixture(t),file='data/months/2024-01.json';
 await commit(a,file,'with-evidence',{documents:[{id:'NE001',relatedIds:['NS001']}]});
 git(a,'push','origin','HEAD:main');
 const oldHead=git(bare,'rev-parse','main');
 await commit(a,file,'would-replace-evidence',{documents:[{id:'NE001',relatedIds:['NS002']}]});
 const r=spawnSync('bash',[script],{cwd:a,encoding:'utf8'});
 assert.notEqual(r.status,0);assert.match(r.stdout,/"blocked":\["cguRelatedRefs"\]/);
 assert.doesNotMatch(r.stdout,/NE001|NS001|NS002/);
 assert.equal(git(bare,'rev-parse','main'),oldHead);
});

const failsOnRevision=(file,value)=>'node -e "const x=JSON.parse(require(\'fs\').readFileSync(\''+file+'\'));process.exit(x.revision===\''+value+'\'?1:0)"';
test('B8 bloqueia antes do primeiro push quando a suite falha no candidato',async t=>{
 const file='data/months/2024-01.json';
 const {bare,a}=await fixture(t,{scripts:{test:failsOnRevision(file,'invalid')}});
 const head=git(bare,'rev-parse','main');
 await commit(a,file,'invalid');
 const r=spawnSync('bash',[script],{cwd:a,encoding:'utf8'});
 assert.notEqual(r.status,0);assert.equal(git(bare,'rev-parse','main'),head);
 assert.equal(revision(bare,file),'initial');
});
test('B8 bloqueia antes do primeiro push quando a validacao do acervo falha',async t=>{
 const file='data/months/2024-01.json';
 const {bare,a}=await fixture(t,{scripts:{'check:data':failsOnRevision(file,'invalid')}});
 await commit(a,file,'invalid');
 const r=spawnSync('bash',[script],{cwd:a,encoding:'utf8'});
 assert.notEqual(r.status,0);assert.equal(revision(bare,file),'initial');
});
test('B8 verifica novamente a combinacao de arquivos apos rebase disjunto',async t=>{
 const cgu='data/months/2024-01.json',pncp='data/procurement/contracts.json';
 const testCommand='node -e "const fs=require(\'fs\');const a=JSON.parse(fs.readFileSync(\''+cgu+'\'));const b=JSON.parse(fs.readFileSync(\''+pncp+'\'));process.exit(a.revision===\'local\'&&b.revision===\'remote\'?1:0)"';
 const {bare,a,b}=await fixture(t,{scripts:{test:testCommand}});
 await commit(a,cgu,'local');await commit(b,pncp,'remote');
 git(b,'push','origin','HEAD:main');const head=git(bare,'rev-parse','main');
 const r=spawnSync('bash',[script],{cwd:a,encoding:'utf8'});
 assert.notEqual(r.status,0);assert.equal(git(bare,'rev-parse','main'),head);
 assert.equal(revision(bare,cgu),'initial');assert.equal(revision(bare,pncp),'remote');
});
test('B8 bloqueia publicacao quando a propria validacao modifica dados',async t=>{
 const file='data/months/2024-01.json';
 const command='node -e "require(\'fs\').appendFileSync(\''+file+'\',\' \')"';
 const {bare,a}=await fixture(t,{scripts:{'check:data':command}});
 await commit(a,file,'candidate');const head=git(bare,'rev-parse','main');
 const r=spawnSync('bash',[script],{cwd:a,encoding:'utf8'});
 assert.notEqual(r.status,0);assert.match(r.stderr,/Validacao modificou arquivos/);
 assert.equal(git(bare,'rev-parse','main'),head);
});
