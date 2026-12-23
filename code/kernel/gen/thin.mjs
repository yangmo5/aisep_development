import { invalid, lowerFormula, printFormula } from './formula.mjs';

const groups = ['entities','commands','queries','invariants','scenarios'];
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o,k) => Object.hasOwn(o,k);
const allowed = ['roles',...groups,'gaps','extern','labels','design'];
function records(value, path) {
  if (!object(value)) invalid(path, '需要用稳定编号为键的对象。');
  return Object.entries(value).map(([id, item]) => {
    if (!/^[A-Za-z][A-Za-z0-9_]*$/u.test(id) || !object(item) || own(item,'id') || own(item,'sources')) {
      invalid(`${path}.${id}`, '编号只能写在键上，来源由系统记录。只替换完整条目，不可用 null 隐式删除。');
    }
    return {id,...item};
  });
}
function formulas(group, rule) {
  const path = `${group}.${rule.id}`;
  const expr = (value, sub) => lowerFormula(value,`${path}.${sub}`,
    group === 'queries' || Boolean(rule.target) || sub.startsWith('ensures['));
  if (group === 'entities') rule.fields = records(rule.fields,`${path}.fields`);
  if (group === 'queries' || group === 'commands') rule.input = records(own(rule,'input') ? rule.input : {},`${path}.input`);
  if (group === 'queries') rule.where = expr(rule.where,'where');
  if (group === 'invariants') rule.check = expr(rule.check,'check');
  if (group === 'commands') {
    rule.guard = expr(rule.guard,'guard');
    if (Array.isArray(rule.ensures)) rule.ensures = rule.ensures.map((value,i)=>expr(value,`ensures[${i}]`));
    if (Array.isArray(rule.effects)) rule.effects = rule.effects.map((effect,i) => {
      if (!object(effect?.set)) return effect;
      const set = Object.fromEntries(Object.entries(effect.set).map(([field,value])=>
        [field,expr(value,`effects[${i}].set.${field}`)]));
      return {...effect,set};
    });
  }
}

// A targeted command always returns the target key. Compile that literal before any
// execution, and leave inserts, queries, failures and explicitly stated results intact.
function bindTargets(steps, commands) {
  if (!Array.isArray(steps)) return steps;
  return steps.map(step => {
    if (!object(step?.expect) || step.expect.status !== 'ok' || own(step.expect,'id')) return step;
    const by = commands.find(op => op.id === step.command)?.target?.by;
    if (!by || !object(step.input) || !own(step.input,by)) return step;
    const id = step.input[by];
    if (!Number.isSafeInteger(id) || id < 1) return step;
    return {...step,expect:{...step.expect,id}};
  });
}

// One-way authoring projection. No stored source cache can diverge from the executable version.
export function editableDraft({contract,extern,labels,design}) {
  const keyed=(items,convert=v=>v)=>Object.fromEntries(items.map(({id,sources,...item})=>[id,convert(item)]));
  const result={roles:contract.roles,...(labels && {labels}),...(design && {design}),...(extern && {extern}),gaps:contract.gaps.map(g=>g.text)};
  for (const group of groups) result[group]=keyed(contract[group],rule=>{
    if (rule.fields && group==='entities') rule.fields=keyed(rule.fields);
    if (rule.input) rule.input=keyed(rule.input);
    for (const key of ['where','check','guard']) if (own(rule,key)) rule[key]=printFormula(rule[key]);
    if (rule.ensures) rule.ensures=rule.ensures.map(printFormula);
    if (rule.effects) rule.effects=rule.effects.map(effect=>effect.set ? {...effect,set:Object.fromEntries(
      Object.entries(effect.set).map(([key,value])=>[key,printFormula(value)]))} : effect);
    return rule;
  });
  return structuredClone(result);
}

// Work on a detached candidate. A missing key has no authority to remove a rule, field or prior gap.
export function compileDraft(raw, {previous, text, answer}, amendment) {
  if (!object(raw)) invalid('$','只返回一个以稳定编号组织的对象。');
  for (const key of Object.keys(raw)) if (!allowed.includes(key)) invalid(key,`顶层只接受 ${allowed.join(', ')}。`);
  const priorSpec = amendment ?? previous;
  const base = structuredClone(priorSpec?.contract);
  const sources = base?.sources ?? [];
  const ids = new Set(sources.map(s=>s.id.toLowerCase()));
  function cite(value) {
    let n = sources.length + 1;
    while (ids.has(`s${n}`)) n++;
    const id = `s${n}`;
    sources.push({id,text:value}); ids.add(id);
    return id;
  }
  const values = [text,answer].filter(Boolean);
  const current = amendment ? sources.slice(-values.length).map(s=>s.id) : values.map(cite);
  const contract = {version:'rdl-k/1',roles:own(raw,'roles') ? raw.roles : base?.roles,sources};
  for (const group of groups) {
    const original = new Map(base?.[group].map(item=>[item.id,item]));
    const next = new Map(original);
    for (const rule of records(own(raw,group) ? raw[group] : {},group)) {
      const prior = original.get(rule.id);
      if (group !== 'entities') rule.sources = [...new Set([...(prior?.sources ?? []), ...current])];
      formulas(group,rule);
      if (group === 'scenarios' && own(rule,'steps')) rule.steps = bindTargets(rule.steps,contract.commands);
      if (prior && group === 'entities') {
        const fields = new Map(prior.fields.map(f=>[f.id,f]));
        for (const field of rule.fields) fields.set(field.id,field);
        rule.fields = [...fields.values()];
      }
      next.set(rule.id,rule);
    }
    contract[group] = [...next.values()];
  }
  if (own(raw,'gaps') && !Array.isArray(raw.gaps)) invalid('gaps','未实现项必须是原话片段数组。');
  contract.gaps = [...(base?.gaps ?? [])];
  for (const phrase of raw.gaps ?? []) {
    const source = sources.find(s=> typeof phrase === 'string' && phrase.trim() && s.text.includes(phrase));
    if (!source) invalid('gaps','未实现项必须逐字引用原话。');
    if (!contract.gaps.some(g=>g.text===phrase)) contract.gaps.push({text:phrase,sources:[source.id]});
  }
  if (own(raw,'extern') && !object(raw.extern)) invalid('extern','需要函数名到模块源码的映射。');
  const referenced = new Set([...contract.commands,...contract.queries].map(op=>op.impl?.extern));
  const inherited = Object.entries(priorSpec?.extern ?? {}).filter(([id])=>referenced.has(id));
  // Only inherit still-referenced source. Explicit extras remain subject to materialize's exact check.
  const extern = {...Object.fromEntries(inherited),...raw.extern};
  return {contract,extern};
}
