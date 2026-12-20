// RIL-C 行式 DSL 解析器：spec.ril 文本 -> AST + 解析期结构诊断
//
// 语法（沿用旧 RIL，见 DSH-RIL-C-HANDOFF.md §3.1）：
//   @meta spec="1" title="扫雷"
//   view prototype "扫雷"
//     ui.page id=game "扫雷"
//       ui.buttons id=actions
//         ui.button id=btn "重新开始" emit=restart
//   规则：`#` 注释；2 空格缩进表父子；TYPE [id] ["label"] [key=value ...] [-> page]；
//   值支持带引号字符串（可用 \" \\ 转义）、[a,b] 列表、裸 token。
// 本模块只做词法/语法与缩进结构判断，组件白名单与语义校验在 validate.mjs。

export const SUPPORTED_SPEC_VERSION = '1';

// 统一换行、去 BOM（不改语义，便于跨平台 hash 稳定）
export function normalizeSource(source) {
  let text = typeof source === 'string' ? source : '';
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return text.replace(/\r\n?/g, '\n');
}

function makeDiagnostic(level, line, msg) {
  return { code: 'RIL011', level, line, msg };
}

// 读取行首缩进；width 为空格数（Tab 记 2 列），length 为实际字符数
function readIndent(raw) {
  let length = 0;
  let width = 0;
  let hasTab = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === ' ') {
      length += 1;
      width += 1;
    } else if (ch === '\t') {
      length += 1;
      width += 2;
      hasTab = true;
    } else {
      break;
    }
  }
  return { length, width, hasTab };
}

// 词法切分：字符串、[列表]、-> 箭头、裸 token
function tokenize(content, line, diagnostics) {
  const tokens = [];
  const n = content.length;
  let i = 0;

  while (i < n) {
    const ch = content[i];
    if (ch === ' ' || ch === '\t') {
      i += 1;
      continue;
    }
    if (ch === '#') break; // 行内注释

    if (ch === '"') {
      let value = '';
      let closed = false;
      i += 1;
      while (i < n) {
        const c = content[i];
        if (c === '\\' && i + 1 < n) {
          value += content[i + 1];
          i += 2;
          continue;
        }
        if (c === '"') {
          closed = true;
          i += 1;
          break;
        }
        value += c;
        i += 1;
      }
      if (!closed) diagnostics.push(makeDiagnostic('error', line, '字符串缺少结束引号'));
      tokens.push({ kind: 'string', value });
      continue;
    }

    if (ch === '[') {
      const start = i;
      const items = [];
      let current = '';
      let quote = null;
      let closed = false;
      i += 1;
      while (i < n) {
        const c = content[i];
        if (quote) {
          if (c === '\\' && i + 1 < n) {
            current += content[i + 1];
            i += 2;
            continue;
          }
          if (c === quote) {
            quote = null;
            i += 1;
            continue;
          }
          current += c;
          i += 1;
          continue;
        }
        if (c === '"' || c === "'") {
          quote = c;
          i += 1;
          continue;
        }
        if (c === ',') {
          items.push(current.trim());
          current = '';
          i += 1;
          continue;
        }
        if (c === ']') {
          closed = true;
          i += 1;
          break;
        }
        current += c;
        i += 1;
      }
      if (!closed) diagnostics.push(makeDiagnostic('error', line, '列表缺少结束的 ]'));
      items.push(current.trim());
      while (items.length > 0 && items[items.length - 1] === '') items.pop();
      tokens.push({ kind: 'list', value: items, raw: content.slice(start, i) });
      continue;
    }

    if (ch === '-' && content[i + 1] === '>') {
      tokens.push({ kind: 'arrow', value: '->' });
      i += 2;
      continue;
    }

    const start = i;
    while (i < n) {
      const c = content[i];
      if (c === ' ' || c === '\t' || c === '#' || c === '"' || c === '[' || c === ']') break;
      i += 1;
    }
    if (i === start) {
      i += 1; // 防御：无法消费的字符（如单独出现的 ]）
      continue;
    }
    tokens.push({ kind: 'bare', value: content.slice(start, i) });
  }
  return tokens;
}

// 解析 @meta ... 的 key=value 序列
function parseMeta(content, line, meta, diagnostics) {
  meta.present = true;
  meta.line = line;
  const rest = content.slice('@meta'.length).trim();
  if (!rest) {
    diagnostics.push(makeDiagnostic('error', line, 'meta 缺少属性，示例：@meta spec="1" title="标题"'));
    return;
  }
  const tokens = tokenize(rest, line, diagnostics);
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i];
    if (token.kind !== 'bare' || !token.value.includes('=')) {
      diagnostics.push(makeDiagnostic('error', line, '@meta 只接受 key=value 形式'));
      i += 1;
      continue;
    }
    const eq = token.value.indexOf('=');
    const key = token.value.slice(0, eq);
    let value = token.value.slice(eq + 1);
    if (value === '') {
      const next = tokens[i + 1];
      if (!next || next.kind === 'arrow' || next.kind === 'bare') {
        diagnostics.push(makeDiagnostic('error', line, `@meta 属性「${key}」缺少值`));
        i += 1;
        continue;
      }
      value = next.value;
      i += 2;
    } else {
      i += 1;
    }
    if (!key) {
      diagnostics.push(makeDiagnostic('error', line, '@meta 属性名不能为空'));
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(meta.props, key)) {
      diagnostics.push(makeDiagnostic('error', line, `@meta 属性重复：「${key}」`));
      continue;
    }
    meta.props[key] = value;
  }
  if (Object.prototype.hasOwnProperty.call(meta.props, 'spec')) {
    meta.spec = String(meta.props.spec);
  }
  if (typeof meta.props.title === 'string') meta.title = meta.props.title;
}

// 解析单行节点语句
function parseNodeTokens(tokens, line, diagnostics) {
  const first = tokens[0];
  if (!first || first.kind !== 'bare' || first.value.includes('=')) {
    diagnostics.push(makeDiagnostic('error', line, '无法解析节点：缺少组件类型'));
    return null;
  }
  const node = {
    type: first.value,
    id: null,
    label: null,
    props: {},
    refs: [],
    refsRaw: null,
    nav: null,
    line,
    depth: 0,
    children: [],
  };

  let i = 1;
  let positionalId = null;
  let positionalLabel = null;
  if (i < tokens.length && tokens[i].kind === 'bare' && !tokens[i].value.includes('=')) {
    positionalId = tokens[i].value;
    i += 1;
  }
  if (i < tokens.length && tokens[i].kind === 'string') {
    positionalLabel = tokens[i].value;
    i += 1;
  }

  while (i < tokens.length) {
    const token = tokens[i];
    if (token.kind === 'arrow') {
      if (node.nav !== null) {
        diagnostics.push(makeDiagnostic('error', line, '一行只允许一个 -> 导航目标'));
        i += 1;
        continue;
      }
      const target = tokens[i + 1];
      if (!target || target.kind === 'arrow') {
        diagnostics.push(makeDiagnostic('error', line, '-> 缺少导航目标页面 id'));
        i += 1;
        continue;
      }
      node.nav = String(target.value);
      i += 2;
      continue;
    }
    if (token.kind === 'bare') {
      const eq = token.value.indexOf('=');
      if (eq <= 0) {
        diagnostics.push(makeDiagnostic('error', line, `无法解析的 token：「${token.value}」`));
        i += 1;
        continue;
      }
      const key = token.value.slice(0, eq);
      let value = token.value.slice(eq + 1);
      if (value === '') {
        const next = tokens[i + 1];
        if (!next || next.kind === 'arrow' || next.kind === 'bare') {
          diagnostics.push(makeDiagnostic('error', line, `属性「${key}」缺少值`));
          i += 1;
          continue;
        }
        value = next.value;
        i += 2;
      } else {
        i += 1;
      }
      if (Object.prototype.hasOwnProperty.call(node.props, key)) {
        diagnostics.push(makeDiagnostic('error', line, `属性重复：「${key}」`));
        continue;
      }
      node.props[key] = value;
      continue;
    }
    if (token.kind === 'string') {
      // 显示名可以出现在 id= 之后（handoff 示例：ui.page id=game "扫雷"）
      if (node.label === null) {
        node.label = token.value;
        i += 1;
        continue;
      }
      diagnostics.push(makeDiagnostic('error', line, '多余的字符串 token（已有显示名）'));
      i += 1;
      continue;
    }
    // 多余的列表 token
    diagnostics.push(
      makeDiagnostic('error', line, `多余的 token（组件语句后只允许 key=value 或 -> page）`),
    );
    i += 1;
  }

  const idProp = node.props.id;
  if (positionalId !== null && idProp !== undefined) {
    diagnostics.push(
      makeDiagnostic('error', line, 'id 被重复指定（位置参数与 id= 同时出现）'),
    );
  }
  if (positionalId !== null) {
    node.id = positionalId;
  } else if (typeof idProp === 'string') {
    node.id = idProp;
  }
  node.label = node.label === null ? positionalLabel : node.label;

  if (node.props.refs !== undefined) {
    node.refsRaw = node.props.refs;
    node.refs = Array.isArray(node.props.refs)
      ? node.props.refs.map((item) => String(item))
      : [String(node.props.refs)];
    delete node.props.refs;
  }
  return node;
}

/**
 * 解析 RIL-C 文本。
 * @param {string} source spec.ril 文本
 * @returns {{meta:{present:boolean,spec:string|null,title:string|null,props:object,line:number},
 *            roots:Array<object>, diagnostics:Array<object>, lineCount:number}}
 */
export function parseSpec(source) {
  const text = normalizeSource(source);
  const lines = text.split('\n');
  const diagnostics = [];
  const roots = [];
  const meta = { present: false, spec: null, title: null, props: {}, line: 0 };
  const stack = [];
  let contentCount = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index];
    const line = index + 1;
    const indent = readIndent(raw);
    const content = raw.slice(indent.length);
    const trimmed = content.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (indent.hasTab || indent.width % 2 !== 0) {
      diagnostics.push(
        makeDiagnostic(
          'error',
          line,
          `缩进必须是 2 的倍数个空格${indent.hasTab ? '（禁止使用 Tab）' : ''}`,
        ),
      );
    }
    const depth = Math.floor(indent.width / 2);

    if (trimmed.startsWith('@meta')) {
      if (depth !== 0) diagnostics.push(makeDiagnostic('error', line, '@meta 必须顶格书写'));
      if (meta.present) {
        diagnostics.push(makeDiagnostic('error', line, '@meta 只能出现一次'));
        continue;
      }
      if (contentCount > 0) {
        diagnostics.push(makeDiagnostic('error', line, '@meta 必须位于 view 之前'));
      }
      parseMeta(content, line, meta, diagnostics);
      continue;
    }

    const tokens = tokenize(content, line, diagnostics);
    if (tokens.length === 0) continue;
    const node = parseNodeTokens(tokens, line, diagnostics);
    if (!node) continue;
    contentCount += 1;

    if (contentCount === 1 && depth > 0) {
      diagnostics.push(makeDiagnostic('error', line, '首个节点必须顶格（缩进为 0）'));
      node.depth = 0;
      roots.push(node);
      stack.length = 0;
      stack[0] = node;
      continue;
    }

    if (depth === 0) {
      if (roots.length > 0) {
        diagnostics.push(makeDiagnostic('error', line, '只允许一个顶层 view；发现额外的顶层节点'));
      }
      roots.push(node);
      stack.length = 0;
      stack[0] = node;
      continue;
    }

    if (stack.length === 0) {
      diagnostics.push(makeDiagnostic('error', line, '缺少父节点：缩进节点不能独立出现'));
      roots.push(node);
      stack[0] = node;
      continue;
    }

    if (depth > stack.length) {
      diagnostics.push(
        makeDiagnostic('error', line, `缩进跳跃：第 ${line} 行缩进 ${depth} 级，但缺少上一级父节点`),
      );
      node.depth = stack.length;
      stack[stack.length - 1].children.push(node);
      stack.push(node);
      continue;
    }

    const parent = stack[depth - 1];
    node.depth = depth;
    parent.children.push(node);
    stack.length = depth;
    stack.push(node);
  }

  return { meta, roots, diagnostics, lineCount: lines.length };
}
