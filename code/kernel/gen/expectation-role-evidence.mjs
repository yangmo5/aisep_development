import { isDeepStrictEqual } from 'node:util';
import { parseUnique } from '../parse-unique.mjs';
import { replay, testContract } from '../runtime/replay.mjs';
import { systemFields } from '../runtime/expression.mjs';
import { diffRules } from './change.mjs';
import { cohortCoverage } from './expectation-role-cohorts.mjs';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// A replay can serve several obligations, but a setup step is never evidence
// for an operation or role that was not explicitly scoped to that replay.
function scopesByScenario(verification) {
  const scopes = new Map();
  for (const item of verification.preservationSupplements ?? []) for (const id of item.scenarios ?? []) {
    if (!scopes.has(id)) scopes.set(id, []);
    scopes.get(id).push(item);
  }
  return scopes;
}

function scopedTo(scopes, id, rule, role) {
  const entries = scopes.get(id);
  return !entries || entries.some(item => item.rule === rule && item.roles.includes(role));
}

// Canonicalize commutative boolean/equality operators so equivalent guards
// (e.g. eq(a, b) vs eq(b, a)) are recognized without widening semantics.
function normalizeExpr(expr) {
  if (!Array.isArray(expr) || !expr.length) return expr;
  const [rawOp, ...rawArgs] = expr;
  const op = rawOp === 'neq' ? 'ne' : rawOp;
  const args = rawArgs.map(normalizeExpr);
  if (op === 'eq' || op === 'ne') {
    if (args.length === 2) {
      const [a, b] = args;
      return JSON.stringify(a) <= JSON.stringify(b) ? [op, a, b] : [op, b, a];
    }
    return [op, ...args];
  }
  if (op === 'and' || op === 'or') {
    const flat = args.flatMap(arg => Array.isArray(arg) && arg[0] === op ? arg.slice(1) : [arg]);
    flat.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    return [op, ...flat];
  }
  return [op, ...args];
}

// A syntactic implication proof, not an attempt to infer business meaning.
// Anything outside these identities remains unproven.
function withinScope(allowed, actual) {
  if (allowed === true || actual === false || isDeepStrictEqual(allowed, actual) ||
      isDeepStrictEqual(normalizeExpr(allowed), normalizeExpr(actual))) return true;
  if (Array.isArray(allowed) && allowed[0] === 'and') return allowed.slice(1).every(term => withinScope(term, actual));
  if (Array.isArray(allowed) && allowed[0] === 'or') return allowed.slice(1).some(term => withinScope(term, actual));
  if (Array.isArray(actual) && actual[0] === 'and') return actual.slice(1).some(term => withinScope(allowed, term));
  if (Array.isArray(actual) && actual[0] === 'or') return actual.slice(1).every(term => withinScope(allowed, term));
  return false;
}

// Only prove disjointness for transparent boolean identities; unknown
// predicates remain potentially overlapping and therefore fail closed.
function disjoint(left, right) {
  if (left === false || right === false) return true;
  if (!Array.isArray(left) || !Array.isArray(right)) return false;
  if (left[0] === 'and') return left.slice(1).some(term => disjoint(term, right));
  if (right[0] === 'and') return right.slice(1).some(term => disjoint(left, term));
  if (left[0] === 'or') return left.slice(1).every(term => disjoint(term, right));
  if (right[0] === 'or') return right.slice(1).every(term => disjoint(left, term));
  if (left[0] === 'not' && isDeepStrictEqual(left[1], right) ||
      right[0] === 'not' && isDeepStrictEqual(right[1], left)) return true;
  const notEqual = op => op === 'ne' || op === 'neq';
  return ((left[0] === 'eq' && notEqual(right[0])) || (notEqual(left[0]) && right[0] === 'eq')) &&
    (isDeepStrictEqual(left.slice(1), right.slice(1)) ||
      isDeepStrictEqual(left.slice(1), [right[2], right[1]]));
}

function compatibleReads(old, current) {
  if (!old || !current || old.impl || current.impl || old.entity !== current.entity ||
      !isDeepStrictEqual(old.input ?? [], current.input ?? []) ||
      !current.fields.every(field => old.fields.includes(field)) || !withinScope(old.where, current.where)) return false;
  // A limited result can reveal a different row after a predicate/order change.
  if (old.limit !== undefined && old.limit !== null &&
      (!isDeepStrictEqual(old.limit, current.limit) || !isDeepStrictEqual(old.where, current.where) ||
       !isDeepStrictEqual(old.order, current.order))) return false;
  return true;
}

// Reuse only a prior independent scenario replayed against the prior version.
// The already-authorized query must remain available, unchanged, in the candidate.
export function reusableRoleReads(previous, candidate, gap) {
  if (!gap.rule?.startsWith('queries.') || !previous?.contract || !candidate?.contract) return [];
  const proof = previous.verification;
  if (!proof?.now || proof.aligned !== true || proof.strictAligned === false || proof.denialDifferences?.length ||
      proof.disagreements?.length || !Array.isArray(proof.sources) || !Array.isArray(proof.scenarios) ||
      !Array.isArray(proof.passedIds)) return [];
  const next = candidate.contract.queries.find(query => `queries.${query.id}` === gap.rule);
  if (!next || !isDeepStrictEqual(previous.contract.entities.find(entity => entity.id === next.entity),
      candidate.contract.entities.find(entity => entity.id === next.entity))) return [];
  const found = [], scopes = scopesByScenario(proof);
  for (const role of gap.roles) {
    for (const old of previous.contract.queries) {
      if (!old.roles.includes(role) || !compatibleReads(old, next) ||
          !isDeepStrictEqual(old, candidate.contract.queries.find(query => query.id === old.id))) continue;
      if (!(old.sources ?? []).every(id => isDeepStrictEqual(
        previous.contract.sources.find(source => source.id === id),
        candidate.contract.sources.find(source => source.id === id)))) continue;
      for (const scenario of proof.scenarios) {
        if (!proof.passedIds.includes(scenario.id) || !scenario.sources?.length ||
            !scenario.sources.every(id => proof.sources.some(source => source.id === id && source.kind !== 'question' && source.text))) continue;
        const index = scenario.steps.findIndex(step => step.query === old.id &&
          isDeepStrictEqual(step.actor?.roles, [role]) && scopedTo(scopes,scenario.id,`queries.${old.id}`,role) &&
          step.expect?.status === 'ok' && step.expect.rows?.length);
        if (index < 0) continue;
        try {
          const contract = testContract(previous.contract, { sources:proof.sources, scenarios:[scenario] });
          const result = replay(contract, contract.scenarios, { now:proof.now, externDir:previous.externDir }).scenarios[0];
          if (!result.passed || !result.steps[index].actual.rows?.length ||
              !result.steps[index].actual.rows.every(row => next.fields.every(field => Object.hasOwn(row, field)))) continue;
          found.push({ role, query:old.id, scenario:scenario.id, sources:[...scenario.sources] });
          break;
        } catch { /* An unrepeatable prior check cannot authorize reuse. */ }
      }
      if (found.some(item => item.role === role)) break;
    }
  }
  return found;
}

// This is historical observation, not authority for a new role. The reviewer
// must separately connect that role and its current scope to the original
// business words. Only an actual old replay supplies candidate field names.
export function historicalRoleReads(previous,candidate,gap,sources) {
  if (!gap.rule?.startsWith('queries.') || !previous?.contract || !candidate?.contract) return [];
  const proof=previous.verification;
  if (!proof?.now || proof.aligned!==true || proof.strictAligned===false || proof.denialDifferences?.length ||
      proof.disagreements?.length || !Array.isArray(proof.sources) || !Array.isArray(proof.scenarios) ||
      !Array.isArray(proof.passedIds)) return [];
  const next=candidate.contract.queries.find(item=>`queries.${item.id}`===gap.rule);
  if (!next || next.impl) return [];
  const priorEntity=previous.contract.entities.find(item=>item.id===next.entity);
  const nextEntity=candidate.contract.entities.find(item=>item.id===next.entity);
  if (!priorEntity || !nextEntity || priorEntity.fields.some(field=>
    !isDeepStrictEqual(field,nextEntity.fields.find(item=>item.id===field.id)))) return [];
  const scopes=scopesByScenario(proof);
  const found=[];
  for (const old of previous.contract.queries) {
    if (old.impl || old.entity!==next.entity || !isDeepStrictEqual(old.input ?? [],next.input ?? []) ||
        !withinScope(old.where,next.where) || old.limit!=null &&
        (!isDeepStrictEqual(old.limit,next.limit) || !isDeepStrictEqual(old.where,next.where) || !isDeepStrictEqual(old.order,next.order))) continue;
    const fields=next.fields.filter(field=>old.fields.includes(field));
    if (!fields.length) continue;
    const oldTexts=(old.sources ?? []).map(id=>previous.contract.sources.find(source=>source.id===id)?.text).filter(Boolean);
    for (const scene of proof.scenarios) {
      if (!proof.passedIds.includes(scene.id) || !scene.sources?.length ||
          !scene.sources.every(id=>proof.sources.some(source=>source.id===id && source.kind!=='question' && source.text)) ||
          !scene.sources.some(id=>oldTexts.includes(proof.sources.find(source=>source.id===id)?.text))) continue;
      const index=scene.steps.findIndex(step=>step.query===old.id && step.actor?.roles?.length===1 &&
        old.roles.includes(step.actor.roles[0]) && scopedTo(scopes,scene.id,`queries.${old.id}`,step.actor.roles[0]) &&
        step.expect?.status==='ok' && step.expect.rows?.length && step.expect.rows.every(row=>fields.every(field=>Object.hasOwn(row,field))));
      if (index<0) continue;
      try {
        const contract=testContract(previous.contract,{sources:proof.sources,scenarios:[scene]});
        const observed=replay(contract,contract.scenarios,{now:proof.now,externDir:previous.externDir}).scenarios[0];
        if (!observed.passed || !observed.steps[index].actual.rows?.length ||
            !observed.steps[index].actual.rows.every(row=>fields.every(field=>Object.hasOwn(row,field)))) continue;
        const text=scene.sources.map(id=>proof.sources.find(source=>source.id===id)?.text);
        const sourceIds=sources.flatMap((source,i)=>source.kind!=='question' && text.includes(source.text) ? [`s${i+1}`] : []);
        if (!sourceIds.length) continue;
        found.push({id:`${old.id}:${scene.id}:${scene.steps[index].actor.roles[0]}`,query:old.id,
          previousRole:scene.steps[index].actor.roles[0],entity:old.entity,fields,scope:old.where,
          scenario:scene.id,sources:sourceIds});
        break;
      } catch { /* An unrepeatable old observation cannot support history. */ }
    }
  }
  return found.slice(0,8);
}

// Reuse an old command only when its executable behavior is unchanged and an
// already-passed, source-backed old scenario can still be replayed. A new
// entity field may appear in the declared write set of a whole-row deletion.
// This identifies historical evidence; it does not grant the new role.
export function reusableRoleCommands(previous, candidate, gap) {
  if (!gap.rule?.startsWith('commands.') || !previous?.contract || !candidate?.contract) return [];
  const proof = previous.verification;
  if (!proof?.now || proof.aligned !== true || proof.strictAligned === false || proof.denialDifferences?.length ||
      proof.disagreements?.length || !Array.isArray(proof.sources) || !Array.isArray(proof.scenarios) ||
      !Array.isArray(proof.passedIds)) return [];
  const next = candidate.contract.commands.find(command => `commands.${command.id}` === gap.rule);
  const old = previous.contract.commands.find(command => command.id === next?.id);
  if (!old || !next || old.impl || next.impl || !old.target || !next.target ||
      !Array.isArray(old.effects) || !old.effects.length || !Array.isArray(old.modifies) || !Array.isArray(next.modifies)) return [];
  const body = ({ roles, sources, modifies, guard, ensures, ...rest }) => ({ ...rest, ensures: ensures ?? [] });
  if (!isDeepStrictEqual(body(old), body(next)) || !withinScope(old.guard, next.guard)) return [];
  const oldEntity = previous.contract.entities.find(entity => entity.id === old.target.entity);
  const newEntity = candidate.contract.entities.find(entity => entity.id === old.target.entity);
  if (!oldEntity || !newEntity || oldEntity.fields.some(field =>
      !isDeepStrictEqual(field, newEntity.fields.find(item => item.id === field.id)))) return [];
  const addedFields = new Set(newEntity.fields.filter(field => !oldEntity.fields.some(item => item.id === field.id))
    .map(field => `${oldEntity.id}.${field.id}`));
  if (old.modifies.some(field => !next.modifies.includes(field)) || next.modifies.some(field =>
      !old.modifies.includes(field) && !(addedFields.has(field) && old.effects.some(effect =>
        effect.op === 'delete' && effect.entity === oldEntity.id)))) return [];
  const oldSourceTexts = new Set((old.sources ?? []).map(id =>
    previous.contract.sources.find(source => source.id === id)?.text).filter(Boolean));
  if (!oldSourceTexts.size) return [];
  const scopes = scopesByScenario(proof);
  for (const scenario of proof.scenarios) {
    if (!proof.passedIds.includes(scenario.id) || !scenario.sources?.length ||
        !scenario.sources.every(id => proof.sources.some(source => source.id === id && source.kind !== 'question' && source.text))) continue;
    const historical = scenario.sources.filter(id => oldSourceTexts.has(proof.sources.find(source => source.id === id)?.text));
    if (!historical.length) continue;
    const index = scenario.steps.findIndex(step => step.command === old.id && step.expect?.status === 'ok' &&
      step.actor?.roles?.length === 1 && old.roles.includes(step.actor.roles[0]) &&
      scopedTo(scopes,scenario.id,`commands.${old.id}`,step.actor.roles[0]));
    if (index < 0 || !hasCommandOutcome({ scenarios:[scenario], passedIds:[scenario.id] },
      previous, gap, scenario.steps[index].actor.roles[0])) continue;
    if (old.guard !== true && !scenario.steps.some(step => step.command === old.id &&
        step.actor?.roles?.length === 1 && old.roles.includes(step.actor.roles[0]) &&
        step.expect?.status === 'denied' && ['GUARD','TARGET'].includes(step.expect.code))) continue;
    try {
      const contract = testContract(previous.contract, { sources:proof.sources, scenarios:[scenario] });
      const observed = replay(contract, contract.scenarios, { now:proof.now, externDir:previous.externDir }).scenarios[0];
      if (!observed.passed || observed.steps[index].actual.status !== 'ok') continue;
      return gap.roles.map(role => ({ role, command:old.id, previousRole:scenario.steps[index].actor.roles[0],
        scenario:scenario.id, sources:historical }));
    } catch { /* An unrepeatable prior check cannot authorize reuse. */ }
  }
  return [];
}

// A successful exit is insufficient: for a targeted deletion, require the
// same observer to see the target before and absent after the new role's
// successful command with no intervening successful write command. Both
// assertions have been replayed.
export function hasCommandOutcome(verification, candidate, gap, role) {
  const command = candidate.contract.commands.find(item => `commands.${item.id}` === gap.rule);
  if (!command?.target || command.effects?.length !== 1 || command.effects[0].op !== 'delete' ||
      command.effects[0].entity !== command.target.entity) return false;
  const mutates = step => Boolean(step?.command && step.expect?.status === 'ok');
  return (verification.scenarios ?? []).some(scene => (verification.passedIds ?? []).includes(scene.id) &&
    scene.steps.some((step, i) => {
      const id = step.input?.[command.target.by];
      if (step.command !== command.id || step.expect?.status !== 'ok' ||
          !isDeepStrictEqual(step.actor?.roles, [role]) || id === undefined) return false;
      const beforeReads = [];
      for (let j = i - 1; j >= 0; j--) {
        if (mutates(scene.steps[j])) break;
        if (scene.steps[j]?.query) beforeReads.push(scene.steps[j]);
      }
      const afterReads = [];
      for (let j = i + 1; j < scene.steps.length; j++) {
        if (mutates(scene.steps[j])) break;
        if (scene.steps[j]?.query) afterReads.push(scene.steps[j]);
      }
      return beforeReads.some(before => afterReads.some(after =>
        before.query === after.query &&
        candidate.contract.queries.some(query => query.id === before.query && query.entity === command.target.entity) &&
        isDeepStrictEqual(before.actor, after.actor) && isDeepStrictEqual(before.input ?? {}, after.input ?? {}) &&
        isDeepStrictEqual(before.id, after.id) && before.expect?.status === 'ok' && after.expect?.status === 'ok' &&
        Array.isArray(before.expect.rows) && Array.isArray(after.expect.rows) &&
        before.expect.rows.some(row => row._id === id) && !after.expect.rows.some(row => row._id === id)));
    }));
}

const commandReviewPrompt = `你是独立来源复核员。只使用按时间排序的用户原话和实际回答，问题、建议、角色名称、候选接口或成功运行都不构成授权。操作目录仅标识待核对的旧动作类型和对象，不代表允许执行。逐一核对历史授权、当前每条原话和新角色的业务身份：只有原话确立新角色能够属于旧授权中的主体，才能继承该主体的权限；读取权限不等于执行权限。后来的收回、缩小范围或矛盾优先于旧授权。对每个角色和动作提取 allow、deny、unknown 或 unchanged，allow 和 deny 给出 scope（全部为 true，本人创建为 ["eq",["row","_createdBy"],["actor.id"]]）；范围不明不得猜。历史 allow 必须引用 historicalSourceIds 内旧原话，currentSourceIds 的每条分别标注其实际影响并引用逐字片段。对新角色另列 identities，引用当前原话或实答中证明其可以属于旧授权主体的逐字片段。对每条政策给出其实际支持的动作效果 effects（如 [{"op":"delete","entity":"对象编号"}]），不能因目录存在而假设支持。只输出 JSON：{"policies":[{"role":"角色","operation":"动作编号","effects":[{"op":"delete","entity":"对象"}],"decision":"allow|deny|unknown|unchanged","scope":true,"citations":[{"source":"s1","quote":"原句"}]}],"identities":[{"role":"角色","citations":[{"source":"s2","quote":"原句"}]}]}。不得将复核作为用户批准。`;

export async function reviewCommandSources({ ask, candidate, sources, gap, reusable, reusedSourceIds }) {
  if (!reusable.length || gap.roles.some(role => !reusable.some(item => item.role === role)))
    return { status:'unresolved', reason:'HISTORICAL_COMMAND_UNAVAILABLE' };
  const command = candidate.contract.commands.find(item => `commands.${item.id}` === gap.rule);
  if (!command || command.impl) return { status:'unresolved', reason:'SOURCE_REVIEW_UNSUPPORTED' };
  const effects = command.effects.map(({ op, entity }) => ({ op, entity }));
  const input = { kind:'role-command-source-review',
    sources:sources.map(({ text, kind }, i) => ({ id:`s${i + 1}`, text, ...(kind === 'question' && { kind }) }))
      .filter(source => source.kind !== 'question'),
    currentSourceIds:[...gap.sourceIds], historicalSourceIds:reusedSourceIds,
    roles:[...candidate.contract.roles], entities:candidate.contract.entities.map(({ id }) => ({ id })),
    operations:[{ id:command.id, effects }] };
  const raw = await ask('expectation', commandReviewPrompt, structuredClone(input), 0,
    { effort:'high', responseFormat:'json_object' });
  let result;
  try { result = parseUnique(raw); } catch { return { status:'unresolved', reason:'SOURCE_REVIEW_INVALID' }; }
  const validCitations = citations => Array.isArray(citations) && citations.every(citation => record(citation) &&
    typeof citation.quote === 'string' && citation.quote.trim() &&
    input.sources.some(source => source.id === citation.source && source.text.includes(citation.quote)));
  if (!record(result) || !Array.isArray(result.policies) || result.policies.length > 256 ||
      !Array.isArray(result.identities) || result.identities.length > 256 ||
      result.policies.some(policy => !record(policy) || !input.roles.includes(policy.role) ||
        policy.operation !== command.id ||
        !(isDeepStrictEqual(policy.effects, effects) ||
          !gap.roles.includes(policy.role) && ['deny','unknown'].includes(policy.decision) &&
          Array.isArray(policy.effects) && policy.effects.length === 0) ||
        !['allow','deny','unknown','unchanged'].includes(policy.decision) || !validCitations(policy.citations) ||
        (policy.decision !== 'unknown' && !policy.citations.length) ||
        (['allow','deny'].includes(policy.decision) && (policy.scope === undefined || policy.scope === false))) ||
      result.identities.some(item => !record(item) || !input.roles.includes(item.role) ||
        !validCitations(item.citations) || !item.citations.length))
    return { status:'unresolved', reason:'SOURCE_REVIEW_UNGROUNDED' };
  for (const role of gap.roles) {
    const policies = result.policies.filter(policy => policy.role === role);
    if (policies.some(policy => policy.decision === 'deny' && !disjoint(policy.scope, command.guard)))
      return { status:'conflict', role, policies };
    const identity = result.identities.some(item => item.role === role &&
      item.citations.some(citation => gap.sourceIds.includes(citation.source)));
    const historical = policies.some(policy => policy.decision === 'allow' && withinScope(policy.scope, command.guard) &&
      policy.citations.some(citation => (reusedSourceIds[role] ?? []).includes(citation.source)));
    const current = gap.sourceIds.every(id => policies.some(policy =>
      (['allow','unchanged'].includes(policy.decision) || policy.decision === 'deny' && disjoint(policy.scope, command.guard)) &&
      policy.citations.some(citation => citation.source === id))) && !policies.some(policy =>
        policy.decision === 'allow' && policy.citations.some(citation => gap.sourceIds.includes(citation.source)) &&
        !withinScope(policy.scope, command.guard));
    if (!identity || !historical || !current || policies.some(policy => policy.decision === 'unknown'))
      return { status:'unresolved', reason:'SOURCE_REVIEW_INCOMPLETE', role, policies };
  }
  return { status:'supported', policies:result.policies, identities:result.identities };
}

const reviewPrompt = `你是独立的来源复核员。只把用户原话和已实际回答作为业务依据；问题、未选选项、实体编号及字段目录都不是授权。你看不到候选操作的角色表、生成或补验结果。按时间理解后来的明确改口，不能从沉默、身份名称、一般常识或建议推断敏感权限；冲突和确实未定均须保留。
逐项提取角色对实体字段的读取决定，分别标 allow、deny、unknown。只有明确支持的字段才能列为 allow；字段名存在不代表用户允许读取。scope 是用户允许的记录范围，全部记录写 true，仅本人创建的记录写 ["eq",["row","_createdBy"],["actor.id"]]；其他能依据原话表达的限制使用对应的只读布尔表达式。无法确定范围时写 unknown，不能假定全部记录。若最新原话明确不改变或根本没有涉及既有读取权限，可以另标 unchanged；unchanged 本身不表示存在旧授权。针对每个角色和字段，逐一核对 currentSourceIds 中的每条来源：明确允许则标 allow，明确禁止标 deny，确实无法判断标 unknown，未改变则标 unchanged。不要漏掉后续改口。每条 allow、deny 或 unchanged 给出原话/实答的 source 编号和逐字 quote；unknown 可不引用。不得把本复核当作用户批准。只返回 JSON：{"policies":[{"role":"角色编号","entity":"实体编号","fields":["字段编号"],"decision":"allow或deny或unknown或unchanged","scope":true,"citations":[{"source":"s1","quote":"逐字片段"}]}]}。`;

// This reviewer receives sources and the neutral vocabulary only: no candidate
// role table, query, predicate, supplemental plan, expected outcome, or replay.
export async function reviewRoleSources({ ask, candidate, sources, gap, reusable = [] }) {
  const input = {
    kind:'role-source-review',
    sources:sources.map(({ text, kind }, i) => ({ id:`s${i + 1}`, text, ...(kind === 'question' && { kind }) }))
      .filter(source => source.kind !== 'question'),
    currentSourceIds:[...gap.sourceIds],
    roles:[...candidate.contract.roles],
    entities:candidate.contract.entities.map(({ id, fields }) => ({ id, fields:[...fields, ...systemFields] })),
  };
  const raw = await ask('expectation', reviewPrompt, structuredClone(input), 0,
    { effort:'high', responseFormat:'json_object' });
  let result;
  try { result = parseUnique(raw); } catch { return { status:'unresolved', reason:'SOURCE_REVIEW_INVALID' }; }
  if (!record(result) || !Array.isArray(result.policies) || result.policies.length > 256) {
    return { status:'unresolved', reason:'SOURCE_REVIEW_INVALID' };
  }
  const valid = policy => {
    const entity = input.entities.find(item => item.id === policy?.entity);
    if (!record(policy) || !input.roles.includes(policy.role) || !entity || !Array.isArray(policy.fields) ||
        !policy.fields.length || policy.fields.some(field => !entity.fields.some(item => item.id === field)) ||
        !['allow','deny','unknown','unchanged'].includes(policy.decision) || !Array.isArray(policy.citations) ||
        (policy.decision !== 'unknown' && !policy.citations.length) ||
        (['allow','deny'].includes(policy.decision) && (policy.scope === undefined || policy.scope === false)) ||
        policy.citations.some(citation => !record(citation) || typeof citation.quote !== 'string' || !citation.quote.trim() ||
          !input.sources.some(source => source.id === citation.source && source.text.includes(citation.quote)))) return false;
    return true;
  };
  if (!result.policies.every(valid)) return { status:'unresolved', reason:'SOURCE_REVIEW_UNGROUNDED' };
  if (!gap.rule?.startsWith('queries.')) return { status:'unresolved', reason:'SOURCE_REVIEW_UNSUPPORTED' };
  const query = candidate.contract.queries.find(item => `queries.${item.id}` === gap.rule);
  if (!query || query.impl) return { status:'unresolved', reason:'SOURCE_REVIEW_UNSUPPORTED' };
  const relevant = result.policies.filter(policy => gap.roles.includes(policy.role) && policy.entity === query.entity);
  for (const role of gap.roles) for (const field of query.fields) {
    const matching = relevant.filter(policy => policy.role === role && policy.fields.includes(field));
    if (matching.some(policy => policy.decision === 'deny')) return { status:'conflict', role, field, policies:relevant };
    const currentCovered = gap.sourceIds.every(id => matching.some(policy =>
      ['allow','unchanged'].includes(policy.decision) && policy.citations.some(citation => citation.source === id)));
    const currentNarrower = matching.some(policy => policy.decision === 'allow' &&
      policy.citations.some(citation => gap.sourceIds.includes(citation.source)) && !withinScope(policy.scope, query.where));
    const unchanged = reusable.some(item => item.role === role) && gap.sourceIds.every(id => matching.some(policy =>
      policy.decision === 'unchanged' && policy.citations.some(citation => citation.source === id)));
    if (!currentCovered || currentNarrower || matching.some(policy => policy.decision === 'unknown') ||
        !(unchanged || matching.some(policy => policy.decision === 'allow' && withinScope(policy.scope, query.where)))) {
      return { status:'unresolved', reason:'SOURCE_REVIEW_INCOMPLETE', role, field, policies:relevant };
    }
  }
  return { status:'supported', policies:relevant };
}

// Gather navigation targets only. The candidate role table is not evidence of
// authorization: every returned operation still needs its own independent
// source review and a passing, scoped runtime observation.
export function collectRoleGaps(previous, candidate, gap) {
  const role = gap?.role ?? gap?.roles?.[0];
  if (!role || !previous?.contract || !candidate?.verification || !Array.isArray(gap.sourceIds)) return [];
  const proof = candidate.verification;
  const scopes = scopesByScenario(proof);
  const gaps = [];
  for (const {group,id,before,after} of diffRules(previous,candidate)) {
    if (!['commands','queries'].includes(group) || !after?.roles?.includes(role) || before?.roles?.includes(role)) continue;
    const rule = `${group}.${id}`, oldRoles = before?.roles ?? [];
    const observed = (proof.scenarios ?? []).some(scene => {
      return (proof.passedIds ?? []).includes(scene.id) && scene.sources?.some(id => gap.sourceIds.includes(id)) &&
        scopedTo(scopes,scene.id,rule,role) && scene.steps.some(step =>
          (step.command ? `commands.${step.command}` : `queries.${step.query}`) === rule &&
          step.actor?.roles?.includes(role) && !step.actor.roles.some(item => oldRoles.includes(item)) &&
          step.expect?.status === 'ok' && (group === 'commands' || step.expect.rows?.length));
    });
    if (!observed || rule === gap.rule) gaps.push({rule,role,roles:[role],sourceIds:[...gap.sourceIds],
      ...(group === 'queries' && {entity:after.entity,fields:[...after.fields]})});
  }
  // Keep the guard's reported gap first; never invent an unreported rule.
  gaps.sort((a,b) => Number(b.rule === gap.rule) - Number(a.rule === gap.rule));
  return gaps.length && gaps[0].rule === gap.rule ? gaps.slice(0,12) : [];
}

const batchReviewPrompt = `你是独立来源复核员。只根据按时间顺序列出的用户原话和实际回答判断业务义务；问题、建议、候选角色表、执行成功、字段或接口名称都不能授予权限。operations 只是待核对的调用和公开字段/旧动作种类，不是实现、规则或授权。对每个操作及其角色，从全部 sources 逐条判断这条来源对该操作是 changed（改变有关规则）、preserved（明确保留相关规则或历史记录）、unrelated（经分析确实无关）还是 unknown（无法确定）；每条给真实逐字 quote 和具体 reason，不能因未提字段就假设无关，也不能漏掉历史或后续回答。changed 的具体影响须有政策或身份依据；若历史决定被后面的明确决定替换，可给该来源添加 supersededBy（后来的来源编号），并在后续政策或身份中核实替换决定。不要用这种关系掩盖仍有效的旧记录或其他范围。后来的明确改口只覆盖其适用范围，旧记录与新记录可不同；本人和他人、可见和不可见以及读取与执行必须分开。身份不能只看角色名称，新角色沿用旧主体授权要有证明身份的实答；旧执行权需有原有授权及旧动作效果的依据。逐项提取该操作受原话支持的 allow/deny/unknown 政策、记录范围 scope 和精确来源；查询列明真正支持的 fields，包括逐项考虑所有拟返回字段而不按名称猜；命令列明支持的 effects。scope 用 true 或只读表达式，例如本人记录 ["eq",["row","_createdBy"],["actor.id"]]。不同的允许范围分别列出；范围或字段未定不能猜。输出 JSON：{"reviews":[{"rule":"commands.x 或 queries.x","role":"角色","sources":[{"source":"s1","disposition":"changed|preserved|unrelated|unknown","quote":"逐字原句","reason":"此来源与此操作的具体关系","supersededBy":"可选，明确替换此决定的后续来源"}],"identity":[{"source":"s1","quote":"原句"}],"policies":[{"decision":"allow|deny|unknown","scope":true,"fields":["字段"],"effects":[{"op":"delete","entity":"实体"}],"source":"s1","quote":"原句"}]}]}。每个操作和角色一项，sources 必须完整；fields 仅查询填写，effects 仅命令填写。不要把本复核当作用户批准。`;

// A source is classified once per operation, while each field and write effect
// still needs its own grounded authorization. No model-generated policy is
// accepted without later runtime replay and preservation checks.
export async function reviewRoleBatch({ ask, candidate, previous, sources, gaps, reusable = {}, reusedSourceIds = {}, single = false, migrationFacts, refine = false }) {
  const operations = gaps.map(gap => {
    const isCommand = gap.rule.startsWith('commands.');
    const operation = candidate.contract[isCommand ? 'commands' : 'queries'].find(item => `${isCommand?'commands':'queries'}.${item.id}` === gap.rule);
    return operation && {rule:gap.rule,role:gap.role,kind:isCommand?'command':'query',
      ...(isCommand ? {effects:operation.effects?.map(({op,entity})=>({op,entity}))} : {entity:operation.entity,fields:[...operation.fields]})};
  });
  if (!gaps.length || operations.some(item => !item)) return {status:'unresolved',reason:'SOURCE_REVIEW_UNSUPPORTED'};
  const historicalReads=Object.fromEntries(gaps.filter(gap=>gap.rule.startsWith('queries.'))
    .map(gap=>[gap.rule,historicalRoleReads(previous,candidate,gap,sources)]));
  const input = {kind:single ? (operations[0].kind==='command' ? 'role-command-source-review' : 'role-source-review') : 'role-batch-source-review',
    sources:sources.map(({text,kind},i)=>({id:`s${i+1}`,text,...(kind==='question' && {kind})})).filter(s=>s.kind!=='question'),
    roles:[...candidate.contract.roles], entities:candidate.contract.entities.map(({id,fields})=>({id,fields:[...fields,...systemFields]})),
    operations, historicalReads, currentSourceIds:[...new Set(gaps.flatMap(gap=>gap.sourceIds))], historicalSourceIds:reusedSourceIds,
    ...(migrationFacts && {migrationFacts})};
  const historyPrompt=`\n历史读取 history 是已采用旧版、可重新执行且实际通过的只读记录：列出旧身份、旧字段、旧范围与当时原话，仅供理解旧事实，绝不自动授予新身份。若当前来源明确让新身份在某范围沿用旧主体的读取，请在 identity 中给 {source,quote,previousRole}，并可在 policies 中给 {decision:"inherit",history:"历史记录 id",scope,fields,source,quote}；fields 仅能取该历史实际包含的字段，scope 为当前来源支持的范围。新字段仍须单独依据原话判断。无明确身份和业务关系时不得继承，后续收回或范围缩小优先。`;
  const migrationPrompt=migrationFacts ? `\nmigrationFacts 是服务端对实际存量的一致副本执行真实布局迁移得到的数量、旧身份可见数量，以及新增字段的迁移默认值和候选新建/更新状态来源；不含私有行值。baselineVisibility 中 own/other 是该旧试用身份分别能看到的本人/他人记录数量，同一角色有不同试用身份；它们不说明新增身份的权限。迁移时新增字段为 null 只表示旧记录的空占位，不表示审核通过，也不自动授权展示该字段；须结合原话独立判断该占位是否属于可返回范围，不能判断时保持 unknown。所有统计只能说明数据和状态来源，不是角色授权、用户批准，也不能用候选动作或状态命名推断谁能看什么。分别从原话判断新身份、旧记录原可见范围、新记录可见范围与各字段；尤其不能仅因新角色存在或旧数据可被查询就赋权。对历史可见范围与新增主体，须结合完整原话判断当前主体是否属于当时保留范围：既不能只因为该角色旧版不存在就认定不可确定，也不能根据角色名称、存量统计或成功读取推断授权；原话确实不足时仍输出 unknown。若旧记录与新记录的授权确实不同，且对应字段 separated 为 true，可让该查询的每条 policy 加 cohort:"existing"|"created"|"all"，前两者还须给 discriminator:字段编号；scope 必须精确写该组内原话支持的条件，受限制的范围不能用 true 代替。existing 是迁移时已有的记录，created 是之后新建的记录，all 仅用于原话确实覆盖两组的政策。若 separated 不为 true 或无法确定范围，应输出 unknown，不能把候选值或存量数量当作政策。来源改变其他动作的执行条件、间接影响本操作的结果，不等于它改变本操作的读取授权；若原权限被明确保留，标 preserved 并说明，不能把其他动作的权利当成此查询的权利。只输出 operations 中明确列出的 rule 与 role 各一项，不要添加其他身份的复核；identity 只引用实际证明该身份与该操作有关的原话，不得引用被标为 unrelated 的来源。` : '';
  const raw = await ask('expectation',batchReviewPrompt+historyPrompt+migrationPrompt,structuredClone(input),0,{effort:'high',responseFormat:'json_object'});
  let result;
  try { result=parseUnique(raw); } catch { return {status:'unresolved',reason:'SOURCE_REVIEW_INVALID'}; }
  // Ignore unsolicited role/operation entries; only an exact, unique requested
  // pair is evaluated below, so extra text cannot supply another grant.
  if (!record(result) || !Array.isArray(result.reviews) || result.reviews.length < gaps.length || result.reviews.length > 64)
    return {status:'unresolved',reason:'SOURCE_REVIEW_INCOMPLETE'};
  const citation = item => record(item) && typeof item.quote === 'string' && item.quote.trim() &&
    input.sources.some(source=>source.id===item.source && source.text.includes(item.quote));
  const evaluate = gap => {
    const matches=result.reviews.filter(item=>item?.rule===gap.rule && item?.role===gap.role);
    if (matches.length!==1) return {status:'unresolved',reason:'SOURCE_REVIEW_INCOMPLETE',rule:gap.rule,role:gap.role};
    const review=matches[0], descriptor=operations.find(item=>item.rule===gap.rule && item.role===gap.role);
    const isCommand=descriptor.kind==='command';
    const operation=candidate.contract[isCommand?'commands':'queries'].find(item=>`${isCommand?'commands':'queries'}.${item.id}`===gap.rule);
    if (operation.impl || !Array.isArray(review.sources) || review.sources.length!==input.sources.length ||
        !Array.isArray(review.policies) || review.policies.length>256 || !Array.isArray(review.identity) ||
        review.sources.some(item=>!citation(item) || !['changed','preserved','unrelated','unknown'].includes(item.disposition) ||
          typeof item.reason!=='string' || !item.reason.trim()) ||
        input.sources.some(source=>review.sources.filter(item=>item.source===source.id).length!==1) ||
        review.identity.some(item=>!citation(item)) || review.policies.some(policy=>!citation(policy) ||
          !['allow','deny','unknown','inherit'].includes(policy.decision) ||
          (policy.decision!=='unknown' && (policy.scope===undefined || policy.scope===false)) ||
          (isCommand ? !isDeepStrictEqual(policy.effects,descriptor.effects) :
            !Array.isArray(policy.fields) || (!policy.fields.length && policy.decision!=='unknown') ||
            policy.fields.some(field=>!descriptor.fields.includes(field)))))
      return {status:'unresolved',reason:'SOURCE_REVIEW_UNGROUNDED',rule:gap.rule,role:gap.role};
    if (review.sources.some(item=>item.disposition==='unknown'))
      return {status:'unresolved',reason:'SOURCE_REVIEW_INCOMPLETE',rule:gap.rule,role:gap.role};
    if (review.sources.some(item=>item.disposition==='unrelated' &&
        (review.policies.some(policy=>policy.source===item.source) || review.identity.some(identity=>identity.source===item.source))))
      return {status:'unresolved',reason:'SOURCE_REVIEW_INCONSISTENT',rule:gap.rule,role:gap.role};
    if (review.sources.some(item=>item.disposition==='changed' &&
        !review.policies.some(policy=>policy.source===item.source) && !review.identity.some(identity=>identity.source===item.source) &&
        !(!gap.sourceIds.includes(item.source) && (historicalReads[gap.rule] ?? []).some(history=>
          history.sources.includes(item.source) && (review.policies.some(policy=>policy.decision==='inherit' && policy.history===history.id) ||
            review.identity.some(identity=>gap.sourceIds.includes(identity.source)) &&
            review.policies.some(policy=>policy.decision==='allow' && gap.sourceIds.includes(policy.source))))) &&
        !(typeof item.supersededBy==='string' &&
          input.sources.findIndex(source=>source.id===item.supersededBy)>input.sources.findIndex(source=>source.id===item.source) &&
          review.policies.some(policy=>policy.source===item.supersededBy))))
      return {status:'unresolved',reason:'SOURCE_REVIEW_INCOMPLETE',rule:gap.rule,role:gap.role};
    if (isCommand && (!(reusable[gap.rule] ?? []).some(item=>item.role===gap.role) ||
        !review.identity.some(item=>gap.sourceIds.includes(item.source)) ||
        !review.policies.some(policy=>policy.decision==='allow' && withinScope(policy.scope,operation.guard) &&
          (reusedSourceIds[gap.rule]?.[gap.role] ?? []).includes(policy.source))))
      return {status:'unresolved',reason:'HISTORICAL_COMMAND_UNAVAILABLE',rule:gap.rule,role:gap.role};
    if (review.policies.some(policy=>policy.decision==='inherit' && (isCommand ||
      !(historicalReads[gap.rule] ?? []).some(history=>history.id===policy.history &&
        policy.fields.every(field=>history.fields.includes(field)) && withinScope(history.scope,policy.scope) &&
        review.identity.some(identity=>identity.previousRole===history.previousRole && gap.sourceIds.includes(identity.source)) &&
        gap.sourceIds.includes(policy.source)))))
      return {status:'unresolved',reason:'HISTORICAL_READ_UNAVAILABLE',rule:gap.rule,role:gap.role};
    const cohortMode=review.policies.some(policy=>policy.cohort!==undefined || policy.discriminator!==undefined);
    if (cohortMode && (isCommand || !migrationFacts || !review.identity.some(item=>gap.sourceIds.includes(item.source))))
      return {status:'unresolved',reason:'SOURCE_REVIEW_INCOMPLETE',rule:gap.rule,role:gap.role};
    const dimensions=isCommand ? [undefined] : descriptor.fields;
    for (const field of dimensions) {
      if (cohortMode) {
        const coverage=cohortCoverage({policies:review.policies,sources:input.sources,contract:candidate.contract,
          entity:operation.entity,role:gap.role,field,where:operation.where,migrationFacts});
        if (coverage.status!=='supported') return {status:coverage.status,
          reason:'SOURCE_REVIEW_INCOMPLETE',rule:gap.rule,role:gap.role,field};
        continue;
      }
      let granted=false;
      for (const source of input.sources) {
        const policies=review.policies.filter(policy=>policy.source===source.id &&
          (isCommand || policy.fields.includes(field) || policy.decision==='unknown' && !policy.fields.length));
        const scope=isCommand ? operation.guard : operation.where;
        if (policies.some(policy=>policy.decision==='unknown' && (policy.scope===undefined || !disjoint(policy.scope,scope))))
          return {status:'unresolved',reason:'SOURCE_REVIEW_INCOMPLETE',rule:gap.rule,role:gap.role,field};
        const denial=policies.some(policy=>policy.decision==='deny' && !disjoint(policy.scope,scope));
        const allowed=policies.filter(policy=>['allow','inherit'].includes(policy.decision));
        if (denial) granted=false;
        else if (allowed.length) granted=allowed.some(policy=>withinScope(policy.scope,scope));
      }
      if (!granted) {
        const conflicts=review.policies.some(policy=>policy.decision==='deny' && (isCommand || policy.fields.includes(field)) &&
          !disjoint(policy.scope,isCommand?operation.guard:operation.where));
        return {status:conflicts?'conflict':'unresolved',reason:'SOURCE_REVIEW_INCOMPLETE',rule:gap.rule,role:gap.role,field};
      }
    }
    return {status:'supported',rule:gap.rule,role:gap.role,review};
  };
  let outcomes=gaps.map(evaluate), issue=outcomes.find(item=>item.status!=='supported');
  let initialReviews, refinement;
  if (refine && issue) {
    // Ask only about unlinked changed sources and explicitly unknown single
    // fields in an otherwise grounded operation. A follow-up cannot invent a
    // policy for another operation, change a scope, or erase a denial.
    const pending=gaps.flatMap(gap=>{
      const outcome=outcomes.find(item=>item.rule===gap.rule && item.role===gap.role);
      if (outcome?.reason!=='SOURCE_REVIEW_INCOMPLETE') return [];
      const review=result.reviews.find(item=>item.rule===gap.rule && item.role===gap.role);
      if (!review || !Array.isArray(review.sources) || !Array.isArray(review.policies) || !Array.isArray(review.identity)) return [];
      const common={rule:gap.rule,role:gap.role};
      return [
        ...review.sources.filter(item=>item.disposition==='changed' && !item.supersededBy &&
          !review.policies.some(policy=>policy.source===item.source) && !review.identity.some(identity=>identity.source===item.source))
          .map(item=>({...common,kind:'source',source:item.source,quote:item.quote})),
        ...review.policies.filter(policy=>policy.decision==='unknown' && policy.fields?.length===1)
          .map(policy=>({...common,kind:'field',source:policy.source,field:policy.fields[0],
            ...(policy.cohort && {cohort:policy.cohort}),...(policy.discriminator && {discriminator:policy.discriminator})})),
      ];
    });
    if (pending.length && pending.length<=24) {
      const focusKeys=new Set(pending.map(item=>`${item.rule}\0${item.role}`));
      const focusOperations=operations.filter(item=>focusKeys.has(`${item.rule}\0${item.role}`));
      const otherOperations=[...candidate.contract.commands.map(item=>`commands.${item.id}`),
        ...candidate.contract.queries.map(item=>`queries.${item.id}`)];
      const focusedFacts=migrationFacts && {method:migrationFacts.method,entities:(migrationFacts.entities ?? [])
        .filter(entity=>focusOperations.some(operation=>operation.entity===entity.entity))
        .map(entity=>({entity:entity.entity,records:entity.records,fields:entity.fields.filter(field=>
          pending.some(item=>item.kind==='field' && (item.field===field.field || item.discriminator===field.field)))}))};
      const focusInput={kind:'role-review-follow-up',sources:input.sources,operations:focusOperations,pending,otherOperations,
        ...(focusedFacts && {migrationFacts:focusedFacts})};
      const prompt=`你是独立业务核验者，只裁决 pending 中列出的未决项；其他操作、角色、字段、旧结论均不重写。sources 是按时间排列的用户原话和实答，operations 只说明待核对的调用及返回字段，不代表授权；otherOperations 仅提供动作编号，不代表任何动作有权执行。来源标 changed 但没有该操作的依据时，分别指出它实际改变了哪个其他操作 affectedRule、原话依据 quote、以及对当前操作权限是 unrelated、preserved 还是 unknown；变更另一个动作的条件、结果或执行权，不自动改变当前查询的读取权。无法确定填 unknown。字段未决项只判断给定来源是否明确支持、禁止还是无法确定该角色在对应范围读取这个字段：allow、deny 或 unknown。旧记录新增字段的 null 是数据迁移事实，不自动赋权，不代表审核结果；仅当原话确实支持返回这个空结果而非披露一项未授权事实时才能 allow，有明确禁止、值不唯一或依据不足须 deny 或 unknown。basis 对直接依据原话的判断填 source，对空结果的判断填 empty，不确定填 unknown。不得依据候选运行成功、名称或模型建议授权。每项附逐字 quote 和简短 reason，不得添加范围、身份、政策或其他字段。只输出 JSON：{"sources":[{"rule":"...","role":"...","source":"s1","relation":"unrelated|preserved|unknown","affectedRule":"commands.x","quote":"...","reason":"..."}],"fields":[{"rule":"...","role":"...","source":"s1","field":"...","decision":"allow|deny|unknown","basis":"source|empty|unknown","quote":"...","reason":"..."}]}。不能把复核作为用户批准。`;
      initialReviews=structuredClone(result.reviews);
      try {
        const followRaw=await ask('expectation',prompt,structuredClone(focusInput),0,
          {effort:'low',lockEffort:true,responseFormat:'json_object'});
        try { refinement=parseUnique(followRaw); } catch { refinement={invalid:true}; }
      } catch (error) {
        if (error?.code==='STALE_BASE' || error?.code==='REQUEST_STOPPED') throw error;
        refinement={error:['MODEL_ERROR','ROLE_REVIEW_BUDGET_EXHAUSTED','TOKEN_LIMIT','CALL_LIMIT'].includes(error?.code)
          ? error.code : 'FOLLOW_UP_FAILED'};
      }
      const exact=(item,keys)=>record(item) && isDeepStrictEqual(Object.keys(item).sort(),[...keys].sort());
      const key=item=>`${item.rule}\0${item.role}\0${item.source}\0${item.field ?? ''}`;
      const expectedSources=pending.filter(item=>item.kind==='source'), expectedFields=pending.filter(item=>item.kind==='field');
      const unique=(answers,expected)=>answers.length===expected.length &&
        expected.every(item=>answers.filter(answer=>key(answer)===key(item)).length===1);
      const valid=record(refinement) && exact(refinement,['sources','fields']) && Array.isArray(refinement.sources) &&
        Array.isArray(refinement.fields) && unique(refinement.sources,expectedSources) && unique(refinement.fields,expectedFields) &&
        refinement.sources.every(item=>exact(item,['rule','role','source','relation','affectedRule','quote','reason']) &&
          ['unrelated','preserved','unknown'].includes(item.relation) && otherOperations.includes(item.affectedRule) &&
          item.affectedRule!==item.rule && citation(item) && typeof item.reason==='string' && item.reason.trim()) &&
        refinement.fields.every(item=>exact(item,['rule','role','source','field','decision','basis','quote','reason']) &&
          ['allow','deny','unknown'].includes(item.decision) && ['source','empty','unknown'].includes(item.basis) &&
          (item.decision!=='allow' || item.basis!=='unknown') && citation(item) && typeof item.reason==='string' && item.reason.trim() &&
          (item.decision!=='allow' || item.basis!=='empty' || (()=>{
            const pendingField=expectedFields.find(entry=>key(entry)===key(item));
            const descriptor=focusOperations.find(entry=>entry.rule===item.rule && entry.role===item.role);
            const entity=migrationFacts?.entities?.find(entry=>entry.entity===descriptor?.entity);
            const field=entity?.fields?.find(entry=>entry.field===item.field);
            return migrationFacts?.method==='isolated-layout-transfer' && pendingField?.cohort==='existing' &&
              pendingField.discriminator===item.field && Number.isSafeInteger(entity?.records) && entity.records>0 &&
              field?.separated===true && field.migrated?.source==='added-field-default' && field.migrated.value===null &&
              field.migrated.verifiedRows===entity.records;
          })()));
      if (valid) {
        result=structuredClone(result);
        for (const item of refinement.sources) {
          if (item.relation==='unknown') continue;
          const review=result.reviews.find(entry=>entry.rule===item.rule && entry.role===item.role);
          const original=review.sources.find(entry=>entry.source===item.source);
          original.disposition=item.relation; original.reason=item.reason;
        }
        for (const item of refinement.fields) {
          if (item.decision==='unknown') continue;
          const review=result.reviews.find(entry=>entry.rule===item.rule && entry.role===item.role);
          const original=review.policies.find(policy=>policy.source===item.source && policy.decision==='unknown' &&
            policy.fields?.length===1 && policy.fields[0]===item.field);
          original.decision=item.decision; original.quote=item.quote;
        }
        outcomes=gaps.map(evaluate); issue=outcomes.find(item=>item.status!=='supported');
      }
    }
  }
  const audit=initialReviews ? {initialReviews,assessedReviews:structuredClone(result.reviews),refinement} : {};
  return issue ? {...issue,outcomes,...audit} : {status:'supported',reviews:outcomes.map(item=>item.review),outcomes,...audit};
}

// Single-operation recovery uses the same source disposition protocol. Older
// integrations returning the stricter per-field format remain supported; the
// fallback reuses the same response and never makes a second model call.
export async function reviewRoleOperation({ask,candidate,previous,sources,gap,reusable,reusedSourceIds,migrationFacts,refine=false}) {
  let raw;
  const roleGap={...gap,role:gap.role ?? gap.roles[0]};
  const result=await reviewRoleBatch({ask:async (...args)=>(raw=await ask(...args)),candidate,previous,sources,
    gaps:[roleGap],reusable:{[gap.rule]:reusable},reusedSourceIds:{[gap.rule]:reusedSourceIds},single:true,migrationFacts,refine});
  let legacy;
  try { legacy=parseUnique(raw); } catch { return result; }
  if (!Array.isArray(legacy?.policies) || Array.isArray(legacy?.reviews)) return result;
  const replay=async()=>raw;
  return gap.rule.startsWith('commands.')
    ? reviewCommandSources({ask:replay,candidate,sources,gap,reusable,reusedSourceIds})
    : reviewRoleSources({ask:replay,candidate,sources,gap,reusable});
}
