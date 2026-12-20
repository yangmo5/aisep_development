// 需求覆盖：requirements.md 中 `REQ-\d{3}` 为覆盖范围（scope），
// 标记 [暂缓] / [不做] 的行排除；spec 节点 refs 为覆盖证据。
// 输出 CompileResult.coverage 摘要与 nodeIndex（id -> 位置/引用/路径）。

export const REQ_PATTERN = /(?<![A-Za-z0-9])REQ-\d{3}(?![0-9])/g;
export const REQ_EXACT = /^REQ-\d{3}$/;
export const DEFERRED_MARK = /\[\s*(?:暂缓|不做)\s*\]|【\s*(?:暂缓|不做)\s*】/;

function normalizeText(source) {
  let text = typeof source === 'string' ? source : '';
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return text.replace(/\r\n?/g, '\n');
}

/**
 * 解析 requirements.md：提取 REQ 编号、行号、是否暂缓/不做。
 * @param {string} source requirements.md 文本
 * @returns {{reqs:Array<{id:string,line:number,text:string,status:string}>,
 *            byId:Map<string,object>, all:string[], scope:string[], excluded:string[]}}
 */
export function parseRequirements(source) {
  const lines = normalizeText(source).split('\n');
  const reqs = [];
  const byId = new Map();
  const scope = [];
  const excluded = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const matches = line.match(REQ_PATTERN);
    if (!matches || matches.length === 0) continue;
    const deferred = DEFERRED_MARK.test(line);
    for (const id of matches) {
      if (byId.has(id)) continue; // 重复编号以首次出现为准
      const item = {
        id,
        line: index + 1,
        text: line.trim(),
        status: deferred ? 'deferred' : 'active',
      };
      byId.set(id, item);
      reqs.push(item);
      if (deferred) excluded.push(id);
      else scope.push(id);
    }
  }

  return { reqs, byId, all: reqs.map((item) => item.id), scope, excluded };
}

/**
 * 计算覆盖率与 nodeIndex。validate 之后调用（使用 node.ignored 标记）。
 * @param {object} ast parseSpec 结果
 * @param {object} requirements parseRequirements 结果
 * @returns {{coverage:{scopeTotal:number,coveredTotal:number,missing:string[],nodes:number,nodesWithRefs:number},
 *            nodeIndex:Record<string,object>, refsUsed:string[], covered:string[]}}
 */
export function computeCoverage(ast, requirements) {
  const reqs = requirements && requirements.byId ? requirements : parseRequirements('');
  const nodeIndex = {};
  const refsUsed = new Set();
  let nodes = 0;
  let nodesWithRefs = 0;

  const walk = (node, page, ancestors) => {
    if (!node || node.ignored) return;
    nodes += 1;
    const refs = Array.isArray(node.refs) ? node.refs.map(String) : [];
    const nodePage = node.type === 'ui.page' ? (node.id || null) : page;
    const pathIds = [...ancestors];
    const id = typeof node.id === 'string' && node.id ? node.id : null;
    if (id) {
      pathIds.push(id);
      nodeIndex[id] = {
        id,
        type: node.type,
        page: nodePage,
        line: node.line,
        refs: refs.slice(),
        path: pathIds.join('/'),
      };
    }
    if (refs.length > 0) {
      nodesWithRefs += 1;
      for (const ref of refs) refsUsed.add(ref);
    }
    const childAncestors = id ? pathIds : ancestors;
    for (const child of node.children || []) walk(child, nodePage, childAncestors);
  };

  for (const root of ast.roots || []) walk(root, null, []);

  const scope = Array.isArray(reqs.scope) ? reqs.scope : [];
  const covered = scope.filter((id) => refsUsed.has(id));
  const missing = scope.filter((id) => !refsUsed.has(id));

  return {
    coverage: {
      scopeTotal: scope.length,
      coveredTotal: covered.length,
      missing,
      nodes,
      nodesWithRefs,
    },
    nodeIndex,
    refsUsed: [...refsUsed].sort(),
    covered,
  };
}
