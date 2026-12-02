/** Protege identidades canônicas contra listagem regressiva. Ausência numa
 * página/competência não é prova oficial de exclusão ou transferência. */
export function listingConflict(previous,incoming,inScope){
 const retained=previous.filter(inScope);
 const ids=new Set(),all=new Map(previous.map(r=>[r.id,r]));
 let invalid=0,duplicates=0;
 for(const row of incoming){
  if(!row||typeof row.id!=='string'||!row.id||!inScope(row)||
    (all.has(row.id)&&!inScope(all.get(row.id))))invalid++;
  if(ids.has(row?.id))duplicates++;
  ids.add(row?.id);
 }
 const omitted=retained.filter(r=>!ids.has(r.id)).length;
 const reason=invalid?'listing_scope_conflict':duplicates?'listing_duplicate_identity':omitted?'listing_regression':null;
 // Nunca retornar identificadores, dados individuais ou resposta da fonte.
 return reason?{reason,retained:retained.length,received:incoming.length,omitted,invalid,duplicates}:null;
}
