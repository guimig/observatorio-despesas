/** Build estático por allowlist: somente a interface e JSONs públicos validados. */
import { copyFile, mkdir, rm, readFile, writeFile, readdir, stat } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { validatePublishedData } from './store.mjs';
import {readPublicDictionaries,SIOP_PUBLIC_PATH} from './siop-public-catalog.mjs';
import {validateBudgetHistory,ANNUAL_PATH,INDEX_PATH,LEGACY_PATH,DETAIL_PATH} from './budget-history-store.mjs';
import { readProcurement } from './procurement-store.mjs';
import { readNotices } from './pncp-notices-store.mjs';
import { readAtas } from './pncp-atas-store.mjs';
import {readCguContractEvidence,CGU_CONTRACT_PATH} from './cgu-contract-evidence.mjs';
import {buildCoverageIndex} from './coverage-index.mjs';
import {readFreshnessState} from './cgu-freshness-state.mjs';
import {buildRelationshipLocator} from '../assets/integrated-trajectory.js';
import {assertPublicSafe} from './privacy.mjs';
import {validateParticipantReferences} from './collect-pncp-ata-participants.mjs';
import {validateTenderCatalog} from './collect-pncp-tender-items.mjs';

/** Medição pós-build: somente arquivos efetivamente publicados, bytes sem compressão.
 * Não é medição de transferência HTTP, latência nem memória do navegador. */
export async function summarizePublishedSizes(root){
 const groups={},total={files:0,bytes:0,maxFileBytes:0};
 const add=(group,bytes)=>{
  const bucket=groups[group]??={files:0,bytes:0,maxFileBytes:0};
  for(const row of [bucket,total]){row.files++;row.bytes+=bytes;row.maxFileBytes=Math.max(row.maxFileBytes,bytes);}
 };
 const walk=async(dir,prefix='')=>{
  for(const entry of await readdir(dir,{withFileTypes:true})){
   const path=join(dir,entry.name),rel=prefix+entry.name;
   if(entry.isDirectory()){await walk(path,rel+'/');continue;}
   if(!entry.isFile())throw Error('Entrada de publicação não autorizada');
   const group=rel.startsWith('data/months/')?'months':rel.startsWith('data/procurement/')?'procurement':
    rel==='data/coverage-index.json'||rel==='data/relationship-index.json'?'indexes':
    rel.startsWith('data/')?'otherData':rel.startsWith('assets/')?'assets':'interface';
   add(group,(await stat(path)).size);
  }
 };
 await walk(root);return {total,groups};
}

export async function buildSite(root = process.cwd(), destination = 'dist') {
  const base = resolve(root), output = resolve(base, destination);
  if (output === base || !output.startsWith(base + '/')) {
    throw Error('Destino de publicação não autorizado');
  }
  const { manifest, months } = await validatePublishedData(base);
  const procurement = await readProcurement(base);
  const notices = await readNotices(base);
  const atas = await readAtas(base);
  await rm(output, { recursive: true, force: true });
  await mkdir(join(output, 'assets'), { recursive: true });
  await mkdir(join(output, 'data', 'months'), { recursive: true });

  for (const file of ['index.html', '.nojekyll', 'assets/app.js', 'assets/public-loaders.js', 'assets/budget-classification.js','assets/nature-monetary-eligibility.js','assets/nature-aggregation.js','assets/nd-pilot.js','assets/nd-pilot-panel.js', 'assets/budget-history.js', 'assets/budget-panel.js', 'assets/budget-crosswalk.js', 'assets/integrated-trajectory.js', 'assets/procurement-links.js', 'assets/procurement-financial-evidence.js', 'assets/procurement-evidence-coverage.js', 'assets/procurement-evidence-audit.js', 'assets/procurement-audit-report.js', 'assets/procurement-structured-filters.js', 'assets/pncp-modalities.js', 'assets/instrument-types.js', 'assets/document-species.js', 'assets/quality.js', 'assets/coverage-panel.js', 'assets/trajectory.js', 'assets/dialog-scroll.js', 'assets/siafi-movement-audit.js', 'assets/siafi-movement-reconciliation.js', 'assets/rap-trajectory.js', 'assets/style.css',
    'assets/source-sans-3-latin.woff2', 'assets/source-sans-3-OFL.txt', 'data/manifest.json']) {
    await copyFile(join(base, file), join(output, file));
  }
  if (procurement) {
    await mkdir(join(output,'data','procurement'),{recursive:true});
    await copyFile(join(base,'data','procurement','contracts.json'),
      join(output,'data','procurement','contracts.json'));
  }
  if (notices) {
    await mkdir(join(output,'data','procurement'),{recursive:true});
    await copyFile(join(base,'data','procurement','notices.json'),
      join(output,'data','procurement','notices.json'));
  }
  if (atas.atas.length || atas.checks.length) {
    await mkdir(join(output,'data','procurement'),{recursive:true});
    await copyFile(join(base,'data','procurement','atas.json'),
      join(output,'data','procurement','atas.json'));
  }
  let tender=null,participants=null;
  try {
    tender=JSON.parse(await readFile(join(base,'data','procurement','tender-items.json'),'utf8'));
    validateTenderCatalog(tender,notices?.notices||[]);
    await mkdir(join(output,'data','procurement'),{recursive:true});
    await copyFile(join(base,'data','procurement','tender-items.json'),join(output,'data','procurement','tender-items.json'));
  } catch(e) { if(e.code!=='ENOENT')throw e; }
  try{participants=validateParticipantReferences(JSON.parse(await readFile(join(base,'data','procurement','ata-participants.json'),'utf8')),atas.atas)}
  catch(e){if(e.code!=='ENOENT')throw e}
  if(participants){
    await mkdir(join(output,'data','procurement'),{recursive:true});
    await copyFile(join(base,'data','procurement','ata-participants.json'),join(output,'data','procurement','ata-participants.json'));
  }
  const dictionaries=await readPublicDictionaries(base);
  if(dictionaries){
    await mkdir(join(output,'data','siop'),{recursive:true});
    await copyFile(join(base,SIOP_PUBLIC_PATH),join(output,SIOP_PUBLIC_PATH));
  }
  const budget=await validateBudgetHistory(base);
  if(budget.annual?.years?.length&&budget.indices&&budget.legacy){
    let bytes=0;
    for(const path of [ANNUAL_PATH,INDEX_PATH,LEGACY_PATH,...(budget.details.years.length?[DETAIL_PATH]:[])]){
      await mkdir(dirname(join(output,path)),{recursive:true});
      await copyFile(join(base,path),join(output,path));
      bytes+=(await readFile(join(output,path))).length;
    }
    console.log('Catalogos historicos agregados (bytes): '+bytes);
  }
  const cgu=await readCguContractEvidence(base);
  if(cgu.contracts.length){await mkdir(join(output,'data','procurement'),{recursive:true});await copyFile(join(base,CGU_CONTRACT_PATH),join(output,CGU_CONTRACT_PATH));}
  const freshnessState=await readFreshnessState(base);
  const index=buildCoverageIndex({months,manifest,procurement,notices,atas,tender,participants,cguContracts:cgu.contracts,budgetHistory:budget,freshnessState});
  assertPublicSafe(index.cgu.freshness);
  if(index.budgetCrosswalk)assertPublicSafe(index.budgetCrosswalk);
  await writeFile(join(output,'data','coverage-index.json'),JSON.stringify(index)+'\n');
  const locator=JSON.stringify(assertPublicSafe(buildRelationshipLocator(months,{manifestWrite:manifest.updated_at||null})))+'\n';
  await writeFile(join(output,'data','relationship-index.json'),locator);
  console.log('Indice de relacionamentos (bytes): '+Buffer.byteLength(locator));
  console.log('Cobertura de relacionamentos: '+JSON.stringify(index.integrated));
  console.log('Valores NE (somente contagens): '+JSON.stringify(index.commitmentValues));
  const {periods,...chronology}=index.commitmentChronology;
  console.log('Cronologia NE (contagens e subtotais parciais do mes corrente): '+JSON.stringify({...chronology,currentMonth:periods[index.asOf.slice(0,7)]||null}));
  for (const month of manifest.months) {
    const file = month + '.json';
    await copyFile(join(base, 'data', 'months', file),
      join(output, 'data', 'months', file));
  }
  // Confere que só arquivos enumerados entraram no site; nenhum segredo ou fonte bruta.
  const exported = JSON.parse(await readFile(join(output, 'data', 'manifest.json'), 'utf8'));
  if (exported.months.length !== months.length) throw Error('Manifesto publicado inconsistente');
  console.log('F2: tamanho dos arquivos efetivamente publicados (bytes sem compressao): '+JSON.stringify(await summarizePublishedSizes(output)));
  return { months: months.length, documents: months.reduce((n, month) =>
    n + month.documents.length, 0), ...(procurement?{contracts:procurement.contracts.length}:{}), ...(notices?{notices:notices.notices.length}:{}) };
}

if (process.argv[1] && import.meta.url === new URL('file://' + resolve(process.argv[1])).href) {
  buildSite().then(result => console.log('Artefato público validado: ' + result.months +
    ' competência(s); ' + result.documents + ' documento(s).'))
    .catch(() => {
      console.error('Publicação bloqueada: artefato inválido, dados pessoais ou arquivo ausente.');
      process.exitCode = 1;
    });
}
