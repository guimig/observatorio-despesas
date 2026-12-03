import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assessContractAttribution,assessNoticeAttribution,matchDocumentContract} from '../assets/procurement-links.js';
import {normalizePncp,normalizeCompras} from '../src/procurement.mjs';
import {normalizeContractPurchaseLink} from '../src/pncp-contract-link.mjs';

const ne='158459000012026NE000123';
const document={id:ne,phase:1,process:'23349.000001/2026-01',partyRef:'12345678000190'};
const central={source:'pncp',scope:'ifc',unitCode:'158125',process:'23349.000001/2026-01',supplierCnpj:'12345678000190'};

test('AUD-05: publicacao centralizada e processo 23349 nao comprovam despesa do campus',()=>{
 assert.equal(assessContractAttribution(central).level,'process_indication');
 assert.equal(assessContractAttribution(central,[document]).level,'context');
 assert.equal(matchDocumentContract(document,central).level,'context');
 assert.equal(assessNoticeAttribution({pncpId:'10635424000186-1-000001/2026',process:central.process}).level,'process_indication');
});

test('AUD-05: vinculo oficial de NE integral da UG confirma atribuicao, sem exigir processo',()=>{
 const contract={...central,process:'23348.000001/2026-01',commitmentRefs:[ne]};
 assert.equal(assessContractAttribution(contract).level,'confirmed');
 assert.equal(matchDocumentContract(document,contract).level,'confirmed');
 const notice={pncpId:'10635424000186-1-000001/2026'};
 assert.equal(assessNoticeAttribution(notice,[{...contract,procurementId:notice.pncpId}]).level,'confirmed');
});

test('AUD-05: numero curto de NE com UG e apenas indicio sem documento CGU',()=>{
 const contract={...central,commitmentRefs:['158459-2026NE000123']};
 assert.equal(assessContractAttribution(contract).level,'ne_indication');
 assert.equal(assessContractAttribution({...central,commitmentRefs:['2026NE000123']}).level,'process_indication');
});

test('AUD-05: edital sem ID oficial de contratacao nao herda atribuicao',()=>{
 const contract={...central,commitmentRefs:[ne],procurementId:'10635424000186-1-000002/2026'};
 assert.equal(assessNoticeAttribution({pncpId:'10635424000186-1-000001/2026'},[contract]).level,'unverified');
});

test('AUD-05: normalizacao PNCP preserva escopo do publicador, nao do beneficiario',()=>{
 const row={
  numeroControlePNCP:'10635424000186-2-000001/2026',
  orgaoEntidade:{cnpj:'10635424000186'},
  dataPublicacaoPncp:'2026-11-01',
  unidadeOrgao:{codigoUnidade:'158125'},
  tipoContrato:{nome:'Contrato'},
  processo:'23349.000001/2026-01'
 };
 const result=normalizePncp(row);
 assert.equal(result.scope,'ifc');
 assert.equal(result.unitCode,'158125');
 assert.equal(assessContractAttribution(result).level,'process_indication');
 assert.equal(normalizeCompras({codigoUnidadeGestora:'158125',numeroContrato:'1/2026',dataVigenciaInicial:'2026-01-01'}),null);
});

test('AUD-05: vinculo contrato-licitacao requer ID PNCP explicitamente informado',()=>{
 const id='10635424000186-2-000001/2026';
 assert.deepEqual(normalizeContractPurchaseLink({numeroControlePNCP:id,numeroControlePncpCompra:'10635424000186-1-000001/2026'},id),{
  status:'linked',procurementId:'10635424000186-1-000001/2026'
 });
 assert.deepEqual(normalizeContractPurchaseLink({numeroControlePNCP:id},id),{status:'not_reported'});
 assert.throws(()=>normalizeContractPurchaseLink({numeroControlePNCP:id,numeroControlePncpCompra:'invalido'},id));
});

import {auditAttribution,formatAttributionSummary} from '../src/audit-attribution.mjs';
test('R36: AUD-05 incorpora cobertura ARP sem inferir papel do campus',()=>{
 const p='10635424000186-1-000001/2025';
 const a={id:p+':ata:1',procurementId:p,sequence:1};
 const b={id:p+':ata:2',procurementId:p,sequence:2};
 const r=auditAttribution({contracts:[{ataControl:p+'-000001'}],notices:[],documents:[],atas:[a,b],
  arpDetails:[{ataId:a.id,instruments:[],files:[{}]}],
  arpChecks:[{ataId:a.id,campusRoles:[],candidateRoles:[2]},{ataId:b.id,campusRoles:[]}]});
 assert.equal(r.arpCoverage.all.atas,2);
 assert.equal(r.arpCoverage.referenced.atas,1);
 assert.equal(r.arpCoverage.referenced.participation.confirmedRole,0);
 assert.equal(r.arpCoverage.referenced.participation.candidateOnly,1);
 assert.equal(r.arpCoverage.other.participation.candidateEvidenceUnavailable,1);
 assert.equal(r.arpCoverage.referenced.instruments.observedEmpty,1);
 assert.equal(r.arpCoverage.other.instruments.pending,1);
 const markdown=formatAttributionSummary({...r,revision:'fixture',monthsExamined:['2025-01']});
 assert.match(markdown,/Atas catalogadas: 2; referenciadas por instrumentos: 1/);
 assert.match(markdown,/Referenciadas — participação/);
 assert.match(markdown,/observedEmpty: 1/);
 assert.ok(!markdown.includes(p));
 assert.ok(!markdown.includes('ARPs ainda nao estao inventariadas'));
});
test('R36: resumo AUD-05 nao transforma entrada ARP indisponivel em zero',()=>{
 const r=auditAttribution();
 assert.equal(Object.hasOwn(r,'arpCoverage'),false);
 const markdown=formatAttributionSummary({...r,revision:'fixture',monthsExamined:[]});
 assert.match(markdown,/Cobertura das atas: indisponível/);
 const unavailable=auditAttribution({atas:[],arpDetails:[]});
 assert.equal(unavailable.arpCoverage.all.participation,null);
 assert.match(formatAttributionSummary({...unavailable,revision:'fixture',monthsExamined:[]}),/Total — participação \| indisponível/);
});
