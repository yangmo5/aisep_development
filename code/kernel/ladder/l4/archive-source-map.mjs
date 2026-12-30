import { isDeepStrictEqual } from 'node:util';
import { parseUnique } from '../../parse-unique.mjs';

function validSources(sources) {
  if (!Array.isArray(sources) || sources.length === 0) return false;
  const ids = new Set();
  const texts = new Set();
  for (const source of sources) {
    if (!source || typeof source !== 'object' ||
        typeof source.id !== 'string' || source.id.length === 0 ||
        typeof source.text !== 'string' || !source.text.trim() ||
        Object.keys(source).some(key => !['id','text','kind'].includes(key)) ||
        (Object.hasOwn(source,'kind') && source.kind !== 'question') ||
        ids.has(source.id) || texts.has(source.text)) return false;
    ids.add(source.id);
    texts.add(source.text);
  }
  return true;
}

// Compare in conversation order. Older archives stored the questions first,
// followed by one joined answer. Only the exact question/answer pairs used by
// the replay driver can justify interleaving them. Later turns stay one-to-one.
export function archiveSourceMap(current, archived, pairs) {
  if (!validSources(current) || !validSources(archived)) return null;
  if (archived.some(source => Object.hasOwn(source,'kind'))) return null;
  if (current.some((source,index) => source.kind &&
    (!Array.isArray(pairs) || !pairs.some((pair,i) => index === 1+2*i && source.text === pair.question)))) return null;
  const groups = current.map((_,index)=>[index]);
  if (pairs !== undefined) {
    if (!Array.isArray(pairs) || !pairs.length || pairs.length > 4) return null;
    for (const [i,pair] of pairs.entries()) {
      if (!pair || current[1+2*i]?.text !== pair.question || current[2+2*i]?.text !== pair.answer) return null;
    }
    groups.splice(1,2*pairs.length,...pairs.map((_,i)=>[1+2*i]),pairs.map((_,i)=>2+2*i));
  } else if (current.length > archived.length) {
    // Without a question transcript only one contiguous split is lossless.
    const start = archived.findIndex((s,i)=>s.text !== current[i].text);
    if (start < 0) return null;
    const width = current.length - archived.length + 1;
    groups.splice(start,width,Array.from({length:width},(_,i)=>start+i));
  }
  if (groups.length !== archived.length) return null;
  const map = new Map();
  for (const [i,source] of archived.entries()) {
    const indexes=groups[i];
    if (indexes.map(index=>current[index].text).join('\n') !== source.text) return null;
    map.set(source.id,indexes);
  }
  return map;
}

export function archivePlanForCurrentSources(raw, sourceMap, currentSources) {
  if (!(sourceMap instanceof Map) || !validSources(currentSources)) {
    throw new Error('Invalid archive source mapping');
  }
  const plan = parseUnique(raw);
  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.scenarios)) {
    throw new Error('Invalid archived expectation plan');
  }
  const currentIds = currentSources.map(source => source.id);
  for (const scenario of plan.scenarios) {
    if (!scenario || typeof scenario !== 'object') throw new Error('Invalid archived scenario');
    if (scenario.sources === undefined) continue;
    if (!Array.isArray(scenario.sources)) throw new Error('Invalid archived scenario sources');
    const seen = new Set();
    const indexes = [];
    for (const archivedId of scenario.sources) {
      if (typeof archivedId !== 'string' || seen.has(archivedId)) {
        throw new Error(`Invalid or duplicate archived source id: ${String(archivedId)}`);
      }
      seen.add(archivedId);
      const mapped = sourceMap.get(archivedId);
      if (!mapped) throw new Error(`Unknown archived source id: ${archivedId}`);
      if (!Array.isArray(mapped) || !mapped.length || mapped.some(index=>!Number.isSafeInteger(index))) {
        throw new Error('Invalid archive source mapping');
      }
      indexes.push(...mapped);
    }
    indexes.sort((a, b) => a - b);
    if (new Set(indexes).size !== indexes.length || indexes.some(index => !currentIds[index])) {
      throw new Error('Invalid archive source mapping');
    }
    scenario.sources = indexes.map(index => currentIds[index]);
  }
  return JSON.stringify(plan);
}

export function sameSourcePayload(left, right) {
  return isDeepStrictEqual(left, right);
}
