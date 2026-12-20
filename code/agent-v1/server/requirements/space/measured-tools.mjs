export function validPath(p){
 return p?.kind==='path'&&Object.keys(p).every(k=>['kind','item','unit','min','max','digits','colorAt','above'].includes(k))&&
  [p.item,p.unit].every(v=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=40)&&['start','end'].includes(p.colorAt)&&
  [p.min,p.max,p.digits].every(Number.isSafeInteger)&&p.min>=1&&p.max>=p.min&&p.max<=1000000&&p.digits>=0&&p.digits<=6&&
  (p.above===undefined||Number.isFinite(p.above)&&p.above>0);
}
export function validMeter(p){
 return p?.kind==='meter'&&Object.keys(p).every(k=>['kind','asset','event','unit','quantity','maintenance','currency','interval','digits','remove','totals'].includes(k))&&
  [p.asset,p.event,p.unit,p.quantity,p.maintenance,p.currency].every(v=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=24)&&
  Number.isSafeInteger(p.interval)&&p.interval>0&&p.interval<=1e9&&Number.isInteger(p.digits)&&p.digits>=0&&p.digits<=6&&
  typeof p.remove==='boolean'&&(p.totals===undefined||typeof p.totals==='boolean');
}
export function validReviewForm(p){
 const label=v=>typeof v==='string'&&!!v&&v.trim()===v&&v.length<=42&&!/[\r\n\0]/u.test(v);
 return p?.kind==='reviewForm'&&Object.keys(p).every(k=>['kind','item','key','editor','reviewer','fields','fieldNotes','direct','approved','recheck'].includes(k))&&
  [p.item,p.key,p.editor,p.reviewer].every(label)&&p.editor!==p.reviewer&&Array.isArray(p.fields)&&p.fields.length>0&&p.fields.length<=10&&
  (p.direct===undefined||p.direct===true)&&(p.approved===undefined||label(p.approved))&&
  (p.recheck===undefined||Array.isArray(p.recheck)&&p.recheck.length>0&&new Set(p.recheck).size===p.recheck.length&&p.recheck.every(n=>p.fields.some(f=>f.name===n)))&&
  p.fields.every(f=>label(f?.name)&&['text','date','integer'].includes(f.type)&&Object.keys(f).every(k=>['type','name','optional','multiline'].includes(k))&&(f.multiline===undefined||f.type==='text'&&f.multiline===true)&&
   (f.optional===undefined||f.optional===false||f.type==='text'&&f.optional===true))&&
  new Set([p.key,...p.fields.map(f=>f.name)]).size===p.fields.length+1&&(p.fieldNotes===undefined||typeof p.fieldNotes==='boolean');
}
