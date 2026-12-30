// Prefix arrays are the only operators. String, boolean, integer and null are literals.
const fail = () => { throw Object.assign(new TypeError('Invalid expression'), { code: 'EXPRESSION' }); };
const node = (type, read, timeKind) => ({ type, read, timeKind });
const arithmetic = {
  add: (a, b) => a + b, sub: (a, b) => a - b, mul: (a, b) => a * b,
  div: (a, b) => a / b, mod: (a, b) => a % b, min: Math.min, max: Math.max,
};
const comparisons = {
  eq: (a, b) => a === b, ne: (a, b) => a !== b, lt: (a, b) => a < b,
  lte: (a, b) => a <= b, gt: (a, b) => a > b, gte: (a, b) => a >= b,
};

// The two UTC formats differ only by an optional three-digit fraction. Keep
// storage, projections and expression results in their original spelling.
export function timeKey(value) {
  return value?.length === 20 ? value.slice(0, -1) + '.000Z' : value;
}

// Match the UTC time field validation without rewriting the input or stored value.
// Only integral milliseconds are allowed: Date would otherwise silently truncate.
function offsetTime(value, milliseconds) {
  const valid = typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === timeKey(value);
  if (!valid || !Number.isSafeInteger(milliseconds)) fail();
  const result = Date.parse(value) + milliseconds;
  if (!Number.isSafeInteger(result)) fail();
  const date = new Date(result);
  if (!Number.isFinite(date.getTime())) fail();
  const iso = date.toISOString();
  return /^\d{4}-/.test(iso) ? iso : fail();
}

// Resolve only the chosen branch, once. An inactive branch never types a text value.
function operand(part, ctx) {
  while (part.select) part = part.select(ctx);
  return part;
}
function compareValues(op, left, a, right, b) {
  if (left.timeKind && right.timeKind && (left.timeKind === 'typed' || right.timeKind === 'typed')) {
    return comparisons[op](timeKey(a), timeKey(b));
  }
  return comparisons[op](a, b);
}

export const systemFields = [
  { id: '_id', type: 'integer' }, { id: '_rev', type: 'integer' },
  { id: '_createdAt', type: 'time' }, { id: '_createdBy', type: 'actor' },
];
export function fieldType({ type }) {
  if (type === 'integer' || type.startsWith('ref(')) return 'number';
  return type === 'boolean' ? 'boolean' : 'string';
}
function checked(value) {
  return Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER ? value : fail();
}
function invalid(path, op, reason) {
  const hint = op === 'sum' ? ' 使用 ["sum", entityId, whereBooleanExpr, numberValueExpr]，前者为布尔条件，后者为数值表达式。' : '';
  throw Object.assign(new TypeError('Invalid expression'), { code:'EXPRESSION', path,
    diagnostic:{ path, reason:`${op} ${reason}${hint}` } });
}

function commonType(parts, path, op, offset = 1) {
  const type = parts.find(p => p.type !== 'attr' && p.type !== 'null')?.type;
  const other = parts.findIndex(p => p.type !== 'attr' && p.type !== 'null' && p.type !== type);
  if (other !== -1) invalid(`${path}[${other+offset}]`, op, `需要 ${type}，实际为 ${parts[other].type}。`);
  return type ?? (parts.some(p => p.type === 'attr') ? 'attr' : 'null');
}

// Compile the whole tree, including inactive branches. Only evaluation short-circuits.
export function compileExpression(expr, scope, expected, path = '$', parent = '表达式') {
  const part = bind(expr, scope, path);
  if (!expected) return part;
  if (part.type !== expected && part.type !== 'attr') invalid(path, parent, `需要 ${expected}，实际为 ${part.type}。`);
  return node(expected, ctx => {
    const value = part.read(ctx);
    return typeof value === expected ? value : fail();
  });
}

function bind(expr, scope, path) {
  if (expr === null || typeof expr === 'string' || typeof expr === 'boolean' || Number.isSafeInteger(expr)) {
    const utc = typeof expr === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(expr);
    return node(expr === null ? 'null' : typeof expr, () => expr, utc ? 'literal' : undefined);
  }
  if (!Array.isArray(expr)) invalid(path, '表达式', '需要前缀数组、字符串、安全整数、布尔值或 null。');
  const [op, ...args] = expr;
  if (typeof op !== 'string') invalid(`${path}[0]`, '运算符', '应为字符串，请检查是否多套一层数组。');
  const arity = (n, minimum = false) => {
    if (minimum ? args.length < n : args.length !== n) {
      invalid(path, op, `需要${minimum ? '至少' : ''} ${n} 个参数，实际为 ${args.length} 个。`);
    }
  };
  const at = index => `${path}[${index+1}]`;
  const child = (index, type, context = scope) => compileExpression(args[index], context, type, at(index), op);
  const [key] = args;
  switch (op) {
    case 'row': case 'input': {
      // An aggregate shadows row. Depth 1 denotes only its immediate enclosing row.
      const outer = op === 'row' && args.length === 2 && args[1] === 1;
      arity(outer ? 2 : 1);
      if (outer && !scope.outer) {
        const hint = scope.row ? ` 当前作用域直接指向 ${scope.row}，请改用 ["row",${JSON.stringify(key)}]（不要加 ,1）。` : '';
        invalid(path, op, `此处没有可引用的外层记录。${hint}`);
      }
      const entity = scope.entities.find(e => e.id === (outer ? scope.outer : scope.row));
      const fields = op === 'input' ? scope.input : entity && [...entity.fields, ...systemFields];
      if (op === 'row' && !entity) invalid(path, op, '此处没有当前行。全局条件请在 exists、count 或 sum 内引用行字段。');
      const field = fields?.find(f => f.id === key);
      if (!field) invalid(at(0), op, `作用域内没有字段 ${JSON.stringify(key)}。`);
      return node(fieldType(field), ctx => ctx[outer ? 'outer' : op]?.[key] ?? null, field.type === 'time' ? 'typed' : undefined);
    }
    case 'now': arity(0); return node('string', ctx => ctx.now, 'typed');
    case 'time.add': {
      arity(2);
      const instant = child(0), milliseconds = child(1, 'number');
      if (instant.type !== 'string' || (!instant.timeKind && !instant.select)) {
        invalid(at(0), op, '需要 time 字段、UTC 时间字面量或产生 time 的表达式。');
      }
      return node('string', ctx => {
        const selected = operand(instant, ctx);
        if (!selected.timeKind) fail();
        return offsetTime(selected.read(ctx), milliseconds.read(ctx));
      }, 'typed');
    }
    case 'actor.id': arity(0); return node('string', ctx => ctx.actor.id);
    case 'actor.hasRole':
      arity(1);
      if (!scope.roles.includes(key)) invalid(at(0), op, '角色未声明。');
      return node('boolean', ctx => ctx.actor.roles.includes(key));
    case 'actor.attr':
      arity(1);
      if (typeof key !== 'string' || !key) invalid(at(0), op, '属性名必须是非空字符串。');
      return node('attr', ({ actor }) => {
        if (!Object.hasOwn(actor.attrs ?? {}, key)) fail();
        const value = actor.attrs[key];
        return typeof value === 'string' || typeof value === 'boolean' || Number.isSafeInteger(value) ? value : fail();
      });
    case 'count': case 'exists': case 'sum': {
      arity(op === 'sum' ? 3 : 2);
      if (!scope.entities.some(e => e.id === key)) invalid(at(0), op, '需要已声明的实体 id。');
      const inner = { ...scope, outer:scope.row, row: key };
      const where = child(1, 'boolean', inner);
      const term = op === 'sum' && child(2, 'number', inner);
      return node(op === 'exists' ? 'boolean' : 'number', ctx => {
        let total = 0;
        for (const row of ctx.state[key]) {
          const local = { ...ctx, outer:ctx.row, row };
          if (!where.read(local)) continue;
          if (op === 'exists') return true;
          total = checked(total + (term ? term.read(local) : 1));
        }
        return op === 'exists' ? false : total;
      });
    }
    case 'if': {
      arity(3);
      const condition = child(0, 'boolean'), yes = child(1), no = child(2);
      const select = ctx => condition.read(ctx) ? yes : no;
      return { type: commonType([yes, no], path, op, 2), select, read: ctx => select(ctx).read(ctx) };
    }
    case 'and': case 'or': {
      arity(1, true);
      const terms = args.map((_, i) => child(i, 'boolean'));
      if (terms.length === 1) return terms[0];
      return node('boolean', ctx => op === 'and' ? terms.every(t => t.read(ctx)) : terms.some(t => t.read(ctx)));
    }
    case 'not': {
      arity(1);
      const value = child(0, 'boolean');
      return node('boolean', ctx => !value.read(ctx));
    }
    case 'len': {
      arity(1);
      const value = child(0, 'string');
      return node('number', ctx => [...value.read(ctx)].length);
    }
    case 'trim': {
      arity(1);
      const value = child(0, 'string');
      // Unicode White_Space plus the BOM accepted by ECMAScript trim. The
      // result is an expression value; it does not mutate the stored input.
      return node('string', ctx => value.read(ctx).replace(/^[\p{White_Space}\uFEFF]+|[\p{White_Space}\uFEFF]+$/gu, ''));
    }
    case 'in': {
      arity(2, true);
      const terms = args.map((_, i) => child(i));
      commonType(terms, path, op);
      const [value, ...choices] = terms;
      return node('boolean', ctx => {
        const left = operand(value, ctx), actual = left.read(ctx);
        return choices.some(term => {
          const right = operand(term, ctx);
          return compareValues('eq', left, actual, right, right.read(ctx));
        });
      });
    }
  }
  if (Object.hasOwn(arithmetic, op)) {
    arity(2);
    const left = child(0, 'number'), right = child(1, 'number');
    return node('number', ctx => checked(arithmetic[op](left.read(ctx), right.read(ctx))));
  }
  if (Object.hasOwn(comparisons, op)) {
    arity(2);
    const left = child(0), right = child(1);
    const ordered = op !== 'eq' && op !== 'ne';
    commonType([left, right], path, op);
    if (ordered) for (const [i, part] of [left, right].entries()) {
      if (part.type === 'boolean' || part.type === 'null') invalid(at(i), op, `需要 number 或 string，实际为 ${part.type}。`);
    }
    return node('boolean', ctx => {
      const x = operand(left, ctx), a = x.read(ctx);
      const y = operand(right, ctx), b = y.read(ctx);
      if (ordered && (typeof a !== typeof b || !['number', 'string'].includes(typeof a))) fail();
      return compareValues(op, x, a, y, b);
    });
  }
  invalid(`${path}[0]`, op, '未知运算符。');
}
