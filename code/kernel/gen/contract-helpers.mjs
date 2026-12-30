import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parseUnique } from '../parse-unique.mjs';
import { validValue, validateContract } from '../runtime/contract.mjs';
import { replay } from '../runtime/replay.mjs';
import { authoredTimeDiagnostic } from './contract-time.mjs';
import { productDesign } from './design.mjs';
import { displayLabels } from './labels.mjs';
import { diffRules } from './change.mjs';
import { targetAvailabilityDiagnostic } from './action-availability.mjs';
import { normalizeAiDefaults, sameBusinessDecision } from './product-review.mjs';
import { applyRuleEdits, splitTurn } from './route-turn.mjs';
import { mergeDesigns } from './cold-start-decomposer.mjs';
import { buildImpactGraph, compileContractDelta, mergeDeltaLabels } from '../dsl/index.mjs';
import { deriveScopeEvidence } from './scope-evidence.mjs';
import { readRoleContinuity } from './role-continuity.mjs';

export const nonempty = s => typeof s === 'string' && s.trim().length > 0;
export const problem = (code, details) => Object.assign(new Error(code), { code, ...details });
export const save = (dir, name, data) => writeFileSync(join(dir, name), JSON.stringify(data, null, 2) + '\n');

// Stage only explicitly bound, schema-validated names. Each revision replays its own sources.
export function materialize(dir, contract, files) {
  const names = new Set([...contract.commands, ...contract.queries].flatMap(op => op.impl ? [op.impl.extern] : []));
  if (!files || typeof files !== 'object' || Array.isArray(files) || Object.keys(files).length !== names.size ||
    [...names].some(name => !Object.hasOwn(files, name) || !nonempty(files[name]))) throw problem('EXTERN_MISMATCH');
  const externDir = join(dir, 'extern');
  if (names.size) {
    mkdirSync(externDir, { recursive: true });
    for (const name of names) writeFileSync(join(externDir, `${name}.mjs`), files[name]);
  }
  return externDir;
}

// Preserve a clipped first response so we can route a partial question card to its own revision.
export async function receive(ask, stage, prompt, data, retry, trackCall, extraOptions) {
  let callId;
  const merged = (trackCall || extraOptions)
    ? { ...(extraOptions ?? {}), ...(trackCall && { onCallId: id => { callId = id; } }) }
    : undefined;
  const tracking = merged && Object.keys(merged).length ? [merged] : [];
  try {
    const raw = await ask(stage, prompt, data, retry, ...tracking);
    return { raw, callId };
  }
  catch (error) {
    if (error.code !== 'OUTPUT_TRUNCATED') throw error;
    return { raw: error.previousOutput, truncation: error };
  }
}

export async function checked({ ask, stage, failurePrefix = stage, prompt, retryPrompt = prompt, dir, data, first, parse = JSON.parse, check, trackCall, extraOptions, attemptOffset = 0, maxRetries = 1, invalidCode = `${stage.toUpperCase()}_INVALID` }) {
  let previousOutput, failure;
  for (let retry = 0; retry <= maxRetries; retry++) {
    let response = first;
    if (retry || first === undefined) {
      const wasTruncated = failure?.code === 'OUTPUT_TRUNCATED';
      const retryData = retry
        ? {
            ...data,
            ...(wasTruncated ? {} : { previousOutput }),
            failure,
          }
        : data;
      const retryOpts = wasTruncated
        ? { ...(extraOptions ?? {}), effort: extraOptions?.lockEffort === true && extraOptions.effort ? extraOptions.effort : 'low' }
        : extraOptions;
      const retryInstruction = wasTruncated
        ? `${retryPrompt}\n【紧凑输出要求】请直接输出单行紧凑 JSON（无需换行缩进），保持最小必要测试场景（每实体 1-2 个关键场景），禁止冗长描述，确保一次性完整输出 contract（含 entities/commands/queries/invariants/gaps/sources/scenarios）、labels 与 design。`
        : (retry ? retryPrompt : prompt);
      try { response = await receive(ask, stage, retryInstruction, retryData, retry, trackCall, retryOpts); }
      catch (error) {
        // The first candidate already failed even if a revision could not be obtained.
        if (retry) error.failedStage = stage;
        throw error;
      }
    }
    const attempts = attemptOffset + retry + 1;
    const { raw, truncation } = response;
    try {
      if (truncation) throw truncation;
      return { ...await check(parse(raw), attempts), attempts, ...(response.callId && { callId: response.callId }) };
    } catch (e) {
      if (e.syscall) throw e;
      failure = e.diagnostic ?? (e.code === 'OUTPUT_TRUNCATED'
        ? { code: 'OUTPUT_TRUNCATED', reason: '上一次输出因长度限制被截断，请减少思考并直接输出完整精简的紧凑 JSON 结果（务必包含完整的 queries 和 scenarios）。' }
        : (stage === 'ui' && e.code === 'UI_RECORD_PROJECTION' ? { code: e.code } : String(e)));
      previousOutput = raw;
      save(dir, `${failurePrefix}-failure-${attempts}.json`, { failure, previousOutput });
      // Redrawing the same contract cannot supply a missing query projection.
      if (retry >= maxRetries || (stage === 'ui' && failure?.code === 'UI_RECORD_PROJECTION')) throw problem(invalidCode, { attempts, failure });
    }
  }
}

// A detail read can explain a target failure only for the same person, key
// and database state. Never use another person's read to infer eligibility.
export function targetDiagnostic(contract, scenario, report, index) {
  const { expected, actual } = report.steps[index];
  const { actor, command, input } = scenario.steps[index];
  if (!command || (expected.code !== 'TARGET' && actual.code !== 'TARGET')) return;
  const op = contract.commands.find(op => op.id === command);
  const target = op?.target;
  if (!target || !Number.isSafeInteger(input?.[target.by])) return;
  const { entity, by } = target, id = input[by];
  const candidates = contract.queries.filter(q => q.entity === entity && q.roles.some(role => actor.roles.includes(role)));
  const queries = candidates.map(q => q.id);
  const observations = [];
  for (let j = index - 1; j >= 0; j--) {
    const step = scenario.steps[j], outcome = report.steps[j].actual;
    if (step.command && outcome.status === 'ok') break;
    if (step.id !== id || !queries.includes(step.query) || outcome.status !== 'ok' ||
        Object.keys(step.input ?? {}).length || !isDeepStrictEqual(step.actor, actor)) continue;
    observations.unshift({ step: j + 1, query: step.query, visible: outcome.rows.length > 0 });
  }
  let queryInputs;
  if (actual.code === 'TARGET') {
    // Match relatedContext and caps: a resolved null is passed through, while
    // a required form field with no default is absent before selection.
    const submitted = Object.fromEntries(op.input.map(f => [f.id, Object.hasOwn(input, f.id) ? input[f.id] : f.default ?? null]));
    const known = Object.fromEntries(op.input.filter(f => f.id === by || !f.required || Object.hasOwn(f, 'default'))
      .map(f => [f.id, f.id === by ? id : f.default ?? null]));
    function gaps(query, args) {
      const missing = [], invalid = [];
      for (const f of query.input ?? []) {
        const value = Object.hasOwn(args, f.id) ? args[f.id] : f.default ?? null;
        if (validValue(f, value)) continue;
        (value === null ? missing : invalid).push(f.id);
      }
      return { missing, invalid };
    }
    const inputs = candidates.map(q => ({ query: q.id, command: gaps(q, submitted), caps: gaps(q, known) }));
    if (inputs.some(({ command, caps }) => command.missing.length || command.invalid.length || caps.missing.length || caps.invalid.length)) {
      queryInputs = inputs;
    }
  }
  const hint = '按原话先核对该身份在这一步是否还应看到该编号。输入和角色通过后，目标不存在或不再可见时先拒绝 TARGET，只有目标仍可见时才检查 GUARD。若原话要求隐藏，保留拒绝和读取断言，核对自测拒绝码。';
  const inputHint = 'queryInputs 逐条列出角色允许的同实体查询。command 核对本次实参，caps 核对打开表单前的入参。missing 或 invalid 指出缺失或不符合查询要求的参数。两者为空只说明参数可用，仍须检查该行是否可见。若原话要求可见，在命令中声明并传入该人实际能取得的同名参数，或在既有可见范围内提供可用的查询。表单提交才有的值不能让 cmd.ids 先列出目标，须有一条凭目标键和当时已知条件即可核验的读取路径。';
  return {
    target: { entity, id, queries, observations, ...(queryInputs && { queryInputs }) },
    hint: hint + (queryInputs ? inputHint : '若原话要求可见，核对该查询是否正确落实了原有可见条件。') + '保留角色、行条件和读取范围。',
  };
}

// Diagnose the first divergence in each independent scenario. Later outcomes can
// depend on a failed write. Preserve all assertions and never infer the right answer.
export function replayFailure(report, contract, changes, previousContract) {
  const conflicts = [];
  let first;
  for (const [i, scenario] of report.scenarios.entries()) {
    if (scenario.passed) continue;
    const step = scenario.steps.findIndex(s => !s.passed);
    const probe = contract.scenarios[i].steps[step];
    const key = scenario.id;
    first ??= { scenario: key, step, ...scenario.steps[step] };
    const origin = changes && !Object.hasOwn(changes, key) ? 'previous' : 'submitted';
    const path = changes ? `scenarios.${key}.steps[${step}]` : `scenarios[${i}].steps[${step}]`;
    const query = contract.queries.find(item => item.id === probe.query);
    const previousFields = new Set(previousContract?.entities.find(item => item.id === query?.entity)?.fields.map(field => field.id) ?? []);
    const missingFields = changes && query && Array.isArray(probe.expect?.rows) && probe.expect.rows.length
      ? query.fields.filter(field => !field.startsWith('_') && !previousFields.has(field) &&
        probe.expect.rows.some(row => !Object.hasOwn(row, field))) : [];
    conflicts.push({
      key, origin, path, call: probe.command ?? probe.query,
      ...(missingFields.length && { unassertedAddedFields:missingFields }),
      ...targetDiagnostic(contract, contract.scenarios[i], scenario, step),
      ...(conflicts.length && scenario.steps[step]),
    });
  }
  const reason = conflicts.some(c => c.origin === 'previous')
    ? 'previous 中的旧自测仍然生效。新编号不会覆盖原编号。若本次原话明确改了预期，按原编号完整更新受影响的自测，保留其余步骤和反例。否则修正规则，不能照抄实测结果。'
    : '逐项核对原话和各场景的首次分歧，保留所有未改变的约束和反例。';
  return { ...first, conflicts, reason };
}

// Studio alone can receive a non-business follow-up. Never let a declaration
// or a partial update get silently thrown away alongside a control response.
export const followUp = `
在已有版本的对话中，先区分用户意图。仅询问当前规则或用法时，只返回 {"feedback":"answer","reply":"简短直接的业务回答"}，用用户的语言，依据已有规则，不推测实时记录、不声称操作已执行。仅调整外观、文案或排版时，返回 {"feedback":"appearance"}。仅限局部改色、字号、间距等不涉及结构、交互和逻辑的小改动，可返回 {"feedback":"appearance","cosmetic":true}。重新设计、改变布局或不确定时省略 cosmetic。涉及权限、可见范围、流程、数据、计算或操作变化时仍按原要求输出业务变更或问题卡。若同时要求调整界面，在业务对象顶层另加 refreshUi:true。`;

export function conversationResult(first) {
  if (!first || first.truncation) return;
  let value;
  try { value = parseUnique(first.raw); } catch { return; }
  if (!value || !Object.hasOwn(value, 'feedback')) return;
  const size = Object.keys(value).length;
  if (value.feedback === 'appearance') {
    if (size === 1) return { presentationOnly: true };
    if (size === 2 && typeof value.cosmetic === 'boolean') return { presentationOnly: true, cosmetic: value.cosmetic };
  }
  if (value.feedback === 'answer' && size === 2 && nonempty(value.reply)) return { reply: value.reply.trim() };
  throw problem('INVALID_FEEDBACK');
}

// Only these roots hold one boolean expression. A one-element list around
// a prefix expression is redundant here, but not in ensures or in payloads.
// The strict compiler must identify that exact error and accept every edit
// together. Keep the original diagnostic for all other failures.
export function validateAuthoredContract(contract, output, dir, attempt) {
  try { return validateContract(contract); }
  catch (error) {
    // One correction must be enough to check both sides of a related insert.
    // Report the actual bindings without silently rewriting any predicate.
    if (error.code === 'EXPRESSION' && error.diagnostic?.reason?.startsWith('row ')) {
      const op = contract.commands.find(c => error.path?.startsWith(c.id + '.'));
      const inserted = op?.effects?.filter(e => e.op === 'insert' && e.entity !== op.target?.entity).map(e => e.entity);
      if (op?.target && inserted?.length) {
        error.diagnostic.rowScope = { target: op.target.entity, inserted, resultIdFrom: op.target.by };
        error.diagnostic.hint = '请同时核对 guard、set 和 ensures 中所有 row。顶层始终是目标，成功编号也是目标编号。新增行字段需在集合内读取并核对关联键。只有集合内用深度 1 引用紧邻外层，集合外不要加深度。保留全部业务条件和断言。';
      }
      throw error;
    }
    if (error.diagnostic && /\.actor(?:\.roles(?:\[\d+\])?)?$/u.test(error.path ?? '')) {
      error.diagnostic.declaredRoles = contract.roles;
      error.diagnostic.hint = '每一步 actor.roles 必须是非空的已声明角色数组。保留所有真实的授权、拒绝和例外。若只有一种许可身份，不凭空增加角色测试越权，以原话的实际业务限制验证拒绝。';
    }
    if (error.code === 'CONTRACT' && error.path && !error.path.startsWith('$')) {
      const time = authoredTimeDiagnostic(contract, error.path);
      if (time) {
        error.diagnostic = time;
        throw error;
      }
    }
    if (error.code !== 'CONTRACT' || !error.path?.endsWith('[0]')) throw error;
    const roots = { commands: 'guard', queries: 'where', invariants: 'check' };
    const paths = [], corrected = structuredClone(contract);
    for (const [group, key] of Object.entries(roots)) {
      if (!Array.isArray(corrected[group])) throw error;
      for (const [index, op] of corrected[group].entries()) {
        const root = op?.[key];
        if (!Array.isArray(root) || root.length !== 1 || !Array.isArray(root[0]) || typeof root[0][0] !== 'string') continue;
        paths.push('$.' + group + '[' + index + '].' + key);
        op[key] = root[0];
      }
    }
    if (!paths.includes(error.path.slice(0, -3))) throw error;
    try { validateContract(corrected); } catch { throw error; }
    save(dir, 'contract-normalization-' + attempt + '.json', { paths, failure: error.diagnostic, previousOutput: output });
    return corrected;
  }
}

const OP_SCOPED_REJECTION_CODES = new Set(['ROLE', 'TARGET', 'GUARD', 'TYPE', 'MODIFIES', 'ENSURES']);

// Normalizes an unambiguous authoring typo where `expect.ruleId` repeats the rejection
// code literal (e.g. `code: "GUARD", ruleId: "GUARD"`) instead of the invoked op ID.
// Never alters `INVARIANT` rejections, status/code, or any real mismatched rule ID.
export function normalizeScenarioRejectionRuleIds(contract) {
  const declaredIds = new Set([
    ...(contract.commands ?? []).map(c => c.id),
    ...(contract.queries ?? []).map(q => q.id),
    ...(contract.invariants ?? []).map(i => i.id),
  ]);
  const fixed = [];
  for (const [i, scenario] of (contract.scenarios ?? []).entries()) {
    for (const [j, { command, query, expect }] of (scenario.steps ?? []).entries()) {
      const opId = command ?? query;
      if (!opId || !expect || expect.status === 'ok') continue;
      if (!OP_SCOPED_REJECTION_CODES.has(expect.code)) continue;
      if (expect.ruleId === expect.code && !declaredIds.has(expect.ruleId)) {
        expect.ruleId = opId;
        fixed.push({ path: `scenarios[${i}].steps[${j}].expect.ruleId`, from: expect.code, id: opId });
      }
    }
  }
  return fixed;
}

// For a TYPE rejection the runtime always cites the operation receiving the
// input. Bind missing ids before replay, without inspecting any observed value.
// Other rejection types may cite different rules, e.g. a shared invariant.
export function bindTypeAssertions(contract, dir, attempt) {
  const bindings = [];
  for (const [i, scenario] of contract.scenarios.entries()) {
    for (const [j, { command, query, expect }] of scenario.steps.entries()) {
      if (expect.status !== 'invalid' || expect.code !== 'TYPE' || Object.hasOwn(expect, 'ruleId')) continue;
      expect.ruleId = command ?? query;
      bindings.push({ path: 'scenarios[' + i + '].steps[' + j + '].expect.ruleId', id: expect.ruleId });
    }
  }
  bindings.push(...normalizeScenarioRejectionRuleIds(contract));
  if (bindings.length) save(dir, 'assertion-bindings-' + attempt + '.json', bindings);
}

// The live store never receives scenario.initial. Only reject a missing path we can
// prove structurally. Existing tables, extern writes and guarded inserts may be usable.
export function missingCreationPaths(contract, previous) {
  const reachable = new Set(previous?.contract?.entities?.map(e => e.id));
  let size;
  do {
    size = reachable.size;
    for (const op of contract.commands) {
      if (op.target && !reachable.has(op.target.entity)) continue;
      for (const effect of op.effects ?? []) if (effect.op === 'insert') reachable.add(effect.entity);
      if (op.impl) for (const key of op.modifies) reachable.add(key.split('.')[0]);
    }
  } while (reachable.size > size);
  const missing = new Map();
  for (const { id, target } of contract.commands) {
    if (!target || reachable.has(target.entity)) continue;
    if (!missing.has(target.entity)) missing.set(target.entity, []);
    missing.get(target.entity).push(id);
  }
  return Array.from(missing, ([entity, commands]) => ({ entity, commands }));
}

export function checkCreationPaths(contract, previous) {
  const targets = missingCreationPaths(contract, previous);
  if (!targets.length) return;
  throw problem('NO_CREATION_PATH', {
    diagnostic: {
      code: 'NO_CREATION_PATH',
      targets,
      hint: '场景 initial 只用于测试。真实空库中这些目标无法创建。请为授权身份提供从首次业务动作开始的创建路径，用无 initial 的场景验证首次写入、读取和后续操作。保留业务限制，勿伪造初始数据或为此放开权限。',
    },
  });
}

// A page cannot recover a row key from an input name. Only prove absence:
// any shared role and matching projection can work, including an extern read.
export function missingTargetProjections(contract) {
  const missing = [];
  for (const { id, roles, target } of contract.commands) {
    if (!target) continue;
    const queries = contract.queries.filter(q => q.entity === target.entity && q.where !== false && q.roles.some(r => roles.includes(r)));
    if (!queries.some(q => q.fields.includes('_id'))) {
      missing.push({ command: id, ...target, queries: queries.map(q => q.id) });
    }
  }
  return missing;
}

export function mergeAiDefaults(previousDefaults, authoredDefaults, revokeDefault, options = {}) {
  const byId = new Map();
  for (const item of normalizeAiDefaults(previousDefaults, { limit: 32 })) {
    byId.set(item.id.toLowerCase(), { ...item });
  }
  const reacceptedSet = options?.reacceptedIds instanceof Set
    ? new Set([...options.reacceptedIds].map(v => String(v).trim().toLowerCase()))
    : Array.isArray(options?.reacceptedIds)
      ? new Set(options.reacceptedIds.map(v => String(v).trim().toLowerCase()))
      : new Set();
  const isReaccepted = (existing, incoming) => {
    if (!reacceptedSet.size) return false;
    const keys = [existing?.id, incoming?.id, existing?.subject, incoming?.subject, existing?.scope?.subject, incoming?.scope?.subject]
      .filter(v => typeof v === 'string' && v.trim())
      .map(v => v.trim().toLowerCase());
    return keys.some(k => reacceptedSet.has(k));
  };
  for (const item of normalizeAiDefaults(authoredDefaults, { limit: 32 })) {
    const key = item.id.toLowerCase();
    const direct = byId.get(key);
    let matchedKey = direct ? key : null;
    let existing = direct ?? null;
    if (!existing || !sameBusinessDecision(existing, item)) {
      for (const [k, candidate] of byId.entries()) {
        if (sameBusinessDecision(candidate, item)) {
          matchedKey = k;
          existing = candidate;
          break;
        }
      }
    }
    const wasRejected = Boolean(existing && (existing.active === false || existing.decisionStatus === 'rejected'));
    const sameDecision = Boolean(existing && sameBusinessDecision(existing, item));
    if (wasRejected && sameDecision) {
      if (isReaccepted(existing, item)) {
        byId.set(matchedKey, {
          ...existing,
          ...item,
          id: existing.id,
          origin: 'user',
          active: true,
          decisionStatus: 'accepted',
        });
      } else {
        // Model output (even claiming origin:'user'/accepted or changing id/label/summary)
        // must NEVER resurrect an explicitly rejected business decision.
        byId.set(matchedKey, {
          ...existing,
          active: false,
          decisionStatus: 'rejected',
        });
      }
      continue;
    }
    byId.set(key, { ...item });
  }
  if (revokeDefault?.id) {
    const key = String(revokeDefault.id).trim().toLowerCase();
    let existing = byId.get(key);
    if (!existing) {
      for (const candidate of byId.values()) {
        if (sameBusinessDecision(candidate, revokeDefault)) {
          existing = candidate;
          break;
        }
      }
    }
    if (existing) {
      existing.active = false;
      existing.decisionStatus = 'rejected';
    } else if (typeof revokeDefault.id === 'string' && revokeDefault.id.trim()) {
      const normalized = normalizeAiDefaults([{
        id: revokeDefault.id,
        label: revokeDefault.label || revokeDefault.id,
        summary: revokeDefault.summary || revokeDefault.label || revokeDefault.id,
        ruleRefs: revokeDefault.ruleRefs ?? [],
        ...(revokeDefault.subject && { subject: revokeDefault.subject }),
        ...(revokeDefault.scope && { scope: revokeDefault.scope }),
        decisionStatus: 'rejected',
        active: false,
      }], { limit: 1 });
      if (normalized[0]) byId.set(key, normalized[0]);
    }
  }
  return [...byId.values()];
}

export function finalizeCandidate(dir, initial, result) {
  if (result.contract !== initial.contract) {
    save(dir, 'contract-before-alignment.json', initial.contract);
    save(dir, 'replay-before-alignment.json', initial.report);
    save(dir, 'contract.json', result.contract);
    save(dir, 'replay.json', result.report);
  }
  if (result.design) save(dir, 'design.json', result.design);
  return materialize(dir, result.contract, result.extern);
}

export function changedRuleScopes(before, after) {
  return before ? diffRules(before, after).map(({ group, id }) => `${group}.${id}`) : [];
}

export function routeFacts(previous, rules, route) {
  return {
    targets: [rules.length ? 'rules' : 'contract', 'verification', route?.view?.edits ? 'style' : 'view',
      ...(route?.reply ? ['answer'] : []), ...rules],
    preserve: previous ? ['data'] : [],
  };
}

// Compute Static Impact Graph shield metadata for business evolutions so unaffected modules are explicitly frozen.
export function computeImpactScope({ text, answers, previous, selection, selectedTarget, cosmetic = false, strategyDecision, strategyMeta, ledger }) {
  if (!previous?.contract || strategyDecision?.signals?.isQuestionLike || (!cosmetic && strategyDecision?.signals?.isStyleLike)) return;
  try {
    const graph = buildImpactGraph(previous.contract, previous.presentation || null);
    const entities = Array.isArray(previous.contract.entities) ? previous.contract.entities : [];
    const evidence = deriveScopeEvidence({ previous, text, answers, selection, selectedTarget, cosmetic });
    const inScopeEntities = evidence.entities;
    const frozenEntities = evidence.status === 'known' ? entities.map(e => e.id).filter(id => !inScopeEntities.includes(id)) : [];
    const scope = {
      ...evidence,
      inScopeEntities,
      frozenEntities,
      nodeCount: graph.artifacts.length,
      edgeCount: graph.artifacts.reduce((count, artifact) => count + artifact.deps.length, 0),
      ...(previous.verification?.roleContinuity?.length && {
        roleContinuityHistory:structuredClone(previous.verification.roleContinuity),
      }),
      note: evidence.status === 'known'
        ? '以上是修改前可识别的目标；依赖和同页内容仅需复验，不自动获得修改权限。实际差异仍须独立核对。'
        : '未能从原话或有效点选确定修改目标；不得从候选差异推定授权。',
    };
    ledger?.record({
      lane: strategyDecision?.topology === 'teamwork' ? 'lane-4-structural' : 'lane-3-local-rule',
      agent: 'coordinator',
      kind: 'analysis',
      status: 'completed',
      strategyDecision: strategyMeta,
      edgeType: 'artifact',
      summary: evidence.status === 'known' ? `Identified requested targets; ${frozenEntities.length} other entities need preservation checks.` : 'Requested scope could not be resolved from the available evidence.',
    });
    return scope;
  } catch (error) {
    ledger?.record({ lane: 'lane-3-local-rule', agent: 'coordinator', kind: 'analysis', status: 'failed',
      summary: `Scope analysis failed: ${error?.code || 'unknown'}.` });
    return { status: 'unknown', inScopeEntities: [], frozenEntities: [], note: '范围分析失败，未执行冻结保护。' };
  }
}

export function createCandidateChecker({
  orchestration, interactive, thin, compiler, previous, structuralRevision,
  resume, text, data, conversation, dir, now, ledger, projectionBasis, state,
}) {
  let projection;
  function check(output, attempt, amendment) {
    state.authoredAiDefaults = [];
    const turn = orchestration ? splitTurn(output) : { output };
    let raw = turn.output;
    const authoredRoleContinuity = raw?.roleContinuity ??
      (attempt === 'alignment' ? amendment?.roleContinuity : undefined);
    if (raw && typeof raw === 'object' && !Array.isArray(raw) && Object.hasOwn(raw, 'roleContinuity')) {
      raw = { ...raw };
      delete raw.roleContinuity;
    }
    const hint = !previous && raw?.uiIntent;
    const originals = [text, data.answer, ...(resume?.priorReplies ?? []), ...(resume?.replies ?? [])];
    const quote = typeof hint?.quote === 'string' ? hint.quote.trim() : '';
    const uiIntent = hint?.mode === 'html' && quote.length >= 4 && quote.length <= 300 &&
      originals.some(source => typeof source === 'string' && source.includes(quote))
      ? { mode: 'html', quote } : undefined;
    if (raw && typeof raw === 'object' && Object.hasOwn(raw, 'uiIntent')) {
      raw = { ...raw };
      delete raw.uiIntent;
    }
    if (orchestration && turn.route && (!raw || !Object.keys(raw).length)) {
      throw problem('CONTRACT_REQUIRED', {
        diagnostic: {
          code: 'CONTRACT_REQUIRED',
          path: 'turn',
          reason: '本阶段已提供完整起稿资料，不能只返回 turn 计划或说明。请在同一 JSON 对象中提交完整可执行业务稿或必要的问题卡。',
        },
      });
    }
    const wantsRefresh = (interactive || orchestration) && raw?.refreshUi === true;
    const hasAiDefaults = raw && typeof raw === 'object' && !Array.isArray(raw) && Object.hasOwn(raw, 'aiDefaults');
    if (wantsRefresh || hasAiDefaults) {
      raw = { ...raw };
      if (wantsRefresh) delete raw.refreshUi;
      if (hasAiDefaults) {
        state.authoredAiDefaults = normalizeAiDefaults(raw.aiDefaults);
        delete raw.aiDefaults;
      }
    }
    const edits = orchestration && Object.hasOwn(raw ?? {}, 'ruleEdits');
    const isModularDelta = Boolean(!thin && previous?.contract && raw && typeof raw === 'object' && Object.hasOwn(raw, 'contractDelta'));
    if (attempt === 2 && structuralRevision && edits) {
      throw problem('RULE_EDIT_INVALID', {
        diagnostic: {
          code: 'RULE_EDIT_INVALID',
          path: 'ruleEdits',
          reason: '本轮涉及结构变更，须提交 contractDelta 或完整可执行业务稿。',
        },
      });
    }
    const editSources = resume?.replies?.length ? [text, ...resume.replies] : [text, data.answer];
    const wasLocalPatch = Boolean(state.submitted && Object.hasOwn(state.submitted, 'ruleEdits'));
    const editBase = (attempt === 'alignment' && amendment?.contract && !wasLocalPatch) ? amendment : previous;
    let deltaLabels = raw?.labels;
    let deltaSubsystems;
    let value;
    if (edits) {
      value = applyRuleEdits(editBase, raw, editSources);
    } else if (isModularDelta) {
      const compiledDelta = compileContractDelta(previous.contract, raw.contractDelta, editSources);
      deltaLabels = mergeDeltaLabels(previous.labels, raw.labels);
      deltaSubsystems = compiledDelta.subsystems?.length ? compiledDelta.subsystems : undefined;
      const mergedDesign = mergeDesigns(previous.design, raw.design, compiledDelta.contract, deltaSubsystems);
      value = {
        contract: compiledDelta.contract,
        extern: { ...(previous.extern ?? {}), ...(raw.extern ?? {}) },
        labels: deltaLabels,
        ...(mergedDesign && { design: mergedDesign }),
      };
      ledger?.record({
        lane: 'lane-4-structural',
        agent: 'coordinator',
        kind: 'analysis',
        status: 'completed',
        edgeType: 'artifact',
        summary: `Modular delta compiled: +${compiledDelta.summary.addedEntities} entities, +${compiledDelta.summary.addedCommands} cmds. Scope and preservation still need independent checks.`,
      });
    } else {
      value = thin ? compiler.compileDraft(raw, { previous, text, answer: data.answer }, amendment) : raw;
    }
    state.submitted = raw;
    const contract = thin && !edits ? validateContract(value?.contract ?? value) : validateAuthoredContract(value?.contract ?? value, output, dir, attempt);
    if (!contract.scenarios.length) throw problem('EMPTY_SCENARIOS');
    // Old bare rdl-k/1 responses and additive roles used only by new
    // operations remain readable. Their subject relationship is unreviewed;
    // do not infer membership or silently grant any old operation.
    const bareLegacy = raw?.version === 'rdl-k/1' && !Object.hasOwn(raw,'contract');
    const survivingRoles = previous?.contract?.roles?.filter(role => contract.roles.includes(role)) ?? [];
    const addedRoles = contract.roles.filter(role => !previous?.contract?.roles?.includes(role));
    const sharedRules = ['commands','queries'].flatMap(group => (previous?.contract?.[group] ?? [])
      .map(old => contract[group].find(next => next.id === old.id)).filter(Boolean));
    const requiredRoles = !bareLegacy && survivingRoles.length
      ? addedRoles.filter(role => sharedRules.some(rule => rule.roles.includes(role))) : [];
    const roleContinuity = readRoleContinuity({ previous, contract, value:authoredRoleContinuity,
      currentTexts:[text, data.answer, ...(resume?.priorReplies ?? []), ...(resume?.replies ?? [])],
      requiredRoles, keepRestorations:true });
    const roleContinuityUnreviewed = previous?.contract ?
      [...new Set([...(previous.verification?.roleContinuityUnreviewed ?? []),...addedRoles])]
        .filter(role => contract.roles.includes(role) && !roleContinuity.some(item => item.role === role)) : [];
    // Studio's conversational input permits shorthand. Batch RDL archives keep
    // their strict submitted assertions and original correction sequence.
    if (conversation && !thin) bindTypeAssertions(contract, dir, attempt);
    if (data.brief) {
      const originals = new Set([text, data.answer, ...(resume?.replies ?? [])]);
      const invalid = contract.sources.findIndex(source => !originals.has(source.text));
      if (invalid !== -1) throw problem('MISSING_SOURCE', {
        diagnostic: {
          path: `sources[${invalid}].text`,
          reason: '来源只能逐条原样使用 text 和实际回答。不能引用 brief、提问、未选项、参考资料或自行改写的内容。',
        },
      });
    }
    const quoted = quote => contract.sources.some(s => s.text.includes(quote));
    const individual = resume?.replies?.length > 1 && resume.replies.every(reply => contract.sources.some(s => s.text === reply));
    if (!quoted(text) || (data.answer && !quoted(data.answer) && !individual)) throw problem('MISSING_SOURCE');
    const extern = value.extern ?? {};
    const externDir = materialize(join(dir, `attempt-${attempt}`), contract, extern);
    // Diagnose a missing key before replay can suggest removing it from an accurate assertion.
    checkCreationPaths(contract, previous);
    if (projection && attempt === 2 && !isDeepStrictEqual(projection.basis, projectionBasis(contract, extern, projection.eligible))) {
      throw problem('PROJECTION_SCOPE_CHANGED', { diagnostic: { code: 'PROJECTION_SCOPE_CHANGED', reason: '投影纠正改变了原有规则、授权、其他字段或自测。' } });
    }
    const targets = contract.gaps.length ? [] : missingTargetProjections(contract);
    if (targets.length) {
      const eligible = new Set(targets.flatMap(t => t.queries));
      if (attempt === 1) projection = { eligible, basis: projectionBasis(contract, extern, eligible) };
      throw problem('NO_TARGET_PROJECTION', {
        diagnostic: {
          code: 'NO_TARGET_PROJECTION',
          targets,
          hint: 'target.by 只指定输入名，值取目标行的系统 _id。只在已有授权查询的 query.fields 中显式补 _id，同步修正对应自测 expect.rows。不得猜编号、改变授权或过滤、增加其他字段或删减自测。没有合法路径时保留失败。',
        },
      });
    }
    const report = replay(contract, contract.scenarios, { now, externDir });
    if (!report.passed) {
      const revisedScenarios = edits ? Object.fromEntries(raw.ruleEdits.filter(({ at }) => at[0] === 'scenarios').map(({ at }) => [at[1], true]))
        : thin ? raw.scenarios ?? {} : isModularDelta ? Object.fromEntries([
          ...(Array.isArray(raw.contractDelta.addScenarios) ? raw.contractDelta.addScenarios : []),
          ...(Array.isArray(raw.contractDelta.replaceScenarios) ? raw.contractDelta.replaceScenarios : []),
        ].filter(item => typeof item?.id === 'string').map(item => [item.id, true])) : undefined;
      const diagnostic = replayFailure(report, contract, revisedScenarios, previous?.contract);
      if (diagnostic.conflicts.some(item => item.unassertedAddedFields?.length)) {
        diagnostic.reason += ' unassertedAddedFields 是新增投影但尚无独立断言的字段；默认值不代表写入后的值。依据原话、实答及场景前置动作修订，不得照抄实测。';
      }
      const time = thin ? undefined : authoredTimeDiagnostic(contract);
      if (time) diagnostic.time = time;
      throw problem('REPLAY_FAILED', { diagnostic });
    }
    const availability = targetAvailabilityDiagnostic(contract, report, attempt === 2 ? check.availabilityScenarios : undefined);
    if (availability) {
      if (attempt === 1) check.availabilityScenarios = contract.scenarios;
      throw problem(availability.code, { diagnostic: availability });
    }
    const labels = displayLabels(contract, previous?.labels, amendment?.labels, deltaLabels);
    // Modular deltas merge onto previous.design (preserving goal/layout/visual/tasks/flow/direction/subsystems);
    // full contract revisions must not inherit a stale description from an older version.
    const design = isModularDelta
      ? mergeDesigns(previous?.design, raw?.design, contract, deltaSubsystems)
      : productDesign(contract, raw?.design);
    if (attempt !== 'alignment' && turn.route) state.route = { ...state.route, ...turn.route };
    state.refreshUi ||= wantsRefresh;
    if (edits) save(dir, 'rule-edits.json', { attempt, paths: raw.ruleEdits.map(edit => edit.at) });
    return { contract, extern, report, externDir, ...(roleContinuity.length && { roleContinuity }),
      ...(roleContinuityUnreviewed.length && { roleContinuityUnreviewed }),
      ...(labels && { labels }), ...(design && { design }), ...(uiIntent && { uiIntent }) };
  }
  return check;
}
