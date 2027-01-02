/** Reconsulta incremental apenas de textos historicos ausentes, sem resposta bruta. */
import {readFile,writeFile,rename,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readNotices,validateNotices} from './pncp-notices-store.mjs';
import {readProcurement,validateProcurement} from './procurement-store.mjs';
import {fetchNoticeDetail} from './pncp-notices-detail.mjs';
import {contractDetailUrl} from './pncp-contract-link.mjs';
import {requestPublicJSON} from './procurement.mjs';
import {createCguBudget} from './cgu-budget.mjs';
import {currentDateInBrazil} from './backfill.mjs';
import {collectDayPhase} from './cgu.mjs';
import {fetchCguDocumentDetail,normalizeOriginalDetail,normalizeRelatedFinancialDetail,summarizeNarrativeDetailFields,summarizeNarrativeProvenance} from './recover-cgu-originals.mjs';
import {planClassificationReview,applyClassificationPatch,classificationAttemptKey,applyAdministrativeContextPatch} from './cgu-classification-review.mjs';
import {buildIntegratedIndex} from '../assets/integrated-trajectory.js';
import {buildContractRelationRecovery} from './contract-relation-recovery.mjs';
import {readCguContractEvidence} from './cgu-contract-evidence.mjs';
import {validateMonth,validatePublishedData} from './store.mjs';
import {planNarrativeReviews,applyNarrativeReview,planCguNarrativeWork,narrativeKey,narrativeOwnerCounts,applyDocumentNarrativePatch,narrativeDayKey,narrativeDetailKey,applyIndividualNarrative} from './narrative-review.mjs';
import {readOperationalState,saveOperationalState} from './operational-state.mjs';

async function atomicJson(path,object){
  const tmp=path+'.tmp';
  try{await writeFile(tmp,JSON.stringify(object)+'\n');await rename(tmp,path);}
  catch(error){await unlink(tmp).catch(()=>{});throw error;}
}
async function readMonths(root){
  const manifest=JSON.parse(await readFile(join(root,'data','manifest.json'),'utf8'));
  const months=[];
  for(const month of manifest.months||[]){
    const file=join(root,'data','months',month+'.json');
    months.push(validateMonth(JSON.parse(await readFile(file,'utf8'))));
  }
  return months;
}
const brDate=date=>date.slice(8,10)+'/'+date.slice(5,7)+'/'+date.slice(0,4);
// Taxonomia fechada: nunca propaga mensagem, identificador ou data de erro.
function failureReason(error,fallback){
 if(error?.code==='CGU_BUDGET_STOP')return 'budget_stop';
 if(error?.code==='NARRATIVE_COVERAGE')return 'patch_coverage';
 if(error?.code==='NARRATIVE_IDENTITY')return 'patch_identity';
 if(error?.code==='NARRATIVE_CONSERVATION')return 'patch_conservation';
 // Classes fechadas do normalizador oficial individual; nunca registrar a mensagem.
 if(['detail_invalid','identity_mismatch','phase_unverified','issue_date_unverified','issue_date_conflict','normalization_invalid','normalization_mismatch','invalid_shape','too_large','network','invalid_json'].includes(error?.code))return error.code;
 if([401,403,404,429].includes(error?.status))return 'http_'+error.status;
 if(Number.isInteger(error?.status)&&error.status>=500&&error.status<=599)return 'http_5xx';
 if(Number.isInteger(error?.status)&&error.status>=100&&error.status<=599)return 'http_other';
 return fallback;
}
function coverageFailure(coverage){
 if(coverage.invalid!==0)return 'invalid_values';
 if(coverage.reason==='pagina_repetida')return 'repeated_page';
 if(coverage.reason==='limite_paginas')return 'page_limit';
 return 'incomplete_coverage';
}
export async function refreshNarratives({
  root=process.cwd(),now=new Date(),token=process.env.CGU_API_KEY||'',
  noticeDetail=fetchNoticeDetail,contractDetail=async id=>
    requestPublicJSON(contractDetailUrl(id)),
  collect=collectDayPhase,documentDetail=fetchCguDocumentDetail,batch=5,commitmentDays=2,otherPhaseDays=1,classificationDays=0,dryRun=false,scope='all',budget,statePath
}={}){
  if(!['all','cgu','pncp'].includes(scope))throw Error('Escopo narrativo invalido');
  const state=await readOperationalState(statePath,{now}),today=now.toISOString().slice(0,10);
  const notices=scope==='cgu'?null:await readNotices(root),contracts=scope==='cgu'?null:await readProcurement(root);
  const months=scope==='pncp'?[]:await readMonths(root);
  const noticePlan=notices?planNarrativeReviews(notices,{kind:'notice',now,batch,state}):[];
  const contractPlan=contracts?planNarrativeReviews(contracts,{kind:'contract',now,batch,state}):[];
  const owners=narrativeOwnerCounts(months),enabled=token&&scope!=='pncp';
  const noWork={dates:[],details:[],report:null};
  const commitmentWork=enabled?planCguNarrativeWork(months,{now,batch:commitmentDays,state,owners,allowDetail:Boolean(statePath&&budget)}):noWork;
  const financialWork=enabled?planCguNarrativeWork(months,{now,batch:otherPhaseDays,state,owners,phases:[2,3],allowDetail:Boolean(statePath&&budget)}):noWork;
  const commitmentPlan=commitmentWork.dates.map(x=>x.date),otherPlan=financialWork.dates;
  let contextPriority=new Map(),classificationSelection=null;
  if(token&&scope!=='pncp'&&classificationDays>=4){
    const catalog=contracts||await readProcurement(root);
    const instruments=catalog?.contracts||[];
    const cguContracts=(await readCguContractEvidence(root)).contracts;
    contextPriority=buildContractRelationRecovery(buildIntegratedIndex({months,contracts:instruments,cguContracts}),instruments).contextPriority;
  }
  const classificationPlan=token&&scope!=='pncp'?planClassificationReview(months,{now,batch:classificationDays,state,contextPriority,report:r=>{classificationSelection=r;},
    exclude:[...commitmentPlan.map(d=>d+'/1'),...otherPlan.map(x=>x.date+'/'+x.phase)]}):[];
  const report={notices:noticePlan.length,contracts:contractPlan.length,
    commitmentDates:commitmentPlan.length,otherDocumentDates:otherPlan.length,
    reviewedNotices:0,reviewedContracts:0,
    reviewedCommitmentDates:0,reviewedOtherDocumentDates:0,reviewedIndividualDocuments:0,failures:0,failureReasons:{},
    narrativePlanning:{commitment:commitmentWork.report,financial:financialWork.report}};
  const fail=(stage,reason)=>{report.failures++;const k=stage+'_'+reason;report.failureReasons[k]=(report.failureReasons[k]||0)+1;};
  if(classificationDays)Object.assign(report,{classificationSelection,classificationDates:classificationPlan.length,reviewedClassificationDates:0,classifiedDocuments:0,classificationSkipped:0,ndRecovered:0,ndConflicts:0,classificationFailedAttempts:0,classificationUnmatchedDates:0,administrativeContext:{reviewedDates:0,failedDates:0,targeted:0,matched:0,conflicts:0,processRecovered:0,creditorRecovered:0,documentsRecovered:0,eligibleAfter:0}});
  if(dryRun)return report;
  report.narrativeReview={commitment:{},financial:{},individual:{},individualByGroup:{commitment:{statuses:{},identity:{},phase:{},patchReasons:{},comparisons:{},dateProvenance:{},amountProvenance:{}},financial:{statuses:{},identity:{},phase:{},patchReasons:{},comparisons:{},dateProvenance:{},amountProvenance:{}}},cooldownRecorded:{commitment:0,financial:0},requestsByStage:{commitment:0,financial:0,individual:0},invalidValueRows:{commitment:0,liquidation:0,payment:0},invalidValueKinds:{commitment:{},liquidation:{},payment:{}}};
  let nextNotices=notices,nextContracts=contracts;
  for(const item of noticePlan){
    try{
      const fetched=await noticeDetail(item.pncpId);
      if(fetched?.pncpId!==item.pncpId)throw Error('ID PNCP divergente');
      const result=applyNarrativeReview(nextNotices,item.id,fetched.object??null,
        {kind:'notice',now,operational:Boolean(statePath)});
      nextNotices=result.data;report.reviewedNotices++;
      state[narrativeKey('notice',nextNotices.notices.find(n=>n.id===item.id))]=today;
    }catch(e){fail('notice',failureReason(e,'source_or_validation_exception'));}
  }
  for(const item of contractPlan){
    try{
      const fetched=await contractDetail(item.pncpId);
      if(fetched?.numeroControlePNCP!==item.pncpId)throw Error('ID contratual divergente');
      const result=applyNarrativeReview(nextContracts,item.id,fetched.objetoContrato??null,
        {kind:'contract',now,operational:Boolean(statePath)});
      nextContracts=result.data;report.reviewedContracts++;
      state[narrativeKey('contract',nextContracts.contracts.find(n=>n.id===item.id))]=today;
    }catch(e){fail('contract',failureReason(e,'source_or_validation_exception'));}
  }
  if(nextNotices && JSON.stringify(nextNotices)!==JSON.stringify(notices)){
    validateNotices(nextNotices);
    await atomicJson(join(root,'data','procurement','notices.json'),nextNotices);
  }
  if(nextContracts && JSON.stringify(nextContracts)!==JSON.stringify(contracts)){
    validateProcurement(nextContracts);
    await atomicJson(join(root,'data','procurement','contracts.json'),nextContracts);
  }
  // Uma unica data administrativa qualificada deve ter chance real antes de
  // reconsultas narrativas extensas consumirem o limite HTTP compartilhado.
  // Mantem as oito datas planejadas, o mesmo teto e todos os gates existentes.
  const reviewClassification=async item=>{
  let stage='collection_exception';
  try{
    const patch=await collect(brDate(item.date),item.phase,{token,maxPages:30,deferLiquidationValues:true,...(budget?{budget}:{})});
    stage='classification_exception';
    const path=join(root,'data','months',item.date.slice(0,7)+'.json');
    const month=validateMonth(JSON.parse(await readFile(path,'utf8')));
    const context=item.contextReview?applyAdministrativeContextPatch(month,patch,{now,targets:contextPriority}):null;
    const outcome=applyClassificationPatch(context?.data||month,patch,{now,state:statePath?state:undefined});
    stage='persistence_exception';
    if(context?.changed||outcome.changed)await atomicJson(path,outcome.data);
    if(context){
      Object.assign(state,context.checkpoints);
      report.administrativeContext.reviewedDates++;
      for(const [k,n] of Object.entries(context.stats))report.administrativeContext[k]+=n;
    }
    report.reviewedClassificationDates++;report.classifiedDocuments+=outcome.updated;
    report.classificationSkipped+=outcome.skipped;
    report.ndRecovered+=outcome.ndRecovered;
    report.ndConflicts+=outcome.ndConflicts;
    const key=classificationAttemptKey(item.date,item.phase);
    // Uma resposta que não pôde reencontrar documentos não confirma
    // ausência nem justifica insistir na mesma data em toda rodada.
    if(outcome.skipped>0){state[key]=currentDateInBrazil(now);report.classificationUnmatchedDates++;}
    else delete state[key];
  }catch(e){
    fail('classification',failureReason(e,stage));
    if(item.contextReview)report.administrativeContext.failedDates++;
    // Não penalizar adiamento por orçamento/restrição global.
    if(e?.code!=='CGU_BUDGET_STOP'&&!budget?.stopped()){
     state[classificationAttemptKey(item.date,item.phase)]=currentDateInBrazil(now);
     report.classificationFailedAttempts++;
    }
  }
  };
  const contextReview=classificationPlan.find(item=>item.contextReview);
  if(contextReview&&!budget?.stopped())await reviewClassification(contextReview);
  const requests=()=>budget?.snapshot()?.requests||0;
  const markCooling=(date,phase,stage)=>{if(statePath){state[narrativeDayKey(date,phase)]=today;report.narrativeReview.cooldownRecorded[stage]++;}};
  const reviewText=async(date,phase,stage)=>{
    let failureStage='collection_exception';const before=requests();
    try{
      const patch=await collect(brDate(date),phase,{token,maxPages:30,maxImpactPages:8,deferLiquidationValues:phase===2,diagnoseInvalidValues:true,...(budget?{budget}:{})});
      if(patch.coverage.complete!==true||patch.coverage.invalid!==0){
        if(Number.isSafeInteger(patch.coverage.invalid)&&patch.coverage.invalid>0){
          const key=phase===1?'commitment':phase===2?'liquidation':'payment';
          const kinds=patch.invalidValueKinds??{unknown:patch.coverage.invalid};
          const allowed=['missing','blank','non_numeric_syntax','numeric_uninterpretable','unsafe_range','nonfinite','unsupported_type','unknown'];
          if(Object.entries(kinds).some(([k,n])=>!allowed.includes(k)||!Number.isSafeInteger(n)||n<0)||Object.values(kinds).reduce((n,v)=>n+v,0)!==patch.coverage.invalid)throw Error('Invalid value diagnostic conservation failure');
          report.narrativeReview.invalidValueRows[key]+=patch.coverage.invalid;
          const bucket=report.narrativeReview.invalidValueKinds[key];
          for(const [k,n] of Object.entries(kinds))bucket[k]=(bucket[k]||0)+n;
        }
        if(patch.coverage.complete===true&&Number.isSafeInteger(patch.coverage.invalid)&&patch.coverage.invalid>0)markCooling(date,phase,stage);
        fail(stage,coverageFailure(patch.coverage));return;
      }
      const path=join(root,'data','months',date.slice(0,7)+'.json');
      failureStage='canonical_read_exception';
      const month=JSON.parse(await readFile(path,'utf8'));
      failureStage='canonical_validation_exception';
      validateMonth(month);
      failureStage='text_patch_exception';
      const outcome=applyDocumentNarrativePatch(month,patch,{date,phase,now,owners});
      failureStage='atomic_write_exception';
      if(outcome.changed)await atomicJson(path,outcome.data);
      for(const [key,n] of Object.entries(outcome.stats))
        report.narrativeReview[stage][key]=(report.narrativeReview[stage][key]||0)+n;
      if(outcome.stats.targeted>outcome.stats.matched||!outcome.stats.matched)markCooling(date,phase,stage);
      else delete state[narrativeDayKey(date,phase)];
      if(!outcome.stats.matched){fail(stage,'no_matched_targets');return;}
      if(stage==='commitment')report.reviewedCommitmentDates++;
      else report.reviewedOtherDocumentDates++;
    }catch(e){fail(stage,failureReason(e,failureStage));}
    finally{report.narrativeReview.requestsByStage[stage]+=requests()-before;}
  };
  const reviewIndividual=async target=>{
    const before=requests();let status='detail_exception',attempted=false;
    const group=report.narrativeReview.individualByGroup[target.phase===1?'commitment':'financial'];
    const count=(bucket,key)=>{bucket[key]=(bucket[key]||0)+1;};
    try{
      const raw=await documentDetail(target.id,{token,budget});attempted=true;
      const fields=summarizeNarrativeDetailFields(target,raw);
      count(group.identity,fields.identity);count(group.phase,fields.phase);
      const row=target.phase===1?normalizeOriginalDetail(target.id,raw,{now}):normalizeRelatedFinancialDetail(target.id,raw,{now});
      const path=join(root,'data','months',target.date.slice(0,7)+'.json');
      const month=validateMonth(JSON.parse(await readFile(path,'utf8')));
      const outcome=applyIndividualNarrative(month,row,{target,now,owners});
      status=outcome.status;
      if(outcome.reason)count(group.patchReasons,outcome.reason);
      if(outcome.comparison)count(group.comparisons,outcome.comparison);
      if(outcome.reason==='detail_date_mismatch'||outcome.comparison==='amount_unavailable'){
        const evidence=summarizeNarrativeProvenance({target,payload:raw,row,month,months,comparison:outcome.comparison});
        const bucket=outcome.reason==='detail_date_mismatch'?group.dateProvenance:group.amountProvenance;
        for(const [field,value] of Object.entries(evidence))count(bucket[field]??={},value);
      }
      if(outcome.changed){await atomicJson(path,outcome.data);report.reviewedIndividualDocuments++;}
      else fail('individual',status);
    }catch(e){status=failureReason(e,'detail_exception');fail('individual',status);}
    finally{
      const used=requests()-before;report.narrativeReview.requestsByStage.individual+=used;
      report.narrativeReview.individual[status]=(report.narrativeReview.individual[status]||0)+1;
      count(group.statuses,status);
      if(statePath&&(attempted||used>0&&!budget?.stopped()))state[narrativeDetailKey(target)]=today;
    }
  };
  for(const target of [...commitmentWork.details,...financialWork.details]){
    if(budget?.stopped())break;
    await reviewIndividual(target);
  }
  for(const date of commitmentPlan){
    if(budget?.stopped())break;
    await reviewText(date,1,'commitment');
  }
  for(const item of otherPlan){
    if(budget?.stopped())break;
    await reviewText(item.date,item.phase,'financial');
  }
  for(const item of classificationPlan){
    if(item===contextReview)continue;
    if(budget?.stopped())break;
    await reviewClassification(item);
  }
  const selectedDetails=commitmentWork.details.length+financialWork.details.length;
  const attemptedDetails=Object.values(report.narrativeReview.individual).reduce((n,v)=>n+v,0);
  const total=bucket=>Object.values(bucket).reduce((n,v)=>n+v,0);
  const groups=Object.values(report.narrativeReview.individualByGroup);
  if(groups.reduce((n,g)=>n+total(g.statuses),0)!==attemptedDetails||
     groups.some(g=>total(g.identity)!==total(g.phase)||total(g.identity)>total(g.statuses)||
       total(g.patchReasons)!==(g.statuses.identity_unverified||0)||
       total(g.comparisons)!==(g.patchReasons.detail_date_mismatch||0)+(g.statuses.amountConflict||0)||
       ['localCoverage','sourceData','sourceEmission','sourceDocument','alternateListing','alternateCoverage'].some(k=>total(g.dateProvenance[k]||{})!==(g.patchReasons.detail_date_mismatch||0))||
       ['localCoverage','amountSide','remoteValue','localValueSource','remoteInputKind'].some(k=>total(g.amountProvenance[k]||{})!==(g.comparisons.amount_unavailable||0))))
   throw Error('Narrative individual diagnostic conservation failure');
  report.narrativeReview.individualDeferred=selectedDetails-attemptedDetails;
  if(report.narrativeReview.individualDeferred<0||attemptedDetails!==report.reviewedIndividualDocuments+
     Object.entries(report.failureReasons).filter(([k])=>k.startsWith('individual_')).reduce((n,[,v])=>n+v,0))
   throw Error('Narrative individual conservation failure');
  if(Object.values(report.failureReasons).reduce((n,v)=>n+v,0)!==report.failures)throw Error('Narrative failure conservation failure');
  await validatePublishedData(root);
  await saveOperationalState(statePath,state,{now});
  if(budget)report.telemetry=budget.snapshot();
  return report;
}
async function main(){
  const scope=process.env.NARRATIVE_SCOPE||'all';
  const report=await refreshNarratives({scope,budget:scope==='pncp'?undefined:createCguBudget(),dryRun:process.argv.includes('--dry-run'),
    statePath:process.env.NARRATIVE_STATE_PATH,
    batch:Number(process.env.NARRATIVE_BATCH||5),
    commitmentDays:Number(process.env.NARRATIVE_CGU_DAYS||2),
    otherPhaseDays:Number(process.env.NARRATIVE_OTHER_PHASE_DAYS||1),
    classificationDays:Number(process.env.CGU_CLASSIFICATION_DAYS||0)});
  console.log('Revisao textual oficial: '+JSON.stringify(report)+
    '. Nenhum texto bruto, CPF, documento SIAFI, nome pessoal ou token nos logs.');
  if(!process.argv.includes('--dry-run') && report.failures &&
     !report.reviewedNotices&&!report.reviewedContracts&&
     !report.reviewedCommitmentDates&&!report.reviewedOtherDocumentDates&&!report.reviewedClassificationDates&&!report.reviewedIndividualDocuments)
    throw Error('Fontes de narrativa indisponiveis; dados anteriores preservados');
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  main().catch(()=>{
    console.error('Reconsulta textual não concluída. Dados anteriores preservados.');
    process.exitCode=1;
  });
}
