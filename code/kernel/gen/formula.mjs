import { isDeepStrictEqual } from 'node:util';
import { parse } from 'acorn';

const binary = new Map(Object.entries({
  '+':'add', '-':'sub', '*':'mul', '/':'div', '%':'mod', '<':'lt', '<=':'lte', '>':'gt', '>=':'gte',
  '===':'eq', '!==':'ne', '&&':'and', '||':'or',
}));
const prop = n => n?.type === 'MemberExpression' && !n.optional && !n.computed ? n.property.name : undefined;
const name = n => n?.type === 'Identifier' ? n.name : undefined;
const reserved = new Set(['actor', 'rows', 'input', 'now', 'Math']);

export function invalid(path, reason, offset) {
  throw Object.assign(new TypeError(reason), { code:'AUTHORING', diagnostic:{ path, reason, offset } });
}

const infix = new Map([...binary].map(([symbol,op])=>[op,symbol]));
function rounded(x) {
  const fraction = ['mod',x,1];
  return ['sub',['sub',x,fraction],['if',['lt',fraction,0],1,0]];
}

// Print only the adopted, already typed tree. This view is regenerated at the model
// boundary and is never stored or evaluated. Aliases follow lexical scopes, not entity ids.
export function printFormula(ast) {
  if (!Array.isArray(ast) && typeof ast !== 'string') return ast;
  function render(tree,depth) {
    if (!Array.isArray(tree)) return JSON.stringify(tree);
    const [op,x,y,z]=tree;
    const show=node=>render(node,depth);
    const inner=node=>render(node,depth+1);
    const alias=n=>n===0 ? 'row' : `r${n}`;
    if (op==='row') return `${alias(depth-(y ?? 0))}.${x}`;
    if (op==='input') return `input.${x}`;
    if (op==='actor.id' || op==='now') return op;
    if (op==='actor.attr' || op==='actor.hasRole') return `${op}(${JSON.stringify(x)})`;
    if (op==='sub' && x?.[0]==='sub' && y?.[0]==='if' && isDeepStrictEqual(tree,rounded(x[1]))) return `Math.floor(${show(x[1])})`;
    if (infix.has(op)) return `(${tree.slice(1).map(show).join(` ${infix.get(op)} `)})`;
    if (op==='if') return `(${show(x)} ? ${show(y)} : ${show(z)})`;
    if (op==='len') return `${show(x)}.length`;
    if (op==='not') return `!(${show(x)})`;
    if (op==='min' || op==='max') return `Math.${op}(${show(x)},${show(y)})`;
    if (op==='in') return `[${tree.slice(2).map(show).join(',')}].includes(${show(x)})`;
    const r=alias(depth+1), base=`rows.${x}`;
    if (op==='exists') return `${base}.some(${r} => ${inner(y)})`;
    const selected=y===true ? base : `${base}.filter(${r} => ${inner(y)})`;
    if (op==='count') return `${selected}.length`;
    if (op==='sum') return `${selected}.reduce((n,${r}) => n + ${inner(z)}, 0)`;
    invalid('previous',`无法表示运算 ${op}。`);
  }
  return render(ast,0);
}

// Parse, never evaluate. Only the existing typed kernel can run the resulting expression.
export function lowerFormula(value, path, hasRow = true) {
  if (value === null || typeof value === 'boolean' || Number.isSafeInteger(value)) return value;
  if (typeof value !== 'string' || !value.trim()) invalid(path, '这里需要一个 JS 表达式字符串、整数、布尔或 null。');
  let tree;
  try { tree = parse(`(${value}\n)`, { ecmaVersion:2022 }); }
  catch (e) { invalid(path, '表达式的 JavaScript 语法不完整。只写表达式，字符串常量用单引号。', e.pos - 1); }
  if (tree.body.length !== 1 || tree.body[0].type !== 'ExpressionStatement') invalid(path, '只能填写一个表达式。');
  const fail = (n, why) => invalid(path, why, n.start - 1);
  function callback(n, count) {
    if (n.type !== 'ArrowFunctionExpression' || n.async || n.params.length !== count || !n.expression ||
      n.params.some(p => !name(p) || reserved.has(name(p)))) fail(n, '回调使用具名形参的同步箭头表达式，不能覆盖宿主变量。');
    return n.params.map(name);
  }
  function collection(n, scope) {
    if (prop(n) && name(n.object) === 'rows') return {entity:prop(n), where:true};
    if (n.type === 'CallExpression' && prop(n.callee) === 'filter' && n.arguments.length === 1) {
      const base = collection(n.callee.object, scope);
      const [f] = n.arguments, [alias] = callback(f, 1);
      const part = visit(f.body, {local:alias,parent:scope.local});
      return {entity:base.entity, where:base.where === true ? part : ['and',base.where,part]};
    }
    fail(n, '集合从 rows.实体 读取，可用 .filter(r => 条件) 筛选。');
  }
  function aggregate(n, scope, method, base, args) {
    const { entity, where } = collection(base, scope);
    if (method === 'length') return ['count',entity,where];
    const [f, initial] = args;
    if (method === 'reduce') {
      const hint = '求和写 .reduce((total, r) => total + r.qty, 0)，不支持其他折叠操作。';
      if (args.length !== 2 || initial.type !== 'Literal' || initial.value !== 0) fail(n, hint);
      const [acc, alias] = callback(f, 2), {body} = f;
      if (body.type !== 'BinaryExpression' || body.operator !== '+' || name(body.left) !== acc) fail(f, hint);
      return ['sum',entity,where,visit(body.right,{local:alias,parent:scope.local === acc ? undefined : scope.local})];
    }
    if (args.length !== 1) fail(n, 'some 和 every 接受一个条件函数。');
    const [alias] = callback(f, 1);
    const condition = visit(f.body,{local:alias,parent:scope.local});
    const check = method === 'every' ? ['not',condition] : condition;
    const found = ['exists',entity,where === true ? check : ['and',where,check]];
    return method === 'every' ? ['not',found] : found;
  }
  function visit(n, scope) {
    const child = node => visit(node,scope);
    switch (n.type) {
      case 'Literal':
        if (n.value === null || ['string','boolean'].includes(typeof n.value) || Number.isSafeInteger(n.value)) return n.value;
        break;
      case 'Identifier': if (n.name === 'now') return ['now']; break;
      case 'MemberExpression': {
        const key = prop(n), owner = name(n.object);
        if (!key) break;
        if (owner === 'input') return ['input',key];
        if (owner && owner === scope.local) return ['row',key];
        if (owner && owner === scope.parent) return ['row',key,1];
        if (owner === 'actor' && key === 'id') return ['actor.id'];
        if (owner === 'row') fail(n,'此处没有可引用的当前记录。只能使用本次形参和紧邻的上一层记录。');
        if (key === 'length') {
          if (name(n.object.object) === 'rows' || prop(n.object.callee) === 'filter') return aggregate(n,scope,'length',n.object);
          return ['len',child(n.object)];
        }
        break;
      }
      case 'ConditionalExpression': return ['if',child(n.test),child(n.consequent),child(n.alternate)];
      case 'LogicalExpression': case 'BinaryExpression':
        if (n.operator === '??') {
          const first = child(n.left);
          return ['if',['eq',first,null],child(n.right),first];
        }
        if (binary.has(n.operator)) return [binary.get(n.operator),child(n.left),child(n.right)];
        break;
      case 'UnaryExpression':
        if (n.operator === '!') return ['not',child(n.argument)];
        if (n.operator === '-') return ['sub',0,child(n.argument)];
        break;
      case 'CallExpression': {
        const method = prop(n.callee), base = n.callee.object, args = n.arguments;
        if (['reduce','some','every'].includes(method)) return aggregate(n,scope,method,base,args);
        if (name(base) === 'actor' && ['hasRole','attr'].includes(method) && args.length === 1 &&
          args[0].type === 'Literal' && typeof args[0].value === 'string') return [`actor.${method}`,args[0].value];
        if (name(base) === 'Math' && ['min','max'].includes(method) && args.length === 2) return [method,...args.map(child)];
        if (name(base) === 'Math' && method === 'floor' && args.length === 1) {
          // Remainder has the dividend's sign. Truncation alone would round a negative fraction up.
          return rounded(child(args[0]));
        }
        if (method === 'includes' && base.type === 'ArrayExpression' && args.length === 1 && base.elements.length &&
          base.elements.every(e=>e?.type === 'Literal')) return ['in',child(args[0]),...base.elements.map(child)];
        break;
      }
    }
    fail(n, `此表达式不能编译到内核。检查变量、严格相等比较和支持的函数。字符串常量需要单引号。出错片段 ${value.slice(n.start-1,Math.min(n.end-1,n.start+55))}`);
  }
  const result = visit(tree.body[0].expression,{local:hasRow ? 'row' : undefined});
  // Expansion (especially nested rounding) must remain proportional to the authoring input.
  let budget = 64 + value.length * 8;
  function measure(ast) {
    if (--budget < 0) invalid(path,'嵌套公式展开过大，请拆分计算或使用受限 extern。');
    if (Array.isArray(ast)) ast.forEach(measure);
  }
  measure(result);
  return result;
}
