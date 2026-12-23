import { isDeepStrictEqual } from 'node:util';

const own = Object.hasOwn;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (value, keys) => object(value) && Object.keys(value).every(key => keys.includes(key));
const id = /^[a-z][a-z0-9_]*$/iu;
const unsafe = new Set(['__proto__', 'constructor', 'prototype']);

export const turnGuidance = `You own this turn's outcome. Choose the smallest sufficient work from available capabilities. Deliver the answer or local edit now when possible. Account for every requested outcome, what must keep working, who is affected, and which prior records matter. Split only for independent deliverables, conflicting evidence or distinct permissions. Use dependencies only when one task needs another’s output. Reuse proven behavior only within its scope. Change your plan when evidence changes. Ask only for a consequential choice the user must make. Explain the observable outcome and why this work is needed, never private reasoning. Explicitly distinguish unknown history from no history.
用用户语言，只交一个 JSON 对象。以完整 text、实际回答和当前工作版为准，保留条件、否定、例外、读写权限及生效范围。批注和未选选项不能成为需求，selection 只定位。需要用户决定才能继续时交 decisions:[{text,options,reason}]（零至四题，只返回非空卡），也可附已能回答的 turn.reply。`;

export const planGuidance = `多项工作请与产物一起给 turn.plan.tasks，按 capabilities 选实际需要的能力。verify 独立核对正例、拒绝和前后读回；preserve 在 verify 后对照已有行为；inspectView 表示已有页面的独立界面工作；render 只在页面需要按已核验结果补画时使用。已有页面的纯界面请求只给一个 {"use":"inspectView","after":[]}，可附 turn.reply，不能为了它输出契约或 ruleEdits。只检查页面并报告结果时只给 turn.reply，不附页面计划。单纯回答只给 turn.reply，改规则必须交 ruleEdits 或业务稿并保留混合要求。独立页面任务与 verify、preserve、render 不混用。可为模型任务给 effort:"low" 或 "high"。宿主执行必要检查和发布门槛。`;

export const localTurnGuidance = `${turnGuidance}
已有工作版。先判断能否在本次回复交付，每项已被原规则满足的要求用可核对的依据说明，避免重复改写。可在同一对象交 ruleEdits、turn.view、turn.reply 和 turn.plan；混合要求逐项完成。
已有页面的独立界面请求用单个 inspectView 任务交给页面通道。只检查页面并报告结果、或单纯回答时不要附页面计划。改规则不要把页面计划当成规则证据；同时提出规则和界面时保留两者。
回答或说明已有规则，交 {"turn":{"reply":"简短可核对的结果"}}。不猜实时记录，也不声称已试用、写入或交付。可在原 styleBlocks 中定位的小改，交 turn.view:{"edits":[{"find":"原文唯一的声明片段","replace":"改后的声明片段"}]}。每处可用连续声明或原选择器的完整规则，按原文锚定且互不重叠。只改颜色、字号、字重或间距，边框简写只改颜色，保留其他声明、选择器、标记和脚本。其他页面修改交 turn.view:true。
只需局部业务修改时交 ruleEdits，例如 [{"at":["commands","create","guard",2],"from":10,"to":12}]。at 用分组、已有稳定编号、属性名和零起数组下标。from 逐值取 previous.contract，同一处只改一次。可改 commands 的 guard、ensures 各项、effects[i].set.字段，queries 的 where，invariants 的 check，以及受改口影响的 scenarios.steps[i].expect。核对同一条件在写入、断言、过滤和后续办理的作用。只改明确受影响的规则和预期，保持旧状态、角色、接口、无关自测、权限与拒绝。若给 failure，修正受影响的补丁，锚点仍用同一基版。
${planGuidance}
可直接交付的回答或样式无需计划。确需改结构、读省略的测试起始行或 extern 源码时，交 {"turn":{"plan":{"tasks":[{"use":"verify"}]}}} 请求完整起稿资料，已有独立样式或回答可以同时附上。historyScope.existingRecords 是试用外的历史存量证据，unknown 不等于没有。测试数据和历史原话不会证明正式存量的状态。`;

export function localRuleContext({ contract, labels }) {
  const scenarios = contract.scenarios.map(({initial,...scenario}) => {
    const seeded = Object.keys(initial ?? {});
    return seeded.length ? { ...scenario, fixtureEntities:seeded } : scenario;
  });
  return { contract:{ ...contract, scenarios }, ...(labels && {labels}) };
}

function invalid(code, reason, path) {
  return Object.assign(new TypeError(code), { code, diagnostic:{code, reason, path} });
}

function readPlan(value) {
  const fail = () => { throw invalid('TURN_PLAN_INVALID', '仅可使用能力列表中的任务，不重复。页面可等待 verify 或独立准备。', 'turn.plan'); };
  if (!only(value, ['method','tasks']) || (own(value,'method') && !['explore','contract'].includes(value.method))) fail();
  if (!own(value,'tasks')) return value;
  if (!Array.isArray(value.tasks) || !value.tasks.length) fail();
  const seen = new Set();
  for (const task of value.tasks) {
    if (!only(task, ['use','after','effort']) || !['verify','preserve','inspectView','render'].includes(task.use) || seen.has(task.use) ||
      (own(task,'effort') && !['low','high'].includes(task.effort))) fail();
    if (own(task,'after') && !(Array.isArray(task.after) && (task.after.length === 0 ||
      (task.use !== 'verify' && task.after.length === 1 && task.after[0] === 'verify')))) fail();
    seen.add(task.use);
  }
  if (seen.has('render') && seen.has('inspectView')) fail();
  return value;
}

// The envelope is optional so existing recorded model output remains usable.
export function splitTurn(value) {
  if (!object(value) || !own(value,'turn')) return { output:value };
  const { turn, ...output } = value;
  if (!only(turn, ['reply','view','plan']) || !Object.keys(turn).length || own(output,'feedback')) {
    throw invalid('TURN_INVALID', 'turn 可同时包含 reply、view 和 plan。', 'turn');
  }
  if (own(turn,'reply') && (typeof turn.reply !== 'string' || !turn.reply.trim())) {
    throw invalid('TURN_INVALID', 'reply 应为给用户的简短回答。', 'turn.reply');
  }
  if (own(turn,'view') && turn.view !== true && !(
    (only(turn.view,['edits']) && Array.isArray(turn.view.edits)) ||
    (only(turn.view,['html']) && typeof turn.view.html === 'string' && turn.view.html.trim())
  )) throw invalid('TURN_INVALID', 'view 应为 true、样式替换列表或首版 HTML。', 'turn.view');
  const { reply, view, plan } = turn;
  return { output, route:{ ...(reply && {reply:reply.trim()}), ...(view && {view}), ...(own(turn,'plan') && {plan:readPlan(plan)}) } };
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

function isPrefix(a, b) {
  return a.length <= b.length && a.every((key,i) => key === b[i]);
}

export function applyRuleEdits(previous, output, sources) {
  const edits = output.ruleEdits;
  const fail = (reason, index) => { throw invalid('RULE_EDIT_INVALID', reason, index === undefined ? 'ruleEdits' : `ruleEdits[${index}]`); };
  if (!previous?.contract || !only(output,['ruleEdits','refreshUi','labels','design']) ||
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
    if (typeof name !== 'string' || !id.test(name) || !rulePath(group,path)) fail('路径不在局部替换范围。', i);
    if (paths.some(prior => isPrefix(prior,at) || isPrefix(at,prior))) fail('替换路径互相覆盖。', i);
    const rule = contract[group].find(rule => rule.id === name);
    let parent = rule;
    for (const key of path.slice(0,-1)) {
      if (!hasKey(parent,key)) fail('路径必须在基版中存在。', i);
      parent = parent[key];
    }
    const key = path.at(-1);
    if (!hasKey(parent,key) || !isDeepStrictEqual(parent[key],from) || isDeepStrictEqual(from,to)) {
      fail('from 必须与基版逐值相同，to 必须实际修改该值。', i);
    }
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
