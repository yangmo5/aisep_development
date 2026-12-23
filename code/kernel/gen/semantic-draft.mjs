// Optional authoring experiment. The first pass describes the business in the user's
// words. Only the second pass binds names and formulas. Neither pass writes a project.
import { isDeepStrictEqual } from 'node:util';
import { parseUnique } from '../parse-unique.mjs';
import { validateContract } from '../runtime/contract.mjs';
import { replay } from '../runtime/replay.mjs';
import { lowerFormula } from './formula.mjs';
import { missingCreationPaths } from './pipeline.mjs';
import { compileDraft } from './thin.mjs';

const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const text = x => typeof x === 'string' && !!x.trim();
const hints = {
  fields:'核对字段名、类型、取值范围与必填值。',
  references:'按草案逐项绑定已声明的对象、输入、操作和字段。不要合并或省略规则。',
  expressions:'每条条件单独给出可编译的布尔表达式。保留所有限制，无法表达时指出缺口。',
  permissions:'actor.roles 必须为非空的已声明角色编号数组。只用草案中的身份，不能扩大权限来通过回放。',
  unmapped:'保留原条件。说明所缺的输入、可信来源或外部能力，确认后再设计映射。',
  'empty-first-step':'提供授权身份从空库开始的真实创建路径与成功场景。场景预置数据不会进入工作库。',
  'replay-failed':'按原话核对首处分歧，修正规则，保留原测试步骤、身份及预期。',
};
function issue(phase,category,path,reason,extra={}) {
  return {phase,category,path,reason,suggestion:hints[category],...extra};
}
function reject(category,path,reason,extra) {
  throw Object.assign(new TypeError(reason),{diagnostic:issue('compile',category,path,reason,extra)});
}
function keys(value, allowed, path, category='fields') {
  if (!object(value)) reject(category,path,'此处需要对象。');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) {
    const kind = ['roles','who'].includes(key) ? 'permissions' : key==='sources' ? 'references' : category;
    reject(kind,`${path}.${key}`,'不接受额外字段，系统负责来源、权限绑定和写入范围。');
  }
}
function sourceIssue(request,answer,previous) {
  if (previous != null) return issue('compile','references','previous','此实验只编译新需求。已有工作版需走现有改口路径。');
  if (!text(request) || (answer!==undefined && !text(answer))) return issue('compile','references','sources','缺少用户原话或回答为空。');
}
function indexDraft(draft) {
  if (!Array.isArray(draft) || !draft.length) reject('references','draft','至少需要一条业务规则。');
  return Object.fromEntries(draft.map((rule,i)=>{
    const path=`draft[${i}]`;
    keys(rule,['who','action','object','when','result'],path);
    if (!Array.isArray(rule.who) || !rule.who.length || !rule.who.every(text) || new Set(rule.who).size!==rule.who.length) {
      reject('permissions',`${path}.who`,'明确列出执行这项操作的各个身份。');
    }
    for (const key of ['action','object','result']) if (!text(rule[key])) reject('fields',`${path}.${key}`,'需要业务描述。');
    if (!Array.isArray(rule.when) || !rule.when.every(text)) reject('expressions',`${path}.when`,'逐条描述条件。确实没有限制时显式给空数组。');
    return [`r${i+1}`,rule];
  }));
}
function bindNames(names,values,path,category,idOf) {
  keys(values,names,path,category);
  const ids = new Set();
  for (const name of names) {
    const id = Object.hasOwn(values,name) && idOf(values[name]);
    if (!/^[A-Za-z][A-Za-z0-9_]*$/u.test(typeof id==='string' ? id : '') || ids.has(id.toLowerCase())) {
      reject(category,`${path}.${name}`,'每个名称必须绑定独立的有效编号。');
    }
    ids.add(id.toLowerCase());
  }
}

function predicate(rule,binding,path) {
  if (!Array.isArray(binding.when) || binding.when.length!==rule.when.length) {
    reject('expressions',`${path}.when`,'条件数与草案不符。',{conditions:rule.when});
  }
  if (!rule.when.length) return true;
  // Parse each term on its own before composing. A malformed term must not change
  // the grouping of neighbouring clauses, even when it ends in a line comment.
  return binding.when.map((term,i)=>{
    const at=`${path}.when[${i}]`;
    const ast=lowerFormula(term,at,binding.kind!=='create');
    if (!Array.isArray(ast)) reject('expressions',at,'业务条件不可替换为常量。',{condition:rule.when[i]});
    return `(${term}\n)`;
  }).join(' && ');
}

function lower(rules, mapping, source, trace) {
  keys(mapping,['roles','objects','rules','scenarios'],'mapping');
  const {roles,objects,scenarios={}} = mapping;
  const cards=Object.values(rules);
  const names = [...new Set(cards.flatMap(r=>r.who))];
  const nouns = [...new Set(cards.map(r=>r.object))];
  bindNames(names,roles,'roles','permissions',x=>x);
  bindNames(nouns,objects,'objects','references',x=>x?.id);
  bindNames(Object.keys(rules),mapping.rules,'rules','references',x=>x?.id);
  const entities = Object.create(null), commands = Object.create(null), queries = Object.create(null);
  const known = new Set(nouns.map(name=>objects[name].id));
  function checkReferences(fields, path) {
    for (const [key,field] of Object.entries(fields)) {
      const ref = typeof field?.type==='string' && /^ref\(([A-Za-z][A-Za-z0-9_]*)\)$/u.exec(field.type);
      if (ref && !known.has(ref[1])) reject('references',`${path}.${key}.type`,`关联对象 ${ref[1]} 尚未声明。`);
    }
  }
  for (const name of nouns) {
    const entry=objects[name];
    keys(entry,['id','fields'],`objects.${name}`);
    if (!object(entry.fields)) reject('fields',`objects.${name}.fields`,'请声明对象的业务字段。');
    checkReferences(entry.fields,`objects.${name}.fields`);
    entities[entry.id]={fields:entry.fields};
  }
  for (const [key,rule] of Object.entries(rules)) {
    const path=`rules.${key}`, binding=mapping.rules[key];
    const {id,kind,by,input={},set,ensures=[]}=binding;
    const slots={create:['set','ensures'], update:['by','set','ensures'], delete:['by','ensures'], read:['fields','order','limit','scope']};
    if (!text(kind) || !Object.hasOwn(slots,kind)) reject('unmapped',`${path}.kind`,'当前仅映射新增、修改、删除及读取。');
    keys(binding,['id','kind','input','when',...slots[kind]],path);
    if (!object(input)) reject('fields',`${path}.input`,'输入必须按字段编号声明。');
    checkReferences(input,`${path}.input`);
    const entity=objects[rule.object].id;
    const base={roles:rule.who.map(name=>roles[name]),input};
    const condition=predicate(rule,binding,path);
    const link={rule:key,group:kind==='read'?'queries':'commands',id};
    trace.push(link);
    if (kind==='read') {
      const {fields,order,limit,scope}=binding;
      if (scope!==undefined && scope!=='own') reject('permissions',`${path}.scope`,'只接受显式的本人创建范围 own。');
      // A collection predicate is not a row predicate. An explicitly requested
      // creator scope intersects the existing filter, never replaces it.
      if (scope) link.scope=scope;
      const where=scope ? `row._createdBy === actor.id && (${condition})` : condition;
      queries[id]={...base,entity,where,fields,...(order!==undefined && {order}),...(limit!==undefined && {limit})};
      continue;
    }
    if (kind!=='delete' && !object(set)) reject('fields',`${path}.set`,'新增或修改必须明确写入内容。');
    if (kind!=='create') {
      if (!text(by) || Object.hasOwn(input,by)) reject('references',`${path}.by`,'单条操作需独立目标编号，勿在输入中重复声明。');
      base.target={entity,by};
      base.input={...input,[by]:{type:`ref(${entity})`,required:true}};
    }
    const columns=Object.keys(kind==='update' ? set : entities[entity].fields);
    // Only an unambiguous, declared enum member in a write slot can be a bare
    // identifier. Never reinterpret a formula, reserved token or predicate.
    for (const [name,value] of Object.entries(set ?? {})) {
      const field=entities[entity].fields[name];
      if (field?.type!=='enum' || !Array.isArray(field.values) || !field.values.includes(value) ||
          typeof value!=='string' || !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(value) ||
          ['true','false','null','now','row','actor','input','rows','Math'].includes(value)) continue;
      set[name]=JSON.stringify(value);
      (link.enumLiterals ??= []).push(name);
    }
    const effect={op:kind==='create'?'insert':kind,entity,...(kind!=='delete' && {set})};
    commands[id]={...base,guard:condition,effects:[effect],modifies:columns.map(f=>`${entity}.${f}`),ensures};
  }
  return compileDraft({roles:names.map(name=>roles[name]),entities,commands,queries,scenarios},source).contract;
}

const fromEmpty = scenario => !Object.values(scenario.initial ?? {}).some(rows=>rows.length);
const successfulWrite = step => step.command && step.expect.status==='ok';

function diagnose(error,phase,trace) {
  const d=error.diagnostic;
  if (d?.category) return d;
  if (!['AUTHORING','CONTRACT','EXPRESSION'].includes(error.code)) throw error;
  const {path,reason}=d;
  const link=trace.find(t=>path.startsWith(`${t.id}.`) || path.startsWith(`${t.group}.${t.id}.`));
  let category='fields';
  if (/\.(roles|actor)\b/u.test(path) || reason.startsWith('actor.hasRole ')) category='permissions';
  else if (/\.(target|sources|steps)\b/u.test(path) || /^(input|row) 作用域内没有字段|需要已声明的实体/u.test(reason)) category='references';
  else if (error.code==='EXPRESSION' || /\.(when|set|guard|where|ensures)\b/u.test(path)) category='expressions';
  return issue(phase,category,path,reason,{...d,code:error.code,...(link && {rule:link.rule})});
}

// Standalone entry point. Accept only a fresh request. Prior projects cannot be
// guessed from this small representation or silently patched by the experiment.
export function compileSemanticDraft(draft,mapping,{text:request,answer,now,previous,observeReplay}={}) {
  const diagnostic=sourceIssue(request,answer,previous);
  if (diagnostic) return {ok:false,diagnostic};
  const trace=[];
  let phase='compile', contract;
  try {
    const rules=indexDraft(draft);
    for (const key of Object.keys(rules)) {
      const gap=mapping?.rules?.[key]?.gap;
      if (text(gap)) reject('unmapped',`rules.${key}`,gap,{rule:key,code:'UNMAPPED_RULE'});
    }
    contract=lower(rules,structuredClone(mapping),{text:request,answer},trace);
    phase='validate';
    validateContract(contract);
    for (const command of contract.commands) {
      if (command.ensures.includes(true)) {
        const {rule}=trace.find(t=>t.id===command.id);
        return {ok:false,diagnostic:issue('validate','expressions',`rules.${rule}.ensures`,'写后条件不能用恒真值替代。',{rule})};
      }
    }
  } catch (error) {
    return {ok:false,diagnostic:diagnose(error,phase,trace)};
  }
  const targets=missingCreationPaths(contract);
  if (targets.length) return {ok:false,diagnostic:issue('validate','empty-first-step','commands','目标对象没有从空库开始的创建路径。',{code:'NO_CREATION_PATH',targets})};
  if (!contract.scenarios.length) return {ok:false,diagnostic:issue('validate','replay-failed','scenarios','没有可回放的验收场景。',{code:'EMPTY_SCENARIOS'})};
  let report;
  try { report=replay(contract,contract.scenarios,{now}); }
  catch (error) {
    const actual=error.result;
    if (!actual && !error.code?.startsWith('ERR_SQLITE')) throw error;
    return {ok:false,diagnostic:issue('replay','replay-failed','scenarios','预置状态未能在隔离库中初始化。',{code:actual?.code ?? error.code,actual})};
  }
  // An offline observer can investigate a divergent replay on a detached copy.
  // No candidate is returned to the caller as successful until every gate passes.
  observeReplay?.(structuredClone({contract,report}));
  if (!report.passed) {
    const index=report.scenarios.findIndex(s=>!s.passed), scenario=report.scenarios[index];
    const step=scenario.steps.findIndex(s=>!s.passed);
    const test=contract.scenarios[index];
    const {command,query}=test.steps[step];
    const {rule}=trace.find(t=>t.id===(command ?? query));
    const outcome=scenario.steps[step];
    const first=fromEmpty(test) && step===test.steps.findIndex(successfulWrite) && outcome.actual.status!=='ok';
    const category=first ? 'empty-first-step' : 'replay-failed';
    const reason=first ? '该场景在空库中首次预期成功的写入未能执行。' : '预期与内核执行结果不一致。';
    const help=query ? {suggestion:'核对逐行读取条件、角色、字段和值。集合中存在本人记录不等于当前行归本人。仅限本人创建的记录时声明 scope 为 own。保留原有条件与预期。'} : {};
    return {ok:false,report,diagnostic:issue('replay',category,`scenarios.${scenario.id}.steps[${step}]`,
      reason,{code:first ? 'FIRST_WRITE_FAILED' : 'REPLAY_FAILED',rule,...outcome,...help})};
  }
  const witnessed=contract.scenarios.some(s=>fromEmpty(s) && s.steps.some(successfulWrite));
  if (contract.commands.length && !witnessed) return {ok:false,report,diagnostic:issue('replay','empty-first-step','scenarios',
    '尚无成功从空库写入的证据。',{code:'NO_EMPTY_WRITE_WITNESS'})};
  return {ok:true,contract,extern:{},trace,report};
}

const draftPrompt = `先用用户的语言写业务草案。只输出 JSON 对象 {"rules":[{"who":["业务身份"],"action":"业务动作","object":"业务对象","when":["必须满足的条件"],"result":"操作结果或可见内容"}]}。
每项是一句可核对的业务承诺，名称可自由表达。同一身份与对象用同一个名称。按不同权限和读写范围拆分。when 中各项同时成立，含“或”的条件保留在同一项。没有条件写 []。保留例外、边界和外部承诺。不要写程序、机器编号或内部推理。
从空库开始逐项推演。用户可直接操作的单一当前对象，若同一个动作既能在首次操作时生成对象、也能对已有对象操作，按这两种情况分别写出自然语言规则，首次就要得到该动作的完整结果，不加用户没要求的准备步骤。各直接入口都要能独立开始。多人可各自拥有一份时，按本人判断是否已有对象。普通集合的逐项新增无需拆分。
给出对应的读取规则，明确谁能看哪些对象和结果。只看本人记录时，在读取规则的 when 写清记录归属，不能只写在结果里。自用时操作人是本人，业务对象或选项不是操作身份。只把执行前必须成立的条件写进 when，操作后如何计算、何时发生状态变化写在 result，避免把结果条件当作执行门槛。`;
const mappingPrompt = `把有编号的业务草案逐条绑定到本地数据。只输出 JSON 对象，键为 roles、objects、rules、scenarios。以 text 和实际 answer 为准，不得遗漏条件、扩大角色、改写预期或用测试数据替代真实首步。
roles 将每个原身份名称一一映射到 ASCII 字母开头的独立编号。objects 将每个原对象名映射到 {id,fields}，fields 与 input 都是字段编号到 {type,required?,default?,min?,max?,values?,maxLength?} 的字典。类型为 text、integer、boolean、enum、actor、time 或 ref(对象编号)。不要声明系统列 _id、_rev、_createdAt、_createdBy。
rules 按原编号 r1 等逐条返回 {id,kind,when,input?}，id 是唯一的操作编号。身份、对象、来源、写入范围由系统绑定。kind 为 create 或 update 时另给 set 字段赋值字典，update 或 delete 时另给 by 表示目标编号参数名，勿在 input 重复声明。目标须通过该身份的读取。写操作可给 ensures 写后断言数组。read 另给 fields 读取列名数组（包括 _id），可给 order:[{field,direction}]、limit。无法完整表达的规则只写 {gap:"具体缺少什么"}，禁止跳过。
每条规则只做一种操作。对象不存在时只能 create，不能用 update 或让用户先手动创建。对按本人唯一的对象，首次动作以 !rows.对象编号.some(r => r._createdBy === actor.id) 防止重复创建。后续操作只改变选中记录，并按原话核对归属及状态。所有 set 表达式同时读取写入前的 row，计算写后状态时要使用本次变化后的值。要求只看本人创建的记录时，read 另加 scope:"own"，内核会在原有 when 条件之外逐行核对创建人。读取条件中的记录归属写 row._createdBy === actor.id。rows.对象编号.some(...) 只能判断集合中是否存在记录，不能代替逐行过滤。自测时让两人都有记录，检查彼此读不到且改不了对方的数据。不要依赖预置数据。
when 必须按原顺序一项对应一个布尔表达式，不得用常量替代。when、set 值、ensures 项可用受限 JS 表达式字符串（字符串常量必须再加单引号，如 "'x'"），也可赋整数、布尔、null。可用 input.字段、actor.id、actor.hasRole('编号')、now、row.字段（读取、目标或写后）、严格比较 === !==、大小比较、算术、&& || !、三元和 rows.对象编号.some(r=>条件)。
scenarios 是场景编号到 {steps:[...]} 的字典。从空库成功写入并读取完整投影，按业务覆盖拒绝。用紧凑的代表性操作序列，包含独立的成功读取和权限边界，不必穷举或大段重复相同步骤，不要猜测系统时间。操作对象先经该身份读取条件检查，不可见时应为 TARGET。单条目标成功时返回所选编号。步骤如 {actor:{id:'a',roles:['身份编号']},command:'操作编号',input:{},expect:{status:'ok',id:1}} 或 {actor,query:'操作编号',expect:{status:'ok',rows:[...]}}。所有步骤 actor.roles 都是非空数组，只能使用 roles 中已声明的编号。只有一个合法角色时不可虚构无角色或额外角色来测试 ROLE，可用两个不同 id 的同角色身份检查隔离，或覆盖实际业务拒绝。只在存在不同授权角色时测试 ROLE。拒绝要有 status、code、ruleId，依次检查 invalid/TYPE、denied/ROLE、denied/TARGET、denied/GUARD。如收到 failure 请按路径修正规则并返回完整映射，原场景完整保留，不能删除写后条件。`;

function revisionIssue(previous,next) {
  const tests=previous?.scenarios;
  if (object(tests) && Object.keys(tests).length && !isDeepStrictEqual(tests,next?.scenarios)) {
    return issue('compile','replay-failed','scenarios','修正不得改动首次提交的验收场景。',{code:'SCENARIOS_CHANGED'});
  }
  for (const [rule,value] of Object.entries(previous?.rules ?? {})) {
    if (value?.scope==='own' && next?.rules?.[rule]?.scope!=='own') {
      return issue('compile','permissions',`rules.${rule}.scope`,'修正不得取消原有的本人读取范围。',{rule});
    }
    const old=value?.ensures, revised=next?.rules?.[rule]?.ensures;
    if (Array.isArray(old) && old.length && (!Array.isArray(revised) || revised.length<old.length)) {
      return issue('compile','expressions',`rules.${rule}.ensures`,'修正不得删除原有写后条件。',{rule});
    }
  }
}

// Inject the existing per-run metered ask function. A failed mapping gets one
// correction. Usage, transport and budget failures belong to the caller.
export async function runSemanticExperiment({text:request,answer,ask,now,previous,allowRevision=true}) {
  const diagnostic=sourceIssue(request,answer,previous);
  if (diagnostic) return {ok:false,attempts:[],diagnostic};
  const source={text:request,...(answer!==undefined && {answer})};
  const attempts=[];
  const raw=await ask('semanticDraft',draftPrompt,{...source});
  let draft,rules;
  try {
    const response=parseUnique(raw);
    keys(response,['rules'],'draft');
    draft=response.rules;
    rules=indexDraft(draft);
  } catch (error) {
    return {ok:false,attempts,diagnostic:error.diagnostic ?? issue('compile','fields','draft','草案需要无重复键的 JSON 对象。')};
  }
  let previousOutput,failure,first;
  for (let retry=0;retry<=1;retry++) {
    const data={...source,rules,...(retry && {previousOutput,failure})};
    const output=await ask('semanticMap',mappingPrompt,structuredClone(data),retry);
    let mapping,result;
    try { mapping=parseUnique(output); }
    catch { result={ok:false,diagnostic:issue('compile','fields','mapping','映射需要无重复键的 JSON 对象。')}; }
    if (retry && !result) {
      const diagnostic=revisionIssue(first,mapping);
      if (diagnostic) result={ok:false,diagnostic};
    }
    result ??= compileSemanticDraft(draft,mapping,{...source,now});
    attempts.push({ok:result.ok,...(!result.ok && {diagnostic:result.diagnostic})});
    if (result.ok || retry || !allowRevision || result.diagnostic.category==='unmapped') return {...result,draft,attempts};
    previousOutput=output;
    failure=result.diagnostic;
    first=mapping;
  }
}
