import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, stat, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildSite, summarizePublishedSizes } from '../src/build-site.mjs';
import { blankProcurement } from '../src/procurement-store.mjs';

test('artefato Pages publica somente a allowlist, nunca arquivos privados', async () => {
  const root = await mkdtemp(join(tmpdir(), 'observatorio-pages-'));
  try {
    await mkdir(join(root, 'assets'), { recursive: true });
    await mkdir(join(root, 'data', 'months'), { recursive: true });
    await writeFile(join(root, 'index.html'), '<!doctype html><title>Teste</title>');
    await writeFile(join(root, '.nojekyll'), '');
    await writeFile(join(root, 'assets', 'app.js'), 'console.log("ok");');
    await writeFile(join(root,'assets','public-loaders.js'),'');
    await writeFile(join(root,'assets','budget-classification.js'),'');
    await writeFile(join(root,'assets','nature-monetary-eligibility.js'),'');
    await writeFile(join(root,'assets','nature-aggregation.js'),'');
    await writeFile(join(root,'assets','nd-pilot.js'),'');
    await writeFile(join(root,'assets','nd-pilot-panel.js'),'');
    await writeFile(join(root,'assets','budget-history.js'),'');
    await writeFile(join(root,'assets','budget-panel.js'),'');
    await writeFile(join(root,'assets','budget-crosswalk.js'),'');
    await writeFile(join(root,'assets','integrated-trajectory.js'),'');
    await writeFile(join(root, 'assets', 'procurement-links.js'), 'export const v=1;');
    await writeFile(join(root, 'assets', 'procurement-financial-evidence.js'), 'export const v=1;');
    await writeFile(join(root, 'assets', 'procurement-evidence-coverage.js'), 'export const v=1;');
    await writeFile(join(root, 'assets', 'procurement-evidence-audit.js'), 'export const v=1;');
    await writeFile(join(root, 'assets', 'procurement-audit-report.js'), 'export const v=1;');
    await writeFile(join(root, 'assets', 'procurement-structured-filters.js'), 'export const v=1;');
    await writeFile(join(root, 'assets', 'pncp-modalities.js'), 'export const v=1;');
    await writeFile(join(root, 'assets', 'instrument-types.js'), 'export const v=1;');
    await writeFile(join(root, 'assets', 'document-species.js'), 'export const v=1;');
    await writeFile(join(root, 'assets', 'quality.js'), 'export const v=1;');
    await writeFile(join(root, 'assets', 'coverage-panel.js'), '');
    await writeFile(join(root, 'assets', 'trajectory.js'), 'export const v=1;');
    await writeFile(join(root, 'assets', 'dialog-scroll.js'), 'export const v=1;');
    await writeFile(join(root, 'assets', 'siafi-movement-audit.js'), 'export const v=1;');
    await writeFile(join(root, 'assets', 'siafi-movement-reconciliation.js'), 'export const v=1;');
    await writeFile(join(root, 'assets', 'rap-trajectory.js'), 'export const v=1;');
    await writeFile(join(root, 'assets', 'style.css'), 'body{}');
    const fontBytes = Buffer.from([0x77, 0x4f, 0x46, 0x32, 0, 0xff]);
    await writeFile(join(root, 'assets', 'source-sans-3-latin.woff2'), fontBytes);
    await writeFile(join(root, 'assets', 'source-sans-3-OFL.txt'), 'OFL');
    await writeFile(join(root, 'data', 'manifest.json'), JSON.stringify({
      schema_version: 1, unit: '158459', status: 'aguardando_primeira_coleta', months: []
    }));
    await writeFile(join(root, '.env'), 'CGU_API_KEY=SEGREDO');
    await writeFile(join(root, 'data', 'raw-response.txt'), '000.123.456-78');
    await writeFile(join(root, 'src-private-token.txt'), 'SEGREDO');
    await mkdir(join(root,'data','siop'),{recursive:true});
    const dict={schema_version:1,source:'SIOP',uo:'26422',dictionaries:[{source:'SIOP',uo:'26422',year:2024,rows:[{kind:'action',code:'20RL',label:'Funcionamento'}],conflicts:0}]};
    await writeFile(join(root,'data','siop','dictionaries.json'),JSON.stringify(dict));
    await writeFile(join(root,'data','siop','raw.json'),'private');
    await mkdir(join(root,'data','operational'),{recursive:true});
    await writeFile(join(root,'data','operational','cgu-status.json'),JSON.stringify({schemaVersion:1,dataset:'tesouro_gerencial_despesas_diarias',source:'https://portaldatransparencia.gov.br/origem-dos-dados',status:'unknown',checkedAt:'2026-12-02T12:00:00.000Z',reason:'http_405'}));
    const result = await buildSite(root);
    assert.deepEqual(JSON.parse(await readFile(join(root,'dist','data','siop','dictionaries.json'),'utf8')),dict);
    await assert.rejects(stat(join(root,'dist','data','siop','raw.json')));
    await assert.rejects(stat(join(root,'dist','data','siop','annual.json')));
    await assert.rejects(stat(join(root,'dist','data','siop','details.json')));
    await assert.rejects(stat(join(root,'dist','data','sidra','indices.json')));
    await assert.rejects(stat(join(root,'dist','data','historical','araquari-monthly.json')));
    assert.deepEqual(result, { months: 0, documents: 0 });
    assert.match(await readFile(join(root, 'dist', 'index.html'), 'utf8'), /Teste/);
    await stat(join(root, 'dist', 'assets', 'quality.js'));
    await stat(join(root,'dist','assets','public-loaders.js'));
    const sizes=await summarizePublishedSizes(join(root,'dist'));
    assert.equal(sizes.groups.indexes.files,2);
    assert.equal(sizes.groups.months,undefined);
    assert.equal(sizes.total.bytes,Object.values(sizes.groups).reduce((n,r)=>n+r.bytes,0));
    assert.equal(sizes.total.files,Object.values(sizes.groups).reduce((n,r)=>n+r.files,0));
    assert.deepEqual(await readFile(join(root, 'dist', 'assets', 'source-sans-3-latin.woff2')), fontBytes);
    assert.equal(await readFile(join(root, 'dist', 'assets', 'source-sans-3-OFL.txt'), 'utf8'), 'OFL');
    const index=JSON.parse(await readFile(join(root,'dist','data','coverage-index.json'),'utf8'));
    assert.equal(index.from,'2024-01-01');assert.equal(index.cgu.documents,0);
    assert.ok(index.cgu.missingDays>0);
    assert.equal(index.cgu.freshness.reason,'http_405');
    await assert.rejects(stat(join(root,'dist','data','operational','cgu-status.json')));
    await stat(join(root, 'dist', 'assets', 'trajectory.js'));
    assert.equal(await readFile(join(root,'dist','assets','rap-trajectory.js'),'utf8'),'export const v=1;');
    await assert.rejects(stat(join(root, 'dist', 'assets', 'private.js')));
    await assert.rejects(stat(join(root, 'dist', '.env')));
    await assert.rejects(stat(join(root, 'dist', 'data', 'raw-response.txt')));
    await assert.rejects(stat(join(root, 'dist', 'src-private-token.txt')));
    // A publicacao historica exige todos os tres catalogos validados,
    // sem expor arquivos brutos ou alterar o manifesto documental.
    const annual={schemaVersion:1,source:'SIOP',uo:'26422',years:[{year:2024,sourceDate:'2024-12-31',items:2,cents:{initial:100,updated:200,committed:150,liquidated:120,paid:90},status:'observed_not_homologated'}]};
    const indices={schemaVersion:1,source:'SIDRA_IBGE',series:{IPCA:{'200912':'100'},INPC:{'200912':'101'}}};
    const legacy=JSON.parse(await readFile('data/historical/araquari-monthly.json','utf8'));
    await mkdir(join(root,'data','sidra'),{recursive:true});
    await mkdir(join(root,'data','historical'),{recursive:true});
    await writeFile(join(root,'data','siop','annual.json'),JSON.stringify(annual));
    await writeFile(join(root,'data','sidra','indices.json'),JSON.stringify(indices));
    await writeFile(join(root,'data','historical','araquari-monthly.json'),JSON.stringify(legacy));
    await writeFile(join(root,'data','historical','raw.json'),'private');
    await buildSite(root);
    for(const [path,value] of [['siop/annual.json',annual],['sidra/indices.json',indices],['historical/araquari-monthly.json',legacy]]){
     assert.deepEqual(JSON.parse(await readFile(join(root,'dist','data',path),'utf8')),value);
    }
    await assert.rejects(stat(join(root,'dist','data','historical','raw.json')));
    await stat(join(root,'dist','assets','budget-panel.js'));
    await stat(join(root,'dist','assets','nature-monetary-eligibility.js'));
    await stat(join(root,'dist','assets','nature-aggregation.js'));
    await stat(join(root,'dist','assets','nd-pilot.js'));
    await stat(join(root,'dist','assets','nd-pilot-panel.js'));
    await stat(join(root,'dist','assets','budget-history.js'));
    // Só publicar detalhe que fecha exatamente com a referência decimal anual.
    const migrated={...annual,years:annual.years.map(r=>({...r,method:'sparql_decimal'}))};
    const detail={schemaVersion:1,source:'SIOP',uo:'26422',method:'sparql_decimal',years:[{year:2024,sourceDate:'2024-12-31',rows:[{action:'20RL',program:'5112',group:'3',items:2,cents:annual.years[0].cents}]}]};
    await writeFile(join(root,'data','siop','annual.json'),JSON.stringify(migrated));
    await writeFile(join(root,'data','siop','details.json'),JSON.stringify(detail));
    await buildSite(root);
    assert.deepEqual(JSON.parse(await readFile(join(root,'dist','data','siop','details.json'),'utf8')),detail);
    const crosswalk=JSON.parse(await readFile(join(root,'dist','data','coverage-index.json'),'utf8')).budgetCrosswalk;
    assert.equal(crosswalk.catalogYears[0].groups,1);
    assert.equal(crosswalk.monetaryComparisonAuthorized,false);
    await stat(join(root,'dist','assets','budget-crosswalk.js'));
    const invalid=structuredClone(detail);invalid.years[0].rows[0].cents.paid++;
    await writeFile(join(root,'data','siop','details.json'),JSON.stringify(invalid));
    await assert.rejects(buildSite(root));
    await writeFile(join(root,'data','siop','details.json'),JSON.stringify(detail));
    await writeFile(join(root,'data','sidra','indices.json'),JSON.stringify({...indices,source:'invalid'}));
    await assert.rejects(buildSite(root));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('artefato recusará manifesto que referência JSON histórico inexistente', async () => {
  const root = await mkdtemp(join(tmpdir(), 'observatorio-pages-'));
  try {
    await mkdir(join(root, 'data'), { recursive: true });
    await writeFile(join(root, 'data', 'manifest.json'), JSON.stringify({
      schema_version: 1, unit: '158459', status: 'dados_publicados',
      months: ['2026-10']
    }));
    await assert.rejects(buildSite(root));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('build só publica catálogo contratual após validá-lo e não inclui resposta bruta',async()=>{
  const root=await mkdtemp(join(tmpdir(),'observatorio-procurement-'));
  try {
    await mkdir(join(root,'assets'),{recursive:true});
    await mkdir(join(root,'data','procurement'),{recursive:true});
    await writeFile(join(root,'index.html'),'<title>Observatório</title>');
    await writeFile(join(root,'.nojekyll'),'');
    await writeFile(join(root,'assets','app.js'),'');
    await writeFile(join(root,'assets','public-loaders.js'),'');
    await writeFile(join(root,'assets','budget-classification.js'),'');
    await writeFile(join(root,'assets','nature-monetary-eligibility.js'),'');
    await writeFile(join(root,'assets','nature-aggregation.js'),'');
    await writeFile(join(root,'assets','nd-pilot.js'),'');
    await writeFile(join(root,'assets','nd-pilot-panel.js'),'');
    await writeFile(join(root,'assets','budget-history.js'),'');
    await writeFile(join(root,'assets','budget-panel.js'),'');
    await writeFile(join(root,'assets','budget-crosswalk.js'),'');
    await writeFile(join(root,'assets','integrated-trajectory.js'),'');
    await writeFile(join(root,'assets','procurement-links.js'),'');
    await writeFile(join(root,'assets','procurement-financial-evidence.js'),'');
    await writeFile(join(root,'assets','procurement-evidence-coverage.js'),'');
    await writeFile(join(root,'assets','procurement-evidence-audit.js'),'');
    await writeFile(join(root,'assets','procurement-audit-report.js'),'');
    await writeFile(join(root,'assets','procurement-structured-filters.js'),'');
    await writeFile(join(root,'assets','pncp-modalities.js'),'');
    await writeFile(join(root,'assets','instrument-types.js'),'');
    await writeFile(join(root,'assets','document-species.js'),'');
    await writeFile(join(root,'assets','quality.js'),'');
    await writeFile(join(root,'assets','coverage-panel.js'),'');
    await writeFile(join(root,'assets','trajectory.js'),'');
    await writeFile(join(root,'assets','dialog-scroll.js'),'');
    await writeFile(join(root,'assets','siafi-movement-audit.js'),'');
    await writeFile(join(root,'assets','siafi-movement-reconciliation.js'),'');
    await writeFile(join(root,'assets','rap-trajectory.js'),'');
    await writeFile(join(root,'assets','style.css'),'');
    await writeFile(join(root,'assets','source-sans-3-latin.woff2'),'');
    await writeFile(join(root,'assets','source-sans-3-OFL.txt'),'');
    await mkdir(join(root,'data','months'),{recursive:true});
    await writeFile(join(root,'data','manifest.json'),JSON.stringify({
      schema_version:1,unit:'158459',status:'aguardando_primeira_coleta',months:[]
    }));
    await writeFile(join(root,'data','procurement','contracts.json'),
      JSON.stringify(blankProcurement()));
    await writeFile(join(root,'data','procurement','resposta-bruta.json'),
      '{"cpf":"000.123.456-78"}');
    const result=await buildSite(root);
    assert.equal(result.contracts,0);
    await stat(join(root,'dist','data','procurement','contracts.json'));
    await assert.rejects(stat(join(root,'dist','data','procurement','resposta-bruta.json')));
    const invalid={...blankProcurement(),contracts:[],cpf:'000.123.456-78'};
    await writeFile(join(root,'data','procurement','contracts.json'),JSON.stringify(invalid));
    await assert.rejects(buildSite(root));
  }finally {await rm(root,{recursive:true,force:true});}
});

test('Pages publica somente notices.json validado, sem arquivos PNCP brutos',async()=>{
 const root=await mkdtemp(join(tmpdir(),'observatorio-notices-'));
 try{
   await mkdir(join(root,'assets'),{recursive:true});
   await mkdir(join(root,'data','procurement'),{recursive:true});
   await mkdir(join(root,'data','months'),{recursive:true});
   for(const filename of ['app.js','public-loaders.js','budget-classification.js','nature-monetary-eligibility.js','nature-aggregation.js','nd-pilot.js','nd-pilot-panel.js','budget-history.js','budget-panel.js','budget-crosswalk.js','integrated-trajectory.js','style.css','source-sans-3-latin.woff2','source-sans-3-OFL.txt','procurement-links.js','procurement-financial-evidence.js','procurement-evidence-coverage.js','procurement-evidence-audit.js','procurement-audit-report.js','procurement-structured-filters.js','pncp-modalities.js','instrument-types.js','document-species.js','quality.js','coverage-panel.js','trajectory.js','dialog-scroll.js','siafi-movement-audit.js','siafi-movement-reconciliation.js','rap-trajectory.js']){
     await writeFile(join(root,'assets',filename),'');
   }
   await writeFile(join(root,'index.html'),'<title>Teste</title>');
   await writeFile(join(root,'.nojekyll'),'');
   await writeFile(join(root,'data','manifest.json'),JSON.stringify({
     schema_version:1,unit:'158459',status:'aguardando_primeira_coleta',months:[]
   }));
   await writeFile(join(root,'data','procurement','notices.json'),JSON.stringify({
     schema_version:1,publicationUasg:'158125',notices:[],coverage:[]
   }));
   await writeFile(join(root,'data','procurement','resposta-pncp.json'),
     '{"cpf":"000.123.456-78"}');
   const result=await buildSite(root);
   assert.equal(result.notices,0);
   await stat(join(root,'dist','data','procurement','notices.json'));
   await assert.rejects(stat(join(root,'dist','data','procurement','resposta-pncp.json')));
 }finally{await rm(root,{recursive:true,force:true});}
});
