// 8-tuple Composable Native Presentation (P) Generator & Surgical Patcher
// Zero raw HTML/JS authoring by LLMs. Outputs strictly validated JSON Presentation (P)
// or surgical patches (appPatch, themePatch, ops[], styleOverrides[]), then compiles
// deterministically via code/kernel/render/index.mjs.

import {
  PRESENTATION_VERSION,
  walkPresentationNode,
  normalizePresentation,
  validatePresentation,
  deriveDeterministicFkSubsystems,
  deriveFallbackPresentation,
  verifyChangeStability,
  extractViewDependencies,
} from '../dsl/index.mjs';
import { isDeepStrictEqual } from 'node:util';
import {
  ALLOWED_NAVIGATION,
  ALLOWED_PRESETS,
  ALLOWED_ACCENTS,
  ALLOWED_DENSITIES,
  ALLOWED_RADII,
} from '../dsl/presentation.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { alignPresentationQueryScope } from '../dsl/query-scope.mjs';
import { formatUiGuidance } from './guidance-prompt.mjs';
import { deriveScopeEvidence } from './scope-evidence.mjs';
import { applyNativePatch } from './native-patch.mjs';

const PRESENTATION_AUTHOR_GUIDE = `你负责根据已验证的 rdl-k/1 业务契约与设计线索，生成 8 元组原生展示层 Presentation (P) 的严格 JSON。严禁编写任何 HTML、CSS 或 JavaScript。

返回严格 JSON 对象：
{
  "version": "aisep-p/1",
  "brandTitle": "<应用名称>",
  "navigation": "single" | "top-tabs" | "sidebar",
  "subsystems"?: [{ "id": "<subsystem_id>", "title": "<子系统中文名>" }],
  "theme": {
    "preset": "clean-saas" | "compact-erp" | "editorial",
    "accent": "indigo" | "blue" | "emerald" | "slate" | "amber" | "rose",
    "density": "comfortable" | "compact",
    "radius": "sharp" | "medium" | "soft"
  },
  "homeByRole": { "<roleId>": "<viewId>" },
  "views": [
    {
      "id": "<ascii_view_id>",
      "title": "<中文页面标题>",
      "group"?: "<subsystem_id>",
      "roles": ["<roleId>"],
      "root": { "id": "<unique_node_id>", "type": "stack", "dir": "v", "gap": "md", "children": [...] }
    }
  ]
}

可用零领域原生原语（全部节点必须带全局唯一 id）：
- 容器：stack(dir:"v"|"h", gap:"sm"|"md"|"lg", align?:"between"|"center"), grid(cols|ratios[], gap?), tabs(items:[{id,label,content:单节点}]), stepper(steps:[{id,label,content:单节点}]), card(title?, subtitle?, surface?:"plain"|"subtle"|"elevated", accentEdge?:"none"|"info"|"warning"|"danger"|"success", visibleTo?, headerActions?, children[]), drawer/modal(title, triggerLabel, triggerVariant?, content:单节点), repeat(query, layout?:"list"|"grid", cols?, emptyText?, item:单节点)
- 展示：metric(label, query, aggregate?:"count"|"sum"|"avg"|"first"|"last", field?, filter?:{field,op,value}, unit?, tone?, emptyValue?), table(query, columns:[{field,label,kind?:"text"|"number"|"badge"|"minute-of-day",toneMap?}], rowActions?, rowToneWhen?, emptyText?), tree(query, parentField?, labelField?, metaField?, selectCommand?), workflow(label, entity, query, field, states:[{id,label,tone}]), diff(beforeField, afterField, beforeLabel?, afterLabel?), progress(label, query, field, max?, unit?, tone?), chart(title, kind:"bar"|"line"|"donut", query, xField, yField), callout(title, body, tone?), text(query?, field?|text?, role?:"title"|"body"|"muted"|"display"|"code", mono?, align?, emptyValue?), badge(query?, field, toneMap?)
- 交互：form(command, submitLabel?, layout?:"vertical"|"inline", fields?:[{name,label,widget:"text"|"textarea"|"number"|"select"|"checkbox"|"datetime-local"|"minute-of-day",required?,placeholder?,options?}]), checkbox(command, field?, label?, labelField?, args?), button(label, command, variant?:"primary"|"secondary"|"danger"|"ghost", size?:"sm"|"lg", args?)

硬性规则：
1. 静态绑定 β_P：所有 query、command、roles、visibleTo 必须精确取自输入 contract；table.columns[].field、metric.field、chart.xField/yField 必须在对应 query.fields 中；form.fields[].name 必须在对应 command.input 中。
2. 按参与者、业务任务与真实权限组织页面，确保必要动作和结果可达；可以复用同一页面，也可以按业务分组。
3. 依据任务选择导航、容器和布局。若输入明确包含多个子系统，可填写 subsystems 与 view.group。
4. 行级动作须绑定真实目标；table.rowActions 若使用，必须是完整 button 节点数组。创建动作可根据业务放在合适位置。
5. 局部修改保留无关页面、已采用样式和规则。参考实践和基底布局均可按业务及用户要求调整，不是固定模板。只返回严格 JSON，不要解释文字。
6. 仅当已有明确依据表明整数是自当日零点起的分钟数、并适合按时分显示时，表单对应字段可用 widget:"minute-of-day"，对应查询表格列用 kind:"minute-of-day"；时分控件提交仍为原整数，1440 显示为 24:00。不要把时长、计数或无依据的整数当成时刻。
7. 核对查询 where、对应角色和操作 guard 及来源，列表标题、统计、空态与操作须描述实际范围；只有规则保证按当前人限定时才称“我的”。不根据样例或当前结果推断归属。`;

const PRESENTATION_PATCH_GUIDE = `你是 AISEP 原生展示层 Presentation (P) 的局部修订器。根据用户的样式/布局要求、可选的「已点选元素 selectedTarget」与当前 Presentation (P)，输出最小局部补丁 JSON（严禁重写整棵树，绝不修改业务规则绑定）：

{
  "summary": "<一句话说明本次外观或布局调整>",
  "appPatch"?: { "navigation"?: "single"|"top-tabs"|"sidebar", "brandTitle"?: "<应用名>" },
  "themePatch"?: { "preset"?: "clean-saas"|"compact-erp"|"editorial", "accent"?: "indigo"|"blue"|"emerald"|"slate"|"amber"|"rose", "density"?: "comfortable"|"compact", "radius"?: "sharp"|"medium"|"soft" },
  "ops"?: [
    { "op": "update", "id": "<nodeId>", "set": { ... } },
    { "op": "reorder", "parentId": "<容器 id>", "order": ["<childId1>", "<childId2>"] },
    { "op": "move", "id": "<nodeId>", "toParentId": "<目标容器 id>", "slot"?: "children"|"headerActions"|"rowActions", "index"?: 0 }
  ],
  "styleOverrides"?: [
    {
      "target": "<精确寻址：app::shell | app::sidebar | app::brand | app::nav.<viewId> | view.<viewId>::title | <nodeId>::<part>>",
      "targetLabel": "<人可读目标名>",
      "semanticAnchor"?: { "query"?: "<queryId>", "field"?: "<field>", "filterKey"?: "<key>", "command"?: "<cmdId>", "part"?: "<part>" },
      "style": {
        "color"?: "accent"|"ink"|"muted"|"indigo"|"blue"|"emerald"|"amber"|"rose"|"purple"|"slate"|"white"|"#RRGGBB",
        "bg"?: "transparent"|"surface"|"subtle"|"dark"|"accent-soft"|"info-soft"|"success-soft"|"warning-soft"|"danger-soft"|"#RRGGBB",
        "fontSize"?: "xs"|"sm"|"md"|"lg"|"xl"|"2xl"|"3xl",
        "fontWeight"?: "normal"|"medium"|"semibold"|"bold",
        "fontFamily"?: "sans"|"mono",
        "align"?: "left"|"center"|"right",
        "italic"?: true|false,
        "underline"?: true|false,
        "borderColor"?: "accent"|"indigo"|"blue"|"emerald"|"amber"|"rose"|"slate"|"#RRGGBB",
        "accentEdge"?: "none"|"info"|"warning"|"danger"|"success",
        "radius"?: "sharp"|"medium"|"soft"|"pill",
        "width"?: "narrow"|"normal"|"wide"
      }
    }
  ]
}

关键规则：
1. 若传入 selectedTarget，样式改动必须写入 styleOverrides 并将 target 精确设为 selectedTarget.target。
2. 绝不改动任何 query/command 绑定，只返回严格 JSON。
3. 明确依据表明整数是自当日零点起的分钟数且要求时分展示时，可分别更新 form.fields 的 widget 和相应 table.columns 的 kind 为 "minute-of-day"；输入仍提交原整数，列表与详情共用列格式。不能凭字段名将时长、计数或其他整数改成时刻。`;

function parseJsonObject(raw) {
  if (raw && typeof raw === 'object') return raw;
  const text = String(raw ?? '').trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(text);
  const candidate = fenced ? fenced[1].trim() : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('JSON_NOT_FOUND');
  return JSON.parse(candidate.slice(start, end + 1));
}

function slimContractForPresentation(contract) {
  return {
    roles: contract.roles || [],
    entities: contract.entities || [],
    queries: (contract.queries || []).map((q) => ({
      id: q.id,
      roles: q.roles,
      entity: q.entity,
      fields: q.fields,
      ...(q.where !== undefined ? { where: q.where } : {}),
      ...(q.sources?.length ? { sources: q.sources } : {}),
      ...(q.impl ? { impl: q.impl } : {}),
      ...(q.input?.length ? { input: q.input } : {}),
    })),
    commands: (contract.commands || []).map((c) => ({
      id: c.id,
      roles: c.roles,
      ...(c.target ? { target: c.target } : {}),
      input: c.input || [],
      ...(c.guard !== undefined ? { guard: c.guard } : {}),
      ...(c.sources?.length ? { sources: c.sources } : {}),
    })),
    ...(contract.sources?.length ? { sources: contract.sources } : {}),
  };
}

function preserveOverrides(nextPresentation, previousPresentation) {
  const prevOverrides = Array.isArray(previousPresentation?.overrides) ? previousPresentation.overrides : [];
  if (!prevOverrides.length) return nextPresentation;
  const next = structuredClone(nextPresentation);
  const merged = new Map();
  for (const ovr of prevOverrides) merged.set(ovr.target, ovr);
  for (const ovr of Array.isArray(next.overrides) ? next.overrides : []) merged.set(ovr.target, ovr);
  next.overrides = [...merged.values()];
  return next;
}

function mergeNewBindings(oldNode, candidateNode, newCommands, newQueries) {
  if (!oldNode || !candidateNode || oldNode.id !== candidateNode.id) return structuredClone(oldNode);
  const result = structuredClone(oldNode);
  const hasNewBinding = node => {
    let found = false;
    walkPresentationNode(node, part => {
      if (newCommands.has(part.command) || newQueries.has(part.query)) found = true;
    });
    return found;
  };
  for (const slot of ['children', 'headerActions', 'rowActions']) {
    const oldChildren = Array.isArray(oldNode[slot]) ? oldNode[slot] : [];
    const nextChildren = Array.isArray(candidateNode[slot]) ? candidateNode[slot] : [];
    if (!oldChildren.length && !nextChildren.length) continue;
    const nextById = new Map(nextChildren.map(child => [child?.id, child]));
    const oldIds = new Set(oldChildren.map(child => child?.id));
    result[slot] = oldChildren.map(child => nextById.has(child?.id)
      ? mergeNewBindings(child, nextById.get(child.id), newCommands, newQueries) : structuredClone(child));
    for (const child of nextChildren) if (!oldIds.has(child?.id) && hasNewBinding(child)) result[slot].push(structuredClone(child));
  }
  for (const slot of ['content', 'item']) {
    if (oldNode[slot] && candidateNode[slot]) result[slot] = mergeNewBindings(oldNode[slot], candidateNode[slot], newCommands, newQueries);
  }
  return result;
}

const NEGATED_RESTYLE_RE = /(?:不要|别|不|无需|保持原)(?:改|变|动|换).{0,6}(?:界面风格|风格|样式|主题|配色|布局)|\b(?:keep\s+(?:the\s+)?(?:existing|current)\s+(?:style|theme|layout)|do\s+not\s+change\s+(?:the\s+)?(?:style|theme|layout))\b/iu;
const EXPLICIT_LAYOUT_OR_STYLE_RE = /主题色?|配色|风格|换色|改色|换布局|改布局|重排|重设|重新组织|布局|排版|导航|侧边栏|顶部标签|顶部导航|单页模式|单页布局|紧凑|宽松|圆角|面板|\b(?:theme|style|restyle|color|palette|accent|layout|navigation|sidebar|top[- ]tabs?|density|radius|redesign|reorganize)\b/iu;

function wantsShellOrStyleChange(request, uiHints) {
  if (uiHints?.layoutMode === 'user-preserved' || uiHints?.preservedLayout) return true;
  const raw = String(request ?? '').normalize('NFKC').replace(NEGATED_RESTYLE_RE, ' ');
  return EXPLICIT_LAYOUT_OR_STYLE_RE.test(raw);
}

function preserveAdoptedShell(presentation, previous, { request = '', uiHints = null, allowShellChange = false } = {}) {
  if (!previous || allowShellChange || wantsShellOrStyleChange(request, uiHints)) return presentation;
  const next = structuredClone(presentation);
  if (previous.theme && typeof previous.theme === 'object') {
    next.theme = structuredClone(previous.theme);
  }
  if (typeof previous.navigation === 'string' && ALLOWED_NAVIGATION.has(previous.navigation)) {
    const viewCount = Array.isArray(next.views) ? next.views.length : 0;
    if (previous.navigation !== 'single' || viewCount <= 1) {
      next.navigation = previous.navigation;
    }
  }
  if (typeof previous.brandTitle === 'string' && previous.brandTitle.trim() && !next.brandTitle) {
    next.brandTitle = previous.brandTitle;
  }
  return next;
}

function preserveUnrelatedViews(presentation, previous, beforeContract, afterContract, scope, fallback, options = {}) {
  if (!previous) return presentation;
  if (scope.status === 'unknown') {
    // Reuse an old view when the candidate merely repeats the generated base
    // and all its actual dependencies are unchanged. Other changes remain
    // visible for review instead of being mistaken for unrelated content.
    let next = structuredClone(presentation);
    for (const oldView of previous.views || []) {
      const at = next.views?.findIndex(view => view.id === oldView.id) ?? -1;
      const base = fallback?.views?.find(view => view.id === oldView.id);
      if (at < 0 || !base || !isDeepStrictEqual(next.views[at], base)) continue;
      const oldDeps = extractViewDependencies(oldView, beforeContract);
      const newDeps = extractViewDependencies(next.views[at], afterContract);
      const unchanged = ['entities', 'commands', 'queries'].every(group =>
        isDeepStrictEqual([...oldDeps[group]].sort(), [...newDeps[group]].sort())
        && oldDeps[group].every(id => isDeepStrictEqual((beforeContract[group] || []).find(item => item.id === id),
          (afterContract[group] || []).find(item => item.id === id))));
      if (unchanged) next.views[at] = structuredClone(oldView);
    }
    next = preserveAdoptedShell(next, previous, {
      request: options.request,
      uiHints: options.uiHints,
      allowShellChange: Boolean(scope.allowShellChange),
    });
    return next;
  }
  const next = structuredClone(presentation);
  const views = new Set(scope.views);
  const newCommands = new Set((afterContract.commands || []).filter(item => !(beforeContract.commands || []).some(old => old.id === item.id)).map(item => item.id));
  const newQueries = new Set((afterContract.queries || []).filter(item => !(beforeContract.queries || []).some(old => old.id === item.id)).map(item => item.id));
  for (const [index, view] of (previous.views || []).entries()) {
    if (views.has(view.id)) continue;
    const at = (next.views || []).findIndex(candidate => candidate.id === view.id);
    const deps = extractViewDependencies(view, beforeContract);
    const relevant = ['entities', 'commands', 'queries'].some(group => deps[group].some(id => scope[group].includes(id)));
    const bindingChanged = ['entities', 'commands', 'queries'].some(group => deps[group].some(id => scope[group].includes(id)
      && !isDeepStrictEqual((beforeContract[group] || []).find(item => item.id === id), (afterContract[group] || []).find(item => item.id === id))));
    if (relevant && (bindingChanged || at < 0 || !isDeepStrictEqual(view, next.views[at]))) {
      scope.unverifiedViews = [...(scope.unverifiedViews || []), view.id];
    }
    if (at >= 0 && (scope.status === 'unknown' || relevant)) {
      const merged = { ...structuredClone(view), root: mergeNewBindings(view.root, next.views[at].root, newCommands, newQueries) };
      if (!isDeepStrictEqual(merged, view)) {
        scope.unverifiedViews = [...new Set([...(scope.unverifiedViews || []), view.id])];
      }
      next.views[at] = merged;
    } else if (at >= 0) next.views[at] = structuredClone(view);
    else next.views.splice(Math.min(index, next.views.length), 0, structuredClone(view));
  }
  if (!scope.allowShellChange) {
    for (const key of ['navigation', 'brandTitle', 'theme', 'homeByRole', 'subsystems']) {
      if (Object.hasOwn(previous, key)) next[key] = structuredClone(previous[key]);
      else delete next[key];
    }
  }
  return next;
}

function slimBasePresentationForRefinement(base) {
  if (!base || typeof base !== 'object') return undefined;
  const { overrides, ...rest } = base;
  return Array.isArray(overrides) && overrides.length ? { ...rest, overrides } : rest;
}

function inferViewPrimaryEntity(view, contract) {
  const entities = Array.isArray(contract?.entities) ? contract.entities : [];
  if (!entities.length || !view || typeof view !== 'object') return null;
  const entityIds = new Set(entities.map((e) => e.id));
  const queryToEntity = new Map((contract.queries || []).map((q) => [q.id, q.entity]));
  const commandToEntity = new Map();
  for (const cmd of contract.commands || []) {
    const targetEnt = cmd?.target?.entity || (cmd?.effects || []).find((e) => e?.entity)?.entity;
    if (cmd?.id && targetEnt) commandToEntity.set(cmd.id, targetEnt);
  }
  const scores = new Map();
  const add = (eid, weight) => {
    if (!eid || !entityIds.has(eid)) return;
    scores.set(eid, (scores.get(eid) || 0) + weight);
  };
  for (const e of entities) {
    if (view.id === `view_${e.id}` || view.id === e.id) add(e.id, 2);
  }
  walkPresentationNode(view.root, (node) => {
    if (node.query && queryToEntity.has(node.query)) {
      const weight = node.type === 'table' || node.type === 'repeat' || node.type === 'tree'
        ? 5
        : node.type === 'workflow' ? 3 : 1;
      add(queryToEntity.get(node.query), weight);
    }
    if (node.entity && entityIds.has(node.entity)) add(node.entity, 3);
    if (node.command && commandToEntity.has(node.command)) add(commandToEntity.get(node.command), 2);
  });
  let best = null;
  let bestScore = -1;
  for (const e of entities) {
    const sc = scores.get(e.id) || 0;
    if (sc > bestScore) {
      bestScore = sc;
      best = sc > 0 ? e.id : best;
    }
  }
  return best;
}

function attachSubsystems(presentation, contract, recommendedSubsystems, { forceRebind = false } = {}) {
  if (!Array.isArray(recommendedSubsystems) || recommendedSubsystems.length < 2) return presentation;
  const next = structuredClone(presentation);
  next.subsystems = recommendedSubsystems.map((s) => ({ id: s.id, title: s.title || s.label || s.id }));
  const entityToGroup = new Map();
  for (const s of recommendedSubsystems) {
    for (const eid of s.entities || []) entityToGroup.set(eid, s.id);
  }
  const firstGroup = next.subsystems[0]?.id;
  for (const v of next.views || []) {
    if (!forceRebind && v.group && next.subsystems.some((s) => s.id === v.group)) continue;
    const primaryEntity = inferViewPrimaryEntity(v, contract);
    const inferred = primaryEntity ? entityToGroup.get(primaryEntity) : null;
    v.group = inferred || firstGroup;
  }
  return next;
}

/**
 * Enforces canonical 1-entity-1-view convergence when shell locking is active:
 * - Merges secondary views targeting the same entity into that entity's primary view
 *   (preserving all KPIs/cards/tables/labels and narrowing role visibility cleanly).
 * - Supplies fallback views with collision-free node IDs for any missing contract entity.
 * - Remaps homeByRole & overrides and re-verifies validatePresentation(contract, next).
 */
export function reconcileCanonicalEntityViews(presentation, contract, labels = {}, design = {}, uiHints = null) {
  const entities = Array.isArray(contract?.entities) ? contract.entities : [];
  if (!entities.length || !Array.isArray(presentation?.views) || !presentation.views.length) {
    return presentation;
  }

  const next = structuredClone(presentation);
  const usedNodeIds = new Set();
  for (const v of next.views) {
    walkPresentationNode(v?.root, (node) => {
      if (typeof node.id === 'string' && node.id) usedNodeIds.add(node.id);
    });
  }
  const allocNodeId = (base) => {
    const clean = String(base || 'node').replace(/[^a-zA-Z0-9_-]/gu, '_');
    if (!usedNodeIds.has(clean)) { usedNodeIds.add(clean); return clean; }
    let n = 2;
    while (usedNodeIds.has(`${clean}_${n}`)) n++;
    const id = `${clean}_${n}`;
    usedNodeIds.add(id);
    return id;
  };
  const ensureUniqueNodeIds = (root) => {
    walkPresentationNode(root, (node) => {
      if (typeof node.id === 'string' && node.id) {
        if (usedNodeIds.has(node.id)) node.id = allocNodeId(node.id);
        else usedNodeIds.add(node.id);
      }
    });
  };

  const buckets = new Map(entities.map((e) => [e.id, []]));
  const unassigned = [];
  next.views.forEach((view, idx) => {
    const eid = inferViewPrimaryEntity(view, contract);
    if (eid && buckets.has(eid)) buckets.get(eid).push({ view, idx });
    else unassigned.push({ view, idx });
  });

  if (unassigned.length) {
    const fallbackOwner = entities.find((e) => buckets.get(e.id).length > 0)?.id || entities[0].id;
    buckets.get(fallbackOwner).push(...unassigned);
  }

  // Already strictly 1 view per entity: preserve existing structure untouched.
  if (next.views.length === entities.length && entities.every((e) => buckets.get(e.id).length === 1)) {
    return presentation;
  }

  const primaryQueriesByEntity = new Map();
  for (const e of entities) {
    const eq = (contract.queries || []).filter((q) => q.entity === e.id);
    const prim = eq.find((q) => !q.input?.length) || eq[0];
    if (prim) primaryQueriesByEntity.set(e.id, prim.id);
  }

  const fallbackP = deriveFallbackPresentation(contract, labels, design, uiHints);
  const fallbackViewByEntity = new Map();
  entities.forEach((e, idx) => {
    const fb = fallbackP.views.find((v) => v.id === `view_${e.id}`) || fallbackP.views[idx];
    if (fb) fallbackViewByEntity.set(e.id, fb);
  });

  const viewIdRemap = new Map();
  const usedViewIds = new Set();
  const finalViews = [];

  for (const e of entities) {
    const group = buckets.get(e.id) || [];
    if (!group.length) {
      const fb = fallbackViewByEntity.get(e.id);
      if (fb) {
        const cloned = structuredClone(fb);
        if (usedViewIds.has(cloned.id)) {
          let n = 2;
          while (usedViewIds.has(`${cloned.id}_${n}`)) n++;
          cloned.id = `${cloned.id}_${n}`;
        }
        usedViewIds.add(cloned.id);
        ensureUniqueNodeIds(cloned.root);
        finalViews.push(cloned);
      }
      continue;
    }

    const primQueryId = primaryQueriesByEntity.get(e.id);
    const scoreCandidate = ({ view, idx }) => {
      let score = 0;
      if (view.id === `view_${e.id}` || view.id === e.id) score += 100;
      let hasPrimaryQuery = false;
      let interactiveNodes = 0;
      walkPresentationNode(view.root, (node) => {
        if (primQueryId && node.query === primQueryId) hasPrimaryQuery = true;
        if (node.type === 'table' || node.type === 'form' || node.type === 'modal') interactiveNodes++;
      });
      if (hasPrimaryQuery) score += 20;
      score += interactiveNodes * 5;
      score -= idx * 0.001;
      return score;
    };

    group.sort((a, b) => scoreCandidate(b) - scoreCandidate(a));
    const primary = group[0].view;
    const secondaries = group.slice(1).map((g) => g.view);

    if (secondaries.length) {
      if (primary.root?.type !== 'stack' || !Array.isArray(primary.root.children)) {
        primary.root = {
          id: allocNodeId(`root_${e.id}`),
          type: 'stack',
          dir: 'v',
          gap: 'md',
          children: primary.root ? [primary.root] : [],
        };
      }
      const allViews = [primary, ...secondaries];
      const hasOpenRoles = allViews.some((v) => !Array.isArray(v.roles) || v.roles.length === 0);
      const mergedRoles = hasOpenRoles
        ? null
        : [...new Set(allViews.flatMap((v) => v.roles))];
      const origPrimaryRoles = Array.isArray(primary.roles) && primary.roles.length ? primary.roles : null;
      if (origPrimaryRoles && (!mergedRoles || origPrimaryRoles.length < mergedRoles.length)) {
        for (const child of primary.root.children) {
          if (child && typeof child === 'object' && !child.visibleTo) {
            child.visibleTo = [...origPrimaryRoles];
          }
        }
      }
      for (const sec of secondaries) {
        viewIdRemap.set(sec.id, primary.id);
        const secChildren = sec.root?.type === 'stack' && Array.isArray(sec.root.children)
          ? sec.root.children
          : (sec.root ? [sec.root] : []);
        const secRoles = Array.isArray(sec.roles) && sec.roles.length ? sec.roles : null;
        for (const child of secChildren) {
          if (!child || typeof child !== 'object') continue;
          if (secRoles && (!mergedRoles || secRoles.length < mergedRoles.length) && !child.visibleTo) {
            child.visibleTo = [...secRoles];
          }
          primary.root.children.push(child);
        }
      }
      if (mergedRoles) primary.roles = mergedRoles;
      else delete primary.roles;
    }

    usedViewIds.add(primary.id);
    finalViews.push(primary);
  }

  next.views = finalViews;
  const validViewIds = new Set(finalViews.map((v) => v.id));

  if (next.homeByRole && typeof next.homeByRole === 'object') {
    for (const [role, vId] of Object.entries(next.homeByRole)) {
      if (viewIdRemap.has(vId)) {
        next.homeByRole[role] = viewIdRemap.get(vId);
      } else if (!validViewIds.has(vId)) {
        const fb = finalViews.find((v) => !v.roles?.length || v.roles.includes(role)) || finalViews[0];
        if (fb) next.homeByRole[role] = fb.id;
        else delete next.homeByRole[role];
      }
    }
  }

  if (Array.isArray(next.overrides) && viewIdRemap.size) {
    for (const ovr of next.overrides) {
      if (!ovr || typeof ovr.target !== 'string') continue;
      for (const [oldId, newId] of viewIdRemap.entries()) {
        if (ovr.target === `app::nav.${oldId}`) ovr.target = `app::nav.${newId}`;
        else if (ovr.target.startsWith(`view.${oldId}::`)) ovr.target = `view.${newId}::${ovr.target.slice(`view.${oldId}::`.length)}`;
      }
    }
  }

  const recheck = validatePresentation(contract, next);
  return recheck.ok ? next : presentation;
}

// Traverse only slots the native renderer actually renders. A binding buried
// in an ignored property cannot establish that the result or action is present.
function walkConsoleRendered(presentation, contract, visit) {
  const roles = contract.roles || [];
  const queries = new Map((contract.queries || []).map(query => [query.id, query]));
  const walk = (node, allowed, context = {}) => {
    if (!node || typeof node !== 'object') return;
    let visible = Array.isArray(node.visibleTo) && node.visibleTo.length
      ? allowed.filter(role => node.visibleTo.includes(role)) : allowed;
    const query = queries.get(node.query);
    if (['repeat', 'table', 'tree'].includes(node.type)) {
      visible = query ? visible.filter(role => !query.roles?.length || query.roles.includes(role)) : [];
    }
    visit(node, visible, context, query);
    const next = { ...context, overlay: context.overlay || node.type === 'modal' || node.type === 'drawer' };
    if (['stack', 'grid', 'card'].includes(node.type)) {
      for (const child of node.children || []) walk(child, visible, next);
      if (node.type === 'card') for (const child of node.headerActions || []) walk(child, visible, next);
    } else if (node.type === 'modal' || node.type === 'drawer') {
      walk(node.content, visible, next);
    } else if (node.type === 'tabs' || node.type === 'stepper') {
      for (const entry of (node.type === 'tabs' ? node.items : node.steps) || []) walk(entry?.content, visible, next);
    } else if (node.type === 'repeat') {
      walk(node.item, visible, { ...next, rowQuery: query });
    } else if (node.type === 'table') {
      for (const child of node.rowActions || []) walk(child, visible, { ...next, rowQuery: query });
    }
  };
  for (const view of presentation?.views || []) {
    const allowed = view.roles?.length ? roles.filter(role => view.roles.includes(role)) : roles;
    walk(view.root, allowed);
  }
}

// Compare the authorized live readouts in the supplied base with the candidate.
// The same query/field may be rendered with different nodes or containers.
function missingConsoleResults(base, candidate, contract) {
  const collect = presentation => {
    const result = new Map();
    walkConsoleRendered(presentation, contract, (node, visible, context, query) => {
      const isLatest = ['text', 'badge'].includes(node.type) || (node.type === 'metric' && node.aggregate === 'last');
      if (!context.overlay && !context.rowQuery && query && node.field && isLatest && !node.filter && query.fields?.includes(node.field)) {
        const readers = visible.filter(role => !query.roles?.length || query.roles.includes(role));
        for (const role of readers) result.set(JSON.stringify([node.query, node.field, role]), { query: node.query, field: node.field, role });
      }
    });
    return result;
  };
  const expected = collect(base), actual = collect(candidate);
  return [...expected].filter(([key]) => !actual.has(key)).map(([, value]) => value);
}

function missingConsoleActions(base, candidate, contract) {
  const commands = new Map((contract.commands || []).map(command => [command.id, command]));
  const collect = presentation => {
    const result = new Map();
    walkConsoleRendered(presentation, contract, (node, visible, context, query) => {
      const id = node.type === 'tree' ? node.selectCommand : node.command;
      const command = commands.get(id);
      if (!command || command.guard === false || !['button', 'form', 'checkbox', 'tree'].includes(node.type)) return;
      const rowQuery = node.type === 'tree' ? query : context.rowQuery;
      if (rowQuery && command.target?.entity && rowQuery.entity !== command.target.entity) return;
      const provided = node.type === 'form'
        ? new Set([...(node.fields?.length ? node.fields.map(field => field.name)
          : (command.input || []).filter(field => field.id !== command.target?.by).map(field => field.id)),
        ...Object.keys(node.presetInput || {})])
        : new Set(Object.keys(node.args || {}));
      if (node.type !== 'button' && (command.input || []).some(field => field.required && field.default === undefined
        && !provided.has(field.id) && !(rowQuery && field.id === command.target?.by))) return;
      const needsRecord = Boolean(rowQuery || command.target?.by);
      for (const role of visible.filter(role => !command.roles?.length || command.roles.includes(role))) {
        result.set(JSON.stringify([id, role, needsRecord]), { command: id, role, needsRecord });
      }
    });
    return result;
  };
  const expected = collect(base), actual = collect(candidate);
  return [...expected].filter(([key]) => !actual.has(key)).map(([, value]) => value);
}

function resolveSubsystemPolicy(uiHints, guidancePack, contract) {
  const rawPolicy = uiHints?.subsystemPolicy;
  const isTextEstimate = guidancePack?.layers?.L2?.matchedUiPattern?.metrics?.source === 'text-estimate';
  if (isTextEstimate && rawPolicy && rawPolicy !== 'design' && Array.isArray(contract?.entities) && contract.entities.length > 0) {
    return contract.entities.length <= 5 ? 'flat' : 'fk-tier';
  }
  return rawPolicy;
}

function stabilizePresentationShell(presentation, contract, effectiveSubsystems, uiHints, subsystemPolicy = uiHints?.subsystemPolicy) {
  let next;
  if (subsystemPolicy === 'flat') {
    next = structuredClone(presentation);
    delete next.subsystems;
    for (const v of next.views || []) {
      if (v && typeof v === 'object') delete v.group;
    }
  } else if (subsystemPolicy === 'fk-tier') {
    const fkSubsystems = deriveDeterministicFkSubsystems(contract);
    if (Array.isArray(fkSubsystems) && fkSubsystems.length >= 2) {
      next = attachSubsystems(presentation, contract, fkSubsystems, { forceRebind: true });
    } else {
      next = structuredClone(presentation);
      delete next.subsystems;
      for (const v of next.views || []) {
        if (v && typeof v === 'object') delete v.group;
      }
    }
  } else if (Array.isArray(effectiveSubsystems) && effectiveSubsystems.length >= 2) {
    next = attachSubsystems(presentation, contract, effectiveSubsystems);
  } else {
    next = structuredClone(presentation);
    delete next.subsystems;
    for (const v of next.views || []) {
      if (v && typeof v === 'object') delete v.group;
    }
  }

  // Enforce ONLY explicitly user-requested / preserved layout preferences.
  // Advisory L3 pattern suggestions never override model task-fit choices.
  const preserved = uiHints && typeof uiHints === 'object' && uiHints.preservedLayout && typeof uiHints.preservedLayout === 'object'
    ? uiHints.preservedLayout
    : null;
  if (preserved) {
    if (typeof preserved.navigation === 'string' && ALLOWED_NAVIGATION.has(preserved.navigation)) {
      next.navigation = (next.views?.length ?? 0) > 1 || preserved.navigation === 'single'
        ? preserved.navigation
        : 'single';
    }
    const nextTheme = { ...(next.theme || {}) };
    if (typeof preserved.themePreset === 'string' && ALLOWED_PRESETS.has(preserved.themePreset)) nextTheme.preset = preserved.themePreset;
    if (typeof preserved.accent === 'string' && ALLOWED_ACCENTS.has(preserved.accent)) nextTheme.accent = preserved.accent;
    if (typeof preserved.density === 'string' && ALLOWED_DENSITIES.has(preserved.density)) nextTheme.density = preserved.density;
    if (typeof preserved.radius === 'string' && ALLOWED_RADII.has(preserved.radius)) nextTheme.radius = preserved.radius;
    next.theme = nextTheme;
  }

  return next;
}

function backfillLabelsFromPresentation(contract, presentation, labels = {}) {
  const out = structuredClone(labels && typeof labels === 'object' ? labels : {});
  const ensure = (group, key, value) => {
    if (!key || typeof value !== 'string') return;
    const clean = value.trim();
    if (!clean || clean === key || clean.length > 40) return;
    if (!out[group] || typeof out[group] !== 'object') out[group] = {};
    if (!out[group][key]) out[group][key] = clean;
  };
  const validCommands = new Set((contract?.commands || []).map((c) => c.id));
  const validQueries = new Set((contract?.queries || []).map((q) => q.id));
  const queryToEntity = new Map((contract?.queries || []).map((q) => [q.id, q.entity]));

  function walk(node, entCtx) {
    if (!node || typeof node !== 'object') return;
    const ent = (node.query && queryToEntity.get(node.query)) || entCtx;
    if (node.type === 'button' && validCommands.has(node.command) && node.label) {
      ensure('commands', node.command, node.label);
    }
    if (node.type === 'form' && validCommands.has(node.command)) {
      if (node.submitLabel) ensure('commands', node.command, node.submitLabel);
      for (const f of node.fields || []) {
        if (f?.name && f?.label) ensure('inputs', `${node.command}.${f.name}`, f.label);
      }
    }
    if ((node.type === 'modal' || node.type === 'drawer') && validCommands.has(node.content?.command)) {
      ensure('commands', node.content.command, node.triggerLabel || node.title);
    }
    if (node.type === 'card' && node.title && Array.isArray(node.children)) {
      const tbl = node.children.find((c) => c?.type === 'table' && validQueries.has(c.query));
      if (tbl) ensure('queries', tbl.query, node.title);
    }
    if (node.type === 'table' && ent && Array.isArray(node.columns)) {
      for (const col of node.columns) {
        if (col?.field && col?.label && !col.field.startsWith('_')) ensure('fields', `${ent}.${col.field}`, col.label);
      }
    }
    for (const k of ['children', 'headerActions', 'rowActions']) if (Array.isArray(node[k])) node[k].forEach((c) => walk(c, ent));
    if (node.content) walk(node.content, ent);
    if (node.item) walk(node.item, ent);
    if (Array.isArray(node.items)) node.items.forEach((t) => walk(t?.content, ent));
    if (Array.isArray(node.steps)) node.steps.forEach((s) => walk(s?.content, ent));
  }
  for (const v of presentation?.views || []) walk(v?.root, null);
  return out;
}

/**
 * Generates or surgically patches an 8-tuple Native Presentation (P), validates beta_P bindings
 * and change stability, and compiles deterministic self-contained HTML via renderPresentationHtml.
 */
export async function generateNativePresentation({
  ask,
  contract,
  labels = {},
  design = {},
  previous = null,
  request = '',
  cosmetic = false,
  selectedTarget = null,
  changeContext = null,
  impactScope = null,
  subsystems = null,
  lang = 'zh-CN',
  guidancePack = null,
  direction = null,
}) {
  const uiHints = guidancePack?.slices?.uiHints && typeof guidancePack.slices.uiHints === 'object'
    ? guidancePack.slices.uiHints
    : null;
  const subsystemPolicy = resolveSubsystemPolicy(uiHints, guidancePack, contract);
  const effectiveUiHints = uiHints && subsystemPolicy !== uiHints.subsystemPolicy
    ? { ...uiHints, subsystemPolicy }
    : uiHints;
  const rawSubsystems = Array.isArray(subsystems) && subsystems.length
    ? subsystems
    : (Array.isArray(design?.subsystems) && design.subsystems.length ? design.subsystems : null);
  const effectiveSubsystems = subsystemPolicy === 'flat'
    ? null
    : subsystemPolicy === 'fk-tier'
      ? (deriveDeterministicFkSubsystems(contract) ?? null)
      : rawSubsystems;
  const payloadDesign = design && typeof design === 'object'
    ? (subsystemPolicy === 'flat' || subsystemPolicy === 'fk-tier'
        ? (() => { const { subsystems: _drop, ...rest } = design; return rest; })()
        : design)
    : design;
  const baseDesign = effectiveSubsystems?.length
    ? { ...(payloadDesign || {}), subsystems: effectiveSubsystems }
    : payloadDesign;
  const basePresentation = deriveFallbackPresentation(contract, labels, baseDesign, effectiveUiHints);
  const prevP = previous?.presentation || (previous?.contract ? deriveFallbackPresentation(previous.contract, previous.labels, previous.design, effectiveUiHints) : null);
  const evidenceInput = { previous: { ...previous, presentation: prevP }, text: changeContext?.text || request,
    answers: changeContext?.answers, selection: changeContext?.selection,
    selectedTarget: changeContext?.selectedTarget || selectedTarget, cosmetic };
  const scope = deriveScopeEvidence(evidenceInput);
  // impactScope is the same pre-draft evidence carried by the caller; never
  // infer missing permissions from candidate differences.
  if (scope.status === 'unknown' && impactScope?.status === 'known' && !changeContext) {
    Object.assign(scope, structuredClone(impactScope));
  }

  // Path A: Cosmetic / Style / Layout surgical patch on existing Presentation (P)
  if (cosmetic && isDeepStrictEqual(previous?.contract, contract) && prevP && typeof ask === 'function' && request) {
    let attempts = 0;
    let lastErrors = null;
    for (let retry = 0; retry < 2; retry++) {
      attempts++;
      try {
        const raw = await ask('ui', PRESENTATION_PATCH_GUIDE, {
          request,
          ...(selectedTarget ? { selectedTarget } : {}),
          ...(prevP.overrides?.length ? { existingOverrides: prevP.overrides } : {}),
          currentPresentation: prevP,
          ...(lastErrors ? { failure: lastErrors } : {}),
        }, retry, { effort: 'off', responseFormat: 'json_object' });
        const patch = parseJsonObject(raw);
        if (selectedTarget && (!(scope.styleTargets || []).includes(selectedTarget.target) || patch.appPatch || patch.themePatch || patch.ops?.length
          || !Array.isArray(patch.styleOverrides) || !patch.styleOverrides.length
          || patch.styleOverrides.some(override => override?.target !== selectedTarget.target))) {
          lastErrors = [{ code: 'UI_EDIT_SCOPE', detail: 'The selected element only permits a style override for that exact target.' }];
          continue;
        }
        const { presentation: rawCandidate, applied, overrideCount } = applyNativePatch(prevP, patch, {
          userPrompt: request,
          selectedTarget,
        });
        // An exact selected-target patch changes only its override. Normalizing
        // the entire old tree here can silently alter unrelated valid nodes.
        const candidate = selectedTarget ? rawCandidate : normalizePresentation(contract, rawCandidate, labels, { alignQueryScope: false });
        const check = validatePresentation(contract, candidate);
        if (check.ok) {
          const stabilityReceipt = verifyChangeStability({ beforeContract: previous.contract, afterContract: contract,
            beforePresentation: prevP, afterPresentation: candidate, scopeConfig: scope, replayControls: true });
          if (stabilityReceipt.verdict === 'BLOCKED_SCOPE_VIOLATION') {
            if (stabilityReceipt.violations.some(item => item.code === 'SCOPE_VIOLATION' || item.code === 'CROSS_ENTITY_WRITE')) {
              throw Object.assign(new Error('UI_CHANGE_SCOPE'), { code: 'UI_INVALID',
                failure: { code: 'UI_CHANGE_SCOPE', violations: stabilityReceipt.violations, receipt: stabilityReceipt } });
            }
            lastErrors = stabilityReceipt.violations;
            continue;
          }
          const html = renderPresentationHtml({ contract, presentation: candidate, labels, lang });
          return {
            presentation: candidate,
            html,
            title: candidate.brandTitle || candidate.views?.[0]?.title,
            attempts,
            mode: 'patch',
            patchSummary: patch.summary || '',
            applied,
            overrideCount,
            stabilityReceipt,
          };
        }
        lastErrors = check.errors;
      } catch (err) {
        if (err?.failure?.code === 'UI_CHANGE_SCOPE') throw err;
        lastErrors = [{ code: 'PATCH_PARSE_ERROR', detail: String(err?.code || err) }];
      }
    }
    // Safe fallback: preserve previous valid Presentation without losing overrides
    const html = renderPresentationHtml({ contract, presentation: prevP, labels, lang });
    return {
      presentation: prevP,
      html,
      title: prevP.brandTitle || prevP.views?.[0]?.title,
      attempts,
      mode: 'patch-fallback',
      diagnostics: lastErrors,
    };
  }

  // Path B: Full 8-tuple Presentation (P) authoring (bounded refinement over deterministic base)
  let presentation = null;
  let attempts = 0;
  let lastErrors = null;

  if (typeof ask === 'function') {
    const tpUiGuide = formatUiGuidance(guidancePack);
    const isInlineConsole = effectiveUiHints?.createPlacement === 'inline-console';
    const baseHasConsole = isInlineConsole && contract.entities?.length === 1;
    const refinementNote = isInlineConsole
      ? '已提供实时操作台基底 basePresentation。根据业务组织布局，保留有权参与者需要的实时结果与可达动作；局部修改保留无关内容和已采用样式。'
      : '已提供可参考的 basePresentation。根据业务和用户要求组织页面与动作；局部修改保留无关内容和已采用样式。';
    const authorGuide = [PRESENTATION_AUTHOR_GUIDE, tpUiGuide, refinementNote].filter(Boolean).join('\n');
    const slimBase = slimBasePresentationForRefinement(basePresentation);
    const uiPractices = Array.isArray(direction?.practices) && direction.practices.length ? direction.practices : undefined;

    for (let retry = 0; retry < 2; retry++) {
      attempts++;
      try {
        const raw = await ask('ui', authorGuide, {
          contract: slimContractForPresentation(contract),
          basePresentation: slimBase,
          ...(labels && Object.keys(labels).length ? { labels } : {}),
          ...(payloadDesign && Object.keys(payloadDesign).length ? { design: payloadDesign } : {}),
          ...(effectiveUiHints ? { uiHints: effectiveUiHints } : {}),
          ...(uiPractices ? { uiPractices } : {}),
          ...(Array.isArray(effectiveSubsystems) && effectiveSubsystems.length ? { subsystems: effectiveSubsystems } : {}),
          ...(request ? { request } : {}),
          ...(prevP ? { previousPresentation: prevP } : {}),
          ...(lastErrors ? { failure: lastErrors } : {}),
        }, retry, { effort: 'low', responseFormat: 'json_object' });
        const parsed = parseJsonObject(raw);
        if (!parsed.version) parsed.version = PRESENTATION_VERSION;
        const normalized = normalizePresentation(contract, preserveOverrides(parsed, prevP), labels, { alignQueryScope: !prevP });
        const withOverrides = stabilizePresentationShell(
          normalized,
          contract,
          effectiveSubsystems,
          effectiveUiHints,
          subsystemPolicy,
        );
        const check = validatePresentation(contract, withOverrides);
        if (check.ok) {
          // Initial authoring must not drop the live outputs offered by the
          // authorized base. Later changes are assessed against the adopted
          // presentation and remain reviewable when the scope is unknown.
          const missing = baseHasConsole && !prevP ? missingConsoleResults(basePresentation, withOverrides, contract) : [];
          if (missing.length) {
            lastErrors = [{
              code: 'CONSOLE_RESULT_BINDING_MISSING',
              detail: 'An authorized live result in the base is missing from the candidate.',
              missing,
            }];
            continue;
          }
          const missingActions = baseHasConsole && !prevP ? missingConsoleActions(basePresentation, withOverrides, contract) : [];
          if (missingActions.length) {
            lastErrors = [{
              code: 'CONSOLE_ACTION_BINDING_MISSING',
              detail: 'An authorized action in the base is not reachable in the candidate.',
              missing: missingActions,
            }];
            continue;
          }
          presentation = withOverrides;
          break;
        }
        lastErrors = check.errors;
      } catch (err) {
        lastErrors = [{ code: 'PRESENTATION_PARSE_ERROR', detail: String(err?.code || err) }];
      }
    }
  }

  let mode = 'native';
  if (!presentation) {
    const fallbackWithOverrides = preserveOverrides(basePresentation, prevP);
    presentation = stabilizePresentationShell(
      fallbackWithOverrides,
      contract,
      effectiveSubsystems,
      effectiveUiHints,
      subsystemPolicy,
    );
    mode = 'fallback';
  }

  let stabilityReceipt = null;
  if (previous?.contract && prevP) {
    const fallback = stabilizePresentationShell(normalizePresentation(contract, basePresentation, labels, { alignQueryScope: false }),
      contract, effectiveSubsystems, effectiveUiHints, subsystemPolicy);
    presentation = preserveUnrelatedViews(presentation, prevP, previous.contract, contract, scope, fallback, {
      request: changeContext?.text || request,
      uiHints: effectiveUiHints,
    });
    stabilityReceipt = verifyChangeStability({
      beforeContract: previous.contract,
      afterContract: contract,
      beforePresentation: prevP,
      afterPresentation: presentation,
      scopeConfig: scope,
      replayControls: true,
    });
    if (stabilityReceipt.verdict === 'BLOCKED_SCOPE_VIOLATION') {
      throw Object.assign(new Error('UI_CHANGE_SCOPE'), { code: 'UI_INVALID',
        failure: { code: 'UI_CHANGE_SCOPE', violations: stabilityReceipt.violations, receipt: stabilityReceipt } });
    }
  }

  if (!prevP) presentation = alignPresentationQueryScope(contract, presentation);
  const enrichedLabels = backfillLabelsFromPresentation(contract, presentation, labels);
  if (labels && typeof labels === 'object') {
    for (const [grp, entries] of Object.entries(enrichedLabels)) {
      if (!entries || typeof entries !== 'object') continue;
      if (!labels[grp] || typeof labels[grp] !== 'object') labels[grp] = {};
      Object.assign(labels[grp], entries);
    }
  }
  const html = renderPresentationHtml({ contract, presentation, labels: enrichedLabels, lang });
  return {
    presentation,
    html,
    title: presentation.brandTitle || presentation.views?.[0]?.title,
    attempts,
    mode,
    ...(mode === 'fallback' && lastErrors?.length ? { diagnostics: lastErrors } : {}),
    ...(stabilityReceipt ? { stabilityReceipt } : {}),
  };
}
