// Pure, bounded, zero-JS declarative expression parser compiling to draft-schema.mjs DSL ASTs.
// Never uses eval, new Function, or dynamic code execution.

const MAX_SOURCE_LENGTH = 600;
const MAX_TOKENS = 384;
const MAX_DEPTH = 24;
const MAX_LET_DEPTH = 12;

// `process` is ordinary business vocabulary (e.g. film processing).
// The parser never resolves ambient globals; an undeclared `process` still fails
// in parsePrimary, so banning it here only blocks valid declared columns/inputs.
const FORBIDDEN_IDS = new Set([
  '__proto__', 'prototype', 'constructor', 'eval', 'Function',
  'globalThis', 'window', 'require', 'import',
]);

const TWO_CHAR_OPS = new Set(['=>', '<=', '>=', '==', '!=', '&&', '||']);
const ONE_CHAR_OPS = new Set(['+', '-', '*', '%', '<', '>', '!', '?', ':', '(', ')', ',', '.']);
const CMP_OPS = {'==': 'eq', '!=': 'ne', '<': 'lt', '<=': 'lte', '>': 'gt', '>=': 'gte'};

const intLit = value => ({literal: {type: 'integer', unit: '1', value}});
const boolLit = value => ({literal: {type: 'bool', value}});
const strLit = value => ({literal: {type: 'text', value}});

function assertSafeId(name, kind = 'identifier') {
  if (typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,47}$/.test(name) || FORBIDDEN_IDS.has(name)) {
    throw new Error(`Unsafe or invalid ${kind}: ${String(name)}`);
  }
  return name;
}

export function tokenizeRuleExpression(source) {
  if (typeof source !== 'string') throw new Error('Expression must be a string');
  if (source.length > MAX_SOURCE_LENGTH) throw new Error(`Expression exceeds ${MAX_SOURCE_LENGTH} characters`);
  const tokens = [];
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    if (/\s/.test(ch)) { i += 1; continue; }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i += 1;
      let text = '';
      let closed = false;
      while (i < n) {
        const c = source[i++];
        if (c === '\\') {
          if (i >= n) throw new Error('Unterminated escape in string literal');
          const next = source[i++];
          if (next === 'n') text += '\n';
          else if (next === 'r') text += '\r';
          else if (next === 't') text += '\t';
          else if (next === '\\' || next === "'" || next === '"') text += next;
          else throw new Error(`Unsupported escape sequence \\${next}`);
        } else if (c === quote) {
          closed = true;
          break;
        } else if (c === '\0') {
          throw new Error('Null byte in string literal');
        } else {
          text += c;
        }
      }
      if (!closed) throw new Error('Unterminated string literal');
      tokens.push({type: 'str', value: text});
    } else if (ch >= '0' && ch <= '9') {
      let start = i;
      while (i < n && source[i] >= '0' && source[i] <= '9') i += 1;
      if (i < n && source[i] === '.' && i + 1 < n && source[i + 1] >= '0' && source[i + 1] <= '9') {
        throw new Error('Only safe integer literals are supported in rule expressions');
      }
      const num = Number(source.slice(start, i));
      if (!Number.isSafeInteger(num)) throw new Error(`Integer literal out of safe range: ${source.slice(start, i)}`);
      tokens.push({type: 'int', value: num});
    } else if (i + 1 < n && TWO_CHAR_OPS.has(source.slice(i, i + 2))) {
      tokens.push({type: 'op', value: source.slice(i, i + 2)});
      i += 2;
    } else if (ONE_CHAR_OPS.has(ch)) {
      tokens.push({type: 'op', value: ch});
      i += 1;
    } else if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_') {
      let start = i;
      while (i < n && /[A-Za-z0-9_]/.test(source[i])) i += 1;
      const ident = source.slice(start, i);
      if (FORBIDDEN_IDS.has(ident)) throw new Error(`Forbidden identifier in rule expression: ${ident}`);
      tokens.push({type: 'id', value: ident});
    } else {
      throw new Error(`Unexpected character '${ch}' in rule expression`);
    }
    if (tokens.length > MAX_TOKENS) throw new Error(`Expression exceeds ${MAX_TOKENS} tokens`);
  }
  return tokens;
}

const isDirectColumnGet = (node, rowVar) =>
  node && typeof node === 'object' && node.get && node.get.record && node.get.record.var === rowVar;

const isInputNode = node => node && typeof node === 'object' && typeof node.input === 'string';

function normalizeEquality(op, left, right, rowVar) {
  if (op === 'eq' && rowVar && isInputNode(left) && isDirectColumnGet(right, rowVar)) {
    return {compare: ['eq', right, left]};
  }
  return {compare: [op, left, right]};
}

export function createVarGenerator(reserved = new Set()) {
  let seq = 0;
  return () => {
    for (;;) {
      const candidate = `r${++seq}`;
      if (!reserved.has(candidate)) return candidate;
    }
  };
}

export function compileRuleExpression(source, ctx = {}) {
  const {
    tables = new Map(),
    inputs = new Map(),
    roles = new Map(),
    lets = new Map(),
    scope = new Map(),
    implicitRow = null,
    nextVar = createVarGenerator(new Set([...scope.keys(), ...inputs.keys(), ...lets.keys()])),
    letStack = new Set(),
    letDepth = 0, expansion = {remaining: 4096},
  } = ctx;

  if (letDepth > MAX_LET_DEPTH) throw new Error(`Let expansion depth exceeded ${MAX_LET_DEPTH}`);
  const tokens = tokenizeRuleExpression(source);
  expansion.remaining -= tokens.length;
  if (expansion.remaining < 0) throw new Error('Expanded expression exceeds token budget');
  if (!tokens.length) throw new Error('Empty rule expression');
  let pos = 0;

  const peek = (offset = 0) => tokens[pos + offset] ?? null;
  const consume = () => tokens[pos++];
  const expectOp = op => {
    const tok = peek();
    if (!tok || tok.type !== 'op' || tok.value !== op) {
      throw new Error(`Expected '${op}' in rule expression, got ${tok ? JSON.stringify(tok.value) : 'end of input'}`);
    }
    return consume();
  };

  function resolveTable(tok) {
    if (!tok || tok.type !== 'id') throw new Error('Collection helper requires a declared table identifier as its first argument');
    const info = tables.get(tok.value);
    if (!info) throw new Error(`Unknown table '${tok.value}' in rule expression`);
    return {tableKey: tok.value, info};
  }

  function makeSubContext(overrides) {
    return {
      tables, inputs, roles, lets, scope, implicitRow,
      nextVar, letStack, letDepth, expansion, today: ctx.today,
      ...overrides,
    };
  }

  function checkDepth(depth) {
    if (depth > MAX_DEPTH) throw new Error(`Expression nesting exceeds ${MAX_DEPTH}`);
  }

  function parseExpression(depth, localScope, localImplicit) {
    checkDepth(depth);
    return parseTernary(depth, localScope, localImplicit);
  }

  function parseTernary(depth, localScope, localImplicit) {
    const cond = parseOr(depth, localScope, localImplicit);
    if (peek()?.type === 'op' && peek().value === '?') {
      consume();
      const thenBranch = parseExpression(depth + 1, localScope, localImplicit);
      expectOp(':');
      const elseBranch = parseExpression(depth + 1, localScope, localImplicit);
      return {if: [cond, thenBranch, elseBranch]};
    }
    return cond;
  }

  function parseOr(depth, localScope, localImplicit) {
    let left = parseAnd(depth, localScope, localImplicit);
    while (peek()?.type === 'op' && peek().value === '||') {
      consume();
      const right = parseAnd(depth, localScope, localImplicit);
      // Short-circuiting logical OR
      left = {if: [left, boolLit(true), right]};
    }
    return left;
  }

  function parseAnd(depth, localScope, localImplicit) {
    let left = parseCompare(depth, localScope, localImplicit);
    while (peek()?.type === 'op' && peek().value === '&&') {
      consume();
      const right = parseCompare(depth, localScope, localImplicit);
      // Short-circuiting logical AND
      left = {if: [left, right, boolLit(false)]};
    }
    return left;
  }

  // Text storage is shared by dates, IDs and free text. Resolve the declared
  // type before lowering an ordered comparison, including function aliases.
  function isCalendarOperand(node, localScope) {
    if (node.if) return isCalendarOperand(node.if[1], localScope) && isCalendarOperand(node.if[2], localScope);
    if (node.input) {
      if (node.input.endsWith('.system.today')) return true;
      return [...inputs.values()].some(i => i.inputId === node.input && i.type === 'date');
    }
    const record = node.get?.record;
    if (!record) return false;
    let table;
    if (record.var) {
      for (const [key, binding] of localScope) {
        if ((binding.as ?? key) === record.var) table = tables.get(binding.tableKey);
      }
    } else if (record.only?.filter?.from?.field) {
      table = [...tables.values()].find(t => t.fieldId === record.only.filter.from.field);
    }
    return table?.columns?.get(node.get.fieldId)?.type === 'date';
  }

  function parseCompare(depth, localScope, localImplicit) {
    const left = parseAdd(depth, localScope, localImplicit);
    const tok = peek();
    if (tok?.type === 'op' && Object.hasOwn(CMP_OPS, tok.value)) {
      consume();
      const op = CMP_OPS[tok.value];
      const right = parseAdd(depth, localScope, localImplicit);
      if (op !== 'eq' && op !== 'ne' && isCalendarOperand(left, localScope) && isCalendarOperand(right, localScope)) {
        return {compare: [op, {calendarDay: left}, {calendarDay: right}]};
      }
      return normalizeEquality(op, left, right, localImplicit?.varName ?? null);
    }
    return left;
  }

  function parseAdd(depth, localScope, localImplicit) {
    let left = parseMul(depth, localScope, localImplicit);
    while (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const right = parseMul(depth, localScope, localImplicit);
      left = op === '+' ? {add: [left, right]} : {sub: [left, right]};
    }
    return left;
  }

  function parseMul(depth, localScope, localImplicit) {
    let left = parseUnary(depth, localScope, localImplicit);
    while (peek()?.type === 'op' && (peek().value === '*' || peek().value === '%')) {
      const op = consume().value;
      const right = parseUnary(depth, localScope, localImplicit);
      left = op === '*' ? {mul: [left, right]} : {mod: [left, right]};
    }
    return left;
  }

  function parseUnary(depth, localScope, localImplicit) {
    checkDepth(depth);
    const tok = peek();
    if (tok?.type === 'op' && tok.value === '!') {
      consume();
      return {not: parseUnary(depth + 1, localScope, localImplicit)};
    }
    if (tok?.type === 'op' && tok.value === '-') {
      consume();
      const next = peek();
      if (next?.type === 'int') {
        consume();
        const neg = next.value === 0 ? 0 : -next.value;
        if (!Number.isSafeInteger(neg)) throw new Error(`Integer literal out of safe range: -${next.value}`);
        return intLit(neg);
      }
      return {sub: [intLit(0), parseUnary(depth + 1, localScope, localImplicit)]};
    }
    return parseMember(depth, localScope, localImplicit);
  }

  function parseMember(depth, localScope, localImplicit) {
    let node = parsePrimary(depth, localScope, localImplicit);
    while (peek()?.type === 'op' && peek().value === '.') {
      consume();
      const prop = peek();
      if (!prop || prop.type !== 'id') throw new Error('Expected field identifier after "."');
      consume();
      assertSafeId(prop.value, 'field name');
      node = {get: {record: node, fieldId: prop.value}};
    }
    return node;
  }

  function parseLambdaOrImplicit(depth, tableKey, localScope) {
    // Explicit arrow syntax: ident => expr
    if (peek()?.type === 'id' && peek(1)?.type === 'op' && peek(1).value === '=>') {
      const paramTok = consume();
      const param = assertSafeId(paramTok.value, 'lambda variable');
      consume(); // '=>'
      if (localScope.has(param)) {
        throw new Error(`Lambda variable '${param}' shadows an enclosing variable`);
      }
      const innerScope = new Map(localScope);
      const as = nextVar();
      innerScope.set(param, {tableKey, as});
      const body = parseExpression(depth + 1, innerScope, null);
      return {as, body, param};
    }
    // Implicit row variable shorthand: bind fresh var
    const varName = nextVar();
    const innerScope = new Map(localScope);
    innerScope.set(varName, {tableKey});
    const body = parseExpression(depth + 1, innerScope, {varName, tableKey});
    return {as: varName, body};
  }

  function parseCall(fnName, depth, localScope, localImplicit) {
    expectOp('(');
    // Collection helpers: first argument MUST be a declared table identifier
    if (['exists', 'some', 'every', 'count', 'find', 'sum'].includes(fnName)) {
      const tableTok = consume();
      const {tableKey, info} = resolveTable(tableTok);
      const fromRef = {field: info.fieldId};
      if (fnName === 'count') {
        if (peek()?.type === 'op' && peek().value === ')') {
          consume();
          return {count: fromRef};
        }
        expectOp(',');
        const {as, body} = parseLambdaOrImplicit(depth + 1, tableKey, localScope);
        expectOp(')');
        return {count: {filter: {from: fromRef, as, where: body}}};
      }
      if (fnName === 'sum') {
        expectOp(',');
        const first = parseLambdaOrImplicit(depth + 1, tableKey, localScope);
        if (peek()?.type === 'op' && peek().value === ')') {
          consume();
          return {sum: {map: {from: fromRef, as: first.as, value: first.body}}};
        }
        expectOp(',');
        // sum(rows, x => predicate, x.amount) abbreviates only the single
        // projected column. Give the map its own variable, never the filter's.
        const short = first.param && peek()?.value === first.param && peek(1)?.value === '.' &&
          peek(2)?.type === 'id' && peek(3)?.value === ')';
        let second;
        if (short) {
          if (inputs.has(first.param) || lets.has(first.param) || info.columns?.has(first.param)) {
            throw new Error(`Ambiguous sum selector '${first.param}'; use an explicit arrow`);
          }
          const as = nextVar();
          const inner = new Map(localScope).set(first.param, {tableKey, as});
          second = {as, body: parseExpression(depth + 2, inner, null)};
        } else second = parseLambdaOrImplicit(depth + 1, tableKey, localScope);
        expectOp(')');
        return {sum: {map: {from: {filter: {from: fromRef, as: first.as, where: first.body}}, as: second.as, value: second.body}}};
      }
      expectOp(',');
      const {as, body} = parseLambdaOrImplicit(depth + 1, tableKey, localScope);
      expectOp(')');
      if (fnName === 'exists' || fnName === 'some') return {some: {from: fromRef, as, where: body}};
      if (fnName === 'every') return {every: {from: fromRef, as, where: body}};
      return {only: {filter: {from: fromRef, as, where: body}}};
    }

    if (fnName === 'hasRole') {
      const argTok = consume();
      if (!argTok || argTok.type !== 'str') throw new Error('hasRole() requires a string role name or id');
      expectOp(')');
      const resolved = roles.get(argTok.value);
      if (!resolved) throw new Error(`Unknown role '${argTok.value}' in hasRole()`);
      return {hasRole: resolved};
    }

    const args = [];
    if (!(peek()?.type === 'op' && peek().value === ')')) {
      for (;;) {
        args.push(parseExpression(depth + 1, localScope, localImplicit));
        if (peek()?.type === 'op' && peek().value === ',') { consume(); continue; }
        break;
      }
    }
    expectOp(')');

    if (fnName === 'today') {
      if (args.length || !ctx.today) throw new Error('today() is available only in actions, without arguments');
      return ctx.today();
    }
    if (fnName === 'daysBetween') {
      if (args.length !== 2) throw new Error('daysBetween(start, end) requires two calendar dates');
      return {sub: [{calendarDay: args[1]}, {calendarDay: args[0]}]};
    }
    if (fnName === 'if') {
      if (args.length !== 3) throw new Error('if() requires exactly 3 arguments');
      return {if: [args[0], args[1], args[2]]};
    }
    if (['divFloor', 'divCeil', 'mod', 'min', 'max'].includes(fnName)) {
      if (args.length !== 2) throw new Error(`${fnName}() requires exactly 2 arguments`);
      return {[fnName]: [args[0], args[1]]};
    }
    if (fnName === 'abs') {
      if (args.length !== 1) throw new Error('abs() requires exactly 1 argument');
      return {if: [{compare: ['lt', args[0], intLit(0)]}, {sub: [intLit(0), args[0]]}, args[0]]};
    }
    if (fnName === 'nonBlank' || fnName === 'textLength') {
      if (args.length !== 1) throw new Error(`${fnName}() requires exactly 1 argument`);
      return {[fnName]: args[0]};
    }
    throw new Error(`Unknown function '${fnName}()' in rule expression`);
  }

  function parsePrimary(depth, localScope, localImplicit) {
    checkDepth(depth);
    const tok = peek();
    if (!tok) throw new Error('Unexpected end of rule expression');
    if (tok.type === 'op' && tok.value === '(') {
      consume();
      const expr = parseExpression(depth + 1, localScope, localImplicit);
      expectOp(')');
      return expr;
    }
    if (tok.type === 'int') { consume(); return intLit(tok.value); }
    if (tok.type === 'str') { consume(); return strLit(tok.value); }
    if (tok.type === 'id') {
      const name = consume().value;
      if (name === 'true') return boolLit(true);
      if (name === 'false') return boolLit(false);
      if (name === 'actorId') {
        if (peek()?.type === 'op' && peek().value === '(') {
          throw new Error('actorId is a value, not a function');
        }
        return {actorId: true};
      }
      if (peek()?.type === 'op' && peek().value === '(') {
        return parseCall(name, depth + 1, localScope, localImplicit);
      }
      // 1. Active lambda variable
      if (localScope.has(name)) return {var: localScope.get(name).as ?? name};
      // 2. Implicit row column (check ambiguity with inputs/lets)
      if (localImplicit) {
        const tableInfo = tables.get(localImplicit.tableKey);
        const isCol = tableInfo?.columns?.has(name) ?? false;
        const isExternal = (inputs.has(name) && !inputs.get(name).auto) || lets.has(name);
        if (isCol && isExternal && !localImplicit.assignment) {
          throw new Error(`Ambiguous identifier '${name}' is both a column of '${localImplicit.tableKey}' and an input/let binding; use explicit arrow syntax (x => ...)`);
        }
        if (isCol && !isExternal) return {get: {record: {var: localImplicit.varName}, fieldId: name}};
      }
      // 3. Let binding (lazily expanded with fresh vars & cycle detection)
      if (lets.has(name)) {
        if (letStack.has(name)) throw new Error(`Cyclic let binding detected involving '${name}'`);
        const nextStack = new Set(letStack);
        nextStack.add(name);
        return compileRuleExpression(lets.get(name), makeSubContext({
          // A let belongs to the action, not to the lambda that uses it.
          scope: new Map(),
          implicitRow: null,
          letStack: nextStack,
          letDepth: letDepth + 1,
        }));
      }
      // 4. Input field
      if (inputs.has(name)) return {input: inputs.get(name).inputId};
      throw new Error(`Unknown identifier '${name}' in rule expression`);
    }
    throw new Error(`Unexpected token ${JSON.stringify(tok.value)} in rule expression`);
  }

  const ast = parseExpression(0, scope, implicitRow);
  if (pos < tokens.length) {
    throw new Error(`Unexpected trailing token ${JSON.stringify(tokens[pos].value)} in rule expression`);
  }
  return ast;
}
