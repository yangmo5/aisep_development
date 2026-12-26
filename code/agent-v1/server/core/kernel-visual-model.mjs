import { isDeepStrictEqual } from 'node:util';
import { label as fallbackLabel, term } from '../../ui/shared/kernel-vocabulary.js';

const items = value => Array.isArray(value) ? value : [];

function evalRoles(expr, roleSet) {
  if (!Array.isArray(expr)) return expr;
  const [op, ...args] = expr;
  if (op === 'actor.hasRole') return roleSet.has(args[0]);
  const terms = args.map(t => evalRoles(t, roleSet));
  if (op === 'not' && typeof terms[0] === 'boolean') return !terms[0];
  if (op === 'if' && typeof terms[0] === 'boolean') return terms[0] ? terms[1] : terms[2];
  if ((op === 'eq' || op === 'ne') && typeof terms[0] === 'boolean' && typeof terms[1] === 'boolean') {
    return (terms[0] === terms[1]) === (op === 'eq');
  }
  if (op === 'and') {
    if (terms.some(t => t === false)) return false;
    const live = terms.filter(t => t !== true);
    return !live.length ? true : live.length === 1 ? live[0] : ['and', ...live];
  }
  if (op === 'or') {
    if (terms.some(t => t === true)) return true;
    const live = terms.filter(t => t !== false);
    return !live.length ? false : live.length === 1 ? live[0] : ['or', ...live];
  }
  return [op, ...terms];
}

function isOwnerCheck(expr) {
  if (!Array.isArray(expr)) return false;
  if (expr[0] === 'eq') {
    const [, a, b] = expr;
    const isCreatedBy = node => Array.isArray(node) && node[0] === 'row' && node[1] === '_createdBy';
    const isActorId = node => Array.isArray(node) && node[0] === 'actor.id';
    return (isCreatedBy(a) && isActorId(b)) || (isActorId(a) && isCreatedBy(b));
  }
  return false;
}

function hasOwnerConstraint(expr) {
  if (isOwnerCheck(expr)) return true;
  if (Array.isArray(expr) && expr[0] === 'and') return expr.slice(1).some(isOwnerCheck);
  return false;
}

function accessForRole(op, kind, roleId) {
  if (!op || !items(op.roles).includes(roleId)) return 'deny';
  const raw = kind === 'query' ? op.where : op.guard;
  const simplified = evalRoles(raw, new Set([roleId]));
  if (simplified === false) return 'deny';
  if (simplified === true) return 'allow';
  if (hasOwnerConstraint(simplified)) return 'owner';
  return 'guarded';
}

function ruleSignature(op, kind) {
  if (!op) return null;
  const { sources, ...rest } = op;
  return { kind, ...rest };
}

function dslSnippetFor(op, kind) {
  if (!op) return '';
  if (kind === 'query') {
    return JSON.stringify({
      id: op.id, entity: op.entity, roles: op.roles, where: op.where, fields: op.fields,
    }, null, 2);
  }
  return JSON.stringify({
    id: op.id, roles: op.roles,
    ...(op.target && { target: op.target }),
    guard: op.guard,
    ...(op.effects && { effects: op.effects }),
    modifies: op.modifies,
  }, null, 2);
}

function sourceOriginMap(turns) {
  const originByText = new Map();
  for (const turn of items(turns)) {
    if (turn?.status === 'blocked') continue;
    if (!items(turn.answers).length && typeof turn.text === 'string' && turn.text.trim()) {
      originByText.set(turn.text.trim(), 'wording');
    }
    for (const answer of items(turn.answers)) {
      if (typeof answer?.text === 'string' && answer.text.trim()) {
        originByText.set(answer.text.trim(), 'answer');
      }
    }
    if (items(turn.answers).length > 1) {
      const joined = turn.answers.map(a => a.text).join('\n').trim();
      if (joined) originByText.set(joined, 'answer');
    }
  }
  return originByText;
}

function collectAiDefaults(spec, turns) {
  const map = new Map();
  const ingest = list => {
    for (const entry of items(list)) {
      if (!entry || typeof entry.id !== 'string' || !entry.id.trim()) continue;
      map.set(entry.id, {
        id: entry.id,
        label: typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim() : entry.id,
        summary: typeof entry.summary === 'string' ? entry.summary.trim() : '',
        ruleRefs: items(entry.ruleRefs).filter(r => typeof r === 'string'),
        reversible: entry.reversible !== false,
        active: entry.active !== false,
      });
    }
  };
  for (const turn of items(turns)) {
    if (turn?.status === 'blocked') continue;
    ingest(turn?.result?.aiDefaults);
    for (const revokedId of items(turn?.result?.revokedDefaults)) {
      if (map.has(revokedId)) map.get(revokedId).active = false;
    }
  }
  ingest(spec?.aiDefaults);
  return [...map.values()];
}

function decisionAxisFor(rulePath, op, contract, originByText, activeDefaults) {
  if (activeDefaults.some(d => d.active && d.ruleRefs.includes(rulePath))) return 'ai_default';
  if (items(contract?.gaps).some(gap => items(gap?.sources).some(s => items(op?.sources).includes(s)))) return 'pending';
  const sourceTexts = items(op?.sources)
    .map(id => items(contract?.sources).find(s => s.id === id)?.text?.trim())
    .filter(Boolean);
  if (!sourceTexts.length) return 'inferred';
  if (sourceTexts.some(text => originByText.get(text) === 'answer')) return 'answer';
  if (sourceTexts.some(text => originByText.get(text) === 'wording')) return 'wording';
  return 'inferred';
}

function verificationAxisFor(op, kind, roleId, contract, verification) {
  if (!op) return 'untested';
  const opField = kind === 'query' ? 'query' : 'command';
  const matchesRole = actor => Array.isArray(actor?.roles) && actor.roles.includes(roleId);
  if (verification) {
    if (items(verification.disagreements).some(d => d?.[opField] === op.id && matchesRole(d?.actor))) {
      return 'violated';
    }
    const passed = new Set(items(verification.passedIds));
    const hasVerifiedStep = items(verification.scenarios).some(s =>
      passed.has(s.id) && items(s.steps).some(step => step?.[opField] === op.id && matchesRole(step?.actor)));
    if (hasVerifiedStep) return 'verified';
  }
  const hasAuthoredStep = items(contract?.scenarios).some(s =>
    items(s.steps).some(step => step?.[opField] === op.id && matchesRole(step?.actor)));
  if (hasAuthoredStep) return 'expected';
  return 'untested';
}

function extractGuardStateValues(expr, fieldId) {
  if (!Array.isArray(expr)) return [];
  const [op, ...args] = expr;
  const isField = node => Array.isArray(node) && node[0] === 'row' && node[1] === fieldId;
  if (op === 'eq') {
    const [a, b] = args;
    if (isField(a) && (typeof b === 'string' || typeof b === 'boolean')) return [String(b)];
    if (isField(b) && (typeof a === 'string' || typeof a === 'boolean')) return [String(a)];
  }
  if (op === 'in' && isField(args[0])) {
    return args.slice(1).filter(v => typeof v === 'string' || typeof v === 'boolean').map(String);
  }
  if (op === 'and') {
    for (const part of args) {
      const found = extractGuardStateValues(part, fieldId);
      if (found.length) return found;
    }
  }
  return [];
}

function extractAssignedValues(expr, roles) {
  if (typeof expr === 'string' || typeof expr === 'boolean') return [{ value: String(expr), roles }];
  if (!Array.isArray(expr)) return [];
  if (expr[0] === 'if') {
    const [, cond, yes, no] = expr;
    const condRole = Array.isArray(cond) && cond[0] === 'actor.hasRole' ? cond[1] : null;
    if (condRole) {
      const yesRoles = roles.filter(r => r === condRole);
      const noRoles = roles.filter(r => r !== condRole);
      return [
        ...(yesRoles.length ? extractAssignedValues(yes, yesRoles) : []),
        ...(noRoles.length ? extractAssignedValues(no, noRoles) : []),
      ];
    }
    return [...extractAssignedValues(yes, roles), ...extractAssignedValues(no, roles)];
  }
  return [];
}

function buildStateMachines(contract, previous, labelOf) {
  const machines = [];
  const prevCommands = new Map(items(previous?.commands).map(c => [c.id, c]));
  for (const entity of items(contract?.entities)) {
    const entityLabel = labelOf('entities', entity.id);
    for (const field of items(entity.fields)) {
      if (field.type !== 'enum' && field.type !== 'boolean') continue;
      const values = field.type === 'enum' ? items(field.values).map(String) : ['false', 'true'];
      const transitions = [];
      const initialStates = new Set();
      if (Object.hasOwn(field, 'default') && field.default !== null) initialStates.add(String(field.default));

      for (const cmd of items(contract.commands)) {
        const cmdLabel = labelOf('commands', cmd.id);
        const prevCmd = prevCommands.get(cmd.id);
        const cmdDiff = !previous ? 'same' : !prevCmd ? 'added'
          : !isDeepStrictEqual(ruleSignature(prevCmd, 'command'), ruleSignature(cmd, 'command')) ? 'changed' : 'same';
        for (const effect of items(cmd.effects)) {
          if (effect.entity !== entity.id || effect.op === 'delete') continue;
          const expr = effect.set?.[field.id];
          if (expr === undefined && effect.op === 'insert' && Object.hasOwn(field, 'default') && field.default !== null) {
            initialStates.add(String(field.default));
            transitions.push({
              id: `${cmd.id}:init:${field.default}`,
              from: null, to: String(field.default), command: cmd.id, label: cmdLabel,
              roles: [...cmd.roles], guarded: cmd.guard !== true, diff: cmdDiff,
            });
            continue;
          }
          if (expr === undefined) continue;
          const targets = extractAssignedValues(expr, cmd.roles);
          if (!targets.length) continue;
          const fromList = effect.op === 'insert' ? [null]
            : (() => {
              const guarded = extractGuardStateValues(cmd.guard, field.id);
              return guarded.length ? guarded : [null];
            })();
          for (const { value: to, roles } of targets) {
            if (!values.includes(to)) continue;
            if (effect.op === 'insert') initialStates.add(to);
            for (const from of fromList) {
              if (from !== null && from === to) continue;
              transitions.push({
                id: `${cmd.id}:${from ?? 'init'}->${to}:${roles.join(',')}`,
                from, to, command: cmd.id, label: cmdLabel,
                roles: [...roles], guarded: cmd.guard !== true, diff: cmdDiff,
              });
            }
          }
        }
      }
      if (!transitions.length) continue;
      if (field.type === 'boolean' && transitions.every(t => t.from === null)) continue;
      const incoming = new Set(transitions.map(t => t.to));
      const outgoing = new Set(transitions.map(t => t.from).filter(Boolean));
      const states = values.map(id => {
        const isInitial = initialStates.has(id);
        const kind = isInitial ? 'initial' : !outgoing.has(id) && incoming.has(id) ? 'terminal' : 'intermediate';
        const stateLabel = field.type === 'enum'
          ? labelOf('values', `${entity.id}.${field.id}.${id}`, id)
          : (id === 'true' ? '是 / True' : '否 / False');
        return { id, label: stateLabel, initial: isInitial, kind };
      });
      machines.push({ entity: entity.id, label: entityLabel, field: field.id, states, transitions });
    }
  }
  return machines;
}

function entityForCommand(cmd) {
  return cmd?.target?.entity ?? cmd?.effects?.[0]?.entity ?? cmd?.modifies?.[0]?.split('.')[0] ?? null;
}

function buildModuleGraphs({ contract, prevContract, roles, columns, cells, stateMachines, currentCmds, prevCmds, currentQueries, prevQueries, labelOf }) {
  const entityMap = new Map();
  for (const entity of items(contract?.entities)) entityMap.set(entity.id, { current: entity, previous: null });
  for (const entity of items(prevContract?.entities)) {
    const existing = entityMap.get(entity.id);
    if (existing) existing.previous = entity;
    else entityMap.set(entity.id, { current: null, previous: entity });
  }
  const cellKey = (roleId, colId) => `${roleId}::${colId}`;
  const cellByKey = new Map(cells.map(c => [cellKey(c.roleId, c.columnId), c]));
  const colById = new Map(columns.map(c => [c.id, c]));

  // Bucket columns by entity id (or 'general' if unassociated).
  const bucketMap = new Map();
  for (const entityId of entityMap.keys()) {
    bucketMap.set(entityId, { id: entityId, label: labelOf('entities', entityId), entity: entityMap.get(entityId), commands: [], queries: [] });
  }
  const ensureBucket = (bucketId, fallbackLabel) => {
    if (!bucketMap.has(bucketId)) {
      bucketMap.set(bucketId, { id: bucketId, label: fallbackLabel, entity: null, commands: [], queries: [] });
    }
    return bucketMap.get(bucketId);
  };
  for (const col of columns) {
    const bucketId = col.entity && bucketMap.has(col.entity) ? col.entity : (col.entity || 'general');
    const bucket = ensureBucket(bucketId, bucketId === 'general' ? (labelOf ? '其他业务' : 'General') : labelOf('entities', bucketId));
    if (col.kind === 'command') bucket.commands.push(col);
    else bucket.queries.push(col);
  }

  const modules = [];
  for (const bucket of bucketMap.values()) {
    const entityId = bucket.id;
    const entityCurr = bucket.entity?.current ?? null;
    const entityPrev = bucket.entity?.previous ?? null;
    const entityDiff = !prevContract ? 'same'
      : !entityPrev && entityCurr ? 'added'
        : entityPrev && !entityCurr ? 'removed'
          : entityCurr && entityPrev && !isDeepStrictEqual(entityCurr.fields, entityPrev.fields) ? 'changed' : 'same';

    const modMachines = stateMachines.filter(sm => sm.entity === entityId);
    const modCols = [...bucket.commands, ...bucket.queries];

    const nodes = [];
    const edges = [];

    // Roles that participate in this module (have access now or previously, or diff !== 'same').
    const roleNodes = [];
    for (const role of roles) {
      const relevantCells = modCols.map(c => cellByKey.get(cellKey(role.id, c.id))).filter(Boolean);
      const hasAnyAccess = relevantCells.some(c => c.access !== 'deny');
      const hasAnyDiff = relevantCells.some(c => c.diff !== 'same');
      if (!hasAnyAccess && !hasAnyDiff) continue;
      const roleDiff = !prevContract ? 'same'
        : !items(prevContract.roles).includes(role.id) ? 'added'
          : !items(contract.roles).includes(role.id) ? 'removed'
            : hasAnyDiff ? 'changed' : 'same';
      const node = {
        id: `role:${role.id}`,
        kind: 'role',
        label: role.label,
        sublabel: role.id,
        diff: roleDiff,
        access: null,
      };
      roleNodes.push(node);
      nodes.push(node);
    }

    // Central entity node
    if (entityCurr || entityPrev) {
      const fieldCount = items((entityCurr ?? entityPrev).fields).length;
      nodes.push({
        id: `entity:${entityId}`,
        kind: 'entity',
        label: bucket.label,
        sublabel: `${fieldCount} 个字段`,
        diff: entityDiff,
        access: null,
      });
    }

    // Command nodes + edges (role -> command, command -> entity)
    const cmdNodes = [];
    for (const col of bucket.commands) {
      const op = currentCmds.get(col.id);
      const prevOp = prevCmds.get(col.id);
      const activeOp = op ?? prevOp;
      const cmdCells = roleNodes.map(r => cellByKey.get(cellKey(r.sublabel, col.id))).filter(Boolean);
      const cmdDiff = !prevContract ? 'same'
        : !prevOp && op ? 'added'
          : prevOp && !op ? 'removed'
            : !isDeepStrictEqual(ruleSignature(prevOp, 'command'), ruleSignature(op, 'command')) ? 'changed' : 'same';
      const node = {
        id: `command:${col.id}`,
        kind: 'command',
        label: col.label,
        sublabel: col.id,
        diff: cmdDiff,
        access: cmdCells.some(c => c.access === 'allow') ? 'allow'
          : cmdCells.some(c => c.access === 'owner') ? 'owner'
            : cmdCells.some(c => c.access === 'guarded') ? 'guarded' : null,
      };
      cmdNodes.push(node);
      nodes.push(node);

      for (const cell of cmdCells) {
        if (cell.access === 'deny' && cell.diff === 'same') continue;
        edges.push({
          id: `action:${cell.roleId}->${col.id}`,
          from: `role:${cell.roleId}`,
          to: `command:${col.id}`,
          kind: 'action',
          label: col.label,
          access: cell.access,
          diff: cell.diff,
          rulePath: cell.rulePath,
          dslSnippet: cell.dslSnippet,
          sourceQuotes: cell.sourceQuotes,
          decisionAxis: cell.decisionAxis,
          verificationAxis: cell.verificationAxis,
        });
      }

      if (entityCurr || entityPrev) {
        const repCell = cmdCells.find(c => c.access !== 'deny') ?? cmdCells[0];
        edges.push({
          id: `action:${col.id}->entity:${entityId}`,
          from: `command:${col.id}`,
          to: `entity:${entityId}`,
          kind: 'action',
          label: col.label,
          access: repCell?.access ?? 'guarded',
          diff: cmdDiff,
          rulePath: `commands.${col.id}`,
          dslSnippet: dslSnippetFor(activeOp, 'command'),
          sourceQuotes: repCell?.sourceQuotes ?? [],
          decisionAxis: repCell?.decisionAxis ?? 'inferred',
          verificationAxis: repCell?.verificationAxis ?? 'untested',
        });
      }
    }

    // Query nodes + edges (role -> query, entity -> query)
    const queryNodes = [];
    for (const col of bucket.queries) {
      const op = currentQueries.get(col.id);
      const prevOp = prevQueries.get(col.id);
      const activeOp = op ?? prevOp;
      const qCells = roleNodes.map(r => cellByKey.get(cellKey(r.sublabel, col.id))).filter(Boolean);
      const qDiff = !prevContract ? 'same'
        : !prevOp && op ? 'added'
          : prevOp && !op ? 'removed'
            : !isDeepStrictEqual(ruleSignature(prevOp, 'query'), ruleSignature(op, 'query')) ? 'changed' : 'same';
      const node = {
        id: `query:${col.id}`,
        kind: 'query',
        label: col.label,
        sublabel: col.id,
        diff: qDiff,
        access: qCells.some(c => c.access === 'allow') ? 'allow'
          : qCells.some(c => c.access === 'owner') ? 'owner'
            : qCells.some(c => c.access === 'guarded') ? 'guarded' : null,
      };
      queryNodes.push(node);
      nodes.push(node);

      if (entityCurr || entityPrev) {
        const repCell = qCells.find(c => c.access !== 'deny') ?? qCells[0];
        edges.push({
          id: `visibility:entity:${entityId}->${col.id}`,
          from: `entity:${entityId}`,
          to: `query:${col.id}`,
          kind: 'visibility',
          label: col.label,
          access: repCell?.access ?? 'guarded',
          diff: qDiff,
          rulePath: `queries.${col.id}`,
          dslSnippet: dslSnippetFor(activeOp, 'query'),
          sourceQuotes: repCell?.sourceQuotes ?? [],
          decisionAxis: repCell?.decisionAxis ?? 'inferred',
          verificationAxis: repCell?.verificationAxis ?? 'untested',
        });
      }

      for (const cell of qCells) {
        if (cell.access === 'deny' && cell.diff === 'same') continue;
        edges.push({
          id: `visibility:${cell.roleId}->${col.id}`,
          from: `role:${cell.roleId}`,
          to: `query:${col.id}`,
          kind: 'visibility',
          label: col.label,
          access: cell.access,
          diff: cell.diff,
          rulePath: cell.rulePath,
          dslSnippet: cell.dslSnippet,
          sourceQuotes: cell.sourceQuotes,
          decisionAxis: cell.decisionAxis,
          verificationAxis: cell.verificationAxis,
        });
      }
    }

    // State nodes + transition edges
    const stateNodes = [];
    const seenStateIds = new Set();
    for (const sm of modMachines) {
      for (const st of sm.states) {
        const stNodeId = `state:${sm.field}:${st.id}`;
        if (seenStateIds.has(stNodeId)) continue;
        seenStateIds.add(stNodeId);
        const relatedTr = sm.transitions.filter(tr => tr.to === st.id || tr.from === st.id);
        const stDiff = relatedTr.some(tr => tr.diff === 'added') ? 'added'
          : relatedTr.some(tr => tr.diff === 'changed') ? 'changed' : 'same';
        const node = {
          id: stNodeId,
          kind: 'state',
          label: st.label,
          sublabel: st.kind === 'initial' ? '初始' : st.kind === 'terminal' ? '终态' : sm.field,
          diff: stDiff,
          access: null,
        };
        stateNodes.push(node);
        nodes.push(node);
      }
      for (const tr of sm.transitions) {
        const fromId = tr.from ? `state:${sm.field}:${tr.from}` : `command:${tr.command}`;
        const toId = `state:${sm.field}:${tr.to}`;
        const cmdCol = colById.get(tr.command);
        const cmdOp = currentCmds.get(tr.command) ?? prevCmds.get(tr.command);
        const firstRole = tr.roles[0];
        const refCell = firstRole ? cellByKey.get(cellKey(firstRole, tr.command)) : undefined;
        edges.push({
          id: `transition:${sm.field}:${tr.id}`,
          from: fromId,
          to: toId,
          kind: 'transition',
          label: tr.label || cmdCol?.label || tr.command,
          access: tr.guarded ? 'guarded' : 'allow',
          diff: tr.diff,
          rulePath: `commands.${tr.command}`,
          dslSnippet: dslSnippetFor(cmdOp, 'command'),
          sourceQuotes: refCell?.sourceQuotes ?? [],
          decisionAxis: refCell?.decisionAxis ?? 'inferred',
          verificationAxis: refCell?.verificationAxis ?? 'untested',
        });
      }
    }

    const changed = nodes.filter(n => n.diff !== 'same').length + edges.filter(e => e.diff !== 'same').length;
    const summaryParts = [
      `${roleNodes.length} 个角色`,
      `${cmdNodes.length} 个操作`,
      `${queryNodes.length} 个视图`,
      ...(stateNodes.length ? [`${stateNodes.length} 个状态`] : []),
      ...(changed ? [`${changed} 项变更`] : []),
    ];
    modules.push({
      id: entityId,
      label: bucket.label,
      summary: summaryParts.join(' · '),
      stats: {
        roles: roleNodes.length,
        commands: cmdNodes.length,
        queries: queryNodes.length,
        states: stateNodes.length,
        changed,
      },
      nodes,
      edges,
    });
  }
  return { modules };
}

export function buildVisualModel({ spec, previous = null, turns = [], labels = spec?.labels, zh = true } = {}) {
  const contract = spec?.contract;
  if (!contract) return { permissionMatrix: { roles: [], columns: [], cells: [] }, stateMachines: [], aiDefaults: [], moduleGraphs: { modules: [] } };
  const labelOf = (group, key, rawId = key) => term(labels, group, key, zh, fallbackLabel(rawId, zh));
  const originByText = sourceOriginMap(turns);
  const aiDefaults = collectAiDefaults(spec, turns);

  const prevContract = previous?.contract ?? null;
  const roleIds = [...new Set([...items(contract.roles), ...items(prevContract?.roles)])];
  const roles = roleIds.map(id => ({ id, label: labelOf('roles', id) }));

  const currentCmds = new Map(items(contract.commands).map(c => [c.id, c]));
  const prevCmds = new Map(items(prevContract?.commands).map(c => [c.id, c]));
  const currentQueries = new Map(items(contract.queries).map(q => [q.id, q]));
  const prevQueries = new Map(items(prevContract?.queries).map(q => [q.id, q]));

  const columns = [];
  for (const id of new Set([...currentCmds.keys(), ...prevCmds.keys()])) {
    const op = currentCmds.get(id) ?? prevCmds.get(id);
    columns.push({ id, kind: 'command', label: labelOf('commands', id), entity: entityForCommand(op) });
  }
  for (const id of new Set([...currentQueries.keys(), ...prevQueries.keys()])) {
    const op = currentQueries.get(id) ?? prevQueries.get(id);
    columns.push({ id, kind: 'query', label: labelOf('queries', id), entity: op.entity ?? null });
  }

  const cells = [];
  for (const role of roles) {
    for (const column of columns) {
      const op = column.kind === 'query' ? currentQueries.get(column.id) : currentCmds.get(column.id);
      const prevOp = column.kind === 'query' ? prevQueries.get(column.id) : prevCmds.get(column.id);
      const access = accessForRole(op, column.kind, role.id);
      const prevAccess = prevContract ? accessForRole(prevOp, column.kind, role.id) : access;
      let diff = 'same';
      if (prevContract) {
        if (!prevOp && op) diff = access === 'deny' ? 'same' : 'added';
        else if (prevOp && !op) diff = prevAccess === 'deny' ? 'same' : 'removed';
        else if (prevAccess === 'deny' && access !== 'deny') diff = 'added';
        else if (prevAccess !== 'deny' && access === 'deny') diff = 'removed';
        else if (access !== prevAccess || !isDeepStrictEqual(ruleSignature(prevOp, column.kind), ruleSignature(op, column.kind))) {
          diff = access === 'deny' && prevAccess === 'deny' ? 'same' : 'changed';
        }
      }
      const rulePath = `${column.kind === 'query' ? 'queries' : 'commands'}.${column.id}`;
      const activeOp = op ?? prevOp;
      const activeContract = op ? contract : prevContract;
      const sourceQuotes = items(activeOp?.sources)
        .map(id => items(activeContract?.sources).find(s => s.id === id)?.text)
        .filter(Boolean);
      cells.push({
        roleId: role.id,
        columnId: column.id,
        access,
        diff,
        decisionAxis: decisionAxisFor(rulePath, activeOp, activeContract, originByText, aiDefaults),
        verificationAxis: verificationAxisFor(op, column.kind, role.id, contract, spec.verification),
        rulePath,
        dslSnippet: dslSnippetFor(activeOp, column.kind),
        sourceQuotes,
      });
    }
  }

  const stateMachines = buildStateMachines(contract, prevContract, labelOf);
  const moduleGraphs = buildModuleGraphs({
    contract, prevContract, roles, columns, cells, stateMachines,
    currentCmds, prevCmds, currentQueries, prevQueries, labelOf,
  });
  return {
    permissionMatrix: { roles, columns, cells },
    stateMachines,
    aiDefaults,
    moduleGraphs,
  };
}
