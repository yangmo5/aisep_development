import { compileContract, validValue } from './contract.mjs';
import { fieldType } from './expression.mjs';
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
function compare(order) {
  return (a, b) => {
    for (const { field, direction } of order) {
      const x = a[field], y = b[field];
      if (x === y) continue;
      return (x === null || (y !== null && x < y) ? -1 : 1) * (direction === 'asc' ? 1 : -1);
    }
    return a._id - b._id;
  };
}

export function openKernel(raw, { filename = ':memory:', scenarioId, now = () => new Date().toISOString() } = {}) {
  const contract = structuredClone(raw);
  const { entities, commands, queries, invariants } = compileContract(contract);
  const scenario = contract.scenarios.find(s => s.id === scenarioId);
  if (scenarioId !== undefined && (!scenario || filename !== ':memory:')) throw new Error('Invalid replay context');
  const store = openStorage(contract, filename);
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
    if (op.impl) deny('EXTERN', op.id, 'error');
    return { actor, input, now: clock(), state: store.snapshot() };
  }
  function query(ruleId, actor, rawInput = {}, { id } = {}) {
    return attempt(ruleId, () => store.transaction(() => {
      const q = queries.find(r => r.id === ruleId);
      if (!q) deny('UNKNOWN', ruleId, 'invalid');
      if (id !== undefined) typeCheck(Number.isSafeInteger(id) && id > 0, ruleId);
      const ctx = context(q, actor, rawInput);
      const visible = ctx.state[q.entity].filter(row => (id === undefined || row._id === id) && q.where({ ...ctx, row }));
      if (q.order) visible.sort(compare(q.order));
      const rows = visible.slice(0, q.limit).map(row => Object.fromEntries(q.fields.map(key => [key, row[key]])));
      return { status: 'ok', rows };
    }));
  }
  function targetRow(op, ctx) {
    const { entity, by } = op.target;
    const row = ctx.state[entity].find(r => r._id === ctx.input[by]);
    // A matching authorized query must expose this row. Do not distinguish hidden from absent.
    const visible = row && queries.some(q => {
      if (q.entity !== entity || q.impl || !authorized(q, ctx.actor)) return false;
      const args = Object.fromEntries(q.input.filter(f => Object.hasOwn(ctx.input, f.id)).map(f => [f.id, ctx.input[f.id]]));
      if (q.input.some(f => !validValue(f, Object.hasOwn(args, f.id) ? args[f.id] : f.default ?? null))) return false;
      return q.where({ ...ctx, input: inputs(q, args), row });
    });
    if (!visible) deny('TARGET', op.id);
    return row;
  }
  function apply(op, ctx) {
    store.clearWrites();
    let lastId;
    for (const effect of op.effects) {
      const fields = entities.find(e => e.id === effect.entity).fields;
      const values = Object.fromEntries(effect.set.map(([key, read]) => [key, read(ctx)]));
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
      lastId = store.write(effect.op, effect.entity, ctx.row?._id, values);
    }
    if (store.writes().some(field => !op.modifies.includes(field))) deny('MODIFIES', op.id);
    const state = store.snapshot();
    typeCheck(store.validRefs(), op.id);
    for (const e of entities) {
      typeCheck(state[e.id].every(row => e.fields.every(f => validValue(f, row[f.id]))), op.id);
    }
    const id = ctx.row?._id ?? lastId;
    const entity = op.target?.entity ?? op.effects.at(-1).entity;
    const after = { ...ctx, state, row: state[entity].find(r => r._id === id) };
    for (const ensure of op.ensures) if (!ensure(after)) deny('ENSURES', op.id);
    for (const invariant of invariants) if (!invariant.check(after)) deny('INVARIANT', invariant.id);
    return { status: 'ok', id };
  }
  function execute(ruleId, actor, rawInput, key, probe) {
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
      if (!op.guard(ctx)) deny('GUARD', op.id);
      const result = apply(op, ctx);
      if (key !== undefined) store.remember(actor.id, op.id, key, ctx.input, result);
      return result;
    }, { write: true, probe }));
  }
  function command(id, actor, input = {}, { idempotencyKey } = {}) {
    return execute(id, actor, input, idempotencyKey, false);
  }
  function caps(actor) {
    const state = store.transaction(store.snapshot);
    const allowed = op => !op.impl && authorized(op, actor);
    const projected = commands.filter(allowed).map(op => {
      const { id, input, target } = op;
      if (input.some(f => f.id !== target?.by && f.required && !('default' in f))) {
        return { id, input, availability: 'needs-input' };
      }
      const can = values => execute(id, actor, values, undefined, true).status === 'ok';
      if (!target) return { id, input, availability: can({}) ? 'available' : 'unavailable' };
      const ids = state[target.entity].map(r => r._id).filter(key => can({ [target.by]: key }));
      return { id, input, ids, availability: ids.length ? 'select-record' : 'unavailable' };
    });
    return structuredClone({ commands: projected, queries: queries.filter(allowed).map(({ id, input }) => ({ id, input })) });
  }
  return { command, query, caps, close: store.close, [Symbol.dispose]: store.close };
}
