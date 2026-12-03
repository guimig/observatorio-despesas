import {procurementFinancialEvidence} from './procurement-financial-evidence.js';
/** Cobertura documental, nunca taxa de contratacao efetiva. */
export function summarizeProcurementEvidence(notices=[],contracts=[],documents=[],loadedMonths=0,totalMonths=0){
 const summary={publications:notices.length,withInstruments:0,withVerifiedNe:0,
  withDeclaredNe:0,withIndications:0,withoutEvidence:0,
  loadedMonths,totalMonths,complete:totalMonths>0&&loadedMonths===totalMonths};
 for(const notice of notices){
  const e=procurementFinancialEvidence(notice,contracts,documents);
  if(e.instruments)summary.withInstruments++;
  if(e.verifiedCommitments)summary.withVerifiedNe++;
  else if(e.confirmedInstruments)summary.withDeclaredNe++;
  else if(e.indicatedInstruments)summary.withIndications++;
  else summary.withoutEvidence++;
 }
 return summary;
}

/** Candidatura cadastral é indício, nunca confirmação de papel histórico. */
export function describeAtaParticipation(check){
 if(!check)return 'Consulta pendente';
 const roles={1:'gerenciador',2:'participante',3:'não participante'};
 if(check.campusRoles?.length)return 'Papel confirmado na fonte: '+check.campusRoles.map(r=>roles[r]).join(', ');
 const current=check.candidateRuleVersion===2;
 if(check.candidateRoles?.length)return (current?'Correspondência cadastral candidata; papel: ':'CNPJ do campus localizado pelo critério anterior; papel candidato: ')+check.candidateRoles.map(r=>roles[r]).join(', ')+' (não confirmado)';
 return current?'Nenhum papel confirmado ou candidato observado; não prova ausência de participação':
  'Consulta realizada pelo critério anterior; reavaliação cadastral pendente. Não prova ausência de participação';
}
