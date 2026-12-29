// Large Cold-Start Subsystem Decomposer & Staged Modular Contract Compiler.
// Breaks the 32K single-shot JSON ceiling on 6-10+ entity enterprise systems by:
//   1) Planning 2-4 dependency-ordered subsystem waves (validated via execution-core DAG)
//   2) Authoring Wave 1 (foundation master entities) with full contract prompt
//   3) Merging Waves 2..N sequentially via deterministic `compileContractDelta` into SharedWorkspace
//   4) Validating & replaying the merged contract after EVERY wave, and emitting real `subsystems[]`.
// Zero external dependencies, zero domain literals.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseUnique } from '../parse-unique.mjs';
import { validateContract } from '../runtime/contract.mjs';
import { replay } from '../runtime/replay.mjs';
import { compileContractDelta, mergeDeltaLabels, MODULAR_DELTA_PROMPT, summarizePreviousContract } from '../dsl/index.mjs';
import { computeTopologicalWaves, createTaskNode, EXECUTION_MODES } from '../orchestration/execution-core.mjs';
import { buildContractPrompt } from './prompts.mjs';
import { sharedPlatformGuidance } from './platform-invariants.mjs';
import { formatContractGuidance, formatWavePlanGuidance } from './guidance-prompt.mjs';
import { displayLabels } from './labels.mjs';
import { designDirection, productDesign } from './design.mjs';
import { normalizeScenarioRejectionRuleIds } from './contract-helpers.mjs';

const ASCII_ID = /^[A-Za-z][A-Za-z0-9_]{0,47}$/u;
const SUBSYSTEM_ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,47}$/u;
const isDesignRecord = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const WAVE_ENVELOPE_KEYS = new Set(['labels', 'design', 'extern', 'turn', 'subsystems']);

/**
 * Unwraps Wave 1 contract payloads safely even when a model emits a flat top-level
 * contract object alongside sibling wrapper keys (`labels`, `design`, `extern`, `turn`, `subsystems`).
 * Unknown non-envelope keys are preserved so `validateContract` still strictly rejects typos.
 */
export function extractWaveContractPayload(raw) {
  if (!isDesignRecord(raw)) return raw;
  if (isDesignRecord(raw.contract)) return raw.contract;
  if (typeof raw.version === 'string' || Array.isArray(raw.entities)) {
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      if (!WAVE_ENVELOPE_KEYS.has(k)) out[k] = v;
    }
    return out;
  }
  return raw;
}

function buildReplayFailureReason(waveNumber, stepResult) {
  const base = waveNumber === 1
    ? '修正第 1 波次基础契约规则或自测断言。'
    : `修正第 ${waveNumber} 波次 contractDelta 规则或自测断言。`;
  if (stepResult?.expected?.code === 'GUARD' && stepResult?.actual?.code === 'TYPE') {
    return `${base} 注意：command.input 声明的 min/max/maxLength/values 与非 target 的 ref(...) 会在进入 guard 前先返回 invalid/TYPE；请统一为 input 声明 + 断言 invalid/TYPE，或移除 input 上的 min/max 改由 guard 返回 denied/GUARD。`;
  }
  if (
    stepResult?.expected?.status === 'ok'
    && stepResult?.actual?.status === 'ok'
    && Number.isSafeInteger(stepResult.expected.id)
    && Number.isSafeInteger(stepResult.actual.id)
    && stepResult.expected.id !== stepResult.actual.id
  ) {
    return `${base} 注意：无 target 且含 insert 与跨实体 update 的命令，成功返回的 id 是新插入行的自增 _id（按该实体累计插入数递增，不是被 update 的关联行 _id）；带 target 的命令始终返回 input[target.by]。请按实际语义修正断言并重新输出本波次完整 JSON。`;
  }
  return base;
}

function cleanDesignShort(value, limit) {
  if (typeof value !== 'string' || /[<>\p{Cc}]/u.test(value) || [...value].length > limit) return undefined;
  return value.trim() || undefined;
}

function normalizeSubsystemItems(raw, validEntities) {
  if (!Array.isArray(raw) || !raw.length) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!isDesignRecord(item)) continue;
    const id = typeof item.id === 'string' && SUBSYSTEM_ID_RE.test(item.id.trim()) ? item.id.trim() : undefined;
    const title = cleanDesignShort(item.title ?? item.label, 48);
    if (!id || !title || seen.has(id)) continue;
    seen.add(id);
    const entities = Array.isArray(item.entities)
      ? [...new Set(item.entities.filter((e) => typeof e === 'string' && (!validEntities.size || validEntities.has(e))))]
      : [];
    out.push({ id, title, ...(entities.length && { entities }) });
  }
  return out;
}

function mergeSubsystemLists(prevRaw, nextRaw, contract) {
  const validEntities = new Set((contract?.entities ?? []).map((e) => e.id));
  const prevList = normalizeSubsystemItems(prevRaw, validEntities);
  const nextList = normalizeSubsystemItems(nextRaw, validEntities);
  if (!nextList.length) return prevList.length ? prevList : undefined;
  if (!prevList.length) return nextList;

  const nextById = new Map(nextList.map((item) => [item.id, item]));
  const claimedEntities = new Set(nextList.flatMap((item) => item.entities ?? []));
  const out = [];
  const emitted = new Set();

  for (const prevItem of prevList) {
    if (nextById.has(prevItem.id)) {
      const nextItem = nextById.get(prevItem.id);
      const mergedEntities = nextItem.entities?.length
        ? nextItem.entities
        : (prevItem.entities ?? []).filter((e) => !claimedEntities.has(e));
      out.push({ id: nextItem.id, title: nextItem.title, ...(mergedEntities.length && { entities: mergedEntities }) });
      emitted.add(prevItem.id);
    } else {
      const remaining = (prevItem.entities ?? []).filter((e) => !claimedEntities.has(e));
      if (remaining.length || !prevItem.entities?.length) {
        out.push({ id: prevItem.id, title: prevItem.title, ...(remaining.length && { entities: remaining }) });
        emitted.add(prevItem.id);
      }
    }
  }
  for (const nextItem of nextList) {
    if (emitted.has(nextItem.id)) continue;
    out.push(nextItem);
    emitted.add(nextItem.id);
  }
  return out.length ? out : undefined;
}

/**
 * Losslessly merges two design briefs across staged cold-start waves or modular contract deltas:
 * 1) Preserves valid goal / layout / visual / direction from previousDesign unless nextDesign provides a valid replacement.
 * 2) Merges and deduplicates tasks by role + task (<= 16, all valid in current contract).
 * 3) Merges and deduplicates flow steps (<= 8, all valid in current contract).
 * 4) Always retains and synchronizes subsystems against contract entities.
 */
export function mergeDesigns(previousDesign, nextDesign, contract, subsystems) {
  if (!isDesignRecord(contract)) return undefined;
  const prev = isDesignRecord(previousDesign) ? previousDesign : {};
  const next = isDesignRecord(nextDesign) ? nextDesign : {};

  const goal = cleanDesignShort(next.goal, 160) ?? cleanDesignShort(prev.goal, 160);
  const layout = cleanDesignShort(next.layout, 240) ?? cleanDesignShort(prev.layout, 240);
  const visual = cleanDesignShort(next.visual, 200) ?? cleanDesignShort(prev.visual, 200);

  const prevDir = designDirection(prev.direction);
  const nextDir = designDirection(next.direction);
  const mergedDir = prevDir || nextDir ? { ...(prevDir ?? {}), ...(nextDir ?? {}) } : undefined;
  const direction = mergedDir ? designDirection(mergedDir) : undefined;

  const roles = Array.isArray(contract.roles) ? contract.roles : [];
  const allowed = (role, group, id) =>
    Array.isArray(contract[group]) && contract[group].some((rule) => rule.id === id && Array.isArray(rule.roles) && rule.roles.includes(role));

  const taskMap = new Map();
  const collectTasks = (list) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!isDesignRecord(item) || !roles.includes(item.role)) continue;
      const task = cleanDesignShort(item.task, 100);
      if (!task) continue;
      const cmds = Array.isArray(item.commands)
        ? [...new Set(item.commands.filter((id) => typeof id === 'string' && allowed(item.role, 'commands', id)))]
        : [];
      const qrys = Array.isArray(item.queries)
        ? [...new Set(item.queries.filter((id) => typeof id === 'string' && allowed(item.role, 'queries', id)))]
        : [];
      if (!cmds.length && !qrys.length) continue;
      const key = `${item.role}\u0000${task}`;
      const existing = taskMap.get(key);
      if (existing) {
        existing.commands = [...new Set([...existing.commands, ...cmds])];
        existing.queries = [...new Set([...existing.queries, ...qrys])];
      } else if (taskMap.size < 16) {
        taskMap.set(key, { role: item.role, task, commands: cmds, queries: qrys });
      }
    }
  };
  collectTasks(prev.tasks);
  collectTasks(next.tasks);
  const tasks = [...taskMap.values()];

  const flowMap = new Map();
  const collectFlow = (list) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!isDesignRecord(item) || !roles.includes(item.role)) continue;
      const hasCmd = Object.hasOwn(item, 'command') && typeof item.command === 'string';
      const hasQry = Object.hasOwn(item, 'query') && typeof item.query === 'string';
      if (hasCmd === hasQry) continue;
      const key = hasCmd ? 'command' : 'query';
      const opId = item[key];
      const step = cleanDesignShort(item.step, 72);
      if (!step || !allowed(item.role, hasCmd ? 'commands' : 'queries', opId)) continue;
      const dedupeKey = `${item.role}\u0000${key}\u0000${opId}`;
      if (flowMap.has(dedupeKey)) {
        flowMap.get(dedupeKey).step = step;
      } else if (flowMap.size < 8) {
        flowMap.set(dedupeKey, { role: item.role, step, [key]: opId });
      }
    }
  };
  collectFlow(prev.flow);
  collectFlow(next.flow);
  const flow = [...flowMap.values()];

  const explicitSubsystems = Array.isArray(subsystems) && subsystems.length ? subsystems : next.subsystems;
  const mergedSubsystems = mergeSubsystemLists(prev.subsystems, explicitSubsystems, contract);

  const hasFullBrief = Boolean(goal && layout && visual && tasks.length && flow.length);
  const candidate = {
    ...(hasFullBrief && { goal, tasks, flow, layout, visual }),
    ...(direction && { direction }),
    ...(mergedSubsystems?.length && { subsystems: mergedSubsystems }),
  };
  return Object.keys(candidate).length ? productDesign(contract, candidate) : undefined;
}
const NUMBERED_ENTITY_LINE_RE = /(?:^|[\r\n])\s*(?:\d+[）).、]|[-*]\s+)[^\r\n]*?[（(]([a-z][a-z0-9_]{2,31})[)）]/gu;
const NUMBERED_ITEM_RE = /(?:^|[\r\n])\s*\d+[）).、]\s*[^\r\n]{4,}/gu;
const PAREN_ENTITY_ID_RE = /[（(]([a-z][a-z0-9_]{2,31})[)）]/gu;
const NON_ENTITY_PARENS = /^(?:open|closed|active|disabled|pending|paid|draft|done|todo|doing|ms|pct|usd|cny|iso|utc|id|rev)$/iu;

/**
 * Domain-agnostic complexity estimator for proactive large cold-start decomposition.
 * Triggers only when a cold-start request clearly specifies >= 6 distinct business entities
 * (where single-shot 32K JSON authoring approaches truncation limits).
 */
export function estimateColdStartEntityCount(text) {
  if (typeof text !== 'string' || text.trim().length < 180) return 0;
  const listedIds = new Set();
  for (const m of text.matchAll(NUMBERED_ENTITY_LINE_RE)) {
    if (!NON_ENTITY_PARENS.test(m[1])) listedIds.add(m[1].toLowerCase());
  }
  const numberedLines = [...text.matchAll(NUMBERED_ITEM_RE)].length;
  const allParens = new Set();
  for (const m of text.matchAll(PAREN_ENTITY_ID_RE)) {
    if (!NON_ENTITY_PARENS.test(m[1])) allParens.add(m[1].toLowerCase());
  }
  return Math.max(
    listedIds.size,
    numberedLines >= 6 && text.length >= 360 ? numberedLines : 0,
    allParens.size >= 11 ? allParens.size - 4 : 0,
  );
}

export function shouldDecomposeColdStart({ text, previous, thin = false } = {}) {
  if (previous?.contract || thin || typeof text !== 'string') return false;
  return estimateColdStartEntityCount(text) >= 6;
}

const SUBSYSTEM_WAVE_PLAN_PROMPT = `你是 AISEP 大型多模块系统的架构分波次规划器。当用户一次提出 6 个及以上核心业务对象时，为了保证每步起草精炼零截断且依赖清晰，请将系统拆分为 **2 到 4 个按依赖顺序排列的子系统波次（waves）**，只返回一个严格 JSON 对象：

{
  "roles": ["<ascii_role_id>", "..."],
  "waves": [
    {
      "id": "<ascii_wave_id>",
      "title": "<子系统中文名>",
      "dependsOn": [],
      "entities": ["<ascii_entity_id>", "..."],
      "scope": "<一句话概括本波次负责的实体、命令、查询、跨实体联动与权限范围，严格忠实于原话>"
    }
  ]
}

硬性规划约束：
1. roles 必须包含原话声明的全部角色（ASCII 标识符）。
2. waves 数量为 2 到 4 个，每个波次包含 2 到 4 个实体，所有波次的 entities 必须覆盖原话全部核心业务对象且互不重叠。
3. 严格遵守依赖方向（无环 DAG）：第 1 波次（基础主数据/上游实体）dependsOn 必须为空 [] 且不能外键引用后续波次的实体；任何引用实体 A 的实体 B 必须与 A 同波次或放在依赖 A 所在波次的后续波次。
4. 跨实体原子联动命令归入“触发该命令的主目标单据”所在波次（该波次通过 dependsOn 依赖被联动的基础实体波次）。
5. 仅输出严格紧凑 JSON，不要代码块围栏或解释文字。`;

export function validateWavePlan(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw Object.assign(new TypeError('WAVE_PLAN_INVALID'), { code: 'WAVE_PLAN_INVALID', diagnostic: { reason: '必须返回 JSON 对象。' } });
  }
  const roles = Array.isArray(raw.roles)
    ? [...new Set(raw.roles.filter((r) => typeof r === 'string' && ASCII_ID.test(r.trim())).map((r) => r.trim()))]
    : [];
  if (!roles.length) {
    throw Object.assign(new TypeError('WAVE_PLAN_INVALID'), { code: 'WAVE_PLAN_INVALID', diagnostic: { path: 'roles', reason: 'roles 必须是非空 ASCII 标识符数组。' } });
  }
  if (!Array.isArray(raw.waves) || raw.waves.length < 2 || raw.waves.length > 4) {
    throw Object.assign(new TypeError('WAVE_PLAN_INVALID'), { code: 'WAVE_PLAN_INVALID', diagnostic: { path: 'waves', reason: 'waves 必须是 2 到 4 个子系统波次的数组。' } });
  }
  const seenEntities = new Set();
  const nodes = [];
  const waveById = new Map();
  for (const [idx, w] of raw.waves.entries()) {
    const id = typeof w?.id === 'string' && ASCII_ID.test(w.id.trim()) ? w.id.trim() : '';
    const title = typeof w?.title === 'string' && w.title.trim() ? w.title.trim() : '';
    const scope = typeof w?.scope === 'string' && w.scope.trim() ? w.scope.trim() : '';
    const entities = Array.isArray(w?.entities)
      ? [...new Set(w.entities.filter((e) => typeof e === 'string' && ASCII_ID.test(e.trim())).map((e) => e.trim()))]
      : [];
    const dependsOn = Array.isArray(w?.dependsOn)
      ? [...new Set(w.dependsOn.filter((d) => typeof d === 'string' && ASCII_ID.test(d.trim())).map((d) => d.trim()))]
      : [];
    if (!id || !title || !scope || !entities.length || entities.length > 5) {
      throw Object.assign(new TypeError('WAVE_PLAN_INVALID'), {
        code: 'WAVE_PLAN_INVALID',
        diagnostic: { path: `waves[${idx}]`, reason: '每个波次必须含合法 ASCII id、中文 title、scope 及 1-5 个实体 id。' },
      });
    }
    for (const ent of entities) {
      if (seenEntities.has(ent.toLowerCase())) {
        throw Object.assign(new TypeError('WAVE_PLAN_INVALID'), {
          code: 'WAVE_PLAN_INVALID',
          diagnostic: { path: `waves[${idx}].entities`, reason: `实体 ${ent} 重复出现在多个波次。` },
        });
      }
      seenEntities.add(ent.toLowerCase());
    }
    const cleanWave = { id, title, scope, entities, dependsOn };
    waveById.set(id, cleanWave);
    nodes.push(createTaskNode({
      id,
      mode: EXECUTION_MODES.DYNAMIC,
      stage: 'contract',
      agent: 'contract-author',
      lane: 'lane-4-structural',
      dependsOn,
      writes: entities.map((e) => `entity:${e}`),
    }));
  }

  // Strictly verify acyclic DAG ordering via unified execution-core
  const topoWaves = computeTopologicalWaves(nodes);
  const ordered = topoWaves.flat().map((node) => waveById.get(node.id));
  return { roles, waves: ordered, topoWaveCount: topoWaves.length };
}

/**
 * Executes staged cold-start contract compilation inside a SharedWorkspace.
 * Returns a fully replay-verified contract, merged labels, design (with subsystems[]),
 * externDir, report, and wave execution metadata.
 */
export async function compileLargeColdStart({
  ask,
  dir,
  text,
  data,
  now,
  workspace,
  ledger,
  materialize,
  answered = '',
  citation = '',
  planNote = '',
  receive,
  checked,
  trackCall,
  guidancePack = null,
}) {
  const save = (name, value) => writeFileSync(join(dir, name), JSON.stringify(value, null, 2) + '\n');
  const wavePlanGuidance = formatWavePlanGuidance(guidancePack);
  const contractGuidance = formatContractGuidance(guidancePack);
  const wavePlanPrompt = wavePlanGuidance ? `${SUBSYSTEM_WAVE_PLAN_PROMPT}\n${wavePlanGuidance}` : SUBSYSTEM_WAVE_PLAN_PROMPT;

  // Step 1: Plan acyclic subsystem waves (1 compact low-effort call)
  const planHandle = ledger?.begin({
    lane: 'lane-4-structural',
    agent: 'coordinator',
    kind: 'route',
    edgeType: 'dependency',
    summary: 'Planning multi-subsystem DAG waves for large cold-start specification.',
  });
  const wavePlan = await checked({
    ask,
    stage: 'contract',
    failurePrefix: 'wave-plan',
    prompt: wavePlanPrompt,
    retryPrompt: wavePlanPrompt + '\n根据 failure 修正 previousOutput，确保无环且覆盖全部核心实体。',
    data: {
      text,
      ...(data.decisions && { decisions: data.decisions }),
      ...(data.answer && { answer: data.answer }),
    },
    dir,
    parse: parseUnique,
    invalidCode: 'WAVE_PLAN_INVALID',
    maxRetries: 1,
    extraOptions: { effort: 'low', lockEffort: true, responseFormat: 'json_object' },
    check: (value) => validateWavePlan(value),
  });
  save('cold-start-waves.json', { roles: wavePlan.roles, waves: wavePlan.waves });
  planHandle?.finish({
    status: 'completed',
    summary: `Planned ${wavePlan.waves.length} subsystem waves (${wavePlan.waves.map((w) => `${w.id}:${w.entities.length}`).join(', ')}).`,
  });

  const subsystems = wavePlan.waves.map((w) => ({ id: w.id, title: w.title, entities: w.entities }));
  const requiredSources = [text, ...(Array.isArray(data.decisions) ? data.decisions.map((d) => d.answer).filter(Boolean) : []), ...(data.answer ? [data.answer] : [])];

  let currentContract = null;
  let currentLabels = {};
  let currentDesign = null;
  let currentExtern = {};
  let currentExternDir = null;
  let currentReport = null;
  let totalAttempts = wavePlan.attempts ?? 1;
  const baseContractPrompt = buildContractPrompt({ includeClarification: false });

  // Step 2: Execute Wave 1 (Foundation) -> Waves 2..N (compileContractDelta)
  for (let i = 0; i < wavePlan.waves.length; i++) {
    const wave = wavePlan.waves[i];
    const isFirst = i === 0;
    const isLast = i === wavePlan.waves.length - 1;
    const waveHandle = ledger?.begin({
      lane: 'lane-4-structural',
      agent: 'contract-author',
      kind: 'draft',
      refs: [wave.id, ...wave.dependsOn],
      edgeType: isFirst ? 'artifact' : 'dependency',
      reusedArtifacts: isFirst ? [] : wavePlan.waves.slice(0, i).flatMap((w) => w.entities.map((e) => `frozen:${e}`)),
      summary: `Wave ${i + 1}/${wavePlan.waves.length} (${wave.title}): compiling ${wave.entities.join(', ')}.`,
    });

    if (isFirst) {
      const wavePrompt = [
        baseContractPrompt,
        contractGuidance,
        answered,
        citation,
        planNote,
        `【分波次冷启动 · 第 1/${wavePlan.waves.length} 波次：${wave.title}】`,
        `本波次只实现以下基础实体及其命令、查询、不变量与 1 个精炼自测场景（不超过 8 步，覆盖本波次主写入、查询与典型越权/守卫拒绝即可，完整全系统边界由后续独立验收核验）：entities=${JSON.stringify(wave.entities)}，范围：${wave.scope}。`,
        `contract.roles 必须声明全系统完整角色列表 ${JSON.stringify(wavePlan.roles)}；后续波次的实体（${wavePlan.waves.slice(1).flatMap((w) => w.entities).join(', ')}）严禁在本波次提前定义，也严禁写入 gaps。`,
        `顶层必须包裹为 {"contract":{...},"labels":{...},"design":{...}}，严禁将 labels/design 平铺到 contract 同级；若在 command.input 上声明了 min/max/maxLength/values 或非 target 的 ref(...)，自测越界须断言 invalid/TYPE，若期望由 guard 返回 denied/GUARD 则不要在 command.input 上重复声明 min/max；拒绝断言的 ruleId 填被调用命令/查询或不变量 ID（不可填 GUARD/ROLE 等拒绝码）。`,
        `sources 必须逐字保留原话（单句不拆句），labels 须完整覆盖本波次实体/字段/命令/查询/枚举值。必须输出无换行无缩进的单行紧凑 JSON（严禁美化缩进），design 与 labels 保持简短精炼。`,
      ].filter(Boolean).join('\n');

      const waveResult = await checked({
        ask,
        stage: 'contract',
        failurePrefix: 'wave-1-contract',
        prompt: wavePrompt,
        data: { text, ...(data.decisions && { decisions: data.decisions }), ...(data.answer && { answer: data.answer }) },
        dir,
        parse: parseUnique,
        trackCall: false,
        maxRetries: 2,
        extraOptions: { effort: 'low', lockEffort: true, responseFormat: 'json_object' },
        check(raw, attempt) {
          const contract = validateContract(extractWaveContractPayload(raw));
          if (!contract.scenarios.length) {
            throw Object.assign(new Error('EMPTY_SCENARIOS'), { code: 'EMPTY_SCENARIOS', diagnostic: { reason: '需要至少 1 个自测场景。' } });
          }
          normalizeScenarioRejectionRuleIds(contract);
          const extern = raw?.extern ?? {};
          const externDir = materialize(join(dir, `wave-1-attempt-${attempt}`), contract, extern);
          const report = replay(contract, contract.scenarios, { now, externDir });
          if (!report.passed) {
            const bad = report.scenarios.find((s) => !s.passed);
            const badStep = bad?.steps?.findIndex((s) => !s.passed) ?? 0;
            const stepResult = bad?.steps?.[badStep] ?? {};
            throw Object.assign(new Error('REPLAY_FAILED'), {
              code: 'REPLAY_FAILED',
              diagnostic: { scenario: bad?.id, step: badStep, ...stepResult, reason: buildReplayFailureReason(1, stepResult) },
            });
          }
          const labels = displayLabels(contract, raw?.labels) ?? {};
          const design = mergeDesigns(null, raw?.design, contract, subsystems);
          return { contract, extern, externDir, report, labels, design };
        },
      });
      currentContract = waveResult.contract;
      currentLabels = waveResult.labels;
      currentDesign = waveResult.design;
      currentExtern = waveResult.extern;
      currentExternDir = waveResult.externDir;
      currentReport = waveResult.report;
      totalAttempts += waveResult.attempts;
    } else {
      const remainingLater = wavePlan.waves.slice(i + 1).flatMap((w) => w.entities);
      const deltaWavePrompt = [
        MODULAR_DELTA_PROMPT,
        sharedPlatformGuidance('contract'),
        contractGuidance,
        answered,
        planNote,
        `【分波次冷启动 · 第 ${i + 1}/${wavePlan.waves.length} 波次：${wave.title}】`,
        `基于 previousSummary 中已冻结的前序波次实体，仅通过 contractDelta 增量补充本波次实体及跨实体联动：entities=${JSON.stringify(wave.entities)}，范围：${wave.scope}。`,
        remainingLater.length
          ? `后续波次实体（${remainingLater.join(', ')}）由下一波次实现，本波次不要提前定义也不要写入 gaps。`
          : '这是最后一个波次：请一并核对原话要求的全部业务规则与量化非功能指标；若原话提出 P95 延迟、冷启动、错误率、权限隔离率等量化指标，务必按数组格式写入 contractDelta.addQualityContracts（每项含 id、label、metric、operator、target、unit，例如 http_p95_ms/startup_ms/http_error_rate_pct/auth_isolation_pass_rate）。',
        '若单条命令需要原子更新或删除前序波次的关联实体，可在该条 effect 中补充数值表达式 id（如 ["row","<外键>"] 或 ["input","<外键>"]）；注意作用域区分：insert 或无 id 的 update 其 effect.set 与 effect.id 均在命令主目标行作用域求值，直接写 ["row","<字段>"] 严禁写 ,1；仅进入带 id 的跨实体 effect.set 后，["row","<字段>"] 指向被修改的关联实体行，["row","<字段>",1] 指向命令主目标行，且 modifies 须列出所有写入的 实体.字段。',
        '注意返回值约定：无 target 且含 insert 与跨实体 update 的命令，成功返回的是新插入行的自增 _id（按该实体累计插入数递增，不是被 update 的关联行 _id）；带 target 的命令始终返回 input[target.by]。',
        '若单条命令的 guard 需要检查前序波次关联实体的字段值（例如关联主记录状态有效或可用余量 >= 本次消耗量），请用 ["exists","<前序实体>",["and",["eq",["row","_id"],["input","<外键>"]],<条件>]]（在带 target 命令的 guard 中，exists 内引用主目标行外键须写 ["row","<外键>",1]）。',
        '严禁重复抄写已冻结的旧实体/旧命令/旧查询；labels 须完整覆盖本波次新增的实体、字段、命令、查询、入参与枚举值；addScenarios 写 1-2 个精炼场景覆盖本波次主流程、跨实体联动、角色隔离与拒绝。',
      ].filter(Boolean).join('\n');
      const deltaWaveRetryPrompt = [
        deltaWavePrompt,
        `【重试强制要求】上一次本波次 contractDelta 未通过校验已整体丢弃（并未合入 previousSummary），严禁省略 addEntities 或把本波次新建命令/查询误放进 replaceCommands/replaceQueries；请根据 failure 修正错误后，重新输出本波次完整、单行紧凑的 contractDelta（必须包含全部预期实体 ${JSON.stringify(wave.entities)} 及其 addCommands、addQueries、addInvariants、addScenarios）、labels 与 design。`,
      ].join('\n');

      const waveResult = await checked({
        ask,
        stage: 'contract',
        failurePrefix: `wave-${i + 1}-contract`,
        prompt: deltaWavePrompt,
        retryPrompt: deltaWaveRetryPrompt,
        data: {
          text,
          ...(data.decisions && { decisions: data.decisions }),
          ...(data.answer && { answer: data.answer }),
          previousSummary: summarizePreviousContract({ contract: currentContract }),
        },
        dir,
        parse: parseUnique,
        trackCall: isLast ? trackCall : false,
        maxRetries: 2,
        extraOptions: { effort: 'low', lockEffort: true, responseFormat: 'json_object' },
        check(raw, attempt) {
          if (!raw || typeof raw !== 'object' || !raw.contractDelta) {
            throw Object.assign(new Error('CONTRACT_DELTA_REQUIRED'), {
              code: 'CONTRACT_DELTA_REQUIRED',
              diagnostic: { path: 'contractDelta', reason: '分波次增量阶段必须返回 contractDelta 对象，严禁重写全量 contract。' },
            });
          }
          const existingIds = new Set((currentContract.entities ?? []).map((e) => e.id));
          const addedIds = new Set((Array.isArray(raw.contractDelta.addEntities) ? raw.contractDelta.addEntities : []).map((e) => e?.id).filter(Boolean));
          const missingWaveEntities = wave.entities.filter((id) => !existingIds.has(id) && !addedIds.has(id));
          if (missingWaveEntities.length) {
            throw Object.assign(new Error('WAVE_ENTITIES_MISSING'), {
              code: 'WAVE_ENTITIES_MISSING',
              diagnostic: {
                path: 'contractDelta.addEntities',
                missing: missingWaveEntities,
                reason: `上一次提交未合入 previousSummary，本波次 contractDelta.addEntities 缺少必需实体：${missingWaveEntities.join('、')}。请重新输出本波次完整 contractDelta（含 addEntities、addCommands、addQueries、addScenarios）。`,
              },
            });
          }
          const merged = compileContractDelta(currentContract, raw.contractDelta, requiredSources);
          const contract = validateContract(merged.contract);
          normalizeScenarioRejectionRuleIds(contract);
          const extern = { ...currentExtern, ...(raw.extern ?? {}) };
          const externDir = materialize(join(dir, `wave-${i + 1}-attempt-${attempt}`), contract, extern);
          const report = replay(contract, contract.scenarios, { now, externDir });
          if (!report.passed) {
            const bad = report.scenarios.find((s) => !s.passed);
            const badStep = bad?.steps?.findIndex((s) => !s.passed) ?? 0;
            const stepResult = bad?.steps?.[badStep] ?? {};
            throw Object.assign(new Error('REPLAY_FAILED'), {
              code: 'REPLAY_FAILED',
              diagnostic: { scenario: bad?.id, step: badStep, ...stepResult, reason: buildReplayFailureReason(i + 1, stepResult) },
            });
          }
          const combinedLabels = mergeDeltaLabels(currentLabels, raw.labels);
          const labels = displayLabels(contract, currentLabels, combinedLabels) ?? combinedLabels;
          const design = mergeDesigns(currentDesign, raw?.design, contract, subsystems);
          return { contract, extern, externDir, report, labels, design, callId: undefined };
        },
      });
      currentContract = waveResult.contract;
      currentLabels = waveResult.labels;
      currentDesign = waveResult.design;
      currentExtern = waveResult.extern;
      currentExternDir = waveResult.externDir;
      currentReport = waveResult.report;
      totalAttempts += waveResult.attempts;
    }

    workspace?.setArtifact('contract', currentContract);
    workspace?.setArtifact('labels', currentLabels);
    workspace?.setArtifact('design', currentDesign);
    workspace?.recordEvent({
      wave: i + 1,
      lane: 'lane-4-structural',
      agent: 'contract-author',
      kind: 'draft',
      status: 'completed',
      taskId: wave.id,
      deps: wave.dependsOn,
      summary: `Wave ${i + 1}/${wavePlan.waves.length} compiled (${currentContract.entities.length} entities, ${currentContract.commands.length} cmds total).`,
    });
    waveHandle?.finish({
      status: 'completed',
      summary: `Wave ${i + 1}/${wavePlan.waves.length} (${wave.title}) validated & replayed.`,
    });
  }

  return {
    contract: currentContract,
    extern: currentExtern,
    externDir: currentExternDir,
    report: currentReport,
    labels: currentLabels,
    design: currentDesign ?? mergeDesigns(null, null, currentContract, subsystems),
    subsystems,
    attempts: totalAttempts,
    wavesSummary: wavePlan.waves.map((w, idx) => ({ wave: idx + 1, id: w.id, title: w.title, entities: w.entities, dependsOn: w.dependsOn })),
  };
}
