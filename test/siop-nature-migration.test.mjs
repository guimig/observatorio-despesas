import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {collectBudgetHistory} from '../src/collect-budget-history.mjs';
import {ANNUAL_PATH,DETAIL_PATH,emptyAnnual} from '../src/budget-history-store.mjs';
import {DECIMAL_METHOD,emptyDetails,validateDetailCatalog} from '../src/siop-detail-data.mjs';
import {detailMatchesAnnual,detailFilterDimensions,filterDetailRows,groupDetailRows,detailFacets,institutionalDotationComparable,rollupDetailRows} from '../assets/budget-history.js';
import {prepareDocumentBudgetScope} from '../assets/budget-crosswalk.js';

const now=new Date('2026-12-01T15:00:00Z'),oldDate='2026-11-29',newDate='2026-12-01';
const cents=(initial,updated,committed,liquidated,paid)=>({initial,updated,committed,liquidated,paid});
const totals=cents(100,120,90,80,70);
const annual=(year,sourceDate=oldDate)=>({year,sourceDate,items:3,cents:totals,method:DECIMAL_METHOD,status:'observed_not_homologated'});
const coarse=(year,sourceDate=oldDate)=>({year,sourceDate,rows:[{action:'20RL',program:'5112',group:'3',items:3,cents:totals}]});
const detail=(year,sourceDate=oldDate)=>({year,sourceDate,granularity:'nd6',rows:[
 {action:'20RL',program:'5112',group:'3',economicCategory:'3',applicationMode:'90',element:'00',items:1,cents:cents(100,120,0,0,0)},
 {action:'20RL',program:'5112',group:'3',economicCategory:'3',applicationMode:'90',element:'30',items:1,cents:cents(0,0,50,45,40)},
 {action:'20RL',program:'5112',group:'3',economicCategory:'3',applicationMode:'90',element:'39',items:1,cents:cents(0,0,40,35,30)}
]});
const source=r=>({...r,source:'SIOP',uo:'26422'});
const years=[2024,2025,2026];
async function fixture(){
 const root=await mkdtemp(join(tmpdir(),'siop-nd-'));
 await mkdir(join(root,'data','siop'),{recursive:true});
 await writeFile(join(root,ANNUAL_PATH),JSON.stringify({...emptyAnnual(),years:Array.from({length:18},(_,i)=>annual(2009+i))}));
 await writeFile(join(root,DETAIL_PATH),JSON.stringify({...emptyDetails(),years:years.map(y=>coarse(y))}));
 return root;
}
const read=(root,path)=>readFile(join(root,path),'utf8').then(JSON.parse);
test('ND4 conserva dotacao e execucao; ND6 nao exibe dotacao por elemento',()=>{
 const a=annual(2026),d=detail(2026);
 assert.equal(detailMatchesAnnual(d,a),true);
 assert.deepEqual(rollupDetailRows(d.rows),coarse(2026).rows);
 assert.deepEqual(detailFilterDimensions(d),['action','program','group','nd4','nd6']);
 assert.deepEqual(detailFilterDimensions(coarse(2026)),['action','program','group']);
 const nd4=groupDetailRows(d.rows,'nd4',null,2026,'updated');
 assert.equal(nd4.length,1);assert.deepEqual(nd4[0].cents,totals);
 const nd6=groupDetailRows(d.rows,'nd6',null,2026);
 assert.equal(nd6.length,3);assert.equal(nd6[0].cents.committed,50);
 assert.ok(nd6.every(r=>r.cents.initial===null&&r.cents.updated===null));
 assert.deepEqual(groupDetailRows(d.rows,'nd6',null,2026,'updated'),[]);
 assert.equal(institutionalDotationComparable('nd4',{}),true);
 assert.equal(institutionalDotationComparable('nd6',{}),false);
 assert.equal(institutionalDotationComparable('group',{nd6:['339030']}),false);
 assert.equal(filterDetailRows(d.rows,{nd4:['3390'],nd6:['339030']}).length,1);
 assert.equal(detailFacets(d.rows,{nd6:['339030']},'nd4',null,2026)[0].compatible,1);
 const scope=prepareDocumentBudgetScope(d,a,{nd6:['339030']});
 assert.equal(scope.natureDimension,'nd6');assert.equal(scope.groups,1);assert.deepEqual(scope.codes.nd6,['339030']);
 assert.equal(prepareDocumentBudgetScope(d,a,{nd6:['339000']}),null);
 assert.equal(prepareDocumentBudgetScope(d,a,{action:['20RL']}).groups,1);
 const invalid=structuredClone(d);invalid.rows[1].element='00';
 assert.equal(detailMatchesAnnual(invalid,a),false);
 assert.throws(()=>validateDetailCatalog({...emptyDetails(),years:[invalid]},{...emptyAnnual(),years:[a]}));
});
test('migracao utiliza referencia armazenada comparavel e consulta grossa nova somente na mudanca de data',async()=>{
 const root=await fixture();
 try{
  const annualCalls=[],fineCalls=[],coarseCalls=[];
  const opts={root,now,natureDetail:true,query:async y=>{annualCalls.push(y);return source(annual(y,y===2026?newDate:oldDate));},
   getNatureDetail:async y=>{fineCalls.push(y);return source(detail(y,y===2026?newDate:oldDate));},
   getDetail:async y=>{coarseCalls.push(y);return source(coarse(y,newDate));},
   getIndices:async()=>{throw Error('must not call SIDRA');}};
  const plan=await collectBudgetHistory({...opts,dryRun:true});
  assert.deepEqual(plan.years,[2026,2025,2024]);assert.equal(plan.maxSiopCalls,9);
  const first=await collectBudgetHistory(opts);
  assert.equal(first.natureDetailYears,3);assert.equal(first.changed,true);
  assert.deepEqual(annualCalls,[2026,2025,2024]);assert.deepEqual(fineCalls,annualCalls);assert.deepEqual(coarseCalls,[2026]);
  const a=await read(root,ANNUAL_PATH),d=await read(root,DETAIL_PATH);
  assert.equal(d.years.length,3);assert.equal(d.years[2].sourceDate,newDate);
  assert.ok(d.years.every(y=>y.granularity==='nd6'&&y.rows.length===3));
  assert.deepEqual(validateDetailCatalog(d,a),d);
  const repeat=await collectBudgetHistory(opts);
  assert.equal(repeat.yearsAttempted,0);assert.equal(repeat.changed,false);
  const refresh=await collectBudgetHistory({...opts,natureDetail:false,getDetail:async()=>{throw Error('must not downgrade');}});
  assert.equal(refresh.natureDetailYears,3);assert.equal(refresh.yearsAttempted,3);
  assert.equal(refresh.changedAnnual,false);assert.equal(refresh.changedDetail,false);assert.equal(refresh.changed,false);
  assert.deepEqual(coarseCalls,[2026]);
  assert.deepEqual(await read(root,DETAIL_PATH),d);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('data-base diferente ou grupo divergente preserva a referencia anterior',async()=>{
 const root=await fixture();
 try{
  const a=await read(root,ANNUAL_PATH),d=await read(root,DETAIL_PATH);
  const result=await collectBudgetHistory({root,now,natureDetail:true,
   query:async y=>source(annual(y,y===2026?newDate:oldDate)),
   getNatureDetail:async y=>source(detail(y,y===2026?newDate:oldDate)),
   getDetail:async y=>source(coarse(y,oldDate)),getIndices:async()=>{throw Error('must not call');}});
  assert.equal(result.natureDetailYears,2);assert.equal(result.statuses[0].reason,'coarse_reference_not_comparable');
  assert.deepEqual((await read(root,ANNUAL_PATH)).years.find(y=>y.year===2026),a.years.find(y=>y.year===2026));
  assert.deepEqual((await read(root,DETAIL_PATH)).years[2],d.years[2]);
  const failed=await collectBudgetHistory({root,now,natureDetail:true,
   query:async y=>source(annual(y,newDate)),getNatureDetail:async y=>source(detail(y,newDate)),
   getDetail:async y=>source({...coarse(y,newDate),rows:[{...coarse(y,newDate).rows[0],action:'20RG'}]})});
  assert.equal(failed.natureDetailYears,2);assert.equal(failed.changed,false);
  assert.equal(failed.statuses[0].reason,'totals_or_groups_mismatch');
 }finally{await rm(root,{recursive:true,force:true});}
});
