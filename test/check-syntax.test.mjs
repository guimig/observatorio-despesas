import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {listSyntaxFiles,checkProjectSyntax} from '../src/check-syntax.mjs';
function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'syntax-'));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 for(const name of ['src','assets','scripts','test','data','dist'])mkdirSync(join(root,name));
 writeFileSync(join(root,'package.json'),'{"type":"module"}');
 return root;
}
test('H2 discovers new and nested JS modules and tests, excluding data and dist',t=>{
 const root=fixture(t);
 mkdirSync(join(root,'src','nested'));
 for(const path of ['src/nested/new.mjs','assets/new.js','scripts/new.cjs','test/new.test.mjs','data/ignored.js','dist/ignored.js'])writeFileSync(join(root,path),'');
 writeFileSync(join(root,'src','ignored.json'),'{}');
 assert.deepEqual(listSyntaxFiles(root),['assets/new.js','scripts/new.cjs','src/nested/new.mjs','test/new.test.mjs']);
});
test('H2 checks real Node syntax without executing modules and reports the invalid file',t=>{
 const root=fixture(t);
 writeFileSync(join(root,'assets','valid.js'),'throw Error("must not execute");');
 writeFileSync(join(root,'test','bad.test.mjs'),'const = ;');
 const result=checkProjectSyntax(root);
 assert.equal(result.checked,2);
 assert.equal(result.failures.length,1);
 assert.equal(result.failures[0].path,'test/bad.test.mjs');
 assert.match(result.failures[0].detail,/SyntaxError/);
});
test('H2 rejects an empty or incomplete project tree',t=>{
 const root=fixture(t);
 assert.throws(()=>checkProjectSyntax(root),/No JavaScript files/);
 rmSync(join(root,'test'),{recursive:true});
 assert.throws(()=>listSyntaxFiles(root),/ENOENT/);
});
