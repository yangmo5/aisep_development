import { validValue } from '../runtime/contract.mjs';

const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const name = v => typeof v === 'string' && v.trim().length > 0;
const names = v => Array.isArray(v) && v.every(name) && new Set(v).size === v.length;
const fields = v => object(v) && Object.entries(v).every(([key, value]) => name(key) &&
  (typeof value === 'string' || Number.isSafeInteger(value) || typeof value === 'boolean' || value === null));
const forms = {
  do: ['by','do','input','target','save','reject','codes'], list: ['by','list','expect'],
  read: ['by','read','fields'], detail: ['by','detail','visible'], sum: ['by','sum','value'],
  count: ['by','count','value'], clock: ['clock'], reopen: ['reopen'],
};
const denied = ['TYPE','ROLE','TARGET','GUARD','INVARIANT','ENSURES'];
const requireValue = (ok, at) => { if (!ok) throw new TypeError(`Invalid topic at ${at}`); };

// JSON.parse keeps the last duplicate key. Compare object sizes with the original structural colons.
export function parseUnique(text) {
  let keys=0;
  const parsed=JSON.parse(text,(_,value)=>{
    if (object(value)) keys+=Object.keys(value).length;
    return value;
  });
  const syntax=text.replace(/"(?:[^"\\]|\\.)*"/gu,'');
  if ((syntax.match(/:/gu)?.length ?? 0)!==keys) throw new TypeError('Duplicate JSON key');
  return parsed;
}

// The external author writes business names. No bindings, executable code or suggested answers enter generation.
function checkStep(step, at, actors, saved) {
  requireValue(object(step), at);
  const keys = Object.keys(forms).filter(k => Object.hasOwn(step,k));
  const [kind] = keys;
  requireValue(keys.length === 1 && Object.keys(step).every(k => forms[kind].includes(k)), at);
  if (kind === 'clock') return requireValue(validValue({type:'time',required:true},step.clock), at);
  if (kind === 'reopen') return requireValue(step.reopen === true, at);
  requireValue(name(step.by) && Object.hasOwn(actors,step.by), at);
  if (kind === 'do') {
    requireValue(name(step.do) && (step.input === undefined || fields(step.input)), at);
    if (step.target !== undefined) requireValue(saved.has(step.target), at);
    if (step.reject !== undefined) requireValue(name(step.reject) && step.save === undefined, at);
    if (step.codes !== undefined) requireValue(step.reject && names(step.codes) && step.codes.length && step.codes.every(c=>denied.includes(c)), at);
    if (step.save !== undefined) {
      requireValue(name(step.save) && !saved.has(step.save), at);
      saved.add(step.save);
    }
  } else if (kind === 'list') {
    requireValue(name(step.list) && names(step.expect) && step.expect.every(key=>saved.has(key)), at);
  } else if (kind === 'read') {
    requireValue(saved.has(step.read) && fields(step.fields) && Object.keys(step.fields).length, at);
  } else if (kind === 'detail') {
    requireValue(saved.has(step.detail) && typeof step.visible === 'boolean', at);
  } else {
    requireValue(Number.isSafeInteger(step.value) && (kind === 'count' ? name(step.count) && step.value >= 0 :
      object(step.sum) && name(step.sum.of) && name(step.sum.field) && Object.keys(step.sum).length === 2), at);
  }
}

// One initial request followed by one change. The old ladder also uses explicit version/preview steps.
export function topicLevels({say, answer, mustAsk, actors, checks, change}) {
  requireValue(object(actors) && Object.keys(actors).length && Object.entries(actors).every(([id,a]) =>
    name(id) && object(a) && name(a.desc) && (a.outside === undefined || typeof a.outside === 'boolean')), 'actors');
  actors=Object.fromEntries(Object.entries(actors).map(([key,{desc,outside}])=>[key,{desc,...(outside && {outside})}]));
  requireValue(object(change), 'change');
  const saved = new Set();
  return [{say,answer,mustAsk,checks},change].map(({say,answer,mustAsk = [],checks},index) => {
    const id = `L${index}`;
    requireValue(name(say) && typeof answer === 'string' && names(mustAsk) && Array.isArray(checks) && checks.length, id);
    checks.forEach((step,i) => checkStep(step,`${id}.checks[${i}]`,actors,saved));
    requireValue(checks.some(s=>s.by), id);
    // Reuse an actual successful entry and its pre-command database for the desktop task.
    const entry = checks.find(s=>s.do && !s.reject && !s.target);
    requireValue(index || entry, `${id}.create`);
    const browser = entry && { ...entry, index:checks.indexOf(entry),
      switchFrom:Object.keys(actors).find(key=>key!==entry.by && !actors[key].outside) };
    return { id, say, answer, mustAsk, actors, checks, browser, change:Boolean(index) };
  });
}
