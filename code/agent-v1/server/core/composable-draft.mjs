// General composable business rule compiler: translates declarative {"rules":{...}}
// JSON specs directly into native AISEP-RDL drafts (entities, queries, commands,
// invariants, scenarios). No industry templates, no arbitrary JS.

import {RULE_SCENARIO_STEPS} from '../requirements/space/drafting/draft-schema.mjs';
import {roleAudience, validRoleStates} from '../requirements/space/drafting/role-audience.mjs';
import {calendarDay,clockInput} from '../requirements/calendar.mjs';
import {isDeepStrictEqual as equal} from 'node:util';
import {label, requireShape as check, table, col, input, fields, insert, draftFor} from './process-kit.mjs';
import {compileRuleExpression, createVarGenerator} from './rule-expression.mjs';

const TOP_KEYS = ['title', 'summary', 'roles', 'tables', 'actions', 'invariants', 'examples'];
const TABLE_KEYS = ['key', 'label', 'fields', 'read', 'visibility', 'parent', 'orderBy'];
const FIELD_KEYS = ['key', 'label', 'type', 'unit', 'default', 'ref'];
const ACTION_KEYS = ['key', 'label', 'roles', 'inputs', 'let', 'checks', 'effects'];
const INPUT_KEYS = ['key', 'label', 'type', 'unit', 'min', 'required', 'ref'];
const INVARIANT_KEYS = ['key', 'label', 'when'];
const EXAMPLE_KEYS = ['name', 'steps'];
const STEP_KEYS = ['action', 'input', 'role', 'actor', 'expect', 'today'];
const VISIBILITY_KEYS = ['authorField', 'wholeRoles', 'whenTrue', 'roleWhen', 'holderField'];

// Initial authoring and follow-up edits use the same visibility vocabulary.
export const visibilityGuide=`Bind action.roles and table.read separately (arrays of declared role names). People doing the same job, including peers reading shared content, are different participants of ONE role. Do not invent a separate role for another member. Use distinct step.actor strings in examples, with step.role set to the role name. For owner-only rows released to specific roles at specific stages, use rules with e.g. table "visibility":{"authorField":"owner","roleWhen":[{"roles":["Reviewer"],"field":"status","values":["Submitted","Reviewed"]}]}. Readers must be in table.read AND match at least one visibility grant. roleWhen matches only the listed roles at the listed stages. authorField ALWAYS grants the creator access. Omit it if even the creator loses access at any point: keep a separate creator column for checks, not a grant. For a reader who takes over a record, e.g. "visibility":{"holderField":"handler","wholeRoles":["Lead"],"roleWhen":[{"roles":["Worker"],"field":"status","values":["Available"]}]}: use a separate handler text column initially empty and set to actorId on takeover. holderField is a sibling of roleWhen, never part of a group. A holder can read even when their role no longer has general access. Use literal text or Boolean values of a stored status field. Insert the text owner with "owner":"actorId", never a name input. Guard writes by role, ownership where needed and current stage. Optional wholeRoles grants unconditional access; whenTrue names a Boolean column releasing to ALL readers. These are independent OR grants, not restrictions. Never combine whenTrue with roleWhen. Keep a private response and its stage on the same owned row. A separate child list does not inherit visibility; if that relationship is essential but cannot be represented, return {"unsupported":true}.`;

// Match rule-expression identifiers. Two 48-character keys plus the RDL prefix still fit in 128.
const KEY_RE = /^[a-z][a-zA-Z0-9_]{0,47}$/;
const FIELD_TYPES = ['text', 'integer', 'bool', 'date'];
const storageType = type => type === 'date' ? 'text' : type;
const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

const boolLit = value => ({literal: {type: 'bool', value}});
const intLit = value => ({literal: {type: 'integer', unit: '1', value}});
const strLit = value => ({literal: {type: 'text', value}});

const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const exactKeys = (obj, allowed, msg) => {
  check(isPlain(obj), msg);
  const bad = Object.keys(obj).filter(k => !allowed.includes(k));
  check(bad.length === 0, `${msg}: unexpected key(s) ${bad.join(', ')}`);
};
const safeKey = (k, kind) => {
  check(typeof k === 'string' && KEY_RE.test(k) && !FORBIDDEN_KEYS.has(k), `Invalid ${kind} key: ${String(k)}`);
  return k;
};
const literalForType = (type, value, name) => {
  if (type === 'date') check(value === '' || calendarDay(value) !== null, `Invalid date default for '${name}'`);
  if (type === 'integer') {
    check(Number.isSafeInteger(value), `Field '${name}' default/value must be a safe integer`);
    return intLit(value);
  }
  if (type === 'bool') {
    check(typeof value === 'boolean', `Field '${name}' default/value must be a boolean`);
    return boolLit(value);
  }
  check(typeof value === 'string' && value.length <= 2000 && !value.includes('\0'), `Field '${name}' default/value must be a string`);
  return strLit(value);
};

// Build lazy short-circuiting conjunction using nested if nodes.
function lazyAnd(conditions) {
  if (!conditions.length) return boolLit(true);
  if (conditions.length === 1) return conditions[0];
  let acc = conditions[conditions.length - 1];
  for (let i = conditions.length - 2; i >= 0; i -= 1) {
    acc = {if: [conditions[i], acc, boolLit(false)]};
  }
  return acc;
}

// Condition that holds iff checks[0..idx-1] all hold and checks[idx] fails.
function firstFailureCondition(checks, idx) {
  let acc = {not: checks[idx]};
  for (let i = idx - 1; i >= 0; i -= 1) {
    acc = {if: [checks[i], acc, boolLit(false)]};
  }
  return acc;
}

function normalizeCheckList(rawChecks) {
  if (rawChecks === undefined) return [];
  check(Array.isArray(rawChecks) && rawChecks.length <= 16, 'checks must be an array of at most 16 items');
  return rawChecks.map(item => {
    exactKeys(item, ['when', 'message'], 'invalid check');
    check(typeof item.when === 'string' && item.when.trim().length > 0, 'check.when must be a non-empty expression string');
    const message = item.message === undefined ? '' : String(item.message).trim();
    check(message.length <= 200 && !/[\n\r\0]/.test(message), 'check.message must be a short single-line string');
    return {when: item.when.trim(), ...(message ? {message} : {})};
  });
}

export function normalizeRulesSpec(plan) {
  exactKeys(plan, TOP_KEYS, 'invalid rules specification');
  const title = label(plan.title);
  check(typeof plan.summary === 'string' && plan.summary.trim().length > 0 && !plan.summary.includes('\0'), 'rules.summary must be non-empty');
  const summary = plan.summary.trim();
  check(Array.isArray(plan.tables) && plan.tables.length >= 1 && plan.tables.length <= 6, 'rules.tables must contain 1-6 tables');
  check(Array.isArray(plan.actions) && plan.actions.length >= 1 && plan.actions.length <= 12, 'rules.actions must contain 1-12 actions');
  check(Array.isArray(plan.examples) && plan.examples.length >= 1 && plan.examples.length <= 4, 'rules.examples must contain 1-4 scenarios');

  const rawRoles = Array.isArray(plan.roles) && !plan.roles.length ? undefined : plan.roles;
  if (rawRoles !== undefined) {
    check(Array.isArray(rawRoles) && rawRoles.length >= 1 && rawRoles.length <= 8, 'rules.roles must contain 1-8 role names');
    const roleLabels = rawRoles.map(label);
    check(new Set(roleLabels).size === roleLabels.length, 'rules.roles must be unique');
  }

  const seenTables = new Set();
  const tables = plan.tables.map(t => {
    exactKeys(t, TABLE_KEYS, 'invalid table definition');
    const key = safeKey(t.key, 'table');
    check(!seenTables.has(key), `Duplicate table key '${key}'`);
    seenTables.add(key);
    const name = label(t.label);
    check(Array.isArray(t.fields) && t.fields.length >= 1 && t.fields.length <= 16, `table '${key}' fields must have 1-16 entries`);
    const seenFields = new Set();
    const cols = t.fields.map(f => {
      exactKeys(f, FIELD_KEYS, `invalid field in table '${key}'`);
      const fk = safeKey(f.key, 'field');
      check(!seenFields.has(fk), `Duplicate field key '${fk}' in table '${key}'`);
      seenFields.add(fk);
      check(FIELD_TYPES.includes(f.type), `Invalid field type '${String(f.type)}' in table '${key}.${fk}'`);
      const fl = label(f.label);
      if (f.ref !== undefined) {
        safeKey(f.ref, 'field.ref');
        check(f.type === 'text' && fk !== 'id', 'Only non-key text fields can reference a table');
      }
      const unit = f.unit === undefined ? undefined : String(f.unit).trim();
      if (f.default !== undefined) literalForType(f.type, f.default, `${key}.${fk}`);
      return {
        key: fk, label: fl, type: f.type, ...(f.ref ? {ref: f.ref} : {}),
        ...(unit ? {unit} : {}),
        ...(f.default !== undefined ? {default: f.default} : {}),
      };
    });
    const idField = cols.find(c => c.key === 'id');
    if (idField) check(idField.type === 'text', `table '${key}' primary key 'id' must have type 'text'`);
    if (t.visibility !== undefined) {
      exactKeys(t.visibility, VISIBILITY_KEYS, `invalid visibility in table '${key}'`);
    }
    if (t.parent !== undefined) {
      exactKeys(t.parent, ['table', 'field'], `invalid parent in table '${key}'`);
      safeKey(t.parent.table, 'parent.table');
      safeKey(t.parent.field, 'parent.field');
    }
    if (t.orderBy !== undefined) safeKey(t.orderBy, 'orderBy');
    return {
      key, label: name, fields: cols,
      ...(t.read !== undefined ? {read: t.read} : {}),
      ...(t.visibility !== undefined ? {visibility: structuredClone(t.visibility)} : {}),
      ...(t.parent !== undefined ? {parent: {...t.parent}} : {}),
      ...(t.orderBy !== undefined ? {orderBy: t.orderBy} : {}),
    };
  });

  const seenActions = new Set();
  const actions = plan.actions.map(a => {
    exactKeys(a, ACTION_KEYS, 'invalid action definition');
    const key = safeKey(a.key, 'action');
    check(!seenActions.has(key), `Duplicate action key '${key}'`);
    seenActions.add(key);
    const name = label(a.label);
    const rawInputs = a.inputs ?? [];
    check(Array.isArray(rawInputs) && rawInputs.length <= 16, `action '${key}' inputs must have at most 16 entries`);
    const seenInputs = new Set();
    const inputs = rawInputs.map(inp => {
      exactKeys(inp, INPUT_KEYS, `invalid input in action '${key}'`);
      const ik = safeKey(inp.key, 'input');
      check(!seenInputs.has(ik), `Duplicate input key '${ik}' in action '${key}'`);
      seenInputs.add(ik);
      check(FIELD_TYPES.includes(inp.type), `Invalid input type '${String(inp.type)}' in action '${key}.${ik}'`);
      const il = label(inp.label);
      if (inp.min !== undefined) {
        check(inp.type === 'integer' && Number.isSafeInteger(inp.min), `input '${key}.${ik}' min requires integer type and safe integer value`);
      }
      if (inp.required !== undefined) check(typeof inp.required === 'boolean', `input '${key}.${ik}' required must be boolean`);
      if (inp.ref !== undefined) safeKey(inp.ref, 'input.ref');
      const unit = inp.unit === undefined ? undefined : String(inp.unit).trim();
      return {
        key: ik, label: il, type: inp.type,
        ...(unit ? {unit} : {}),
        ...(inp.min !== undefined ? {min: inp.min} : {}),
        ...(inp.required !== undefined ? {required: inp.required} : {}),
        ...(inp.ref !== undefined ? {ref: inp.ref} : {}),
      };
    });
    const lets = {};
    if (a.let !== undefined) {
      check(isPlain(a.let) && Object.keys(a.let).length <= 16, `action '${key}' let must be an object with at most 16 entries`);
      for (const [lk, lv] of Object.entries(a.let)) {
        safeKey(lk, 'let');
        check(!seenInputs.has(lk), `let binding '${lk}' conflicts with input in action '${key}'`);
        check(typeof lv === 'string' && lv.trim().length > 0, `let binding '${lk}' must be a non-empty expression string`);
        lets[lk] = lv.trim();
      }
    }
    const checks = normalizeCheckList(a.checks);
    check(Array.isArray(a.effects) && a.effects.length >= 1 && a.effects.length <= 6, `action '${key}' effects must have 1-6 entries`);
    const effects = a.effects.map(e => {
      check(isPlain(e) && ['insert', 'update', 'delete'].includes(e.op), `invalid effect op in action '${key}'`);
      safeKey(e.table, 'effect.table');
      if (e.op === 'insert') {
        exactKeys(e, ['op', 'table', 'values'], `invalid insert effect in action '${key}'`);
        check(isPlain(e.values), `insert effect values must be an object in action '${key}'`);
        return {op: 'insert', table: e.table, values: structuredClone(e.values)};
      }
      if (e.op === 'delete') {
        exactKeys(e, ['op', 'table', 'where'], `invalid delete effect in action '${key}'`);
        check(typeof e.where === 'string' && e.where.trim().length > 0, `delete effect requires where expression in action '${key}'`);
        return {op: 'delete', table: e.table, where: e.where.trim()};
      }
      // update
      if (Object.hasOwn(e, 'cases')) {
        exactKeys(e, ['op', 'table', 'cases'], `invalid update cases effect in action '${key}'`);
        check(Array.isArray(e.cases) && e.cases.length >= 1 && e.cases.length <= 8, `update.cases must have 1-8 entries in action '${key}'`);
        const cases = e.cases.map(c => {
          exactKeys(c, ['when', 'set'], `invalid update case in action '${key}'`);
          check(typeof c.when === 'string' && c.when.trim().length > 0 && isPlain(c.set) && Object.keys(c.set).length >= 1,
            `update case requires when string and non-empty set object in action '${key}'`);
          return {when: c.when.trim(), set: structuredClone(c.set)};
        });
        return {op: 'update', table: e.table, cases};
      }
      exactKeys(e, ['op', 'table', 'where', 'set'], `invalid update effect in action '${key}'`);
      check(typeof e.where === 'string' && e.where.trim().length > 0 && isPlain(e.set) && Object.keys(e.set).length >= 1,
        `update effect requires where string and non-empty set object in action '${key}'`);
      return {op: 'update', table: e.table, where: e.where.trim(), set: structuredClone(e.set)};
    });
    return {
      key, label: name,
      ...(a.roles !== undefined ? {roles: a.roles} : {}),
      inputs,
      ...(Object.keys(lets).length ? {let: lets} : {}),
      checks,
      effects,
    };
  });

  const rawInvariants = plan.invariants ?? [];
  check(Array.isArray(rawInvariants) && rawInvariants.length <= 8, 'rules.invariants must contain at most 8 entries');
  const seenInvs = new Set();
  const invariants = rawInvariants.map(inv => {
    exactKeys(inv, INVARIANT_KEYS, 'invalid invariant');
    const key = safeKey(inv.key, 'invariant');
    check(!seenInvs.has(key), `Duplicate invariant key '${key}'`);
    seenInvs.add(key);
    check(typeof inv.when === 'string' && inv.when.trim().length > 0, `invariant '${key}' requires when expression`);
    check(typeof inv.label === 'string' && inv.label.trim().length > 0 && inv.label.length <= 200 && !/[\n\r\0]/.test(inv.label),
      `invariant '${key}' requires a label`);
    return {key, label: inv.label.trim(), when: inv.when.trim()};
  });

  const examples = plan.examples.map(ex => {
    exactKeys(ex, EXAMPLE_KEYS, 'invalid example scenario');
    const name = label(ex.name);
    check(Array.isArray(ex.steps) && ex.steps.length >= 1 && ex.steps.length <= RULE_SCENARIO_STEPS, `example '${name}' must contain 1-${RULE_SCENARIO_STEPS} steps`);
    const steps = ex.steps.map(st => {
      exactKeys(st, STEP_KEYS, `invalid step in example '${name}'`);
      safeKey(st.action, 'step.action');
      check(isPlain(st.input), `step.input must be an object in example '${name}'`);
      if (st.today !== undefined) check(calendarDay(st.today) !== null, `Invalid step.today in '${name}'`);
      // The declaration describes a business refusal. Runtime 'blocked' never satisfies it.
      const expect = ['rejected', 'blocked'].includes(st.expect) ? 'denied' : st.expect;
      check(expect === 'allowed' || expect === 'denied', `step.expect must be 'allowed' or 'denied' in example '${name}'`);
      return {
        action: st.action,
        ...(st.today !== undefined ? {today: st.today} : {}),
        input: structuredClone(st.input),
        ...(st.role !== undefined ? {role: String(st.role)} : {}),
        ...(st.actor !== undefined ? {actor: String(st.actor)} : {}),
        expect,
      };
    });
    return {name, steps};
  });

  return {
    title, summary,
    ...(rawRoles !== undefined ? {roles: rawRoles.map(label)} : {}),
    tables, actions, invariants, examples,
  };
}

// The model can repair expressions, not remove a capability, a condition,
// a write target, a role, or a refusal. Every scenario is run again afterwards.
export function sameRepairContract(before, after, issues = []) {
  if (issues.some(d => d.code === 'DRAFT_BOUNDARY_BLOCKED')) {
    if (!issues.every(d => d.zeroDivisor)) return false;
    // A boundary failure in an otherwise valid declaration is not permission
    // to rewrite formulas or fixtures. Permit only the proven domain check.
    const expected = structuredClone(before);
    for (const action of expected.actions) {
      const ids = new Set(issues.filter(d => d.actionId === `action.rules.${action.key}`).map(d => d.inputId.split('.').at(-1)));
      if (!ids.size) continue;
      const added = after.actions.find(a => a.key === action.key)?.checks?.slice(0,ids.size) ?? [];
      for (const c of added) {
        const match = /^\s*(?:([a-z][a-zA-Z0-9_]*)\s*!=\s*0|0\s*!=\s*([a-z][a-zA-Z0-9_]*))\s*$/.exec(c.when);
        if (!match || !ids.delete(match[1] ?? match[2]) || !c.message?.trim()) return false;
      }
      if (ids.size) return false;
      action.checks = [...added,...(action.checks ?? [])];
    }
    return equal(expected,after);
  }
  const shape = p => ({
    roles: p.roles ?? [],
    tables: p.tables.map(t => [t.key, t.read, t.visibility, t.parent, t.fields.map(f => [f.key, f.type, f.ref, f.unit, f.default])]),
    actions: p.actions.map(a => [a.key, a.roles, a.inputs?.map(i => [i.key, i.type, i.ref, i.min, i.required, i.unit]),
      a.checks?.length ?? 0, a.effects.map(e => [e.op, e.table,
        (e.cases ?? [e]).map(c => Object.keys(c.set ?? c.values ?? {}).sort())])]),
    invariants: p.invariants?.map(i => i.key) ?? [],
    examples: p.examples.map(e => e.steps.map(s => [s.action, s.expect, s.role, s.actor, s.today])),
  });
  if (equal(shape(before), shape(after))) return true;

  // A generator can emit an anonymous setup row and repeat it with an ID
  // for a later reference. Coalescing these is a fixture-only edit: require
  // the ENTIRE remaining declaration to be identical, including all values.
  const examples = before.examples.map(ex => ({...ex, steps: ex.steps.filter((step, i) => {
    const next = ex.steps[i + 1];
    if (step.expect !== 'allowed' || step.input?.id !== undefined || !next?.input?.id) return true;
    const action = before.actions.find(a => a.key === step.action);
    if (action?.effects.length !== 1 || action.effects[0].op !== 'insert') return true;
    const {id, ...input} = next.input;
    return !equal(step, {...next, input});
  })}));
  return equal({...before, examples}, after);
}

function checkHolder(node) {
  check(node?.actorId === true || node?.literal?.type === 'text' && node.literal.value === '',
    'visibility.holderField must be set to actorId or cleared');
}

function compileEffectValue(value, colSpec, ctx) {
  // Bare, localized words outside the identifier alphabet are data, not
  // executable tokens. Never reinterpret malformed expressions as literals.
  if (colSpec.type === 'text' && typeof value === 'string' && /^(?:[^\x00-\x7f\s]+(?: [^\x00-\x7f\s]+)*)?$/u.test(value) && /^[\p{L} ]*$/u.test(value)) return literalForType('text', value, colSpec.key);
  if (colSpec.type === 'date' && value === '') return strLit('');
  if (typeof value === 'string') return compileRuleExpression(value, ctx);
  return literalForType(colSpec.type, value, colSpec.key);
}

export function compileComposableRules(text, rawPlan) {
  const plan = normalizeRulesSpec(rawPlan);
  const zh = /\p{Script=Han}/u.test(text);

  const roleLabels = plan.roles ?? [zh ? '使用者' : 'Owner'];
  const roles = roleLabels.map((name, i) => ({id: `role.r${i + 1}`, name}));
  const roleMap = new Map();
  for (const r of roles) {
    roleMap.set(r.id, r.id);
    roleMap.set(r.name, r.id);
  }
  const resolveRoles = names => {
    if (names === undefined || (!plan.roles && Array.isArray(names) && !names.length)) return roles.map(r => r.id);
    check(Array.isArray(names) && names.length >= 1, 'role list must be non-empty');
    const ids = names.map(n => {
      const id = roleMap.get(String(n));
      check(id, `Unknown role '${String(n)}'`);
      return id;
    });
    return [...new Set(ids)];
  };

  // Build tables, entities, queries
  const tableMap = new Map();
  const entities = [];
  const queries = [];

  for (const t of plan.tables) {
    const entityId = `entity.rules.${t.key}`;
    const fieldId = `field.rules.${t.key}`;
    const hasExplicitId = t.fields.some(f => f.key === 'id');
    const allFields = hasExplicitId
      ? t.fields
      : [{key: 'id', label: zh ? '编号' : 'ID', type: 'text'}, ...t.fields];
    const columnsMap = new Map();
    const columns = allFields.map(f => {
      const displayLabel = f.unit && !f.label.includes(f.unit) ? `${f.label}（${f.unit}）` : f.label;
      // Keep internal RDL integer unit as '1' so declarative formulas compose cleanly without unit conflicts.
      const spec = col(f.key, displayLabel, storageType(f.type));
      columnsMap.set(f.key, {...f, spec, hasDefault: Object.hasOwn(f, 'default')});
      return spec;
    });
    tableMap.set(t.key, {
      key: t.key, label: t.label, entityId, fieldId,
      columns: columnsMap, allFields,
    });
    entities.push({id: entityId, name: t.label, fields: [table(fieldId, t.label, columns)]});
  }

  for (const t of plan.tables) {
    const info = tableMap.get(t.key);
    const readRoles = resolveRoles(t.read);
    const queryDef = {
      id: `query.rules.${t.key}`,
      name: t.label,
      sourceFieldId: info.fieldId,
      allowedRoles: readRoles,
      businessKey: {scope: info.entityId, columns: ['id']},
    };
    if (t.orderBy) {
      check(info.columns.has(t.orderBy), `orderBy field '${t.orderBy}' not found in table '${t.key}'`);
      queryDef.orderByFieldId = t.orderBy;
    }
    if (t.parent) {
      check(tableMap.has(t.parent.table), `parent table '${t.parent.table}' not found for table '${t.key}'`);
      check(info.columns.has(t.parent.field), `parent field '${t.parent.field}' not found in table '${t.key}'`);
      queryDef.filters = [{fieldId: t.parent.field, inputFieldId: `query.rules.${t.key}.${t.parent.field}`}];
    }
    if (t.visibility) {
      const {authorField, holderField, wholeRoles, whenTrue, roleWhen} = t.visibility;
      if (Object.hasOwn(t.visibility, 'holderField')) {
        check(roleWhen && holderField !== 'id' && holderField !== authorField && info.columns.get(holderField)?.type === 'text',
          'visibility.holderField needs a distinct text column and roleWhen');
      }
      if (authorField) {
        check(info.columns.get(authorField)?.type === 'text', `visibility.authorField '${authorField}' must be a text field on table '${t.key}'`);
      }
      if (whenTrue) {
        check(info.columns.get(whenTrue)?.type === 'bool', `visibility.whenTrue '${whenTrue}' must be a bool field on table '${t.key}'`);
      }
      queryDef.audience = {
        actorFields: [authorField, holderField].filter(Boolean),
        wholeRoles: roleWhen && Array.isArray(wholeRoles) && !wholeRoles.length ? [] : wholeRoles ? resolveRoles(wholeRoles) : [],
        ...(whenTrue ? {whenTrue} : {}),
      };
      if (roleWhen !== undefined) {
        check(!Object.hasOwn(t.visibility, 'whenTrue') && Array.isArray(roleWhen) && roleWhen.length,
          'roleWhen needs conditional readers, not public whenTrue');
        if (Object.hasOwn(t.visibility, 'authorField')) check(authorField && authorField !== 'id', 'Invalid visibility.authorField');
        queryDef.audience.roleWhen = roleWhen.map(group => {
          exactKeys(group, ['roles', 'field', 'values'], 'invalid roleWhen clause');
          check(Array.isArray(group.roles) && group.roles.length && group.roles.every(role => typeof role === 'string'),
            'roleWhen requires declared roles');
          check(!queryDef.audience.actorFields.includes(group.field) && validRoleStates(info.columns.get(group.field)?.type, group.values),
            'roleWhen requires a separate text or Boolean status field with matching literal values');
          return {roles: resolveRoles(group.roles), field: group.field, values: group.values};
        });
        // The author is permanent; the holder is assigned by an actual
        // participant's action. An empty actorFields is intentional: closing
        // a shared listing can exclude its author as well as its handler.
        info.authorField = authorField;
        info.holderField = holderField;
        info.audience = queryDef.audience;
        info.readRoles = readRoles;
      }
    }
    queries.push(queryDef);
  }

  // Build actions
  const actionMap = new Map();
  const draftActions = [];
  const optionalDates = new Set();

  for (const a of plan.actions) {
    const op = `rules.${a.key}`;
    const allowedRoles = resolveRoles(a.roles);
    const firstTableKey = a.effects[0].table;
    const firstTable = tableMap.get(firstTableKey);
    check(firstTable, `Unknown effect table '${firstTableKey}' in action '${a.key}'`);
    for (const e of a.effects) check(tableMap.has(e.table), `Unknown effect table '${e.table}' in action '${a.key}'`);

    const hasInsertWithoutId = a.effects.some(e => e.op === 'insert' && !Object.hasOwn(e.values, 'id'));
    const declaresIdInput = a.inputs.some(inp => inp.key === 'id');
    const autoId = hasInsertWithoutId && !declaresIdInput;

    const inputDefs = [];
    const inputMap = new Map();
    if (autoId) {
      const idCol = col('id', zh ? '编号' : 'ID', 'text');
      inputDefs.push(idCol);
      inputMap.set('id', {inputId: `${op}.id`, type: 'text', auto: true});
    }
    for (const inp of a.inputs) {
      if (inp.ref) check(tableMap.has(inp.ref), `input '${a.key}.${inp.key}' references unknown table '${inp.ref}'`);
      const displayLabel = inp.unit && !inp.label.includes(inp.unit) ? `${inp.label}（${inp.unit}）` : inp.label;
      const spec = {
        ...col(inp.key, displayLabel, storageType(inp.type)),
        ...(inp.min !== undefined ? {minimum: inp.min} : {}),
      };
      inputDefs.push(spec);
      inputMap.set(inp.key, {inputId: `${op}.${inp.key}`, type: inp.type, ref: inp.ref, required: inp.required !== false});
    }

    const letsMap = new Map(Object.entries(a.let ?? {}));
    const reserved = new Set([...inputMap.keys(), ...letsMap.keys()]);
    const nextVar = createVarGenerator(reserved);
    const today = () => {
      const key = 'system.today';
      if (!inputDefs.some(f => f.id === key)) inputDefs.push(col(key, zh ? '今天' : 'Today'));
      return input(op, key);
    };
    const exprCtx = {tables: tableMap, inputs: inputMap, roles: roleMap, lets: letsMap, nextVar, today};

    // Guard clauses: {expr, message?}
    const guardEntries = [];
    // Primary keys are stable even when the declaration supplies the key.
    for (const e of a.effects) {
      if (e.op === 'insert') {
        const target = tableMap.get(e.table);
        const explicit = Object.hasOwn(e.values, 'id');
        const id = explicit ? compileEffectValue(e.values.id, target.columns.get('id'), exprCtx) : input(op, 'id');
        if (explicit) guardEntries.push({expr: {nonBlank: id}});
        guardEntries.push({
          expr: {not: {hasKey: {from: {field: target.fieldId}, key: {id}}}},
          message: zh ? '编号已存在，未重复写入。' : 'An entry with this ID already exists.',
        });
      }
    }
    // 2. nonBlank for required text inputs (skip auto-id!)
    for (const inp of a.inputs) {
      if (inp.type === 'date') {
        const date = input(op, inp.key);
        const valid = {isDate: date};
        guardEntries.push({
          expr: inp.required === false ? {or: [{compare: ['eq', date, strLit('')]}, valid]} : valid,
          message: zh ? `请填写有效的「${inp.label}」。` : `Enter a valid ${inp.label}.`,
        });
      }
      if (inp.type === 'text' && inp.required !== false) {
        guardEntries.push({
          expr: {nonBlank: input(op, inp.key)},
          message: zh ? `请填写「${inp.label}」。` : `Enter ${inp.label}.`,
        });
      }
    }
    // A mention in a predicate is not evidence that a target exists.
    for (const inp of a.inputs.filter(i => i.ref)) {
      check(inp.type === 'text', 'Reference inputs must be text IDs');
      const refTable = tableMap.get(inp.ref);
      if (refTable.audience) {
        check(allowedRoles.every(id => refTable.readRoles.includes(id)), 'A referenced conditional record must be readable by the acting role');
        const as = nextVar();
        guardEntries.push({expr: {some: {from: {field: refTable.fieldId}, as, where: {and: [
          {compare: ['eq', {get: {record: {var: as}, fieldId: 'id'}}, input(op, inp.key)]},
          roleAudience(refTable.audience, as),
        ]}}}, message: zh ? '请重新选择可见的记录。' : 'Select a visible record again.'});
      }
      guardEntries.push({
        expr: {hasKey: {from: {field: refTable.fieldId}, key: {id: input(op, inp.key)}}},
        message: zh ? `找不到对应的「${refTable.label}」。` : `Referenced ${refTable.label} was not found.`,
      });
    }
    for (const c of a.checks) {
      const expr = compileRuleExpression(c.when, exprCtx);
      // Strict calendar arithmetic never invents a date. Guard operands of
      // direct comparisons only, not alternate branches or scoped lambdas.
      const dateOperands = node => {
        if (node?.calendarDay) return [node.calendarDay];
        const parts = node?.add ?? node?.sub;
        return parts ? parts.flatMap(dateOperands) : [];
      };
      for (const value of expr.compare?.slice(1).flatMap(dateOperands) ?? []) {
        if (value.input === `${op}.system.today`) continue;
        if (value.input && !a.inputs.some(i=>i.key===value.input.slice(op.length+1) && i.required===false)) continue;
        if (!value.input && !value.get?.record?.only && !value.if) continue;
        guardEntries.push({expr:{isDate:value},message:zh?'请先补齐有效的起算日期。':'Enter a valid start date first.'});
      }
      guardEntries.push({expr, ...(c.message ? {message: c.message} : {})});
    }

    // Group effects targeting the same table into one atomic effect per table.
    const grouped = new Map();
    for (const e of a.effects) {
      if (!grouped.has(e.table)) grouped.set(e.table, []);
      grouped.get(e.table).push(e);
    }

    const compiledEffects = [];
    for (const [tKey, list] of grouped.entries()) {
      const target = tableMap.get(tKey);
      // A selector addresses one record. Test the same expression used by the
      // effect, not an approximate reference derived from the request text.
      const matched = (as, where, n = 1) => {
        if (target.audience && n === 1) {
          check(allowedRoles.every(id => target.readRoles.includes(id)), 'Cannot change a conditional record outside its reader roles');
          // Check every targeted row before applying any effect, including
          // selectors expressed without a named reference input.
          guardEntries.push({expr: {every: {from: {field: target.fieldId}, as,
            where: {or: [{not: where}, roleAudience(target.audience, as)]}}},
            message: zh ? '请重新选择可见的记录。' : 'Select a visible record again.'});
        }
        guardEntries.push({
          expr: {compare: ['eq', {count: {filter: {from: {field: target.fieldId}, as, where}}}, intLit(n)]},
          message: zh ? `请重新选择「${target.label}」，每个目标必须唯一且不能重复。` : `Select distinct, existing ${target.label} records.`,
        });
      };
      const kinds = new Set(list.map(item => item.op));
      check(kinds.size === 1 || kinds.size === 2 && kinds.has('delete') && kinds.has('update'),
        `Action '${a.key}' cannot mix ${[...kinds].join(' and ')} on table '${tKey}'`);
      if (kinds.has('insert')) {
        check(list.length === 1, `Action '${a.key}' cannot perform multiple inserts on table '${tKey}'`);
        const eff = list[0];
        for (const k of Object.keys(eff.values)) {
          check(target.columns.has(k), `Unknown column '${k}' in insert on table '${tKey}' (action '${a.key}')`);
        }
        const recordValues = {};
        for (const [colKey, colInfo] of target.columns.entries()) {
          if (Object.hasOwn(eff.values, colKey)) {
            recordValues[colKey] = compileEffectValue(eff.values[colKey], colInfo, exprCtx);
          } else if (colKey === 'id' && inputMap.has('id')) {
            recordValues.id = input(op, 'id');
          } else if (colInfo.hasDefault) {
            recordValues[colKey] = literalForType(colInfo.type, colInfo.default, `${tKey}.${colKey}`);
          } else {
            throw new Error(`Missing value for column '${colKey}' in insert on table '${tKey}' (action '${a.key}')`);
          }
        }
        if (target.holderField) checkHolder(recordValues[target.holderField]);
        if (target.authorField) check(recordValues[target.authorField]?.actorId === true,
          'visibility.authorField must be assigned from actorId when creating a record');
        compiledEffects.push(insert(target.fieldId, recordValues));
      } else {
        // Resolve every selector against the pre-action rows. A deletion
        // removes one row; the map can only change surviving records.
        const removals = list.filter(e => e.op === 'delete');
        check(removals.length <= 1, `Action '${a.key}' cannot perform multiple deletes on table '${tKey}'`);
        const cases = list.filter(e => e.op === 'update').flatMap(e => e.cases ?? [{when: e.where, set: e.set}]);
        const uVar = nextVar();
        const innerScope = new Map([[uVar, {tableKey: tKey}]]);
        const rowCtx = {...exprCtx, scope: innerScope, implicitRow: {varName: uVar, tableKey: tKey}};
        const setCtx = {...rowCtx, implicitRow: {...rowCtx.implicitRow, assignment: true}};
        const source = {field: target.fieldId};
        const remove = removals.length ? compileRuleExpression(removals[0].where, rowCtx) : null;
        if (remove) matched(uVar, remove);
        const remaining = remove ? {filter: {from: source, as: uVar, where: {not: remove}}} : source;
        const selectors = [];
        let body = {var: uVar};
        for (let i = cases.length - 1; i >= 0; i -= 1) {
          const c = cases[i];
          const whenAst = compileRuleExpression(c.when, rowCtx);
          selectors.push(whenAst);
          matched(uVar, whenAst);
          const setAst = {};
          for (const [colKey, valExpr] of Object.entries(c.set)) {
            check(colKey !== 'id', `Primary key 'id' cannot be modified on table '${tKey}' (action '${a.key}')`);
            check(target.authorField !== colKey, 'visibility.authorField cannot be changed');
            const colInfo = target.columns.get(colKey);
            check(colInfo, `Unknown column '${colKey}' in update on table '${tKey}' (action '${a.key}')`);
            setAst[colKey] = compileEffectValue(valExpr, colInfo, setCtx);
            if (target.holderField === colKey) checkHolder(setAst[colKey]);
          }
          if (remove) {
            // An optional successor uses `where: P || fallback` and
            // `set: if(P, replacement, original)` for every column. Only
            // that explicit skip branch can coincide with the removed row.
            // Numeric equality (e.g. merging a zero balance) proves nothing.
            const [condition, yes] = whenAst.if ?? [];
            const optional = yes?.literal?.value === true &&
              a.inputs.filter(field => field.ref === tKey).length === 1 &&
              Object.entries(setAst).every(([fieldId, value]) =>
                value.if && equal(value.if[0], condition) &&
                equal(value.if[2], {get: {record: {var: uVar}, fieldId}}));
            const skip = optional ? {not: condition} : boolLit(false);
            guardEntries.push({expr: {every: {from: source, as: uVar,
              where: {if: [remove, {if: [whenAst, skip, boolLit(true)]}, boolLit(true)]}}},
              message: zh ? '请为修改和删除选择不同的记录。' : 'Select different records to update and delete.'});
          }
          body = {if: [whenAst, {update: {record: {var: uVar}, fields: setAst}}, body]};
        }
        if (selectors.length > 1) matched(uVar, {or: selectors}, selectors.length);
        compiledEffects.push({
          fieldId: target.fieldId,
          expr: cases.length ? {map: {from: remaining, as: uVar, value: body}} : remaining,
        });
      }
    }

    // Only explicit optional writes relax a date column, never a missing
    // required input. A blank date is not an epoch day or a calendar value.
    for (const effect of a.effects) {
      const writes = effect.op==='insert' ? [effect.values] : effect.op==='update' ? (effect.cases??[effect]).map(c=>c.set) : [];
      for(const fields of writes) for(const [key, value] of Object.entries(fields)) {
        if (tableMap.get(effect.table).columns.get(key)?.type!=='date') continue;
        if (value==='' || value==="''" || a.inputs.some(i=>i.key===value && i.type==='date' && i.required===false)) {
          optionalDates.add(`${effect.table}.${key}`);
        }
      }
    }
    const guard = guardEntries.length ? lazyAnd(guardEntries.map(g => g.expr)) : null;
    const allExprs = guardEntries.map(g => g.expr);
    const notices = [];
    const packed=guardEntries.filter(g=>g.message).length>8;
    for (let i = 0; !packed&&i < guardEntries.length; i += 1) {
      const msg = guardEntries[i].message;
      if (!msg) continue;
      notices.push({
        status: 'denied',
        condition: firstFailureCondition(allExprs, i),
        message: msg,
      });
    }

    const actionDef = {
      id: `action.${op}`,
      name: a.label,
      entityId: firstTable.entityId,
      allowedRoles,
      inputFields: fields(op, inputDefs),
      ...(guard ? {guard} : {}),
      ...(packed?{denialMessages:guardEntries.map(g=>g.message??null)}:notices.length?{notices}:{}),
      effects: compiledEffects,
    };
    actionMap.set(a.key, {action: actionDef, op, autoId, allowedRoles});
    draftActions.push(actionDef);
  }

  // Build invariants
  const invariants = plan.invariants.map(inv => {
    const invCtx = {tables: tableMap, inputs: new Map(), roles: roleMap, lets: new Map(), nextVar: createVarGenerator()};
    const condition = compileRuleExpression(inv.when, invCtx);
    return {
      id: `invariant.rules.${inv.key}`,
      text: inv.label,
      condition,
    };
  });

  // A computed write must preserve the same calendar contract as form entry.
  for (const t of plan.tables) for (const f of t.fields.filter(field => field.type === 'date')) {
    const value = {get: {record: {var: 'row'}, fieldId: f.key}};
    const valid = {isDate: value};
    invariants.push({
      id: `invariant.date.${t.key}.${f.key}`,
      text: zh ? `「${f.label}」应为有效日期。` : `${f.label} must be a calendar date.`,
      condition: {every: {from: {field: tableMap.get(t.key).fieldId}, as: 'row',
        where: f.default === '' || optionalDates.has(`${t.key}.${f.key}`) ? {or: [{compare: ['eq', value, strLit('')]}, valid]} : valid}},
    });
  }

  // Field references remain valid after every action, including deletions.
  for (const t of plan.tables) for (const f of t.fields.filter(field => field.ref)) {
    const target = tableMap.get(f.ref);
    check(target, `Unknown referenced table '${f.ref}'`);
    invariants.push({
      id: `invariant.ref.${t.key}.${f.key}`,
      text: zh ? `「${t.label}」的「${f.label}」必须对应一条现有的「${target.label}」。` : `${t.label}: ${f.label} must reference an existing ${target.label}.`,
      condition: compileRuleExpression(`every(${t.key}, src => exists(${f.ref}, dst => dst.id == src.${f.key}))`, {tables: tableMap}),
    });
  }

  // Build scenarios
  const scenarios = plan.examples.map((ex, idx) => {
    let exSeq = 0;
    const steps = ex.steps.map((st, sIdx) => {
      const target = actionMap.get(st.action);
      check(target, `Example '${ex.name}' references unknown action '${st.action}'`);
      const actorRoles = st.role !== undefined ? resolveRoles([st.role]) : [target.allowedRoles[0]];
      const rawInput = {...st.input};
      if (target.autoId && !Object.hasOwn(rawInput, 'id')) rawInput.id = String(exSeq + 1);
      if (target.autoId && st.expect === 'allowed') exSeq += 1;
      const mappedInput = {};
      const clock = clockInput(target.action);
      if (clock) {
        check(calendarDay(st.today) !== null, `Example '${ex.name}' step ${sIdx + 1} requires step.today (YYYY-MM-DD), outside input`);
        mappedInput[clock] = st.today;
      }
      for (const f of target.action.inputFields) {
        if (f.id === clock) continue;
        const shortKey = f.id.slice(target.op.length + 1);
        check(Object.hasOwn(rawInput, shortKey), `Example '${ex.name}' step ${sIdx + 1} (${st.action}) is missing input '${shortKey}'`);
        mappedInput[f.id] = rawInput[shortKey];
      }
      return {
        id: `step.rules.s${idx + 1}_${sIdx + 1}`,
        actionId: target.action.id,
        actorRoles,
        actorId: st.actor ?? `example.${actorRoles[0]}`,
        input: mappedInput,
        expect: st.expect === 'denied' ? {status: 'denied', worldUnchanged: true} : {status: 'allowed'},
      };
    });
    return {
      id: `scenario.rules.e${idx + 1}`,
      name: ex.name,
      steps,
    };
  });

  const draft = draftFor(text, {title: plan.title}, {
    summary: plan.summary,
    roles,
    entities,
    queries,
    actions: draftActions,
    ...(invariants.length ? {invariants} : {}),
    scenarios,
  });
  draft.domain = 'rules';
  return {draft, meta: {rules: plan}};
}
