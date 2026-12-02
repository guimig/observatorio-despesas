import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {preflightRapAccountingSnapshot as check} from '../src/rap-accounting-preflight.mjs';
import {checkLocalAccountingSnapshot} from '../src/check-rap-accounting-snapshot.mjs';
const asOf='2026-11-30',modalities=['RPP','RPNP_A_LIQUIDAR','RPNP_EM_LIQUIDACAO'];
const scope={expectedAsOf:asOf,expectedInscriptionYears:[2025,2026]};
const meta={system:'SIAFI_TESOURO_GERENCIAL',reportId:'TG_TEST',extractedAt:'2026-12-01T00:30:00-03:00',asOf,unit:'158459',scope:'unit',
 granularity:'commitment_inscription_modality_asof',complete:true,accountingRuleVersion:'pending-accounting-review'};
const row={unit:'158459',management:'26422',commitment:'158459264222025NE000001',inscriptionYear:2025,modality:'RPP',asOf,entryType:'saldo',balanceCents:123456};
const fixture=()=>({metadata:{...meta},rows:[{...row}],controls:[2025,2026].flatMap(y=>modalities.map(m=>({
 unit:'158459',asOf,inscriptionYear:y,modality:m,balanceCents:y===2025&&m==='RPP'?row.balanceCents:0,rows:y===2025&&m==='RPP'?1:0})))});
test('R10 verifica grupos esperados explicitamente, inclusive controles sem posições',()=>{
 const s=fixture(),r=check(s,scope);
 assert.deepEqual(r,{ok:true,reason:'structure_and_expected_controls_verified',recordsValidated:1,controlGroupsValidated:6,publishEligible:false});
 assert.equal(check({...s,controls:s.controls.slice(0,-1)},scope).reason,'control_missing');
 assert.equal(check({...s,controls:[...s.controls,{...s.controls[0],inscriptionYear:2024}]},scope).reason,'control_outside_expected_scope');
 assert.equal(check(s,{...scope,expectedInscriptionYears:[2026]}).reason,'row_outside_expected_scope');
 assert.equal(check(s,{...scope,expectedInscriptionYears:[2025,2025]}).reason,'invalid_expected_control_scope');
 assert.equal(check(s,{...scope,expectedAsOf:'2026-11-29'}).reason,'invalid_expected_control_scope');
 const empty={...s,rows:[],controls:s.controls.map(c=>({...c,balanceCents:0,rows:0}))};
 assert.equal(check(empty,scope).ok,true);assert.equal(check(empty).ok,false);
 assert.equal(check({...empty,controls:[]},scope).reason,'no_evidence');
 assert.ok(!JSON.stringify(r).includes(row.commitment));assert.ok(!JSON.stringify(r).includes('123456'));
});
test('R10 valida posição encerrada e minimização; nunca aceita data futura de inscrição',()=>{
 const s=fixture();
 for(const extractedAt of ['2026-11-30T23:59:59-03:00','2026-12-01T02:30:00Z','2026-12-01T00:30:00'])
   assert.equal(check({...s,metadata:{...meta,extractedAt}},scope).reason,'extraction_before_closed_date');
 assert.equal(check({...s,metadata:{...meta,privateMarker:'não publicar'}},scope).reason,'unexpected_snapshot_field');
 assert.equal(check({...s,rows:[{...row,inscriptionYear:2027}]},scope).reason,'invalid_row');
 assert.equal(check({...s,controls:s.controls.map((c,i)=>i===0?{...c,inscriptionYear:2027}:c)},scope).reason,'invalid_control');
 assert.equal(check({...s,controls:s.controls.map((c,i)=>i===5?{...c,balanceCents:1}:c)},scope).reason,'control_mismatch');
});
test('R10 CLI não lê entrada dentro do repositório, nem symlink para dentro; só devolve contagens',async()=>{
 const root=await mkdtemp(join(tmpdir(),'rap-local-test-'));
 try{
   const repo=join(root,'repo'),inside=join(repo,'extract.json'),outside=join(root,'extract.json'),link=join(root,'link.json');
   await mkdir(repo);await writeFile(inside,JSON.stringify(fixture()));await writeFile(outside,JSON.stringify(fixture()));await symlink(inside,link);
   const opts={asOf,years:'2025,2026',repositoryRoot:repo};
   const r=await checkLocalAccountingSnapshot({...opts,file:outside});
   assert.equal(r.ok,true);assert.equal(r.publishEligible,false);assert.equal(r.controlGroupsValidated,6);
   assert.equal((await checkLocalAccountingSnapshot({...opts,file:inside})).reason,'input_inside_repository');
   assert.equal((await checkLocalAccountingSnapshot({...opts,file:link})).reason,'input_inside_repository');
   await writeFile(outside,'{private content');
   const invalid=await checkLocalAccountingSnapshot({...opts,file:outside});
   assert.equal(invalid.reason,'invalid_json');assert.ok(!JSON.stringify(invalid).includes('private'));
   assert.equal((await checkLocalAccountingSnapshot({...opts,file:outside,years:'2025;2026'})).reason,'invalid_local_arguments');
 }finally{await rm(root,{recursive:true,force:true});}
});
