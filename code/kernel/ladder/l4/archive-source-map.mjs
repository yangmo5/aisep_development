import { isDeepStrictEqual } from 'node:util';

function validSources(sources) {
  if (!Array.isArray(sources) || sources.length === 0) return false;
  const ids = new Set();
  const texts = new Set();
  for (const source of sources) {
    if (!source || typeof source !== 'object' ||
        typeof source.id !== 'string' || source.id.length === 0 ||
        typeof source.text !== 'string' || Object.hasOwn(source, 'options') ||
        ids.has(source.id) || texts.has(source.text)) return false;
    ids.add(source.id);
    texts.add(source.text);
  }
  return true;
}

/**
 * Maps an archived source id to one or more current source indexes only when
 * the old and current source lists are provably lossless. The only supported
 * historical shape is exact one-to-one sources, optionally plus one archived
 * source whose text is the newline-preserving concatenation of all remaining
 * current sources.
 */
export function archiveSourceMap(currentSources, archivedSources) {
  if (!validSources(currentSources) || !validSources(archivedSources)) return null;
  const current = currentSources.map((source, index) => ({ index, text: source.text }));
  const used = new Set();
  const map = new Map();

  for (const archived of archivedSources) {
    const matches = current.filter(item => !used.has(item.index) && item.text === archived.text);
    if (matches.length > 1) return null;
    if (matches.length === 1) {
      used.add(matches[0].index);
      map.set(archived.id, [matches[0].index]);
    }
  }

  const remainingArchived = archivedSources.filter(source => !map.has(source.id));
  const remainingCurrent = current.filter(item => !used.has(item.index));
  if (remainingArchived.length === 0) {
    return remainingCurrent.length === 0 ? map : null;
  }
  if (remainingArchived.length !== 1 || remainingCurrent.length === 0 ||
      remainingCurrent.map(item => item.text).join('\n') !== remainingArchived[0].text) return null;

  map.set(remainingArchived[0].id, remainingCurrent.map(item => item.index));
  return map.size === archivedSources.length &&
    used.size + remainingCurrent.length === currentSources.length ? map : null;
}

export function archivePlanForCurrentSources(raw, sourceMap, currentSources) {
  if (!(sourceMap instanceof Map) || !validSources(currentSources)) {
    throw new Error('Invalid archive source mapping');
  }
  const plan = JSON.parse(raw);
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
