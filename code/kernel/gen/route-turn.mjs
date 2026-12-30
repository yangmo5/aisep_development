import { isDeepStrictEqual } from 'node:util';

const own = Object.hasOwn;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (value, keys) => object(value) && Object.keys(value).every(key => keys.includes(key));
const id = /^[a-z][a-z0-9_]*$/iu;
const unsafe = new Set(['__proto__', 'constructor', 'prototype']);

export const turnGuidance = `You own this turn's outcome. Choose the smallest sufficient work from available capabilities. Deliver the answer or local edit now when possible. Account for every requested outcome, what must keep working, who is affected, and which prior records matter. Split only for independent deliverables, conflicting evidence or distinct permissions. Use dependencies only when one task needs another’s output. Reuse proven behavior only within its scope. Change your plan when evidence changes. Ask only for a consequential choice the user must make. Explain the observable outcome and why this work is needed, never private reasoning. Explicitly distinguish unknown history from no history.
用用户语言，只交一个 JSON 对象。以完整 text、实际回答和当前工作版为准，保留条件、否定、例外、读写权限及生效范围。批注、问题预设和未选选项不能成为需求，selection 只定位。只为完成已请求的结果澄清必要且尚未决定的取舍，不为未提及的延伸流程或附加动作（如编辑、删除、驳回、重提、申诉等）提问或自行增设。需要用户决定才能继续时交 decisions:[{text,options,reason}]（1 至 4 题，每题 2 至 4 个互斥的非空 options 和一句首项 reason，只返回非空卡），也可附已能回答的 turn.reply。turn.reply 用自然、像专业产品搭档一样的口吻与用户交流：先回应对方意图，用简短段落或 2 至 3 条要点说清实际改了什么和保留了什么，必要时补一句试用建议，不要写冷冰冰的系统回执或内部编号。`;

const taskUses = ['verify','preserve','inspectView','render'];
const planExample = '{"turn":{"plan":{"tasks":[{"use":"verify"},{"use":"render","after":[]}]}}}';
const planShape = `例如 ${planExample}。每项用 use 指定一个可用能力，可选 after 和 effort。不写描述字段，不重复能力。`;

export const planGuidance = `需要安排多项工作时，把 turn.plan 和产物放在同一个 JSON 对象中。${planShape}
按 capabilities 选实际需要的能力。verify 独立核对正例、拒绝和前后读回，同一对象有多个查询时按各自职责检查；preserve 在 verify 后对照已有行为。inspectView 负责独立界面工作，render 用于补画页面，二者同一计划只用其一。只在依赖核验结果时给页面任务 after:["verify"]，可独立准备时给 after:[]。模型任务可选 effort:"low"、"medium" 或 "high"。宿主执行必要检查和发布门槛。
已有页面的纯界面请求只给一个 {"use":"inspectView","after":[]}，可附 turn.reply，不能为了它输出契约或 ruleEdits。委托 inspectView 或 render 时，turn.reply 只说明委托范围或已确认的规则事实，不要提前承诺未生成页面的具体文案或细节。只检查页面并报告结果、单纯回答时只给 turn.reply。改规则必须交 ruleEdits 或业务稿，混合请求保留界面与业务各项。`;

export const localTurnGuidance = `${turnGuidance}
已有工作版。先判断能否在本次回复交付，每项已被原规则满足的要求用可核对的依据说明，避免重复改写。可在同一对象交 ruleEdits、turn.view、turn.reply 和 turn.plan；混合要求逐项完成。
若新规则会影响既有在途记录或历史状态的处置，且本轮原话未说明仅对以后生效还是追溯旧记录，不要猜测或静默假设，先交 decisions 问题卡澄清后再改规则。若输入含 revokeDefault，只停用或移除该 AI 默认项对应的规则，保留全部用户原话和回答已确认的规则。
已有页面的独立界面请求用单个 inspectView 任务交给页面通道。只检查页面并报告结果、或单纯回答时不要附页面计划。改规则不要把页面计划当成规则证据；同时提出规则和界面时保留两者。
回答或说明已有规则，交 {"turn":{"reply":"简短可核对的结果"}}。不猜实时记录，也不声称已试用、写入或交付。可在原 styleBlocks 中定位的小改，交 turn.view:{"edits":[{"find":"原文唯一的声明片段","replace":"改后的声明片段"}]}。每处可用连续声明或原选择器的完整规则，按原文锚定且互不重叠。只改颜色、字号、字重或间距，边框简写只改颜色，保留其他声明、选择器、标记和脚本。其他页面修改交 turn.view:true。
若提供 selectedTarget 和 nativeStyleTarget，可直接交 {"turn":{"view":{"nativePatch":{"styleOverrides":[{"target":"与 selectedTarget.target 完全相同","style":{"color":"blue"}}]}}}} 完成该目标的样式。只使用提供的可用样式字段与值。不要以点选本身判断请求是样式；若同时涉及业务变化，必须同时交业务规则或完整起稿资料。
混合变更时 ruleEdits 放在顶层，示例：{"ruleEdits":[{"at":["commands","change","guard"],"from":true,"to":false}],"turn":{"view":{"nativePatch":{"styleOverrides":[{"target":"与 selectedTarget.target 完全相同","style":{"bg":"#2563eb"}}]}}}}。背景色 bg 只能使用 nativeStyleTarget.bg 中的值或十六进制颜色；蓝色背景可用 #2563eb。不要用文字颜色字段代替用户要求的背景。
只需局部业务修改时交 ruleEdits，例如 [{"at":["commands","create","guard",2],"from":10,"to":12}]。at 用分组、已有条目的字符串稳定编号（不可用数组下标）、属性名和零起数组下标，如 ["scenarios","scenarioId","steps",0,"expect"]。from 逐值取 previous.contract，同一处只改一次。可改 commands 的 guard、ensures 各项、effects[i].set.字段，queries 的 where，invariants 的 check，以及受改口影响的 scenarios.steps[i].expect。核对同一条件在写入、断言、过滤和后续办理的作用。只改明确受影响的规则和预期，保持旧状态、角色、接口、无关自测、权限与拒绝。若给 failure，修正受影响的补丁，锚点仍用同一基版。
文本两端 Unicode 空白可用 ["trim",stringExpr] 计算新字符串；仅在本轮规则需要时使用，不改变原输入或已有值。trim 的参数须为字符串，可选字段先对 null 短路；按去空白后非空判断可用 ["gt",["len",["trim",["input","field"]]],0]。
${planGuidance}
可直接交付的回答或样式无需计划。确需新增字段、命令、查询、角色或来源等结构变化，或需读 previous.omittedInitials 中省略的测试起始行或 extern 源码时，不要提交 ruleEdits，交 {"turn":{"plan":{"tasks":[{"use":"verify"}]}}} 请求完整起稿资料，已有独立样式或回答可以同时附上。historyScope 来自当前试用库，existingRecords 是各实体记录总数，不代表受本次变更影响的记录或在途记录；unknown 不等于没有。试用数据和历史原话不能证明正式库的存量或状态。`;

export function localRuleContext({ contract, labels }) {
  const omittedInitials = {};
  const scenarios = contract.scenarios.map(({initial,...scenario}) => {
    const seeded = Object.keys(initial ?? {});
    if (seeded.length) omittedInitials[scenario.id] = seeded;
    return scenario;
  });
  return {
    contract:{ ...contract, scenarios },
    ...(Object.keys(omittedInitials).length && { omittedInitials }),
    ...(labels && {labels}),
  };
}

function invalid(code, reason, path, extra) {
  return Object.assign(new TypeError(code), { code, diagnostic:{code, reason, path, ...extra} });
}

function readPlan(value) {
  const fail = () => { throw invalid('TURN_PLAN_INVALID', `按有效 JSON 修正计划，保留本轮产物。${planShape}`, 'turn.plan'); };
  if (!only(value, ['method','tasks']) || (own(value,'method') && !['explore','contract'].includes(value.method))) fail();
  if (!own(value,'tasks')) return value;
  if (!Array.isArray(value.tasks) || !value.tasks.length) fail();
  const seen = new Set(), tasks = [];
  for (const entry of value.tasks) {
    if (!object(entry)) fail();
    let task = entry;
    // Accept optional free-form descriptions and the recorded capability alias, stripping prose outside the plan.
    if (own(entry,'capability')) {
      if (own(entry,'use') || !only(entry,['capability','text','reason','after','effort']) ||
          (own(entry,'text') && typeof entry.text !== 'string') ||
          (own(entry,'reason') && typeof entry.reason !== 'string')) fail();
      const { capability, text: _text, reason: _reason, ...options } = entry;
      task = { use:capability, ...options };
    } else if (own(entry,'text') || own(entry,'reason')) {
      if (!only(entry,['use','text','reason','after','effort']) ||
          (own(entry,'text') && typeof entry.text !== 'string') ||
          (own(entry,'reason') && typeof entry.reason !== 'string')) fail();
      const { text: _text, reason: _reason, ...options } = entry;
      task = options;
    }
    if (!only(task, ['use','after','effort']) || !taskUses.includes(task.use) || seen.has(task.use) ||
      (own(task,'effort') && !['low','medium','high'].includes(task.effort))) fail();
    if (own(task,'after')) {
      if (!Array.isArray(task.after)) fail();
      const allowedDeps = task.use === 'verify' ? [] : task.use === 'preserve' ? ['verify'] : ['verify','preserve'];
      const uniqueDeps = [...new Set(task.after)];
      if (uniqueDeps.length !== task.after.length || uniqueDeps.some(dep => !allowedDeps.includes(dep))) fail();
    }
    seen.add(task.use);
    tasks.push(task);
  }
  if (seen.has('render') && seen.has('inspectView')) fail();
  return { ...value, tasks };
}

// The envelope is optional so existing recorded model output remains usable.
export function splitTurn(value) {
  if (!object(value) || !own(value,'turn')) return { output:value };
  const { turn: rawTurn, ...output } = value;
  let turn = rawTurn;
  // Some model responses put the business patch inside the turn envelope.
  // Lift it unchanged; the normal same-base rule validator still applies.
  if (object(turn) && own(turn, 'ruleEdits')) {
    if (own(output, 'ruleEdits')) throw invalid('TURN_INVALID', 'ruleEdits 不可重复。', 'turn.ruleEdits');
    const { ruleEdits, ...rest } = turn;
    output.ruleEdits = ruleEdits;
    turn = rest;
  }
  if (!only(turn, ['reply','view','plan','decisions']) || own(output,'feedback')) {
    throw invalid('TURN_INVALID', 'turn 可同时包含 reply、view 和 plan。', 'turn');
  }
  if (own(turn,'decisions')) {
    if (own(output,'decisions')) throw invalid('TURN_INVALID', 'decisions 应放在顶层，不可重复。', 'turn.decisions');
    output.decisions = turn.decisions;
  }
  const hasOutput = Object.keys(output).length > 0;
  let reply;
  if (own(turn,'reply') && turn.reply !== null) {
    if (typeof turn.reply !== 'string') throw invalid('TURN_INVALID', 'reply 应为给用户的简短回答。', 'turn.reply');
    reply = turn.reply.trim() || undefined;
    if (!reply && !hasOutput && !own(turn,'view') && !own(turn,'plan')) {
      throw invalid('TURN_INVALID', 'reply 应为给用户的简短回答。', 'turn.reply');
    }
  }
  let view;
  if (own(turn,'view') && turn.view !== false && turn.view !== null) {
    if (turn.view !== true && !(
      (only(turn.view,['edits']) && Array.isArray(turn.view.edits)) ||
      (only(turn.view,['nativePatch']) && object(turn.view.nativePatch)) ||
      (only(turn.view,['html']) && typeof turn.view.html === 'string' && turn.view.html.trim())
    )) throw invalid('TURN_INVALID', 'view 应为 true、样式替换列表或首版 HTML。', 'turn.view');
    view = turn.view;
  }
  let plan;
  if (own(turn,'plan') && turn.plan !== null) plan = readPlan(turn.plan);
  const route = { ...(reply && {reply}), ...(view && {view}), ...(plan && {plan}) };
  if (!Object.keys(route).length) {
    if (!hasOutput) throw invalid('TURN_INVALID', 'turn 可同时包含 reply、view 和 plan。', 'turn');
    return { output };
  }
  return { output, route };
}

// An independent view task is a page request, not a request to rewrite the
// business contract. It may use the existing page as its checked base.
export function isIndependentViewPlan(route) {
  const tasks = route?.plan?.tasks;
  if (!Array.isArray(tasks) || tasks.length !== 1 || tasks[0]?.use !== 'inspectView') return false;
  return !tasks[0].after?.length;
}

function rulePath(group, [key,index,field,name]) {
  switch (group) {
    case 'commands':
      return key === 'guard' || (key === 'ensures' && Number.isSafeInteger(index)) ||
        (key === 'effects' && Number.isSafeInteger(index) && field === 'set' && typeof name === 'string');
    case 'queries': return key === 'where';
    case 'invariants': return key === 'check';
    case 'scenarios': return key === 'steps' && Number.isSafeInteger(index) && field === 'expect';
    default: return false;
  }
}

function pathKey(path) {
  return path.every(key => typeof key === 'string' ? key.length > 0 && !unsafe.has(key) : Number.isSafeInteger(key) && key >= 0);
}

const localGroups = new Set(['commands','queries','invariants','scenarios']);

// Structural proposals still fail the local validator. They need the full
// authoring context for the existing correction, while stale values do not.
export function hasStructuralRuleEdits(edits, contract) {
  return Array.isArray(edits) && edits.some(edit => {
    if (!object(edit) || !own(edit,'to') || !Array.isArray(edit.at) ||
        edit.at.length < 2 || !pathKey(edit.at)) return false;
    const [group, name, ...path] = edit.at;
    if (typeof group !== 'string') return false;
    if (!localGroups.has(group)) return true;
    if (typeof name !== 'string') return false;
    if (!rulePath(group,path)) return true;
    let parent = contract?.[group]?.find(rule => rule.id === name);
    if (!parent) return true;
    for (const key of path) {
      if (!hasKey(parent,key)) return !own(edit,'from') || edit.from === null;
      parent = parent[key];
    }
    return false;
  });
}

function isPrefix(a, b) {
  return a.length <= b.length && a.every((key,i) => key === b[i]);
}

export function applyRuleEdits(previous, output, sources) {
  const edits = output.ruleEdits;
  const fail = (reason, index, extra) => { throw invalid('RULE_EDIT_INVALID', reason, index === undefined ? 'ruleEdits' : `ruleEdits[${index}]`, extra); };
  if (!previous?.contract || !only(output,['ruleEdits','refreshUi','labels','design','aiDefaults']) ||
      !Array.isArray(edits) || !edits.length || edits.length > 16) {
    fail('已有工作版才可提交 1 至 16 个独立局部替换。需要改变结构时返回常规契约。');
  }
  const contract = structuredClone(previous.contract);
  const sourceIds = new Set(contract.sources.map(({id}) => id.toLowerCase()));
  const references = [];
  for (const text of new Set(sources.filter(Boolean))) {
    let n = contract.sources.length + 1;
    while (sourceIds.has(`s${n}`)) n++;
    const source = {id:`s${n}`, text};
    contract.sources.push(source);
    sourceIds.add(source.id);
    references.push(source.id);
  }
  const paths = [];
  const touched = new Set();
  for (const [i, edit] of edits.entries()) {
    if (!only(edit,['at','from','to']) || !own(edit,'from') || !own(edit,'to') ||
        !Array.isArray(edit.at) || edit.at.length < 3 || !pathKey(edit.at)) fail('填写 at、from、to。', i);
    const { at, from, to } = edit;
    const [group, name, ...path] = at;
    if (!localGroups.has(group)) fail('路径不在局部替换范围。', i);
    if (typeof name !== 'string') fail(`${group} 的第二项必须使用已有条目的字符串 id，不能用数组下标。`, i);
    if (!id.test(name) || !rulePath(group,path)) fail('路径不在局部替换范围。', i);
    if (paths.some(prior => isPrefix(prior,at) || isPrefix(at,prior))) fail('替换路径互相覆盖。', i);
    const rule = contract[group].find(rule => rule.id === name);
    if (!rule) fail(`${group} 中不存在编号 ${name}。`, i);
    let parent = rule;
    for (const key of path.slice(0,-1)) {
      if (!hasKey(parent,key)) fail('路径必须在基版中存在。', i);
      parent = parent[key];
    }
    const key = path.at(-1);
    if (!hasKey(parent,key)) fail('路径必须在基版中存在。', i);
    if (!isDeepStrictEqual(parent[key],from)) {
      fail('from 必须与基版逐值相同。', i, { actual: structuredClone(parent[key]) });
    }
    if (isDeepStrictEqual(from,to)) fail('to 必须实际修改该值。', i);
    parent[key] = structuredClone(to);
    touched.add(rule);
    paths.push(at);
  }
  if (paths.every(([group]) => group === 'scenarios')) fail('局部改业务须包含实际规则修改。');
  for (const rule of touched) rule.sources = [...new Set([...rule.sources,...references])];
  return { contract, extern:previous.extern ?? {} };
}

function hasKey(parent, key) {
  if (Array.isArray(parent)) return Number.isSafeInteger(key) && own(parent,key);
  return object(parent) && typeof key === 'string' && own(parent,key);
}
