import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reconcileSiafiCommitment,reconcileSiafiItem}
  from '../assets/siafi-movement-reconciliation.js';

const event=(type,cents,date='2026-01-16')=>({
 date,type,operation:type.toUpperCase(),cents,quantity:'1.00',unitPrice:'1.00'
});
const item=(cents,movements,checked=true)=>({
 seq:1,cents,movements,...(checked?{historyChecked:true}:{})
});
const check=(items,documentCents=null,listingDate='2026-11-17')=>
 reconcileSiafiCommitment(items,{listingDate,documentCents});

test('uma unica inclusao, inclusive NE 000288, tem valor inicial igual ao atual',()=>{
 const a=check([
  item(30000,[event('original',30000,'2026-11-18')]),
  item(15000,[event('original',15000,'2026-11-18')]),
  item(20000,[event('original',20000,'2026-11-18')]),
  item(14485,[event('original',14485,'2026-11-18')])
 ],79485,'2026-11-18');
 assert.equal(a.status,'reconciled');
 assert.equal(a.initialCents,79485);
 assert.equal(a.reinforcementCents,0);
 assert.equal(a.annulmentCents,0);
 assert.equal(a.reconstructedCents,79485);
 assert.equal(a.matchesDocument,true);
 assert.equal(a.originalDateMatchesListing,true);
 assert.equal(a.movements,4);
 assert.equal(Object.hasOwn(a,'remainingToPayCents'),false);
});

test('reconstroi valor atualizado com reforcos e anulacoes de tipo declarado',()=>{
 const a=check([item(59491052,[
  event('original',20000000),
  event('reinforcement',78999893,'2026-04-10'),
  event('annulment',39508841,'2026-09-04')
 ])],59491052);
 assert.equal(a.status,'reconciled');
 assert.equal(a.initialCents,20000000);
 assert.equal(a.reinforcementCents,78999893);
 assert.equal(a.annulmentCents,39508841);
 assert.equal(a.cancellationCents,0);
 assert.equal(a.reconstructedCents,59491052);
 assert.equal(a.originalDate,'2026-01-16');
 assert.equal(a.originalDateMatchesListing,false);
});

test('históricos pendentes ou vazios nao geram valores aparentemente completos',()=>{
 const incomplete=check([item(30000,[event('original',30000)]),
   item(5000,[],false)],35000);
 assert.equal(incomplete.status,'partial');
 assert.equal(incomplete.initialCents,null);
 const empty=check([item(5000,[])],5000);
 assert.equal(empty.status,'unavailable');
 assert.equal(empty.reason,'no_movement_evidence');
 assert.equal(check(null).status,'unavailable');
});

test('operacoes ambiguas, cancelamento e estorno nao recebem sinal presumido',()=>{
 for(const type of ['reversal','cancellation','other','unknown']){
  const a=check([item(100,[event('original',100),event(type,50)])],100);
  assert.equal(a.status,'unavailable');
  assert.equal(a.reason,type==='cancellation'?
   'cancellation_year_unverified':'ambiguous_movement');
 }
});

test('sinais negativos, varias inclusoes e anulacao superior a base nao sao aceitos',()=>{
 assert.equal(check([item(100,[event('original',100),
  event('annulment',-10)])]).status,'unavailable');
 assert.equal(check([item(200,[event('original',100),
  event('original',100,'2026-02-01')])]).reason,'multiple_originals');
 assert.equal(check([item(100,[event('original',100),
  event('annulment',200,'2026-02-01')])]).reason,'arithmetic_or_sequence_invalid');
 assert.equal(check([item(100,[event('reinforcement',50),
  event('original',50,'2026-03-01')])]).reason,'movement_before_original');
});

test('divergencias com valor atual ou valor do documento sao preservadas, nunca corrigidas',()=>{
 const itemDifference=check([item(120,[event('original',100)])],120);
 assert.equal(itemDifference.status,'divergent');
 assert.equal(itemDifference.reconstructedCents,100);
 assert.equal(itemDifference.reportedCents,120);
 const documentDifference=check([item(100,[event('original',100)])],110);
 assert.equal(documentDifference.status,'divergent');
 assert.equal(documentDifference.matchesDocument,false);
});

// B7: projeções mínimas e imutáveis das evidências reais de 75183413 e a76f91ea.
// Sem identificadores, descrição, fornecedor ou payload; somente campos do cálculo.
// A revisão histórica jamais deve exigir que o acervo vivo mantenha o mesmo valor.
const novemberCases=[
 {"listingDate":"2026-11-17","documentCents":59491052,"items":[{"seq":1,"cents":59491052,"historyChecked":true,"movements":[{"date":"2026-09-04","type":"annulment","cents":1600000},{"date":"2026-04-10","type":"reinforcement","cents":19999999},{"date":"2026-10-13","type":"reinforcement","cents":5999894},{"date":"2026-07-14","type":"annulment","cents":4400000},{"date":"2026-07-16","type":"annulment","cents":7209425},{"date":"2026-11-06","type":"annulment","cents":1100000},{"date":"2026-07-08","type":"annulment","cents":500000},{"date":"2026-08-25","type":"annulment","cents":1000000},{"date":"2026-03-06","type":"reinforcement","cents":10000000},{"date":"2026-01-16","type":"original","cents":20000000},{"date":"2026-07-10","type":"annulment","cents":3000000},{"date":"2026-07-08","type":"annulment","cents":3600000},{"date":"2026-09-10","type":"annulment","cents":1000000},{"date":"2026-11-06","type":"annulment","cents":1400000},{"date":"2026-04-02","type":"annulment","cents":2799416},{"date":"2026-05-08","type":"annulment","cents":4000000},{"date":"2026-06-09","type":"reinforcement","cents":6000000},{"date":"2026-09-10","type":"annulment","cents":1200000},{"date":"2026-08-05","type":"annulment","cents":1000000},{"date":"2026-03-16","type":"reinforcement","cents":10000000},{"date":"2026-07-09","type":"annulment","cents":1500000},{"date":"2026-08-10","type":"reinforcement","cents":10000000},{"date":"2026-11-12","type":"reinforcement","cents":17000000},{"date":"2026-11-17","type":"annulment","cents":1000000},{"date":"2026-05-13","type":"annulment","cents":3200000}]}],"expected":[20000000,78999893,39508841,59491052,"2026-01-16"]},
 {"listingDate":"2026-11-17","documentCents":2970000,"items":[{"seq":1,"cents":2970000,"historyChecked":true,"movements":[{"date":"2026-07-10","type":"original","cents":2800000},{"date":"2026-11-17","type":"reinforcement","cents":170000}]}],"expected":[2800000,170000,0,2970000,"2026-07-10"]},
 {"listingDate":"2026-11-13","documentCents":7330000,"items":[{"seq":1,"cents":7330000,"historyChecked":true,"movements":[{"date":"2026-10-07","type":"original","cents":3612500},{"date":"2026-10-22","type":"reinforcement","cents":637500},{"date":"2026-11-11","type":"reinforcement","cents":1170000},{"date":"2026-11-13","type":"reinforcement","cents":500000},{"date":"2026-11-13","type":"reinforcement","cents":1410000}]}],"expected":[3612500,3717500,0,7330000,"2026-10-07"]},
 {"listingDate":"2026-11-13","documentCents":290000,"items":[{"seq":1,"cents":290000,"historyChecked":true,"movements":[{"date":"2026-11-11","type":"original","cents":40000},{"date":"2026-11-13","type":"reinforcement","cents":250000}]}],"expected":[40000,250000,0,290000,"2026-11-11"]}
];
test('homologacao de quatro casos reais em fotografia imutavel de novembro',()=>{
 for(const {items,documentCents,listingDate,expected:[base,plus,minus,total,originalDate]} of novemberCases){
  const a=check(items,documentCents,listingDate);
  assert.equal(a.status,'reconciled');
  assert.equal(a.initialCents,base);assert.equal(a.reinforcementCents,plus);
  assert.equal(a.annulmentCents,minus);assert.equal(a.reconstructedCents,total);
  assert.equal(a.originalDate,originalDate);assert.equal(a.originalDateMatchesListing,false);
  assert.equal(a.matchesDocument,true);
 }
});
const laterCases=[
 {"listingDate":"2026-11-13","documentCents":7330000,"items":[{"seq":1,"cents":7330000,"historyChecked":true,"movements":[{"date":"2026-11-13","type":"reinforcement","cents":500000},{"date":"2026-11-13","type":"reinforcement","cents":1410000},{"date":"2026-10-22","type":"reinforcement","cents":637500},{"date":"2026-11-11","type":"reinforcement","cents":1170000},{"date":"2026-10-07","type":"original","cents":3612500},{"date":"2026-12-01","type":"reinforcement","cents":800000},{"date":"2026-11-27","type":"annulment","cents":100000},{"date":"2026-11-27","type":"reinforcement","cents":1080000}]}]},
 {"listingDate":"2026-11-13","documentCents":290000,"items":[{"seq":1,"cents":290000,"historyChecked":true,"movements":[{"date":"2026-11-13","type":"reinforcement","cents":250000},{"date":"2026-11-27","type":"annulment","cents":290000},{"date":"2026-11-11","type":"original","cents":40000}]}]}
];
test('B7 movimentos posteriores reais mantem divergencia e valores documentais historicos',()=>{
 const expected=[[3612500,5597500,100000,9110000,7330000],[40000,250000,290000,0,290000]];
 for(const [i,{items,documentCents,listingDate}] of laterCases.entries()){
  const a=check(items,documentCents,listingDate),[base,plus,minus,total,reported]=expected[i];
  assert.equal(a.status,'divergent');assert.equal(a.reason,'current_value_divergence');
  assert.equal(a.initialCents,base);assert.equal(a.reinforcementCents,plus);
  assert.equal(a.annulmentCents,minus);assert.equal(a.reconstructedCents,total);
  assert.equal(a.reportedCents,reported);assert.equal(a.matchesDocument,true);
  assert.ok(a.lastMovementDate>listingDate);
 }
});
