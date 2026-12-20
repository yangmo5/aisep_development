// Advisory, deliberately narrow review. Never converts prose into a guard,
// applies a draft, or treats a matching numeric range as proof of acceptance.
import {directTextLimits} from '../requirements/text-limits.mjs';

// Only a named field followed by a parenthesized, two-sided character range.
const range=/(?:^|[^\p{L}\p{N}_.])`?([\p{L}_][\p{L}\p{N}_.]{0,95})`?\s*[（(]\s*(?:(?:text|文本)\s*[,，]\s*)?(\d{1,9})\s*(?:-|–|—|~|至|到|to)\s*(\d{1,9})\s*(?:chars?|characters?|个?字符)\s*[)）]/giu;
const names=field=>[field.id,field.id.split('.').at(-1),field.name].filter(Boolean).map(v=>v.toLowerCase());

export function compareSourceTextRanges(space,model) {
  const {clauses=[],obligations=[]}=space.sourceLedger??{};
  const sources=new Map((space.sources??[]).filter(s=>s.kind==='user_stated').map(s=>[s.id,s.text]));
  const obligationsById=new Map(obligations.map(item=>[item.id,item]));
  const rows=[];
  for (const clause of clauses) {
    if (!clause.text || /[?？]/u.test(clause.text)) continue;
    const sourceIds=(clause.sourceIds??[]).filter(id=>sources.get(id)?.includes(clause.text));
    if (!sourceIds.length) continue;
    const refs=new Set((clause.obligationIds??[]).map(id=>obligationsById.get(id))
      .filter(item=>item?.clauseId===clause.id).flatMap(item=>item.objectRefs??[]));
    for (const [,name,low,high] of clause.text.matchAll(range)) {
      const requested={min:Number(low),max:Number(high)};
      const targets=[];
      for (const action of model.actions) if (refs.has(action.id)) {
        for (const field of action.inputFields) if (field.valueType?.kind==='text' && names(field).includes(name.toLowerCase())) {
          targets.push({action,field});
        }
      }
      const target=targets.length===1?targets[0]:null;
      const actual=target?directTextLimits(target.action)[target.field.id]??null:null;
      const status=!target?'unresolved':actual?.max===undefined?'missing':
        actual.max===requested.max && (actual.min??0)===requested.min?'matched':'different';
      rows.push({clauseId:clause.id,sourceIds,sourceText:clause.text,name,requested,status,actual,
        actionId:target?.action.id??null,actionName:target?.action.name??null,field:target?.field.id??null});
    }
  }
  return rows;
}
