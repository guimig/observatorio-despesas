import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comparePublication } from '../src/verify-pages.mjs';

test('validação de publicação compara o conteúdo real de cada arquivo',async()=>{
  const files={'index.html':'<html>ok</html>','data/manifest.json':'{}'};
  const requested=[];
  const fetcher=async target=>{
    const url=new URL(target);
    requested.push(url.pathname);
    return {ok:true,text:async()=>files[url.pathname.slice('/observatorio-despesas/'.length)]};
  };
  const result=await comparePublication('https://example.org/observatorio-despesas/',files,{fetcher});
  assert.deepEqual(result,{ok:true,files:2});
  assert.deepEqual(requested,['/observatorio-despesas/index.html',
    '/observatorio-despesas/data/manifest.json']);
});
test('CDN divergente, indisponível ou caminho inesperado falham fechados',async()=>{
  const expected={'index.html':'atual'};
  assert.deepEqual(await comparePublication('https://example.org/',expected,{
    fetcher:async()=>({ok:true,text:async()=>'antigo'})
  }),{ok:false,path:'index.html'});
  assert.deepEqual(await comparePublication('https://example.org/',expected,{
    fetcher:async()=>{throw Error('sem resposta');}
  }),{ok:false,path:'index.html'});
  await assert.rejects(comparePublication('http://example.org/',expected));
  await assert.rejects(comparePublication('https://example.org/',{'../secret':'x'}));
});

test('workflow Pages usa artefato distinto por run/attempt em upload e deploy',async()=>{
 const {readFile}=await import('node:fs/promises');
 const workflow=await readFile('.github/workflows/publicar-pages.yml','utf8');
 const key='pages-'+ '$'+'{{ github.run_id }}-'+ '$'+'{{ github.run_attempt }}';
 assert.equal(workflow.split('\n').filter(line=>line.trim()==='name: '+key).length,1);
 assert.equal(workflow.split('\n').filter(line=>line.trim()==='artifact_name: '+key).length,3);
 assert.match(workflow,/cancel-in-progress: false/);
});


test('Pages acompanha coletas automaticas CGU bem-sucedidas sem duplicar publicacao manual',async()=>{
 const {readFile}=await import('node:fs/promises');
 const pages=await readFile('.github/workflows/publicar-pages.yml','utf8');
 const enrich=await readFile('.github/workflows/enriquecer-cgu.yml','utf8');
 const backfill=await readFile('.github/workflows/backfill-cgu.yml','utf8');
 const originals=await readFile('.github/workflows/recuperar-origens-cgu.yml','utf8');
 const names=[backfill,enrich,originals].map(workflow=>/^name: (.+)$/m.exec(workflow)[1]);
 const trigger=pages.split('\n').find(line=>line.trim().startsWith('workflows:'));
 for(const name of names)assert.ok(trigger.includes("'"+name+"'"));
 assert.match(pages,/types: \[completed\]\s+branches: \[main\]/);
 assert.ok(pages.includes("github.event.workflow_run.conclusion == 'success'"));
 assert.ok(pages.includes('github.event.workflow_run.head_repository.full_name == github.repository'));
 assert.ok(pages.includes("(github.event.workflow_run.event == 'schedule' || github.event.workflow_run.event == 'push')"));
 assert.match(pages,/ref: main\s+persist-credentials: false/);
 assert.ok(pages.includes("if: steps.current.outputs.current != 'true'"));
 for(const [workflow,job] of [[enrich,'atualizar'],[backfill,'atualizar'],[originals,'recuperar']]){
  assert.ok(workflow.includes("if: github.event_name == 'workflow_dispatch' && needs."+job+".outputs.changed == 'true'"));
  assert.ok(workflow.includes('uses: ./.github/workflows/publicar-pages.yml'));
 }
});

test('verificador Pages permite exatamente os catalogos orcamentarios permitidos',async()=>{
 const files={'data/siop/annual.json':'a','data/siop/details.json':'detalhe','data/sidra/indices.json':'b','data/historical/araquari-monthly.json':'c','assets/budget-panel.js':'d'};
 const fetcher=async url=>({ok:true,text:async()=>files[new URL(url).pathname.slice(1)]});
 assert.deepEqual(await comparePublication('https://example.org/',files,{fetcher}),{ok:true,files:5});
 for(const path of ['data/sidra/raw.json','data/historical/raw.json','data/siop/raw.json']){
  await assert.rejects(comparePublication('https://example.org/',{[path]:'x'},{fetcher}));
 }
});
