// A form default, not a schema edit. Preserve the original commands, including
// every non-blank and uniqueness guard. Never deduplicate business columns.
const refers = (node,id) => Boolean(node && typeof node === 'object' &&
  (node.op === 'field' && node.id === id || Object.values(node).some(value=>refers(value,id))));
const keyRequest = /号|编码|代码|序列|标识|主键|条码|条形码|车牌|凭证|识别码|流水|\b(?:ids?|numbers?|codes?|keys?|identifiers?|serials?|ref(?:erence)?s?|sku|plates?|barcodes?)\b|\bno\.(?=\s*\w)/iu;
const generic = /(?:^|[^a-z])(?:id|identifier)$|编号$/iu;
const normalized = text => text.normalize('NFKC').trim().toLowerCase();

export function incidentalRecordKey({model, action, key, input, added, constraints}) {
  if (key !== 'id' || !/^rules\.[a-zA-Z0-9_]+\.id$/u.test(input.id) || !generic.test(input.name) ||
      input.valueType.kind !== 'text' || action.effects.length !== 1 || !added ||
      added.id?.op !== 'field' || added.id.id !== input.id) return false;
  if (Object.entries(added).some(([column,node])=>column !== key && refers(node,input.id))) return false;
  if (!constraints.length || !constraints.every(term=>term.op === 'nonBlank' && term.arg?.op === 'field' && term.arg.id === input.id)) return false;
  const facts = (model.sources??[]).filter(s=>s.role!=='assistant' && s.confirmed!==false &&
    ['user_stated','user_answer','user_confirmed','feedback','imported'].includes(s.kind)).map(s=>s.text);
  const source=normalized(facts.join('\n'));
  if (!source) return false;
  // Account only for literal labels of inputs stored on this same row. A
  // second unaccounted number remains manual, even when the request is terse.
  const labels = action.inputFields.filter(f=>f.id!==input.id && f.name?.length>=2 && keyRequest.test(f.name) &&
    Object.values(added).some(node=>node.op==='field' && node.id===f.id)).map(f=>normalized(f.name));
  const unmatched = labels.sort((a,b)=>b.length-a.length).reduce((text,label)=>text.replaceAll(label,' '),source);
  return !keyRequest.test(unmatched);
}
