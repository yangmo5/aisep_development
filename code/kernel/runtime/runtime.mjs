import { compileContract, validValue } from './contract.mjs';
import { compileExpression, fieldType, systemFields, timeKey } from './expression.mjs';
import { loadExterns, runExtern } from './extern.mjs';
import { openStorage } from './storage.mjs';

class Rejection extends Error {
  constructor(status, code, ruleId) {
    super(code);
    this.result = { status, code, ruleId };
  }
}
function deny(code, ruleId, status = 'denied') { throw new Rejection(status, code, ruleId); }
function typeCheck(ok, ruleId) { if (!ok) deny('TYPE', ruleId, 'invalid'); }
function attempt(ruleId, fn) {
  try { return fn(); }
  catch (error) {
    if (error instanceof Rejection) return error.result;
    return { status: 'error', code: error.code === 'EXPRESSION' ? 'EXPRESSION' : 'EXECUTION', ruleId };
  }
}
function authorized(op, actor) {
  return typeof actor?.id === 'string' && actor.id.trim() && Array.isArray(actor.roles) && op.roles.some(r => actor.roles.includes(r));
}
function inputs(op, raw) {
  typeCheck(raw && typeof raw === 'object' && !Array.isArray(raw)
    && Object.keys(raw).every(k => op.input.some(f => f.id === k)), op.id);
  return Object.fromEntries(op.input.map(f => {
    const value = Object.hasOwn(raw, f.id) ? raw[f.id] : f.default ?? null;
    typeCheck(validValue(f, value), op.id);
    return [f.id, value];
  }));
}
function compare(query, entities, tieBreak = true) {
  const fields = [...entities.find(e => e.id === query.entity).fields, ...systemFields];
  const keys = (query.order ?? []).map(({ field, direction }) => ({
    field, direction, time: fields.find(f => f.id === field).type === 'time',
  }));
  return (a, b) => {
    for (const { field, direction, time } of keys) {
      const x = time ? timeKey(a[field]) : a[field], y = time ? timeKey(b[field]) : b[field];
      if (x === y) continue;
      return (x === null || (y !== null && x < y) ? -1 : 1) * (direction === 'asc' ? 1 : -1);
    }
    return tieBreak ? a._id - b._id : 0;
  };
}

function project(q, row) {
  return Object.fromEntries(q.fields.map(key => [key, row[key]]));
}
function requireResult(ok, op) {
  if (!ok) deny('EXTERN_RESULT', op.id);
}
function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Match against the original rows, never return data supplied by the algorithm.
function selectedRows(q, visible, result, ordered) {
  requireResult(Array.isArray(result) && result.length <= visible.length, q);
  const byId = new Map(visible.map(r => [r._id, r]));
  const ids = Number.isSafeInteger(result[0]);
  const selected = [];
  for (const item of result) {
    let row;
    if (ids) row = byId.get(item);
    else {
      requireResult(record(item) && Object.keys(item).length === q.fields.length, q);
      const matches = r => q.fields.every(key => Object.hasOwn(item, key) && r[key] === item[key]);
      row = Object.hasOwn(item, '_id') ? byId.get(item._id) : visible.find(r => byId.has(r._id) && matches(r));
      requireResult(row && matches(row), q);
    }
    requireResult(row && (!selected.length || ordered(selected.at(-1), row) <= 0), q);
    byId.delete(row._id);
    selected.push(row);
  }
  return selected;
}

function patchEffect(op, ctx, entities, patch) {
  requireResult(record(patch) && Object.keys(patch).every(k => ['op', 'entity', 'id', 'set'].includes(k)), op);
  const { op: action, entity, id, set } = patch;
  const schema = entities.find(e => e.id === entity);
  requireResult(schema && ['insert', 'update', 'delete'].includes(action), op);
  if (action === 'insert') requireResult(!Object.hasOwn(patch, 'id'), op);
  else requireResult(op.target?.entity === entity && id === ctx.row._id, op);
  if (action === 'delete') requireResult(set === undefined || (record(set) && !Object.keys(set).length), op);
  else requireResult(record(set) && (action === 'insert' || Object.keys(set).length), op);
  const assignments = Object.entries(set ?? {}).map(([key, value]) => {
    requireResult(schema.fields.some(f => f.id === key), op);
    return [key, () => value];
  });
  return { op: action, entity, set: assignments };
}

// Unknown form values defer only the predicates that use them. The real guard is unchanged.
function candidateGuard(ast, missing, scope) {
  const depends = part => Array.isArray(part) && (part[0] === 'input' ? missing.has(part[1]) : part.some(depends));
  if (!depends(ast)) return compileExpression(ast, scope, 'boolean').read;
  const [op, ...args] = ast;
  if (op === 'not') {
    const child = candidateGuard(args[0], missing, scope);
    return ctx => { const value = child(ctx); return value === undefined ? undefined : !value; };
  }
  if (op !== 'and' && op !== 'or') return () => undefined;
  const terms = args.map(arg => candidateGuard(arg, missing, scope));
  const decisive = op === 'or';
  return ctx => {
    let result = !decisive;
    for (const term of terms) {
      const value = term(ctx);
      if (value === decisive) return value;
      if (value === undefined) result = undefined;
    }
    return result;
  };
}

export function openKernel(raw, { externDir, filename = ':memory:', scenarioId, inspect = false, readOnly = false, now = () => new Date().toISOString() } = {}) {
  const contract = structuredClone(raw);
  const { entities, commands, queries, invariants } = compileContract(contract);
  const sources = loadExterns([...commands, ...queries], externDir);
  const scenario = contract.scenarios.find(s => s.id === scenarioId);
  if (scenarioId !== undefined && (!scenario || filename !== ':memory:')) throw new Error('Invalid replay context');
  const store = openStorage(contract, filename, { readOnly: readOnly && scenarioId === undefined });
  const clock = () => typeof now === 'function' ? now() : now;
  if (scenario?.initial) {
    try {
      store.transaction(() => {
        for (const [name, rows] of Object.entries(scenario.initial)) {
          for (const row of rows) store.write('insert', name, undefined, row);
        }
        const ctx = { state: store.snapshot(), actor: scenario.steps[0].actor, now: clock() };
        for (const invariant of invariants) if (!invariant.check(ctx)) deny('INVARIANT', invariant.id);
      }, { write: true });
    } catch (error) {
      store.close();
      throw error;
    }
  }
  function context(op, actor, rawInput) {
    const input = inputs(op, rawInput);
    if (!authorized(op, actor)) deny('ROLE', op.id);
    return { actor, input, now: clock(), state: store.snapshot() };
  }
  function invoke(op, ctx, projected) {
    const result = runExtern(sources.get(op.impl.extern), ctx, projected);
    if (result.code) deny(result.code, op.id, result.code === 'EXTERN_RESULT' ? 'denied' : 'error');
    return result.value;
  }
  function matchingRows(q, ctx, id) {
    let rows = ctx.state[q.entity].filter(row => (q.impl || id === undefined || row._id === id) && q.where({ ...ctx, row }));
    if (q.impl) {
      const result = invoke(q, ctx, { [q.id]: rows.map(r => project(q, r)) });
      rows = selectedRows(q, rows, result, compare(q, entities, false));
      // Apply detail after selection, before limit. A filtered row stays filtered.
      if (id !== undefined) rows = rows.filter(row => row._id === id);
    } else if (q.order) rows.sort(compare(q, entities));
    return rows;
  }
  function visibleRows(q, ctx, id) {
    return matchingRows(q, ctx, id).slice(0, q.limit);
  }
  function query(ruleId, actor, rawInput = {}, { id } = {}) {
    return attempt(ruleId, () => store.transaction(() => {
      const q = queries.find(r => r.id === ruleId);
      if (!q) deny('UNKNOWN', ruleId, 'invalid');
      if (id !== undefined) typeCheck(Number.isSafeInteger(id) && id > 0, ruleId);
      const ctx = context(q, actor, rawInput);
      return { status: 'ok', rows: visibleRows(q, ctx, id).map(row => project(q, row)) };
    }));
  }
  // Trial comparison only. A detail lookup applies selection before the page
  // limit. Reuse that exact selection once, exposing no unprojected keys.
  function readableIds(ruleId, actor) {
    return attempt(ruleId, () => store.transaction(() => {
      const q = queries.find(r => r.id === ruleId);
      if (!q) deny('UNKNOWN', ruleId, 'invalid');
      if (!authorized(q, actor)) deny('ROLE', ruleId);
      if (q.input.some(f => f.required && !('default' in f))) return { status:'unmeasured', reason:'filter' };
      const rows = matchingRows(q, context(q, actor, {}));
      if (q.input.length) return { status:'unmeasured', reason:'filter' };
      if (!q.fields.includes('_id')) return { status:'unmeasured', reason:'projection' };
      return { status:'ok', ids:rows.map(row => row._id) };
    }));
  }
  function relatedContext(q, ctx) {
    if (!authorized(q, ctx.actor)) return;
    const args = Object.fromEntries(q.input.filter(f => Object.hasOwn(ctx.input, f.id)).map(f => [f.id, ctx.input[f.id]]));
    if (q.input.some(f => !validValue(f, Object.hasOwn(args, f.id) ? args[f.id] : f.default ?? null))) return;
    return { ...ctx, input: inputs(q, args) };
  }
  function visibleTarget(entity, ctx, row, selections) {
    let expressionError;
    for (const q of queries) {
      if (q.entity !== entity) continue;
      const related = relatedContext(q, ctx);
      if (!related) continue;
      if (!q.impl) {
        try {
          if (q.where({ ...related, row })) return true;
        } catch (error) {
          if (error?.code === 'EXPRESSION') { expressionError ??= error; continue; }
          throw error;
        }
        continue;
      }
      // Detail visibility precedes the list limit. Reuse only identical query inputs within one projection.
      if (!selections) {
        try {
          if (visibleRows(q, related, row._id).length > 0) return true;
        } catch (error) {
          if (error?.code === 'EXPRESSION') { expressionError ??= error; continue; }
          throw error;
        }
        continue;
      }
      const key = JSON.stringify([q.id, related.input]);
      if (!selections.has(key)) {
        const result = attempt(q.id, () => new Set(matchingRows(q, related).map(r => r._id)));
        selections.set(key, result);
      }
      const ids = selections.get(key);
      if (!(ids instanceof Set)) {
        if (ids.code === 'EXPRESSION') { expressionError ??= ids; continue; }
        deny(ids.code, q.id, ids.status);
      }
      if (ids.has(row._id)) return true;
    }
    if (expressionError) {
      if (expressionError instanceof Error) throw expressionError;
      deny(expressionError.code, expressionError.ruleId, expressionError.status);
    }
    return false;
  }
  function targetRow(op, ctx) {
    const { entity, by } = op.target;
    const row = ctx.state[entity].find(r => r._id === ctx.input[by]);
    if (!row || !visibleTarget(entity, ctx, row)) deny('TARGET', op.id);
    return row;
  }
  function commandPatch(op, ctx) {
    const related = new Set([op.target?.entity, ...op.modifies.map(key => key.split('.')[0])]);
    const projected = Object.create(null);
    for (const q of queries) {
      if (!related.has(q.entity)) continue;
      const scope = relatedContext(q, ctx);
      if (scope) projected[q.id] = visibleRows(q, scope).map(row => project(q, row));
    }
    return patchEffect(op, ctx, entities, invoke(op, ctx, projected));
  }
  function apply(op, ctx) {
    store.clearWrites();
    let lastId, insertedId;
    const effects = op.impl ? [commandPatch(op, ctx)] : op.effects;
    for (const effect of effects) {
      const fields = entities.find(e => e.id === effect.entity).fields;
      let writeId = ctx.row?._id;
      let evalCtx = ctx;
      if (effect.idExpr) {
        const liveState = store.snapshot();
        const targetId = effect.idExpr({ ...ctx, state: liveState });
        if (!Number.isSafeInteger(targetId) || targetId <= 0) deny('TARGET', op.id);
        const effRow = liveState[effect.entity]?.find(r => r._id === targetId);
        if (!effRow) deny('TARGET', op.id);
        writeId = targetId;
        evalCtx = { ...ctx, state: liveState, outer: ctx.row, row: effRow };
      }
      const values = Object.fromEntries(effect.set.map(([key, read]) => [key, read(evalCtx)]));
      if (effect.op === 'insert') {
        for (const f of fields) if (!Object.hasOwn(values, f.id)) values[f.id] = f.default ?? null;
        typeCheck(validValue({ type: 'time', required: true }, ctx.now), op.id);
        Object.assign(values, { _rev: 1, _createdAt: ctx.now, _createdBy: ctx.actor.id });
      }
      // Prevent SQLite affinity from coercing values before the post-write checks.
      for (const f of fields) {
        if (!Object.hasOwn(values, f.id) || values[f.id] === null) continue;
        const type = fieldType(f);
        typeCheck(type === 'number' ? Number.isSafeInteger(values[f.id]) : typeof values[f.id] === type, op.id);
      }
      const writtenId = store.write(effect.op, effect.entity, writeId, values);
      lastId = writtenId;
      if (!op.target && !op.impl && effect.op === 'insert') insertedId = writtenId;
    }
    if (store.writes().some(field => !op.modifies.includes(field))) deny('MODIFIES', op.id);
    const state = store.snapshot();
    typeCheck(store.validRefs(), op.id);
    for (const e of entities) {
      typeCheck(state[e.id].every(row => e.fields.every(f => validValue(f, row[f.id]))), op.id);
    }
    const primaryInsert = !op.target && !op.impl ? effects.findLast(effect => effect.op === 'insert') : undefined;
    const id = ctx.row?._id ?? (primaryInsert ? insertedId : lastId);
    const entity = op.target?.entity ?? primaryInsert?.entity ?? effects.at(-1).entity;
    const after = { ...ctx, state, row: state[entity].find(r => r._id === id) };
    for (const ensure of op.ensures) if (!ensure(after)) deny('ENSURES', op.id);
    for (const invariant of invariants) if (!invariant.check(after)) deny('INVARIANT', invariant.id);
    return { status: 'ok', id };
  }
  function command(ruleId, actor, rawInput = {}, { idempotencyKey: key } = {}) {
    return attempt(ruleId, () => store.transaction(() => {
      const op = commands.find(c => c.id === ruleId);
      if (!op) deny('UNKNOWN', ruleId, 'invalid');
      const ctx = context(op, actor, rawInput);
      if (key !== undefined) {
        typeCheck(typeof key === 'string' && key.length, op.id);
        const cached = store.lookup(actor.id, op.id, key);
        if (cached) {
          if (cached.input !== JSON.stringify(ctx.input)) deny('IDEMPOTENCY', op.id, 'invalid');
          return JSON.parse(cached.result);
        }
      }
      if (op.target) ctx.row = targetRow(op, ctx);
      // Enforce referential integrity for non-target ref(entity) inputs at the
      // type layer before op.guard runs, so missing foreign keys deterministically
      // return invalid/TYPE across runtime, contract authoring, and verification.
      for (const f of op.input) {
        if (f.id === op.target?.by || !f.type.startsWith('ref(')) continue;
        const refVal = ctx.input[f.id];
        if (refVal === null || refVal === undefined) continue;
        const refEntity = f.type.slice(4, -1);
        typeCheck(ctx.state[refEntity]?.some(r => r._id === refVal), op.id);
      }
      if (!op.guard(ctx)) deny('GUARD', op.id);
      const result = apply(op, ctx);
      if (key !== undefined) store.remember(actor.id, op.id, key, ctx.input, result);
      return result;
    }, { write: true }));
  }
  function caps(actor, { ids: requested } = {}) {
    const scope = { state: store.transaction(store.snapshot), actor, now: clock() };
    const selected = requested === undefined ? undefined : new Set(requested);
    const selections = new Map();
    const allowed = op => authorized(op, actor) && (!op.impl || sources.has(op.impl.extern));
    const projected = commands.filter(allowed).map(op => {
      const { id, input, target, bounds } = op;
      const form = bounds ? { id, input, bounds } : { id, input };
      // Any form input other than the row key can be changed, including an
      // optional value or a prefilled default. A bad default is not a denial.
      const editable = input.filter(f => f.id !== target?.by);
      const unknown = new Set(editable.map(f => f.id));
      const required = editable.some(f => f.required && !('default' in f));
      const known = required ? { ...op, input: input.filter(f => !f.required || 'default' in f || f.id === target?.by) } : op;
      const guard = unknown.size ? candidateGuard(contract.commands.find(c => c.id === id).guard, unknown,
        { entities, roles: contract.roles, input, row: target?.entity }) : op.guard;
      const readiness = row => {
        const result = attempt(id, () => {
          const args = inputs(known, target ? { [target.by]: row._id } : {});
          const ctx = { ...scope, input: args, row };
          if (target && !visibleTarget(target.entity, ctx, row, selections)) return 'unavailable';
          const possible = guard(ctx);
          if (possible === false) return 'unavailable';
          // The same editable default may work for one visible row and fail
          // for a different row. Submission still evaluates all constraints.
          const fill = required || (possible === undefined && attempt(id, () => op.guard(ctx)) !== true);
          return fill ? 'needs-input' : 'available';
        });
        return typeof result === 'string' ? result : 'unavailable';
      };
      if (!target) return { ...form, availability: readiness() };
      const ids = [], needsInputIds = [];
      for (const row of scope.state[target.entity]) {
        if (selected && !selected.has(row._id)) continue;
        const status = readiness(row);
        if (status === 'unavailable') continue;
        ids.push(row._id);
        if (status === 'needs-input') needsInputIds.push(row._id);
      }
      const mixed = needsInputIds.length > 0 && needsInputIds.length < ids.length;
      return { ...form, ids, ...(mixed && { needsInputIds }),
        availability: !ids.length ? 'unavailable' : needsInputIds.length ? 'needs-input' : 'select-record' };
    });
    return structuredClone({ commands: projected, queries: queries.filter(allowed).map(({ id, input }) => ({ id, input })) });
  }
  return { command, query, caps, ...(inspect && {readableIds}), ...(scenario && {stateDigest:store.stateDigest}), close: store.close, [Symbol.dispose]: store.close };
}
