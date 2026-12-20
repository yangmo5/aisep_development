// RIL-C 语义校验与模块静态检查（诊断码 RIL001–RIL015，行号 + 中文消息）
// 契约来源：docs/minimal-agent-v1/DSH-RIL-C-HANDOFF.md §3.2–§3.5、§6.2
// 只读：不写任何文件；模块语法检查通过 `node --check <file>` 子进程完成。

import { spawnSync } from 'node:child_process';
import {
  COMPONENT_TYPES,
  ID_PATTERN,
  ID_PATTERN_TEXT,
  getComponent,
  allowedPropNames,
} from './catalog.mjs';
import { REQ_EXACT, parseRequirements } from './coverage.mjs';

export const MODULE_MAX_BYTES = 200 * 1024;
export const MODULE_DEFINE_RE =
  /AisepModules\s*\.\s*define\s*\(\s*(["'])([^"']+)\1/g;

// 模块禁用模式（handoff §6.2 的机械检查；额外加 import/export/eval 以匹配 classic script 内联形态）
export const BANNED_PATTERNS = [
  { name: 'fetch(', re: /\bfetch\s*\(/ },
  { name: 'XMLHttpRequest', re: /\bXMLHttpRequest\b/ },
  { name: 'WebSocket', re: /\bWebSocket\b/ },
  { name: 'EventSource', re: /\bEventSource\b/ },
  { name: 'sendBeacon', re: /\bsendBeacon\b/ },
  { name: 'import(', re: /\bimport\s*\(/ },
  { name: 'import 语句', re: /(^|[^\w$.])import\s+[^(]/ },
  { name: 'export 语句', re: /(^|[^\w$.])export\s+(?:default|const|let|var|function|class|\{)/ },
  { name: 'window.parent', re: /\bwindow\s*\.\s*parent\b/ },
  { name: 'window.top', re: /\bwindow\s*\.\s*top\b/ },
  { name: 'parent/top 访问', re: /\b(?:parent|top)\s*\.\s*(?:document|location|frames|postMessage)\b/ },
  { name: 'document.cookie', re: /\bdocument\s*\.\s*cookie\b/ },
  { name: 'location 赋值', re: /\blocation\s*(?:\.\s*href\s*)?=(?!=)/ },
  { name: 'eval(', re: /\beval\s*\(/ },
  { name: 'new Function', re: /\bnew\s+Function\b/ },
];

export const RIL_LEVELS = Object.freeze({
  RIL001: 'error',
  RIL002: 'warning',
  RIL003: 'error',
  RIL004: 'error',
  RIL005: 'error',
  RIL006: 'error',
  RIL007: 'error',
  RIL008: 'warning',
  RIL009: 'error',
  RIL010: 'warning',
  RIL011: 'error',
  RIL012: 'error',
  RIL013: 'error',
  RIL014: 'error',
  RIL015: 'warning',
});

function diagnostic(code, line, msg) {
  const safeLine = Number.isFinite(line) && line >= 0 ? Math.trunc(line) : 0;
  return { code, level: RIL_LEVELS[code] || 'error', line: safeLine, msg };
}

// 必需的补全提示（帮助模型修复）
function requiredHint(type, prop) {
  if (type === 'ui.custom' && prop === 'module') return '；示例：ui.custom id=x module=my_module';
  if (type === 'ui.page' && prop === 'id') return '；ui.page 必须有全 spec 唯一的 id';
  if (type === 'view' && prop === 'id') return '；示例：view prototype "标题"';
  if (prop === 'bind') return '；bind 必须命中 data.json 中 datasets 的 key';
  return '';
}

function normalizeData(data) {
  const result = { datasets: {}, metrics: {} };
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    if (data.datasets && typeof data.datasets === 'object' && !Array.isArray(data.datasets)) {
      result.datasets = data.datasets;
    }
    if (data.metrics && typeof data.metrics === 'object' && !Array.isArray(data.metrics)) {
      result.metrics = data.metrics;
    }
  }
  return result;
}

/** 深度优先展开所有节点（含 view / 被忽略节点） */
export function flattenNodes(ast) {
  const nodes = [];
  const walk = (node) => {
    if (!node) return;
    nodes.push(node);
    for (const child of node.children || []) walk(child);
  };
  for (const root of ast.roots || []) walk(root);
  return nodes;
}

/** 被 ui.custom 引用的模块 id（按 spec 声明顺序，去重） */
export function referencedModules(ast) {
  const order = [];
  const seen = new Set();
  for (const node of flattenNodes(ast)) {
    if (node.ignored) continue;
    if (node.type !== 'ui.custom') continue;
    const moduleId = node.props ? node.props.module : undefined;
    if (typeof moduleId !== 'string' || !moduleId) continue;
    if (seen.has(moduleId)) continue;
    seen.add(moduleId);
    order.push({ id: moduleId, line: node.line });
  }
  return order;
}

/** 收集页面 id（导航目标校验用） */
function collectPageIds(roots) {
  const ids = new Set();
  const walk = (node) => {
    if (!node) return;
    if (node.type === 'ui.page' && typeof node.id === 'string' && node.id) ids.add(node.id);
    for (const child of node.children || []) walk(child);
  };
  for (const root of roots || []) walk(root);
  return ids;
}

function validateMeta(ast, diagnostics) {
  const meta = ast.meta;
  if (!meta || !meta.present) {
    diagnostics.push(
      diagnostic('RIL011', 1, '缺少 @meta 行，示例：@meta spec="1" title="标题"'),
    );
    return;
  }
  if (!meta.spec) {
    diagnostics.push(
      diagnostic('RIL011', meta.line || 1, '@meta 缺少 spec 版本，应为 spec="1"'),
    );
  } else if (String(meta.spec) !== '1') {
    diagnostics.push(
      diagnostic(
        'RIL011',
        meta.line || 1,
        `不支持的 RIL-C spec 版本「${meta.spec}」；当前编译器支持 spec="1"`,
      ),
    );
  }
}

const IDENTIFIER_PROPS = new Set(['emit', 'module', 'submit', 'select']);

function validatePropValue(node, key, constraint, value, diagnostics) {
  const line = node.line;
  if (constraint.fixed !== undefined && value !== constraint.fixed) {
    diagnostics.push(
      diagnostic(
        'RIL015',
        line,
        `属性「${key}」固定为「${constraint.fixed}」，当前为「${String(value)}」`,
      ),
    );
  }
  if (constraint.kind === 'string') {
    if (typeof value !== 'string' || value === '') {
      diagnostics.push(diagnostic('RIL015', line, `属性「${key}」应为非空字符串`));
      return;
    }
    if (IDENTIFIER_PROPS.has(key) && !ID_PATTERN.test(value)) {
      diagnostics.push(
        diagnostic(
          'RIL015',
          line,
          `属性「${key}」应为标识符（${ID_PATTERN_TEXT}），当前为「${value}」`,
        ),
      );
    }
    return;
  }
  if (constraint.kind === 'list') {
    if (!Array.isArray(value)) {
      diagnostics.push(
        diagnostic('RIL015', line, `属性「${key}」应为列表，如 ${key}=[a,b]`),
      );
      return;
    }
    if (value.some((item) => typeof item !== 'string' || item === '')) {
      diagnostics.push(
        diagnostic('RIL015', line, `属性「${key}」的列表元素必须是非空字符串`),
      );
    }
    return;
  }
  if (constraint.kind === 'enum') {
    if (typeof value !== 'string' || !constraint.values.includes(value)) {
      diagnostics.push(
        diagnostic(
          'RIL015',
          line,
          `属性「${key}」的值「${String(value)}」不合法，可选：${constraint.values.join(' / ')}`,
        ),
      );
    }
  }
}

function validateRefs(node, requirements, diagnostics) {
  if (node.refsRaw !== null && !Array.isArray(node.refsRaw)) {
    diagnostics.push(
      diagnostic('RIL015', node.line, 'refs 应为列表，如 refs=[REQ-001,REQ-002]'),
    );
  }
  const refs = Array.isArray(node.refs) ? node.refs : [];
  for (const ref of refs) {
    if (!REQ_EXACT.test(ref)) {
      diagnostics.push(
        diagnostic('RIL005', node.line, `refs 值「${ref}」不是合法需求编号（REQ-三位数字）`),
      );
      continue;
    }
    if (!requirements.byId.has(ref)) {
      const hint =
        requirements.all && requirements.all.length > 0
          ? `已定义需求：${requirements.all.join(', ')}`
          : '未找到 requirements.md 中的 REQ 定义';
      diagnostics.push(
        diagnostic('RIL005', node.line, `refs 引用不存在的需求「${ref}」；${hint}`),
      );
    }
  }
}

function fieldNamesOf(dataset) {
  if (!Array.isArray(dataset) || dataset.length === 0) return null;
  const row = dataset[0];
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  return Object.keys(row);
}

function validateComponentSpecific(node, data, diagnostics) {
  const datasets = data.datasets;
  const datasetOf = (key) => {
    if (typeof key !== 'string' || !key) return null;
    if (!Object.prototype.hasOwnProperty.call(datasets, key)) {
      const available = Object.keys(datasets).join(', ') || '无';
      diagnostics.push(
        diagnostic('RIL007', node.line, `bind 数据集不存在：「${key}」；可用数据集：${available}`),
      );
      return null;
    }
    const dataset = datasets[key];
    if (!Array.isArray(dataset)) {
      diagnostics.push(diagnostic('RIL015', node.line, `数据集「${key}」应为数组`));
      return null;
    }
    return dataset;
  };
  const checkColumns = (key, dataset, allowEmpty) => {
    const columns = node.props[key];
    if (!Array.isArray(columns)) return;
    if (columns.length === 0) {
      if (!allowEmpty) {
        diagnostics.push(diagnostic('RIL015', node.line, `属性「${key}」不能为空列表`));
      }
      return;
    }
    const fields = fieldNamesOf(dataset);
    if (!fields) return;
    for (const column of columns) {
      if (!fields.includes(column)) {
        diagnostics.push(
          diagnostic(
            'RIL015',
            node.line,
            `「${key}」中的「${column}」不是数据集「${node.props.bind}」的字段；可用字段：${fields.join(', ')}`,
          ),
        );
      }
    }
  };

  if (node.type === 'ui.metrics') {
    const bind = node.props.bind;
    if (typeof bind !== 'string') return;
    const metricKeys = Object.keys(data.metrics);
    if (metricKeys.length === 0) {
      diagnostics.push(
        diagnostic('RIL015', node.line, 'data.json 缺少 metrics 对象；指标卡将显示为空'),
      );
      return;
    }
    const columns = node.props.columns;
    if (!Array.isArray(columns)) return;
    if (columns.length === 0) {
      diagnostics.push(diagnostic('RIL015', node.line, '属性「columns」不能为空列表'));
      return;
    }
    for (const column of columns) {
      if (!metricKeys.includes(column)) {
        diagnostics.push(
          diagnostic(
            'RIL015',
            node.line,
            `「columns」中的「${column}」不是 data.metrics 的 key；可用：${metricKeys.join(', ')}`,
          ),
        );
      }
    }
  } else if (node.type === 'ui.table') {
    const dataset = datasetOf(node.props.bind);
    if (dataset) checkColumns('columns', dataset, false);
  } else if (node.type === 'ui.detail') {
    datasetOf(node.props.bind);
  } else if (node.type === 'ui.form') {
    const dataset = datasetOf(node.props.bind);
    if (dataset) checkColumns('fields', dataset, true);
  }
}

function validatePlacement(node, parent, diagnostics) {
  const parentComp = getComponent(parent.type);
  if (!parentComp) return;
  if (parent.type === 'view') {
    if (node.type !== 'ui.page') {
      diagnostics.push(
        diagnostic('RIL009', node.line, `view 只允许包含 ui.page，发现「${node.type}」`),
      );
    }
    return;
  }
  if (parent.type === 'ui.page') {
    if (node.type === 'ui.page') {
      diagnostics.push(diagnostic('RIL009', node.line, 'ui.page 只能直接位于 view 下'));
    } else if (node.type === 'ui.button') {
      diagnostics.push(diagnostic('RIL009', node.line, 'ui.button 必须放在 ui.buttons 中'));
    } else if (!parentComp.children.includes(node.type)) {
      diagnostics.push(diagnostic('RIL009', node.line, `组件「${node.type}」不能放在 ui.page 下`));
    }
    return;
  }
  if (parent.type === 'ui.buttons') {
    if (node.type !== 'ui.button') {
      diagnostics.push(
        diagnostic('RIL009', node.line, `ui.buttons 只能包含 ui.button，发现「${node.type}」`),
      );
    }
    return;
  }
  // 叶子父节点的情况已在 RIL010 中标记忽略，不再重复报位置错误
}

function visitNode(node, parent, state, inheritedIgnored) {
  const { diagnostics, data, requirements, seenIds, pageIds } = state;
  const comp = getComponent(node.type);
  let ignored = inheritedIgnored;

  if (!ignored && parent) {
    const parentComp = getComponent(parent.type);
    if (!parentComp) {
      ignored = true; // 父组件未知，子树无法渲染
    } else if (parentComp.children.length === 0) {
      diagnostics.push(
        diagnostic(
          'RIL010',
          node.line,
          `组件「${parent.type}」不允许子节点，已忽略子节点「${node.type}」`,
        ),
      );
      ignored = true;
    }
  }
  node.ignored = ignored;

  if (comp) {
    // id：类型、格式、唯一性、必需
    const rawId = node.props ? node.props.id : undefined;
    if (node.id !== null) {
      if (!ID_PATTERN.test(node.id)) {
        diagnostics.push(
          diagnostic('RIL015', node.line, `id「${node.id}」不合法，应为 ${ID_PATTERN_TEXT}`),
        );
      } else if (seenIds.has(node.id)) {
        diagnostics.push(
          diagnostic(
            'RIL004',
            node.line,
            `id 重复：「${node.id}」首次出现于第 ${seenIds.get(node.id)} 行`,
          ),
        );
      } else {
        seenIds.set(node.id, node.line);
      }
    } else if (rawId !== undefined) {
      diagnostics.push(diagnostic('RIL015', node.line, 'id 必须是字符串'));
    }
    for (const required of comp.required) {
      if (required === 'id') {
        if (!node.id) {
          diagnostics.push(
            diagnostic(
              'RIL003',
              node.line,
              `组件「${node.type}」缺少必需属性「id」${requiredHint(node.type, 'id')}`,
            ),
          );
        }
        continue;
      }
      const value = node.props ? node.props[required] : undefined;
      if (required === 'text' && comp.textFromLabel && value === undefined && node.label !== null) {
        continue; // 兼容 `ui.text id=x "文字"` 的显示名简写
      }
      if (value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) {
        diagnostics.push(
          diagnostic(
            'RIL003',
            node.line,
            `组件「${node.type}」缺少必需属性「${required}」${requiredHint(node.type, required)}`,
          ),
        );
      }
    }
    if (node.type === 'ui.button' && !node.props.emit && !node.nav) {
      diagnostics.push(
        diagnostic('RIL003', node.line, 'ui.button 至少需要 emit=...（前端动作）或 -> page（导航）'),
      );
    }

    // 属性：未知 / 类型 / 枚举
    for (const [key, value] of Object.entries(node.props || {})) {
      if (key === 'id') continue;
      const constraint = comp.props[key];
      if (!constraint) {
        diagnostics.push(
          diagnostic(
            'RIL002',
            node.line,
            `组件「${node.type}」不支持属性「${key}」；允许：${allowedPropNames(node.type).join(', ')}`,
          ),
        );
        continue;
      }
      validatePropValue(node, key, constraint, value, diagnostics);
    }

    validateRefs(node, requirements, diagnostics);

    if (node.nav !== null) {
      if (node.type !== 'ui.button') {
        diagnostics.push(
          diagnostic(
            'RIL015',
            node.line,
            `只有 ui.button 支持 -> page 导航，当前组件为「${node.type}」`,
          ),
        );
      }
      if (!pageIds.has(node.nav)) {
        diagnostics.push(
          diagnostic(
            'RIL006',
            node.line,
            `导航目标页面不存在：「${node.nav}」；现有页面：${[...pageIds].join(', ') || '无'}`,
          ),
        );
      }
    }

    if (comp.interactive && !node.id) {
      diagnostics.push(
        diagnostic('RIL008', node.line, `交互组件「${node.type}」缺少显式 id`),
      );
    }

    validateComponentSpecific(node, data, diagnostics);
  } else {
    diagnostics.push(
      diagnostic(
        'RIL001',
        node.line,
        `未知组件「${node.type}」；可用组件：${COMPONENT_TYPES.join(', ')}`,
      ),
    );
  }

  if (!ignored && parent) validatePlacement(node, parent, diagnostics);

  for (const child of node.children || []) {
    visitNode(child, node, state, ignored);
  }
}

function lineOf(source, index) {
  if (typeof index !== 'number' || index < 0) return 0;
  return source.slice(0, index).split('\n').length;
}

function checkModuleFile(file, id, refLine) {
  const diagnostics = [];
  const label = `modules/${id}.js`;
  if (file.readError) {
    diagnostics.push(diagnostic('RIL013', refLine, `模块 ${label} 读取失败：${file.readError}`));
  }
  if (file.decodeError) {
    diagnostics.push(
      diagnostic('RIL013', refLine, `模块 ${label} 不是有效的 UTF-8 文本：${file.decodeError}`),
    );
  }
  const source = typeof file.source === 'string' ? file.source : '';
  const byteLength =
    typeof file.byteLength === 'number' ? file.byteLength : Buffer.byteLength(source, 'utf8');
  if (byteLength > MODULE_MAX_BYTES) {
    diagnostics.push(
      diagnostic(
        'RIL013',
        0,
        `模块 ${label} 过大：${(byteLength / 1024).toFixed(1)} KB，上限 ${MODULE_MAX_BYTES / 1024} KB`,
      ),
    );
  }
  if (file.decodeError || file.readError) return diagnostics;
  if (!source.trim()) {
    diagnostics.push(diagnostic('RIL013', 0, `模块 ${label} 内容为空`));
    return diagnostics;
  }

  const definitions = [...source.matchAll(MODULE_DEFINE_RE)];
  if (definitions.length === 0) {
    diagnostics.push(
      diagnostic(
        'RIL013',
        0,
        `模块 ${label} 缺少 AisepModules.define("${id}", function (api) {...}) 定义`,
      ),
    );
  } else {
    if (definitions.length > 1) {
      diagnostics.push(
        diagnostic(
          'RIL012',
          0,
          `模块 ${label} 重复定义 AisepModules.define（发现 ${definitions.length} 处）`,
        ),
      );
    }
    const declared = definitions[0][2];
    if (declared !== id) {
      diagnostics.push(
        diagnostic(
          'RIL014',
          lineOf(source, definitions[0].index),
          `模块声明 id 与文件名/引用不一致：define("${declared}")，期望 "${id}"（${label}）`,
        ),
      );
    }
  }

  for (const banned of BANNED_PATTERNS) {
    const match = banned.re.exec(source);
    banned.re.lastIndex = 0;
    if (match) {
      diagnostics.push(
        diagnostic(
          'RIL013',
          lineOf(source, match.index),
          `模块 ${label} 包含禁用模式「${banned.name}」；禁止网络、父窗口访问与动态执行`,
        ),
      );
    }
  }

  if (typeof file.path === 'string' && file.path) {
    const result = spawnSync(process.execPath, ['--check', file.path], {
      timeout: 3000,
      encoding: 'utf8',
      windowsHide: true,
    });
    if (result.error) {
      if (result.error.code === 'ETIMEDOUT') {
        diagnostics.push(diagnostic('RIL013', 0, `模块 ${label} 语法检查超时（3s）`));
      } else {
        diagnostics.push(
          diagnostic('RIL013', 0, `模块 ${label} 语法检查失败：${result.error.message}`),
        );
      }
    } else if (result.status !== 0) {
      const stderr = String(result.stderr || '')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const detail = stderr.find((line) => /Error/.test(line)) || stderr[0] || '未知语法错误';
      diagnostics.push(
        diagnostic('RIL013', 0, `模块 ${label} 语法检查未通过：${detail}`),
      );
    }
  }
  return diagnostics;
}

/**
 * 模块静态检查（RIL012/RIL013/RIL014）。
 * @param {object} ast parseSpec 结果
 * @param {Array<{id:string,path?:string,source:string,byteLength?:number,decodeError?:string,readError?:string}>} moduleFiles
 * @returns {Array<object>} diagnostics
 */
export function checkModules(ast, moduleFiles) {
  const diagnostics = [];
  const files = Array.isArray(moduleFiles)
    ? moduleFiles.slice().sort((a, b) => String(a.id).localeCompare(String(b.id)))
    : [];
  const fileById = new Map(files.map((file) => [file.id, file]));

  const references = new Map(); // moduleId -> 首次引用行号
  for (const node of flattenNodes(ast)) {
    if (node.ignored) continue;
    if (node.type !== 'ui.custom') continue;
    const moduleId = node.props ? node.props.module : undefined;
    if (typeof moduleId !== 'string' || !moduleId) continue;
    if (!references.has(moduleId)) references.set(moduleId, node.line);
  }

  for (const [moduleId, line] of references) {
    const file = fileById.get(moduleId);
    if (!file) {
      diagnostics.push(
        diagnostic('RIL012', line, `ui.custom 引用的模块文件不存在：modules/${moduleId}.js`),
      );
      continue;
    }
    diagnostics.push(...checkModuleFile(file, moduleId, line));
  }

  for (const file of files) {
    if (!references.has(file.id)) {
      diagnostics.push(
        diagnostic(
          'RIL012',
          0,
          `模块未被任何 ui.custom 引用：modules/${file.id}.js（请在 spec 中声明或删除文件）`,
        ),
      );
    }
  }
  return diagnostics;
}

/**
 * 主校验入口。
 * @param {object} ast parseSpec 结果
 * @param {{data?:object, requirements?:object, modules?:Array, specError?:string, dataError?:string}} [ctx]
 * @returns {Array<object>} diagnostics（RIL001–RIL015）
 */
export function validate(ast, ctx = {}) {
  const diagnostics = [];
  const data = normalizeData(ctx.data);
  const requirements =
    ctx.requirements && ctx.requirements.byId ? ctx.requirements : parseRequirements('');
  const modules = Array.isArray(ctx.modules) ? ctx.modules : [];

  if (ctx.specError) {
    diagnostics.push(diagnostic('RIL011', 0, `无法读取 spec.ril：${ctx.specError}`));
  }
  if (ctx.dataError) {
    diagnostics.push(diagnostic('RIL011', 0, `data.json 解析失败：${ctx.dataError}`));
  }
  diagnostics.push(...(ast.diagnostics || []));

  validateMeta(ast, diagnostics);

  const roots = ast.roots || [];
  const pageIds = collectPageIds(roots);
  const state = { diagnostics, data, requirements, seenIds: new Map(), pageIds };

  if (roots.length === 0) {
    diagnostics.push(diagnostic('RIL011', 1, '缺少 view 根节点：spec 至少需要一个 view'));
  } else {
    if (roots[0].type !== 'view') {
      diagnostics.push(
        diagnostic(
          'RIL011',
          roots[0].line,
          `顶层节点必须是 view，发现「${roots[0].type}」`,
        ),
      );
    }
    const viewNode = roots.find((node) => node.type === 'view');
    if (viewNode && !(viewNode.children || []).some((child) => child.type === 'ui.page')) {
      diagnostics.push(
        diagnostic('RIL011', viewNode.line, 'view 下至少需要一个 ui.page 页面'),
      );
    }
  }

  for (const root of roots) visitNode(root, null, state, false);

  diagnostics.push(...checkModules(ast, modules));
  return diagnostics;
}

export const validateAst = validate;

/** 是否存在 error 级诊断（决定 ok） */
export function hasErrors(diagnostics) {
  return (diagnostics || []).some((item) => item.level === 'error');
}
