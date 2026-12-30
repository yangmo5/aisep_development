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

const COLLECTION_OPS = new Set(['exists', 'count', 'sum']);

// Normalizes an unambiguous depth-0 scope typo (`["row", field, 1]` -> `["row", field]`)
// in expressions evaluated directly in the command's target row scope (where `scope.outer`
// is undefined: `effect.id`, and `effect.set` of effects without explicit `effect.id`).
// Never enters collection sub-expressions (`exists`/`count`/`sum`) and only touches valid target fields.
function normalizeTopLevelTargetRowScope(ast, targetFields) {
  if (!Array.isArray(ast) || !ast.length) return ast;
  const op = ast[0];
  if (COLLECTION_OPS.has(op)) return ast;
  if (op === 'row' && ast.length === 3 && ast[2] === 1 && typeof ast[1] === 'string' && targetFields.has(ast[1])) {
    return ['row', ast[1]];
  }
  let changed = false;
  const next = [op];
  for (let i = 1; i < ast.length; i++) {
    const child = normalizeTopLevelTargetRowScope(ast[i], targetFields);
    if (child !== ast[i]) changed = true;
    next.push(child);
  }
  return changed ? next : ast;
}

function ensureMissingSources(list, fallbackSourceId) {
  if (!Array.isArray(list) || !fallbackSourceId) return list;
  return list.map((item) => (
    isObj(item) && (!Array.isArray(item.sources) || !item.sources.length)
      ? { ...item, sources: [fallbackSourceId] }
      : item
  ));
}

function normalizeDeltaCommand(cmd, entityById) {
  if (!isObj(cmd)) return cmd;
  const out = structuredClone(cmd);
  if (out.input === undefined) out.input = [];
  if (out.ensures === undefined) out.ensures = [];
  if (!Array.isArray(out.effects) || out.impl) return out;

  // 1. Normalize unambiguous depth-0 outer-row typos (`["row", field, 1]` -> `["row", field]`)
  // in `effect.id` and in `effect.set` of effects without explicit `effect.id` (insert / primary target update).
  const targetEnt = isObj(out.target) && typeof out.target.entity === 'string' ? entityById.get(out.target.entity) : null;
  if (targetEnt) {
    const targetFields = new Set(['_id', ...targetEnt.fields.map(f => f.id)]);
    for (const eff of out.effects) {
      if (!isObj(eff)) continue;
      if (Object.hasOwn(eff, 'id')) {
        eff.id = normalizeTopLevelTargetRowScope(eff.id, targetFields);
      } else if (isObj(eff.set)) {
        for (const [k, expr] of Object.entries(eff.set)) {
          eff.set[k] = normalizeTopLevelTargetRowScope(expr, targetFields);
        }
      }
    }
  }

  // 2. Deterministically complete `modifies` for pure declarative `effects` commands
  // (never touches `extern` commands where `modifies` acts as the capability allowlist,
  // and never removes existing keys or invents columns for unknown entities/fields).
  if (out.modifies === undefined || Array.isArray(out.modifies)) {
    const modList = Array.isArray(out.modifies) ? [...out.modifies] : [];
    const modSet = new Set(modList);
    for (const eff of out.effects) {
      if (!isObj(eff)) continue;
      const ent = entityById.get(eff.entity);
      if (!ent) continue;
      if (eff.op === 'insert' || eff.op === 'delete') {
        for (const f of ent.fields) {
          const key = `${ent.id}.${f.id}`;
          if (!modSet.has(key)) {
            modList.push(key);
            modSet.add(key);
          }
        }
      } else if (eff.op === 'update' && isObj(eff.set)) {
        const validFields = new Set(ent.fields.map(f => f.id));
        for (const k of Object.keys(eff.set)) {
          if (!validFields.has(k)) continue;
          const key = `${ent.id}.${k}`;
          if (!modSet.has(key)) {
            modList.push(key);
            modSet.add(key);
          }
        }
      }
    }
    out.modifies = modList;
  }
  return out;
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
  const deltaAddedSourceIds = [];
  for (const src of addSources) {
    if (!isObj(src) || typeof src.id !== 'string' || typeof src.text !== 'string' || !src.text.trim()) {
      fail('CONTRACT_DELTA_INVALID', 'contractDelta.addSources', '新增来源必须包含非空 id 和 text。');
    }
    if (!sourceById.has(src.id.toLowerCase())) {
      const entry = { id: src.id.trim(), text: src.text };
      next.sources.push(entry);
      sourceById.set(entry.id.toLowerCase(), entry);
      deltaAddedSourceIds.push(entry.id);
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
      deltaAddedSourceIds.push(entry.id);
    }
  }
  const fallbackSourceId = deltaAddedSourceIds[0] ?? next.sources.at(-1)?.id ?? next.sources?.[0]?.id;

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
  // Backfill missing sources on delta items and deterministically normalize pure declarative
  // delta commands (depth-0 effect.id scope typo & static modifies completion) without relaxing
  // any compileContract or runtime semantic check.
  const entityById = new Map(next.entities.map(e => [e.id, e]));
  const normDeltaCommands = (list) => Array.isArray(list)
    ? ensureMissingSources(list, fallbackSourceId).map(cmd => normalizeDeltaCommand(cmd, entityById))
    : list;

  next.commands = upsertById(next.commands, normDeltaCommands(delta.addCommands), normDeltaCommands(delta.replaceCommands), delta.removeCommands, 'commands');
  next.queries = upsertById(next.queries, ensureMissingSources(delta.addQueries, fallbackSourceId), ensureMissingSources(delta.replaceQueries, fallbackSourceId), delta.removeQueries, 'queries');
  next.invariants = upsertById(next.invariants, ensureMissingSources(delta.addInvariants, fallbackSourceId), ensureMissingSources(delta.replaceInvariants, fallbackSourceId), delta.removeInvariants, 'invariants');
  next.scenarios = upsertById(next.scenarios, ensureMissingSources(delta.addScenarios, fallbackSourceId), ensureMissingSources(delta.replaceScenarios, fallbackSourceId), delta.removeScenarios, 'scenarios');

  // Auto-sync `modifies` for any insert/delete command targeting an extended entity:
  // SQLite runtime enforces that insert/delete `modifies` covers every business column of the entity,
  // so untouched frozen V1 insert/delete commands must automatically inherit newly added columns.
  if (addedFieldsByEntity.size > 0 && Array.isArray(next.commands)) {
    for (const cmd of next.commands) {
      if (!Array.isArray(cmd.effects) || !Array.isArray(cmd.modifies)) continue;
      const modSet = new Set(cmd.modifies);
      for (const eff of cmd.effects) {
        if (eff?.op !== 'insert' && eff?.op !== 'delete') continue;
        const addedFields = addedFieldsByEntity.get(eff.entity);
        if (!addedFields?.length) continue;
        for (const f of addedFields) {
          const key = `${eff.entity}.${f.id}`;
          if (!modSet.has(key)) {
            cmd.modifies.push(key);
            modSet.add(key);
          }
        }
      }
    }
  }

  // A default describes the initial value, not the value after an arbitrary
  // command. Only extend a preserved assertion while every preceding command
  // is statically unable to write that field. Never derive an assertion from
  // the candidate's observed output.
  if (addedFieldsByEntity.size > 0 && Array.isArray(next.scenarios)) {
    const editedScenarioIds = new Set([
      ...(Array.isArray(delta.addScenarios) ? delta.addScenarios.map(s => s?.id) : []),
      ...(Array.isArray(delta.replaceScenarios) ? delta.replaceScenarios.map(s => s?.id) : []),
    ]);
    const queryById = new Map(next.queries.map(q => [q.id, q]));
    const commandById = new Map(next.commands.map(command => [command.id, command]));
    const mayWrite = (command, entity, field) => {
      if (!command) return true;
      if (command.impl) return !Array.isArray(command.modifies) || command.modifies.includes(`${entity}.${field}`);
      if (!Array.isArray(command.effects)) return true;
      return command.effects.some(effect => effect?.entity === entity &&
        (effect.op === 'update' || effect.op === 'insert') && Object.hasOwn(effect.set ?? {}, field));
    };
    for (const sc of next.scenarios) {
      if (editedScenarioIds.has(sc.id) || !Array.isArray(sc.steps)) continue;
      for (const [index, step] of sc.steps.entries()) {
        if (!step?.query || step.expect?.status !== 'ok' || !Array.isArray(step.expect.rows)) continue;
        const q = queryById.get(step.query);
        if (!q) continue;
        const addedFields = addedFieldsByEntity.get(q.entity);
        if (!addedFields?.length) continue;
        const projectedAdded = addedFields.filter(f => Array.isArray(q.fields) && q.fields.includes(f.id));
        if (!projectedAdded.length) continue;
        for (const row of step.expect.rows) {
          if (!isObj(row)) continue;
          for (const f of projectedAdded) {
            const written = sc.steps.slice(0, index).some(prior =>
              prior.command && mayWrite(commandById.get(prior.command), q.entity, f.id));
            if (!Object.hasOwn(row, f.id) && !written) {
              row[f.id] = Object.hasOwn(f, 'default') ? f.default : null;
            }
          }
        }
      }
    }
  }

  if (Array.isArray(delta.addQualityContracts) || Array.isArray(delta.replaceQualityContracts) || Array.isArray(delta.removeQualityContracts)) {
    next.qualityContracts = upsertById(
      Array.isArray(next.qualityContracts) ? next.qualityContracts : [],
      ensureMissingSources(delta.addQualityContracts, fallbackSourceId),
      ensureMissingSources(delta.replaceQualityContracts, fallbackSourceId),
      delta.removeQualityContracts,
      'qualityContracts',
    );
  }

  if (Array.isArray(delta.gaps)) next.gaps = structuredClone(delta.gaps);
  else next.gaps = [];

  // Normalize optional subsystem partition metadata (kept alongside contract/presentation, never breaking rdl-k/1 schema)
  const subsystems = normalizeSubsystems(delta.subsystems, next.entities);

  // Full deterministic compile check on the merged contract, annotating item IDs on failure
  // so modular retries always know which exact command/query/entity/scenario failed.
  try {
    compileContract(next);
  } catch (err) {
    const p = err?.diagnostic?.path || err?.path || '';
    const m = /^\$\.(entities|commands|queries|invariants|scenarios)\[(\d+)\]/.exec(p);
    if (m) {
      const [, bucket, idxStr] = m;
      const item = next[bucket]?.[Number(idxStr)];
      if (item?.id && err.diagnostic) {
        err.diagnostic = {
          ...err.diagnostic,
          bucket,
          itemId: item.id,
          reason: `[${bucket} id=${item.id}] ${err.diagnostic.reason || String(err)}`,
        };
      }
    }
    throw err;
  }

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
previousSummary.scenarios 是完整旧自测。仅当本轮原话或实答明确改变某部分业务时，按原编号在 replaceScenarios 完整提交受影响场景，保留不受影响的步骤、权限、边界和拒绝，不得仅新增场景就以为旧场景被替换。依据旧规则和已完成的历史状态，另外验证历史记录后续办理、结果不重复及其他对象不变；仍应允许办理的旧记录必须实际成功办理并读回，不能仅通过拒绝办理证明不重复，不得把改口后新建的记录冒充历史记录。新接口的额外输入须有真实业务依据，旧调用缺必填值时不能猜值；旧记录仍需办理时保留可行路径。新增字段的默认值只说明初始值，不能当作经过写入后的预期，也不能把实际结果抄成预期。查询只暴露业务需要且原话允许的字段，新增内部跟踪列不自动成为面向用户的查询字段。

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
      {"id": "<cmd>", "sources": ["s_new_1"], "roles": ["<r>"], "target"?: {"entity": "<e>", "by": "id"}, "input": [...], "guard": <expr>, "effects": [{"op": "insert|update|delete", "entity": "<e>", "id"?: <expr>, "set": {...}}], "modifies": ["<e>.<f>"], "ensures": [<expr>]}
    ],
    "replaceCommands": [ /* 仅当已有命令需要改动输入/守卫/写入时才放这里，完整写出该命令 */ ],
    "addQueries": [
      {"id": "<q>", "sources": ["s_new_1"], "roles": ["<r>"], "entity": "<e>", "where": <expr>, "fields": ["_id", ...]}
    ],
    "replaceQueries": [],
    "addInvariants": [
      {"id": "<inv>", "sources": ["s_new_1"], "check": <expr>}
    ],
    "addQualityContracts"?: [
      {"id": "<k_id>", "sources": ["s1"], "label": "<中文指标名>", "metric": "http_p95_ms|startup_ms|http_error_rate_pct|auth_isolation_pass_rate", "operator": "lte|lt|eq|gte|gt", "target": 200, "unit": "ms|pct"}
    ],
    "replaceScenarios": [ /* 仅完整替换确实受明确改口影响的旧场景，保留原 id */ ],
    "addScenarios": [
      {"id": "<sc_id>", "sources": ["s_new_1"], "steps": [{"actor": {"id": "a1", "roles": ["<r>"], "attrs"?: {"k": 1}}, "command"|"query": "<id>", "input": {...}, "expect": {"status": "ok", "id": 1} | {"status": "ok", "rows": [...]} | {"status": "denied", "code": "GUARD|ROLE|TARGET|INVARIANT", "ruleId": "<id>"} | {"status": "invalid", "code": "TYPE", "ruleId": "<id>"}}]}
    ]
  },
  "labels": {
    "roles": {}, "entities": {}, "fields": {"<entity>.<field>": "..."}, "inputs": {"<cmd>.<input>": "..."}, "commands": {}, "queries": {}, "values": {"<entity>.<field>.<val>": "..."}
  },
  "design": { "goal": "<可选：升级后的一句话目标>", "tasks": [{"role": "<r>", "task": "<新增任务短句>", "commands": ["<cmd>"], "queries": ["<q>"]}], "flow": [{"role": "<r>", "step": "<新增关键节点>", "command": "<cmd>"}] }
}

标签命名规范：中文展示名严禁在末尾加英文括号原值（例如写‘待收货’，不写‘待收货（open）’）。

RDL-K 表达式严格语法速查（前缀数组，严格区分点号运算符）：
- 值引用：["input","f"]、["row","f"]、["actor.id"]、["actor.attr","k"]、["actor.hasRole","r"]、["now"]（注意：绝不能写成 ["actor","attr","k"] 或 ["hasRole","r"]）
- 逻辑与比较：and / or / not / eq / ne / gt / gte / lt / lte / if / len；集合成员判断用 ["in", <值>, "枚举1", "枚举2"]（展开参数，严禁把枚举包进子数组 ["枚举1","枚举2"]，且 enum 字段已有类型校验无需冗余 invariant）
- 算术运算：add / sub / mul / div / mod / min / max
- 集合聚合（注意 sum 的参数顺序！）：
  * ["exists","entity",<whereBooleanExpr>]
  * ["count","entity",<whereBooleanExpr>]
  * ["sum","entity",<whereBooleanExpr>,<numberValueExpr>]（先放布尔条件，最后放数值表达式如 ["row","amount"]！）
  * 集合内 ["row","f"] 指被遍历行；仅在嵌套聚合内部访问外层行才用 ["row","f",1]，离开内层集合后立即恢复 ["row","f"]（例：["not",["exists","parent",["gt",["sum","child",["eq",["row","parent_id"],["row","_id",1]],["row","val"]],["row","limit"]]]]）；全局 invariant 只能在 exists/count/sum 内使用 row。
- 重要约束：
  1. 每个 command 必填 "guard"（无条件写 true）；通过 replaceCommands 改动已有命令时，保留未被本轮明确改口覆盖的守卫、写入和条件；明确取代的行为按其生效范围修订，不得留下可对新记录执行旧规则的入口。
  2. extendEntities 新增字段须可兼容旧数据；默认值不能证明历史业务事实。旧自测初始行可按字段默认值补齐，经过命令后该值可能已变化，需要根据业务独立填写相应断言。
  3. 非 target 的 ref(entity) 或带 min/max/maxLength/values 的 command.input，运行时已在进入 guard 前统一校验并返回 {"status":"invalid","code":"TYPE","ruleId":"<cmd>"}；若希望数值范围由 guard 返回 GUARD，不要在 command.input 上重复声明 min/max；insert 或无 id 的 update 其 effect.set 仍在主目标行作用域，直接写 ["row","<字段>"] 严禁加 ,1；仅带 id 的跨实体 effect 中，effect.id 写 ["row","<外键>"]（严禁带 ,1），进入其 effect.set 后才用 ["row","<字段>",1] 访问主目标行；
  4. 关于 actor.attr 跨组织隔离与旧版兼容：运行时 if / and / or 严格短路，但读取 ["actor.attr","k"] 时若当前身份未提供 attrs.k 会报 EXPRESSION。因此：若用户明确要求按归属组织/工厂隔离，(a) 在新增查询/命令中可用 ["if",["actor.hasRole","<上级管理角色>"],true,["eq",...,["actor.attr","<k>"]]] 并在 addScenarios 为对应角色补全 attrs；(b) 在既有旧查询/旧命令中若加入归属过滤，必须用 if 先短路放行旧数据（例如 ["if",["eq",["row","<新增外键>"],null],true,...]），确保不带 attrs 的冻结旧自测和历史记录完全兼容、绝不触发 EXPRESSION；
  5. addScenarios 中所有成功 command 的 expect 必须包含 "id"（如 {"status":"ok","id":1}；无 target 且含 insert 与跨实体 update 的命令返回新插行自增 id 而非被更新关联行 id，带 target 的 update/delete/insert 命令返回目标行 id）；带 target 的命令若目标对当前角色不可见，拒绝码为 "TARGET" 而非 "GUARD"；
  6. addScenarios 保持精炼（2 至 3 组关键场景即可，覆盖新模块主流程、跨模块限额/拒绝和旧记录兼容）；
  7. 所有新增项的 sources 引用必须已在旧来源或 addSources 中声明，addSources.text 须逐字取自 text 与回答。
只输出严格紧凑 JSON，不输出代码块围栏或解释。`;

export function summarizePreviousContract(previous) {
  const c = previous?.contract;
  if (!c) return null;
  return {
    version: c.version,
    roles: c.roles,
    entities: c.entities,
    commands: c.commands || [],
    queries: c.queries || [],
    invariants: c.invariants || [],
    frozenScenarioIds: (c.scenarios || []).map(s => s.id),
    scenarios: c.scenarios || [],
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
