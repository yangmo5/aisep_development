import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openKernel } from '../runtime/runtime.mjs';
import { parseUnique } from './format.mjs';

const prompt = `先独立核对提问证据，再绑定接口。仅看 topics 和 decisions，按每项要求逐个动作核对谁能做、做什么，允许同一题覆盖多个动作或多道题共同覆盖。按实际含义判断，不要求动词逐字相同。询问谁能查看不等于询问谁能办理，不能从接口、检查步骤或已有分工反推系统问过什么。
再根据 actors、checks 和 browser 的业务名词、各角色 caps 和字段定义做接口绑定，输出 JSON
{"roles":{"身份代号":"角色id"},"entities":{"对象名":"实体id"},"actions":{"动作名":{"id":"命令id","inputs":{"业务输入名":"输入id"}}},"queries":[{"id":"查询id","fields":{"业务字段名":"投影字段id"}}],"enums":{"实体id":{"字段id":{"业务枚举名":"契约枚举值"}}},"topics":{"需确认的原话":["问题或选项的完整原文"]},"button":"可见按钮名","ambiguous":[]}。
以本关必绑清单为准，保留业务名词原文，不能缩写、换同义词或改用接口名。这里的限制适用于接口、对象、动作、输入和字段映射。topics 只核对澄清是否覆盖该选择，问题可以使用自然的同义表达；topics 的值必须逐字引用实际问题或选项，不能改写引用。entities 的键必须恰好等于 requiredEntities。requiredActions 按动作名列出本关实际输入名数组。actions 只含这些动作，各自 inputs 只含所列输入名，空映射也要给出。本关未用的旧动作、未传的输入都不放进 actions 或 ambiguous。queries 的 fields 按对象覆盖 requiredFields。records 是已保存记录的引用，不是新的对象名。无法唯一绑定的必绑项必须列入 ambiguous。
不得编造规则、检查或结论。命令 target 由系统提供，不写入 inputs。每个对象、动作、输入、字段及枚举值必须唯一对应，无法确定的放进 ambiguous，禁止猜测。仅当枚举文案与契约值不同才写 enums，其他值不能转换。queries 给出各对象对应的全部读取接口，每条必须投影 _id（系统自动读取），按实体合并同编号结果。不同角色和范围的互补查询可以同时列出。outside 身份可绑定无权限角色或 null，此时空列表、详情不可见和 ROLE 拒绝不算歧义。其他身份必须是合法角色。topics 是字典，键严格等于输入 topics 列表的每一项原文，不按 decisions 顺序或数量填写。逐项核对是否问到这一选择的全部含义，每个值用数组分别引用能证明问到的完整问题或选项原文。若同一项跨多道题，逐条复制，不得用分号或换行拼接。缺失或只问了一部分填 null。用户后续回答、接口定义和建议理由不能用作提问证据。若 browser 有动作，button 只能选 controls 中唯一对应的可见名称。`;

const valid = ok => { if (!ok) throw Object.assign(new Error('BINDING_INVALID'), { code:'BINDING_INVALID' }); };
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const unique = values => new Set(values).size === values.length;
function mapping(value) {
  valid(object(value) && Object.values(value).every(v=>typeof v==='string' && v.trim()) && unique(Object.values(value)));
  return value;
}

function requiredNames({checks, browser, compare = []}) {
  const entities = new Set(), actions = new Map(), fields = new Set();
  for (const step of [...checks, browser]) {
    if (!step) continue;
    const entity = step.list ?? step.count ?? step.sum?.of;
    if (entity) entities.add(entity);
    if (step.do) {
      if (!actions.has(step.do)) actions.set(step.do, new Set());
      for (const key of Object.keys(step.input ?? {})) actions.get(step.do).add(key);
    }
    if (step.read) for (const key of Object.keys(step.fields)) fields.add(key);
    if (step.sum) fields.add(step.sum.field);
  }
  for (const key of compare) fields.add(key);
  return {
    requiredEntities:[...entities],
    requiredActions:Object.fromEntries([...actions].map(([name, inputs]) => [name,[...inputs]])),
    requiredFields:[...fields],
  };
}

function exactKeys(value, names) {
  valid(object(value) && Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value,name)));
}

// Matches the kernel's returned command id: the target, or the final insert. No rule bodies go to the binder.
function resultEntity(op) {
  if (op.target) return op.target.entity;
  if (!op.impl) return op.effects.at(-1).entity;
  const entities = new Set(op.modifies.map(key=>key.split('.')[0]));
  if (entities.size===1) return [...entities][0];
}

// K4–K9 recordings have a single named text column and no object map. Only this bijection is lossless.
function adaptSingle(raw, level, contract) {
  const queries = raw.queries ?? [raw.query];
  const nouns = new Set(level.checks.map(s=>s.list).filter(n=>typeof n==='string'));
  valid(nouns.size===1 && level.compare?.length===1 && Array.isArray(queries) && queries.length);
  const [noun] = nouns, [term] = level.compare;
  const source = contract.queries.find(q=>q.id===queries[0]?.id)?.entity;
  const column = queries[0]?.field;
  valid(contract.entities.find(e=>e.id===source)?.fields.some(f=>f.id===column && f.type==='text'));
  for (const q of queries) valid(q?.field===column && contract.queries.find(x=>x.id===q.id)?.entity===source);
  const actions = Object.fromEntries(Object.entries(raw.actions).map(([name,a])=>{
    const op = contract.commands.find(c=>c.id===a?.id);
    valid(op && op.input.length===1 && op.input[0].id===a.input && resultEntity(op)===source);
    valid(op.target ? op.target.by===a.input : op.input[0].type==='text');
    return [name,{id:a.id,inputs:op.target ? {} : {[term]:a.input}}];
  }));
  return {entities:{[noun]:source}, actions, queries:queries.map(({id})=>({id,fields:{[term]:column}}))};
}

function bindInterfaces(raw, level, contract, saved, actors, names) {
  const {entities:offered, actions, queries} = raw.entities === undefined && level.compare ? adaptSingle(raw, level, contract) : raw;
  // Older change replies repeat mappings for records carried from the previous level.
  // Validate the full reply for conflicts, then expose only the exact current vocabulary.
  const carried = new Set(level.change ? [...saved.values()].map(row=>row.entity) : []);
  const definitions = new Map(contract.entities.map(e=>[e.id,e.fields]));
  const entities = Object.fromEntries(Object.entries(mapping(offered)).filter(([name,entity]) => {
    const required = names.requiredEntities.includes(name);
    valid(definitions.has(entity) && (required || carried.has(entity)));
    return required;
  }));
  exactKeys(entities, names.requiredEntities);
  valid(Array.isArray(queries) && queries.length && unique(queries.map(q=>q?.id)));
  const projection = new Map();
  const reads = queries.map(q=>{
    const op = contract.queries.find(c=>c.id===q?.id);
    valid(op?.fields.includes('_id'));
    const fields = mapping(q.fields);
    const terms = projection.get(op.entity) ?? new Map();
    for (const [term,field] of Object.entries(fields)) {
      valid(op.fields.includes(field) && (!terms.has(term) || terms.get(term)===field));
      terms.set(term,field);
    }
    valid(unique([...terms.values()]));
    projection.set(op.entity,terms);
    return {id:op.id, entity:op.entity, fields, roles:op.roles};
  });
  for (const entity of Object.values(entities)) valid(projection.has(entity));
  const enums = raw.enums ?? {};
  valid(object(enums));
  for (const [entity, fields] of Object.entries(enums)) {
    valid(object(fields));
    for (const [field, translations] of Object.entries(fields)) {
      const def = definitions.get(entity)?.find(f=>f.id===field);
      valid(def?.type==='enum');
      for (const [word,value] of Object.entries(mapping(translations))) {
        valid(def.values.includes(value) && (!def.values.includes(word) || word===value));
      }
    }
  }
  valid(object(actions) && unique(Object.values(actions).map(a=>a?.id)));
  const bound = Object.create(null);
  for (const [term, action] of Object.entries(actions)) {
    const op = contract.commands.find(c=>c.id===action?.id);
    valid(op && action.target === undefined);
    const inputs = mapping(action.inputs);
    const entity = resultEntity(op);
    valid(entity && Object.values(inputs).every(id=>id!==op.target?.by && op.input.some(f=>f.id===id)));
    if (!Object.hasOwn(names.requiredActions,term)) {
      valid(carried.has(entity));
      continue;
    }
    exactKeys(inputs, names.requiredActions[term]);
    bound[term] = {id:op.id,inputs,entity,target:op.target?.by,roles:op.roles};
  }
  exactKeys(bound, Object.keys(names.requiredActions));
  const aliases = new Map([...saved].map(([key,row])=>[key,row.entity]));
  const canRead = (entity, roles) => reads.some(q=>q.entity===entity && q.roles.some(role=>roles.includes(role)));
  const isOutside = id => level.actors[id]?.outside || level.checks.some(s=>s.by===id && s.outside);
  // Frozen single-object suites promise a readable query for every participating identity.
  if (level.compare) for (const [id,actor] of Object.entries(actors)) {
    valid(isOutside(id) || reads.some(q=>canRead(q.entity,actor.roles)));
  }
  for (const step of [...level.checks,level.browser]) {
    if (!step?.by) continue;
    const {roles} = actors[step.by];
    if (step.do) {
      const action = bound[step.do];
      valid(action && Boolean(step.target)===Boolean(action.target));
      if (step.target) valid(aliases.get(step.target)===action.entity);
      if (!step.reject) valid(action.roles.some(r=>roles.includes(r)));
      for (const key of Object.keys(step.input ?? {})) valid(Object.hasOwn(action.inputs,key));
      if (step.save) aliases.set(step.save,action.entity);
      continue;
    }
    const noun = step.count ?? step.sum?.of ?? step.list;
    const entity = noun ? entities[noun] : aliases.get(step.detail ?? step.read);
    valid(projection.has(entity) && (isOutside(step.by) || canRead(entity,roles)));
    const terms = projection.get(entity);
    for (const key of [...Object.keys(step.fields ?? {}), ...(level.compare ?? [])]) valid(terms.has(key));
    if (step.sum) valid(definitions.get(entity).some(f=>f.id===terms.get(step.sum.field) && f.type==='integer'));
  }
  return {actors,entities,actions:bound,queries:reads,enums,compare:level.compare ?? [],
    outside:Object.keys(actors).filter(isOutside),button:raw.button};
}

export async function bind({ ask, level, contract, externDir, dir, decisions=[], controls=[], saved=new Map() }) {
  const {actors, checks, browser, mustAsk:topics=[], compare} = level;
  const caps = Object.create(null);
  {
    using kernel = openKernel(contract, { externDir });
    for (const role of contract.roles) {
      const view = kernel.caps({id:`role-${role}`,roles:[role]});
      for (const q of view.queries) {
        const {entity,fields} = contract.queries.find(item=>item.id===q.id);
        Object.assign(q,{entity,fields});
      }
      for (const cmd of view.commands) {
        const op = contract.commands.find(c=>c.id===cmd.id);
        Object.assign(cmd,{target:op.target,resultEntity:resultEntity(op)});
      }
      caps[role]=view;
    }
  }
  const names = requiredNames(level);
  const asked = decisions.map(({text,options})=>({text,options}));
  const text = await ask('binding',prompt,{topics,decisions:asked,actors,checks,browser,compare,...names,caps,controls,entities:contract.entities,
    records:Object.fromEntries([...saved].map(([key,row])=>[key,row.entity]))});
  let raw;
  try { raw=parseUnique(text); } catch { raw={invalid:text}; }
  const queries = raw?.queries ?? [raw?.query];
  if (Array.isArray(raw?.ambiguous) && Array.isArray(queries)) {
    const expected = new Set();
    for (const step of checks) {
      if (!(step.outside || actors[step.by]?.outside) || (!step.list && !step.detail)) continue;
      const role=raw.roles?.[step.by];
      if (role!==null && (!contract.roles.includes(role) || caps[role].queries.some(q=>queries.some(r=>r?.id===q.id)))) continue;
      const key = `${step.by}:${step.list ? 'list' : 'detail'}`;
      for (const suffix of ['',':ROLE',':读不到']) expected.add(key+suffix);
    }
    raw.ambiguous=raw.ambiguous.filter(key=>!expected.has(key));
  }
  if (dir) writeFileSync(join(dir,'bindings.json'),JSON.stringify(raw,null,2)+'\n');
  valid(object(raw?.roles) && object(raw.actions) && !(raw.query && raw.queries));
  if (topics.length) {
    // Existing recordings cite one quote per topic in the original order.
    const evidence=raw.topics;
    const quotes=asked.flatMap(q=>[q.text,...q.options]);
    const cited=text=>typeof text==='string' && text.trim() && quotes.includes(text);
    // A single decision may span separate questions. Each list entry must be
    // a different, complete original quote. Never split or normalize invented text.
    const anchored=value=>Array.isArray(value)
      ? value.length>0 && unique(value) && value.every(cited)
      : cited(value);
    const covered=Array.isArray(evidence)
      ? evidence.length===topics.length && evidence.every(cited)
      : object(evidence) && Object.keys(evidence).length===topics.length &&
        topics.every(topic=>Object.hasOwn(evidence,topic) && anchored(evidence[topic]));
    if (!covered) throw Object.assign(new Error('BINDING_INVALID'),{code:'BINDING_INVALID',layer:'question'});
  }
  valid(raw.ambiguous===undefined || (Array.isArray(raw.ambiguous) && !raw.ambiguous.length));
  if (browser) valid(typeof raw.button==='string' && raw.button.trim() && controls.filter(n=>n===raw.button).length===1);
  const identities = Object.fromEntries(Object.keys(actors).map(id=>{
    const role=raw.roles[id];
    const outside=actors[id]?.outside || checks.some(s=>s.by===id && s.outside);
    valid(contract.roles.includes(role) || (outside && role===null));
    return [id,{id,roles:role===null ? [] : [role]}];
  }));
  return bindInterfaces(raw,level,contract,saved,identities,names);
}
