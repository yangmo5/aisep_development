// Prefix arrays are the only operators. String, boolean, integer and null are literals.
const fail = () => { throw Object.assign(new TypeError('Invalid expression'), { code: 'EXPRESSION' }); };
const node = (type, read) => ({ type, read });
const arithmetic = {
  add: (a, b) => a + b, sub: (a, b) => a - b, mul: (a, b) => a * b,
  div: (a, b) => a / b, mod: (a, b) => a % b, min: Math.min, max: Math.max,
};
const comparisons = {
  eq: (a, b) => a === b, ne: (a, b) => a !== b, lt: (a, b) => a < b,
  lte: (a, b) => a <= b, gt: (a, b) => a > b, gte: (a, b) => a >= b,
};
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
function commonType(parts) {
  const types = new Set(parts.map(p => p.type).filter(t => t !== 'attr' && t !== 'null'));
  if (types.size > 1) fail();
  return [...types][0] ?? parts.find(p => p.type === 'attr')?.type ?? 'null';
}

// Compile the whole tree, including inactive branches. Only evaluation short-circuits.
export function compileExpression(expr, scope, expected) {
  const part = bind(expr, scope);
  if (!expected) return part;
  if (part.type !== expected && part.type !== 'attr') fail();
  return node(expected, ctx => {
    const value = part.read(ctx);
    return typeof value === expected ? value : fail();
  });
}

function bind(expr, scope) {
  if (expr === null || typeof expr === 'string' || typeof expr === 'boolean' || Number.isSafeInteger(expr)) {
    return node(expr === null ? 'null' : typeof expr, () => expr);
  }
  if (!Array.isArray(expr)) fail();
  const [op, ...args] = expr;
  if (typeof op !== 'string') fail();
  const arity = n => { if (args.length !== n) fail(); };
  const child = (index, type) => compileExpression(args[index], scope, type);
  const [key] = args;
  switch (op) {
    case 'row': case 'input': {
      arity(1);
      const entity = scope.entities.find(e => e.id === scope.row);
      const fields = op === 'input' ? scope.input : entity && [...entity.fields, ...systemFields];
      const field = fields?.find(f => f.id === key);
      if (!field) fail();
      return node(fieldType(field), ctx => ctx[op]?.[key] ?? null);
    }
    case 'now': arity(0); return node('string', ctx => ctx.now);
    case 'actor.id': arity(0); return node('string', ctx => ctx.actor.id);
    case 'actor.hasRole':
      arity(1);
      if (!scope.roles.includes(key)) fail();
      return node('boolean', ctx => ctx.actor.roles.includes(key));
    case 'actor.attr':
      arity(1);
      if (typeof key !== 'string' || !key) fail();
      return node('attr', ({ actor }) => {
        if (!Object.hasOwn(actor.attrs ?? {}, key)) fail();
        const value = actor.attrs[key];
        return typeof value === 'string' || typeof value === 'boolean' || Number.isSafeInteger(value) ? value : fail();
      });
    case 'count': case 'exists': case 'sum': {
      arity(op === 'sum' ? 3 : 2);
      if (!scope.entities.some(e => e.id === key)) fail();
      const inner = { ...scope, row: key };
      const where = compileExpression(args[1], inner, 'boolean');
      const term = op === 'sum' && compileExpression(args[2], inner, 'number');
      return node(op === 'exists' ? 'boolean' : 'number', ctx => {
        let total = 0;
        for (const row of ctx.state[key]) {
          const local = { ...ctx, row };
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
      return node(commonType([yes, no]), ctx => (condition.read(ctx) ? yes : no).read(ctx));
    }
    case 'and': case 'or': {
      if (args.length < 2) fail();
      const terms = args.map((_, i) => child(i, 'boolean'));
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
    case 'in': {
      if (args.length < 2) fail();
      const terms = args.map((_, i) => child(i));
      commonType(terms);
      const [value, ...choices] = terms;
      return node('boolean', ctx => {
        const actual = value.read(ctx);
        return choices.some(t => t.read(ctx) === actual);
      });
    }
  }
  arity(2);
  if (Object.hasOwn(arithmetic, op)) {
    const left = child(0, 'number'), right = child(1, 'number');
    return node('number', ctx => checked(arithmetic[op](left.read(ctx), right.read(ctx))));
  }
  if (Object.hasOwn(comparisons, op)) {
    const left = child(0), right = child(1);
    const ordered = op !== 'eq' && op !== 'ne';
    const type = commonType([left, right]);
    if (ordered && (type === 'boolean' || [left.type, right.type].includes('null'))) fail();
    return node('boolean', ctx => {
      const a = left.read(ctx), b = right.read(ctx);
      if (ordered && (typeof a !== typeof b || !['number', 'string'].includes(typeof a))) fail();
      return comparisons[op](a, b);
    });
  }
  fail();
}
