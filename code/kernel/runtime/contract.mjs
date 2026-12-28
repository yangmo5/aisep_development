import schema from './contract.schema.json' with { type: 'json' };
import { compileExpression, fieldType, systemFields } from './expression.mjs';
import { isCompatibleUnit } from './quality.mjs';

function requireAt(ok, path, reason = '声明不合法，请核对该路径的字段、类型和引用。') {
  if (!ok) throw Object.assign(new TypeError(`Invalid contract at ${path}`), { code: 'CONTRACT', path, diagnostic:{ path, reason } });
}

// Exactly the vocabulary in contract.schema.json. Cross-references are bound separately.
function shape(spec, value, path) {
  if (spec.$ref) return shape(schema.$defs[spec.$ref.slice(8)], value, path);
  if ('const' in spec) requireAt(value === spec.const, path, `需要固定值 ${spec.const}。`);
  if (spec.enum) requireAt(spec.enum.includes(value), path, spec === schema.$defs.expr.prefixItems[0]
    ? '需要已声明的前缀运算符，请检查是否多套了一层数组或使用了未知运算符。'
    : `取值必须属于 ${spec.enum.join('、')}。`);
  if (!spec.type) return;
  const type = value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isSafeInteger(value) ? 'integer' : typeof value;
  const allowedTypes = [spec.type].flat();
  const typeMatch = allowedTypes.includes(type) || (type === 'integer' && allowedTypes.includes('number'));
  requireAt(typeMatch, path, `需要 ${spec.type}，实际为 ${type}。`);
  if (spec.pattern) requireAt(new RegExp(spec.pattern, 'u').test(value), path);
  if ('minimum' in spec) requireAt(value >= spec.minimum, path);
  if (type === 'array') {
    requireAt(value.length >= (spec.minItems ?? 0), path, `数组至少需要 ${spec.minItems} 项。`);
    if (spec.uniqueItems) requireAt(new Set(value).size === value.length, path);
    for (const [i, item] of value.entries()) shape(spec.prefixItems?.[i] ?? spec.items, item, `${path}[${i}]`);
  }
  if (type === 'object') {
    for (const key of spec.required ?? []) requireAt(Object.hasOwn(value, key), `${path}.${key}`, '缺少必填字段。');
    if (spec.oneOf) {
      const matches = spec.oneOf.filter(s => s.required.every(key => Object.hasOwn(value, key)));
      requireAt(matches.length === 1, path);
    }
    for (const [key, item] of Object.entries(value)) {
      const child = Object.hasOwn(spec.properties ?? {}, key) ? spec.properties[key] : spec.additionalProperties;
      requireAt(child, `${path}.${key}`, '不允许额外字段。');
      shape(child, item, `${path}.${key}`);
    }
  }
}

export function validateContract(contract) {
  compileContract(contract);
  return contract;
}

export function validValue(field, value) {
  if (value === null) return !field.required;
  if (typeof value !== fieldType(field)) return false;
  switch (field.type) {
    case 'integer': return Number.isSafeInteger(value) && !(value < field.min || value > field.max);
    case 'boolean': return true;
    case 'text': return !([...value].length > field.maxLength);
    case 'enum': return field.values.includes(value);
    case 'actor': return Boolean(value.trim());
    case 'time': return /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)
      && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value.replace(/(\d\d:\d\d:\d\d)Z$/, '$1.000Z');
    default: return field.type.startsWith('ref(') && Number.isSafeInteger(value) && value > 0;
  }
}

// Project only necessary integer limits. A branch or another record may
// further restrict the operation. The original validation and guard still run.
function inputBounds({ input, target, guard }) {
  const ranges = new Map();
  for (const { id, type, min, max } of input) {
    if (type !== 'integer' || id === target?.by) continue;
    ranges.set(id, { ...(min !== undefined && { min }), ...(max !== undefined && { max }) });
  }
  if (!ranges.size) return {};
  function visit(term) {
    if (!Array.isArray(term)) return;
    let [op, field, value] = term;
    if (op === 'and') return term.slice(1).forEach(visit);
    if (Number.isSafeInteger(field)) {
      [field, value] = [value, field];
      op = { gt:'lt', gte:'lte', lt:'gt', lte:'gte', eq:'eq' }[op];
    }
    if (field?.[0] !== 'input' || !Number.isSafeInteger(value)) return;
    const range = ranges.get(field[1]);
    if (!range) return;
    if (op === 'eq' || op === 'gte' || op === 'gt') range.min = Math.max(range.min ?? -Infinity, op === 'gt' ? value + 1 : value);
    if (op === 'eq' || op === 'lte' || op === 'lt') range.max = Math.min(range.max ?? Infinity, op === 'lt' ? value - 1 : value);
  }
  visit(guard);
  for (const [key, { min, max }] of ranges) {
    if ((min ?? Number.MIN_SAFE_INTEGER) > (max ?? Number.MAX_SAFE_INTEGER)) ranges.set(key, {});
  }
  return { bounds: Object.fromEntries(ranges) };
}

function unique(items, path) {
  requireAt(new Set(items.map(item => item.id.toLowerCase())).size === items.length, path);
}
function expression(ast, scope, path, expected) {
  try {
    return compileExpression(ast, scope, expected, path);
  } catch (error) {
    // Keep the public rule path stable. The correction receives the more precise diagnostic path.
    throw Object.assign(error, { path });
  }
}

export function compileContract(contract) {
  shape(schema, contract, '$');
  const { entities, roles, sources, commands, queries, invariants, scenarios, gaps } = contract;
  const qualityContracts = Array.isArray(contract.qualityContracts) ? contract.qualityContracts : [];
  const base = { entities, roles };
  for (const [name, items] of Object.entries({ entities, sources, commands, queries, invariants, qualityContracts, scenarios })) unique(items, name);
  requireAt(new Set(roles.map(id => id.toLowerCase())).size === roles.length, 'roles');
  const entity = (id, path) => {
    const match = entities.find(e => e.id === id);
    requireAt(match, path);
    return match;
  };
  function fields(items, path) {
    unique(items, path);
    for (const f of items) {
      const at = `${path}.${f.id}`;
      if (f.type.startsWith('ref(')) entity(f.type.slice(4, -1), at);
      requireAt((f.type === 'enum') === Boolean(f.values), at);
      requireAt(f.type === 'text' || !('maxLength' in f), at);
      requireAt(f.type === 'integer' || !('min' in f || 'max' in f), at);
      requireAt(!(f.min > f.max) && (!('default' in f) || validValue(f, f.default)), at);
    }
  }
  for (const e of entities) {
    requireAt(!/^sqlite_/i.test(e.id), e.id);
    fields(e.fields, e.id);
  }
  for (const r of [...commands, ...queries, ...invariants, ...qualityContracts, ...scenarios, ...gaps]) {
    requireAt(r.sources.every(id => sources.some(s => s.id === id)), `${r.id ?? 'gaps'}.sources`);
    if (r.roles) requireAt(r.roles.every(id => roles.includes(id)), `${r.id}.roles`);
    if (r.input) fields(r.input, `${r.id}.input`);
  }
  const qualityIds = new Set(qualityContracts.map(k => k.id));
  for (const k of qualityContracts) {
    requireAt(Number.isFinite(k.target), `${k.id}.target`, '质量契约目标值必须是有限数字。');
    requireAt(isCompatibleUnit(k.metric, k.unit), `${k.id}.unit`, `指标 ${k.metric} 与单位 ${k.unit} 不兼容。`);
  }
  for (const scenario of scenarios) {
    if (scenario.qualityRefs) {
      requireAt(scenario.qualityRefs.every(id => qualityIds.has(id)), `${scenario.id}.qualityRefs`, '场景引用的质量契约不存在。');
    }
    for (const [id, rows] of Object.entries(scenario.initial ?? {})) {
      const path = `${scenario.id}.initial.${id}`;
      const columns = [...entity(id, path).fields, ...systemFields.map(f => ({ ...f, required: true }))];
      for (const [i, row] of rows.entries()) {
        const missing = columns.filter(f => !Object.hasOwn(row, f.id)).map(f => f.id);
        if (missing.length) {
          const location = `${path}[${i}]`;
          throw Object.assign(new TypeError(`Invalid contract at ${location}`), { code: 'CONTRACT', path: location,
            diagnostic: { path: location, missing, reason: 'Initial rows need every business and system column.' } });
        }
        requireAt(Object.keys(row).length === columns.length && row._id > 0 && row._rev > 0, path);
        for (const f of columns) requireAt(Object.hasOwn(row, f.id) && validValue(f, row[f.id]), `${path}.${f.id}`);
      }
    }
    for (const step of scenario.steps) {
      requireAt(step.actor.roles.every(id => roles.includes(id)), `${scenario.id}.actor`);
      requireAt(step.command ? !('id' in step) && commands.some(c => c.id === step.command)
        : queries.some(q => q.id === step.query), `${scenario.id}.steps`);
    }
  }

  function bindQuery(q) {
    const columns = [...entity(q.entity, q.id).fields, ...systemFields];
    for (const name of [...q.fields, ...(q.order ?? []).map(o => o.field)]) {
      requireAt(columns.some(f => f.id === name), `${q.id}.${name}`);
    }
    const scope = { ...base, input: q.input ?? [], row: q.entity };
    return { ...q, input: scope.input, where: expression(q.where, scope, `${q.id}.where`, 'boolean').read };
  }
  function bindCommand(c) {
    const { id, input, target } = c;
    const scope = { ...base, input, row: target?.entity };
    if (target) {
      entity(target.entity, `${id}.target`);
      const key = input.find(f => f.id === target.by);
      requireAt(key?.required && ['integer', `ref(${target.entity})`].includes(key.type), `${id}.target.by`);
    }
    for (const ref of c.modifies) {
      const [name, key] = ref.split('.');
      requireAt(entity(name, id).fields.some(f => f.id === key), `${id}.modifies`);
    }
    const guard = expression(c.guard, scope, `${id}.guard`, 'boolean').read;
    const effects = c.effects?.map((effect, i) => {
      const path = `${id}.effects[${i}]`;
      const fields = entity(effect.entity, path).fields;
      const hasExplicitId = Object.hasOwn(effect, 'id');
      if (effect.op === 'insert') {
        requireAt(!hasExplicitId, `${path}.id`, '新增副作用不能指定 id。');
      } else if (!hasExplicitId) {
        requireAt(target?.entity === effect.entity, path, '更新或删除其他实体时必须通过 id 表达式指定目标记录编号。');
      }
      if (effect.op === 'delete') requireAt(!effect.set, path);
      else requireAt(effect.set && (effect.op === 'insert' || Object.keys(effect.set).length), path);
      const idExpr = hasExplicitId ? expression(effect.id, scope, `${path}.id`, 'number').read : undefined;
      const setScope = hasExplicitId
        ? { ...scope, outer: scope.row, row: effect.entity }
        : scope;
      const set = Object.entries(effect.set ?? {}).map(([key, ast]) => {
        const field = fields.find(f => f.id === key);
        requireAt(field, `${path}.${key}`);
        const value = expression(ast, setScope, `${path}.${key}`);
        requireAt(value.type === fieldType(field) || value.type === 'attr' || (value.type === 'null' && !field.required), `${path}.${key}`,
          `赋值需要 ${fieldType(field)}，实际为 ${value.type}。`);
        return [key, value.read];
      });
      return { ...effect, idExpr, set };
    });
    // An insert patch has no static effects. A single modified entity still
    // gives its postcondition a concrete row type without changing the schema.
    const written = [...new Set(c.modifies.map(key => key.split('.')[0]))];
    const primaryInsert = !target ? effects?.findLast(effect => effect.op === 'insert') : undefined;
    const deleted = target
      ? effects?.some(effect => effect.op === 'delete' && effect.entity === target.entity && !effect.idExpr)
      : (!primaryInsert && effects?.at(-1)?.op === 'delete');
    const after = { ...scope, row: deleted ? undefined : (target?.entity ?? primaryInsert?.entity ?? effects?.at(-1)?.entity ?? (written.length === 1 ? written[0] : undefined)) };
    const ensures = c.ensures.map((ast, i) => expression(ast, after, `${id}.ensures[${i}]`, 'boolean').read);
    return { ...c, effects, guard, ensures, ...inputBounds(c) };
  }
  return {
    entities, commands: commands.map(bindCommand), queries: queries.map(bindQuery),
    invariants: invariants.map(r => ({ id: r.id, check: expression(r.check, base, `${r.id}.check`, 'boolean').read })),
    qualityContracts,
  };
}
