// 8-tuple Composable Native Presentation (P) Generator & Surgical Patcher
// Zero raw HTML/JS authoring by LLMs. Outputs strictly validated JSON Presentation (P)
// or surgical patches (appPatch, themePatch, ops[], styleOverrides[]), then compiles
// deterministically via code/kernel/render/index.mjs.

import {
  PRESENTATION_VERSION,
  walkPresentationNode,
  normalizePresentation,
  validatePresentation,
  applyPresentationPatch,
  deriveDeterministicFkSubsystems,
  deriveFallbackPresentation,
  verifyChangeStability,
} from '../dsl/index.mjs';
import {
  ALLOWED_NAVIGATION,
  ALLOWED_PRESETS,
  ALLOWED_ACCENTS,
  ALLOWED_DENSITIES,
  ALLOWED_RADII,
} from '../dsl/presentation.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { formatUiGuidance } from './guidance-prompt.mjs';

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
- 展示：metric(label, query, aggregate?:"count"|"sum"|"avg"|"first"|"last", field?, filter?:{field,op,value}, unit?, tone?, emptyValue?), table(query, columns:[{field,label,kind?:"text"|"number"|"badge",toneMap?}], rowActions?, rowToneWhen?, emptyText?), tree(query, parentField?, labelField?, metaField?, selectCommand?), workflow(label, entity, query, field, states:[{id,label,tone}]), diff(beforeField, afterField, beforeLabel?, afterLabel?), progress(label, query, field, max?, unit?, tone?), chart(title, kind:"bar"|"line"|"donut", query, xField, yField), callout(title, body, tone?), text(query?, field?|text?, role?:"title"|"body"|"muted"|"display"|"code", mono?, align?, emptyValue?), badge(query?, field, toneMap?)
- 交互：form(command, submitLabel?, layout?:"vertical"|"inline", fields?:[{name,label,widget:"text"|"textarea"|"number"|"select"|"checkbox"|"datetime-local",required?,placeholder?,options?}]), checkbox(command, field?, label?, labelField?, args?), button(label, command, variant?:"primary"|"secondary"|"danger"|"ghost", size?:"sm"|"lg", args?)

硬性规则：
1. 静态绑定 β_P：所有 query、command、roles、visibleTo 必须精确取自输入 contract；table.columns[].field、metric.field、chart.xField/yField 必须在对应 query.fields 中；form.fields[].name 必须在对应 command.input 中。
2. 同业务页面所有角色共享同一棵 view 树（由运行时按权限自动裁剪不可用控件），切勿为每个角色复制页面。
3. 多实体/多模块系统使用 navigation:"sidebar" 与多个 views；若系统明确包含多个子系统（如上层管理平台 + 下层子系统），填写 subsystems:[{id,title}] 并给每个 view 设置对应 group，渲染器将自动升级为「顶栏子系统切换 + 左侧模块栏」二级布局；单主题简洁系统使用 navigation:"single"。
4. 行级操作（带 target 的命令）必须写成完整 button 节点数组放入 table.rowActions，例如 [{"id":"btn_...","type":"button","label":"中文动作名","command":"<cmdId>","variant":"secondary","size":"sm"}]，严禁写裸命令字符串数组；新建命令放 modal。
5. 多张 KPI metric 指标卡必须放入 grid(cols:2..4, gap:"md") 容器以等宽撑满主区域，禁止放入 stack(dir:"h")。只返回严格 JSON，不要解释文字。`;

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
2. 绝不改动任何 query/command 绑定，只返回严格 JSON。`;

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
      ...(q.input?.length ? { input: q.input } : {}),
    })),
    commands: (contract.commands || []).map((c) => ({
      id: c.id,
      roles: c.roles,
      ...(c.target ? { target: c.target } : {}),
      input: c.input || [],
    })),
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

function hasInlineConsoleStructure(presentation) {
  let topLevelButtonCount = 0;
  let displayTextCount = 0;
  let metricCount = 0;
  const visit = (node, nestedHidden = false) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'button' && !nestedHidden) topLevelButtonCount += 1;
    if (node.type === 'text' && node.role === 'display' && !nestedHidden) displayTextCount += 1;
    if (node.type === 'metric' && !nestedHidden) metricCount += 1;
    const inOverlay = nestedHidden || node.type === 'modal' || node.type === 'drawer';
    for (const key of ['children', 'headerActions']) {
      if (Array.isArray(node[key])) node[key].forEach((c) => visit(c, inOverlay));
    }
    if (Array.isArray(node.rowActions)) {
      node.rowActions.forEach((c) => visit(c, true));
    }
    for (const key of ['content', 'item']) {
      if (node[key]) visit(node[key], inOverlay);
    }
    if (Array.isArray(node.items)) node.items.forEach((t) => visit(t?.content, inOverlay));
    if (Array.isArray(node.steps)) node.steps.forEach((s) => visit(s?.content, inOverlay));
  };
  for (const view of presentation?.views || []) visit(view?.root, false);
  return topLevelButtonCount >= 1 && (displayTextCount >= 1 || metricCount >= 2);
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

  // Deterministically lock L3 pattern shell tokens while preserving LLM business refinements.
  if (uiHints && typeof uiHints === 'object' && uiHints.lockShell === true) {
    if (typeof uiHints.navigationHint === 'string' && ALLOWED_NAVIGATION.has(uiHints.navigationHint)) {
      next.navigation = (next.views?.length ?? 0) > 1 ? uiHints.navigationHint : 'single';
    }
    const lockedTheme = { ...(next.theme || {}) };
    if (typeof uiHints.themePreset === 'string' && ALLOWED_PRESETS.has(uiHints.themePreset)) lockedTheme.preset = uiHints.themePreset;
    if (typeof uiHints.accent === 'string' && ALLOWED_ACCENTS.has(uiHints.accent)) lockedTheme.accent = uiHints.accent;
    if (typeof uiHints.density === 'string' && ALLOWED_DENSITIES.has(uiHints.density)) lockedTheme.density = uiHints.density;
    if (typeof uiHints.radius === 'string' && ALLOWED_RADII.has(uiHints.radius)) lockedTheme.radius = uiHints.radius;
    next.theme = lockedTheme;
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
  const enforceCanonicalViews = Boolean(effectiveUiHints?.lockShell === true && effectiveUiHints?.canonicalViews !== false);

  // Path A: Cosmetic / Style / Layout surgical patch on existing Presentation (P)
  if ((cosmetic || selectedTarget) && prevP && typeof ask === 'function' && request) {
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
        const { presentation: rawCandidate, applied, overrideCount } = applyPresentationPatch(prevP, patch, {
          userPrompt: request,
          selectedTarget,
        });
        const candidate = normalizePresentation(contract, rawCandidate, labels);
        const check = validatePresentation(contract, candidate);
        if (check.ok) {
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
          };
        }
        lastErrors = check.errors;
      } catch (err) {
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
    };
  }

  // Path B: Full 8-tuple Presentation (P) authoring (bounded refinement over deterministic base)
  let presentation = null;
  let attempts = 0;
  let lastErrors = null;

  if (typeof ask === 'function') {
    const tpUiGuide = formatUiGuidance(guidancePack);
    const isInlineConsole = effectiveUiHints?.createPlacement === 'inline-console';
    const baseHasConsole = isInlineConsole && hasInlineConsoleStructure(basePresentation);
    const refinementNote = isInlineConsole
      ? '已提供确定性实时操作台基底 basePresentation（含主展示区、实时数值读数与顶层快捷按钮）。请基于 basePresentation 做有界业务精修（优化中文标题、大号 display 读数、metric(aggregate:"last") 指标卡、状态徽章 toneMap 与快捷按钮文案），严格保留主展示区（text(role:"display") 与 metric(aggregate:"last")）及顶层直达 button 控件，禁止退化为仅靠 modal 表单和表格行操作驱动的台账页；若 uiHints.lockShell 为 true 须严格保持 navigation 与 theme(preset/accent/density/radius) 一致。'
      : '已提供确定性基底 basePresentation（含稳定视图骨架、导航与主题壳层）。请基于 basePresentation 做有界业务精修（优化中文标题、KPI metric 指标卡、状态徽章 toneMap、列序与表单标签），保留每个实体视图、新建放 modal 与目标操作放 table.rowActions；若 uiHints.lockShell 为 true 须严格保持 navigation 与 theme(preset/accent/density/radius) 一致；仅当输入提供 subsystems(>=2) 时保留 subsystems 与 view.group，否则不要自造 subsystems。';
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
        const normalized = normalizePresentation(contract, preserveOverrides(parsed, prevP), labels);
        const reconciled = enforceCanonicalViews
          ? reconcileCanonicalEntityViews(normalized, contract, labels, baseDesign, effectiveUiHints)
          : normalized;
        const withOverrides = stabilizePresentationShell(
          reconciled,
          contract,
          effectiveSubsystems,
          effectiveUiHints,
          subsystemPolicy,
        );
        const check = validatePresentation(contract, withOverrides);
        if (check.ok) {
          if (baseHasConsole && !hasInlineConsoleStructure(withOverrides)) {
            lastErrors = [{
              code: 'CONSOLE_STRUCTURE_DEGRADED',
              detail: 'Inline console presentation must keep at least one top-level button outside rowActions/modal and a live display readout (text role="display" or >=2 metrics).',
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
    const fallbackReconciled = enforceCanonicalViews
      ? reconcileCanonicalEntityViews(fallbackWithOverrides, contract, labels, baseDesign, effectiveUiHints)
      : fallbackWithOverrides;
    presentation = stabilizePresentationShell(
      fallbackReconciled,
      contract,
      effectiveSubsystems,
      effectiveUiHints,
      subsystemPolicy,
    );
    mode = 'fallback';
  }

  let stabilityReceipt = null;
  if (previous?.contract && prevP) {
    // Infer changed entities so untouched modules/views are audited as Frozen
    const changedEntities = [];
    for (const ent of contract.entities || []) {
      const oldEnt = (previous.contract.entities || []).find((e) => e.id === ent.id);
      if (!oldEnt || JSON.stringify(oldEnt) !== JSON.stringify(ent)) changedEntities.push(ent.id);
    }
    for (const cmd of contract.commands || []) {
      const oldCmd = (previous.contract.commands || []).find((c) => c.id === cmd.id);
      if (!oldCmd || JSON.stringify(oldCmd) !== JSON.stringify(cmd)) {
        if (cmd.target?.entity) changedEntities.push(cmd.target.entity);
        for (const eff of cmd.effects || []) if (eff?.entity) changedEntities.push(eff.entity);
      }
    }
    const unlockedEntities = [...new Set(changedEntities)];
    stabilityReceipt = verifyChangeStability({
      beforeContract: previous.contract,
      afterContract: contract,
      beforePresentation: prevP,
      afterPresentation: presentation,
      scopeConfig: {
        entities: unlockedEntities.length ? unlockedEntities : (contract.entities || []).map((e) => e.id),
        allowShellChange: true,
      },
      replayControls: true,
    });
  }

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
    ...(stabilityReceipt ? { stabilityReceipt } : {}),
  };
}
