// Deterministic Modular Delta Compiler for AISEP 8-Tuple RDL Contracts.
// Allows adding parent layers, subsystems, entities, roles, commands, queries, invariants,
// and scenarios without re-emitting untouched frozen modules — breaking the single-JSON output ceiling.
// Zero external dependencies, zero domain literals.

import { compileContract } from '../runtime/contract.mjs';

function fail(code, path, reason) {
  throw Object.assign(new TypeError(`${code} at ${path}: ${reason}`), {
    code,
    path,
    diagnostic: { code, path, reason },
  });
}

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function upsertById(list, additions = [], replacements = [], removals = [], label = 'items') {
  const removeSet = new Set(Array.isArray(removals) ? removals.filter(id => typeof id === 'string') : []);
  const out = list.filter(item => !removeSet.has(item.id));
  const indexById = new Map(out.map((item, idx) => [item.id, idx]));

  for (const [i, item] of (Array.isArray(replacements) ? replacements : []).entries()) {
    if (!isObj(item) || typeof item.id !== 'string' || !item.id.trim()) {
      fail('CONTRACT_DELTA_INVALID', `contractDelta.replace.${label}[${i}]`, '替换项必须包含有效 id。');
    }
    if (indexById.has(item.id)) {
      out[indexById.get(item.id)] = structuredClone(item);
    } else {
      indexById.set(item.id, out.length);
      out.push(structuredClone(item));
    }
  }

  for (const [i, item] of (Array.isArray(additions) ? additions : []).entries()) {
    if (!isObj(item) || typeof item.id !== 'string' || !item.id.trim()) {
      fail('CONTRACT_DELTA_INVALID', `contractDelta.add.${label}[${i}]`, '新增项必须包含有效 id。');
    }
    if (indexById.has(item.id)) {
      out[indexById.get(item.id)] = structuredClone(item);
    } else {
      indexById.set(item.id, out.length);
      out.push(structuredClone(item));
    }
  }
  return out;
}

/**
 * Compiles a compact modular `contractDelta` onto a frozen `previousContract`.
 * Returns `{ contract, subsystems, summary }` with full `compileContract` validation.
 */
export function compileContractDelta(previousContract, delta, requiredSources = []) {
  if (!isObj(previousContract) || !Array.isArray(previousContract.entities)) {
    fail('CONTRACT_DELTA_INVALID', 'previous', '增量模块编译需要有效的基版契约。');
  }
  if (!isObj(delta)) {
    fail('CONTRACT_DELTA_INVALID', 'contractDelta', 'contractDelta 必须是 JSON 对象。');
  }

  const next = structuredClone(previousContract);

  // 1. Sources (preserve all existing sources, append addSources & ensure requiredSources exist)
  const addSources = Array.isArray(delta.addSources) ? delta.addSources : [];
  const sourceById = new Map(next.sources.map(s => [s.id.toLowerCase(), s]));
  for (const src of addSources) {
    if (!isObj(src) || typeof src.id !== 'string' || typeof src.text !== 'string' || !src.text.trim()) {
      fail('CONTRACT_DELTA_INVALID', 'contractDelta.addSources', '新增来源必须包含非空 id 和 text。');
    }
    if (!sourceById.has(src.id.toLowerCase())) {
      const entry = { id: src.id.trim(), text: src.text };
      next.sources.push(entry);
      sourceById.set(entry.id.toLowerCase(), entry);
    }
  }
  for (const rawText of requiredSources) {
    if (typeof rawText !== 'string' || !rawText.trim()) continue;
    const alreadyQuoted = next.sources.some(s => s.text === rawText || s.text.includes(rawText));
    if (!alreadyQuoted) {
      let n = next.sources.length + 1;
      while (sourceById.has(`s${n}`)) n++;
      const entry = { id: `s${n}`, text: rawText };
      next.sources.push(entry);
      sourceById.set(entry.id.toLowerCase(), entry);
    }
  }

  // 2. Roles
  if (Array.isArray(delta.addRoles)) {
    const existingRoles = new Set(next.roles.map(r => r.toLowerCase()));
    for (const role of delta.addRoles) {
      if (typeof role === 'string' && role.trim() && !existingRoles.has(role.trim().toLowerCase())) {
        next.roles.push(role.trim());
        existingRoles.add(role.trim().toLowerCase());
      }
    }
  }
  if (Array.isArray(delta.removeRoles) && delta.removeRoles.length) {
    const rm = new Set(delta.removeRoles);
    next.roles = next.roles.filter(r => !rm.has(r));
  }

  // 3. Entities: addEntities + extendEntities (safe additive column extension with scenario.initial backfill)
  const addedFieldsByEntity = new Map();
  if (Array.isArray(delta.extendEntities)) {
    for (const [i, ext] of delta.extendEntities.entries()) {
      if (!isObj(ext) || typeof ext.id !== 'string') {
        fail('CONTRACT_DELTA_INVALID', `contractDelta.extendEntities[${i}]`, 'extendEntities 每项必须指定已有实体 id。');
      }
      const target = next.entities.find(e => e.id === ext.id);
      if (!target) {
        fail('CONTRACT_DELTA_INVALID', `contractDelta.extendEntities[${i}].id`, `实体 ${ext.id} 不存在，新增实体请使用 addEntities。`);
      }
      const existingFieldIds = new Set(target.fields.map(f => f.id));
      for (const f of Array.isArray(ext.addFields) ? ext.addFields : []) {
        if (!isObj(f) || typeof f.id !== 'string') continue;
        if (!existingFieldIds.has(f.id)) {
          const cloned = structuredClone(f);
          target.fields.push(cloned);
          existingFieldIds.add(f.id);
          if (!addedFieldsByEntity.has(target.id)) addedFieldsByEntity.set(target.id, []);
          addedFieldsByEntity.get(target.id).push(cloned);
        }
      }
    }
  }
  next.entities = upsertById(next.entities, delta.addEntities, delta.replaceEntities, delta.removeEntities, 'entities');

  // Auto-backfill newly added nullable/default columns into preserved V1 scenario.initial rows
  if (addedFieldsByEntity.size > 0 && Array.isArray(next.scenarios)) {
    for (const sc of next.scenarios) {
      if (!isObj(sc.initial)) continue;
      for (const [entId, rows] of Object.entries(sc.initial)) {
        const addedFields = addedFieldsByEntity.get(entId);
        if (!addedFields || !Array.isArray(rows)) continue;
        for (const row of rows) {
          if (!isObj(row)) continue;
          for (const f of addedFields) {
            if (!Object.hasOwn(row, f.id)) {
              row[f.id] = Object.hasOwn(f, 'default') ? f.default : null;
            }
          }
        }
      }
    }
  }

  // 4. Commands, Queries, Invariants, Scenarios
  next.commands = upsertById(next.commands, delta.addCommands, delta.replaceCommands, delta.removeCommands, 'commands');
  next.queries = upsertById(next.queries, delta.addQueries, delta.replaceQueries, delta.removeQueries, 'queries');
  next.invariants = upsertById(next.invariants, delta.addInvariants, delta.replaceInvariants, delta.removeInvariants, 'invariants');
  next.scenarios = upsertById(next.scenarios, delta.addScenarios, delta.replaceScenarios, delta.removeScenarios, 'scenarios');

  if (Array.isArray(delta.gaps)) next.gaps = structuredClone(delta.gaps);
  else next.gaps = [];

  // Normalize optional subsystem partition metadata (kept alongside contract/presentation, never breaking rdl-k/1 schema)
  const subsystems = normalizeSubsystems(delta.subsystems, next.entities);

  // Full deterministic compile check on the merged contract
  compileContract(next);

  const prevEntitySet = new Set(previousContract.entities.map(e => e.id));
  const touchedSet = new Set([
    ...(Array.isArray(delta.addEntities) ? delta.addEntities.map(e => e.id) : []),
    ...(Array.isArray(delta.extendEntities) ? delta.extendEntities.map(e => e.id) : []),
    ...(Array.isArray(delta.replaceEntities) ? delta.replaceEntities.map(e => e.id) : []),
  ]);
  const frozenEntities = [...prevEntitySet].filter(id => !touchedSet.has(id));

  return {
    contract: next,
    subsystems,
    summary: {
      addedRoles: Array.isArray(delta.addRoles) ? delta.addRoles.length : 0,
      addedEntities: Array.isArray(delta.addEntities) ? delta.addEntities.length : 0,
      extendedEntities: Array.isArray(delta.extendEntities) ? delta.extendEntities.length : 0,
      addedCommands: Array.isArray(delta.addCommands) ? delta.addCommands.length : 0,
      replacedCommands: Array.isArray(delta.replaceCommands) ? delta.replaceCommands.length : 0,
      addedQueries: Array.isArray(delta.addQueries) ? delta.addQueries.length : 0,
      addedInvariants: Array.isArray(delta.addInvariants) ? delta.addInvariants.length : 0,
      frozenEntities,
    },
  };
}

export function normalizeSubsystems(rawSubsystems, entities = []) {
  if (!Array.isArray(rawSubsystems) || !rawSubsystems.length) return [];
  const validEntities = new Set(entities.map(e => e.id));
  const seen = new Set();
  const out = [];
  for (const item of rawSubsystems) {
    if (!isObj(item) || typeof item.id !== 'string' || !item.id.trim()) continue;
    const id = item.id.trim();
    if (seen.has(id)) continue;
    seen.add(id);
    const label = typeof item.label === 'string' && item.label.trim() ? item.label.trim()
      : (typeof item.title === 'string' && item.title.trim() ? item.title.trim() : id);
    const entList = Array.isArray(item.entities)
      ? [...new Set(item.entities.filter(e => typeof e === 'string' && (!validEntities.size || validEntities.has(e))))]
      : [];
    out.push({ id, title: label, entities: entList });
  }
  return out;
}

export const MODULAR_DELTA_PROMPT = `你是 AISEP 模块化 8 元组增量编译器起稿器。当前已有工作版契约（见 previousSummary），请**仅输出本次新增或变更的增量补丁 JSON**。
严禁输出顶层 "contract" 字段，严禁重复抄写未改动的旧实体、旧命令、旧查询、旧不变量和旧场景（宿主编译器会自动冻结并无损保留它们）。

严格返回以下 JSON 结构：
{
  "contractDelta": {
    "subsystems": [{"id": "<ascii_id>", "label": "<子系统中文名>", "entities": ["<entityId>"]}],
    "addRoles": ["<new_role>"],
    "addSources": [{"id": "s_new_1", "text": "<逐字摘自 text 或回答的原话>"}],
    "addEntities": [
      {"id": "<new_entity>", "fields": [{"id": "<f>", "type": "text|integer|boolean|enum|actor|time|ref(<entity>)", "required": true|false, "min"?: 0, "values"?: [...], "default"?: ...}]}
    ],
    "extendEntities": [
      {"id": "<existing_entity>", "addFields": [{"id": "<f>", "type": "...", "required": false}]}
    ],
    "addCommands": [
      {"id": "<cmd>", "sources": ["s_new_1"], "roles": ["<r>"], "target"?: {"entity": "<e>", "by": "id"}, "input": [...], "guard": <expr>, "effects": [{"op": "insert|update|delete", "entity": "<e>", "set": {...}}], "modifies": ["<e>.<f>"], "ensures": [<expr>]}
    ],
    "replaceCommands": [ /* 仅当已有命令需要改动输入/守卫/写入时才放这里，完整写出该命令 */ ],
    "addQueries": [
      {"id": "<q>", "sources": ["s_new_1"], "roles": ["<r>"], "entity": "<e>", "where": <expr>, "fields": ["_id", ...]}
    ],
    "replaceQueries": [],
    "addInvariants": [
      {"id": "<inv>", "sources": ["s_new_1"], "check": <expr>}
    ],
    "addScenarios": [
      {"id": "<sc_id>", "sources": ["s_new_1"], "steps": [{"actor": {"id": "a1", "roles": ["<r>"]}, "command"|"query": "<id>", "input": {...}, "expect": {"status": "ok", "id": 1} | {"status": "ok", "rows": [...]} | {"status": "denied", "code": "GUARD|ROLE|TARGET|INVARIANT", "ruleId": "<id>"} | {"status": "invalid", "code": "TYPE", "ruleId": "<id>"}}]}
    ]
  },
  "labels": {
    "roles": {}, "entities": {}, "fields": {}, "commands": {}, "queries": {}, "values": {}
  },
  "design": { "title": "<新平台名称>", "summary": "<一句话概述>" }
}

RDL-K 表达式语法速查（前缀数组）：
- 值引用：["input","f"]、["row","f"]、["actor","id"]、["actor","attr","k"]、["hasRole","r"]、["now"]
- 运算与聚合：and / or / not / eq / ne / gt / gte / lt / lte / add / sub / mul / len / in / exists / count / sum
- 集合聚合写法：["exists","entity",<cond>]、["sum","entity","field",<cond>]、["count","entity",<cond>]（集合内用 ["row","f"] 访问被遍历行，外层用 ["input","f"] 或 ["row","f",1]）
- 重要约束：
  1. extendEntities 新增字段必须 required:false 或提供 default，确保旧数据零损迁移；
  2. 非 target 的 ref(entity) 字段，运行时已在进入 guard 前统一校验存在性并返回 {"status":"invalid","code":"TYPE","ruleId":"<cmd>"}；
  3. addScenarios 保持精炼（2 至 3 组关键场景即可，覆盖新模块主流程、跨模块限额/拒绝和旧记录兼容）；
  4. 所有新增项的 sources 引用必须已在旧来源或 addSources 中声明，addSources.text 须逐字取自 text 与回答。
只输出严格紧凑 JSON，不输出代码块围栏或解释。`;

export function summarizePreviousContract(previous) {
  const c = previous?.contract;
  if (!c) return null;
  return {
    version: c.version,
    roles: c.roles,
    entities: c.entities,
    commands: (c.commands || []).map(({ id, roles, target, input, modifies, sources }) => ({
      id, roles, ...(target && { target }), input, modifies, sources,
    })),
    queries: (c.queries || []).map(({ id, roles, entity, input, fields, sources }) => ({
      id, roles, entity, ...(input?.length && { input }), fields, sources,
    })),
    invariants: (c.invariants || []).map(({ id, sources }) => ({ id, sources })),
    sources: c.sources,
  };
}

export function mergeDeltaLabels(previousLabels = {}, deltaLabels = {}) {
  if (!isObj(deltaLabels)) return previousLabels;
  const merged = structuredClone(isObj(previousLabels) ? previousLabels : {});
  for (const [group, entries] of Object.entries(deltaLabels)) {
    if (!isObj(entries)) continue;
    merged[group] = { ...(isObj(merged[group]) ? merged[group] : {}), ...structuredClone(entries) };
  }
  return merged;
}
