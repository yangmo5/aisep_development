// 8-tuple Composable Native Presentation (P) Generator & Surgical Patcher
// Zero raw HTML/JS authoring by LLMs. Outputs strictly validated JSON Presentation (P)
// or surgical patches (appPatch, themePatch, ops[], styleOverrides[]), then compiles
// deterministically via code/kernel/render/index.mjs.

import {
  PRESENTATION_VERSION,
  normalizePresentation,
  validatePresentation,
  applyPresentationPatch,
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
- 展示：metric(label, query, aggregate?:"count"|"sum"|"avg"|"first", field?, filter?:{field,op,value}, unit?, tone?), table(query, columns:[{field,label,kind?:"text"|"number"|"badge",toneMap?}], rowActions?, rowToneWhen?, emptyText?), tree(query, parentField?, labelField?, metaField?, selectCommand?), workflow(label, entity, query, field, states:[{id,label,tone}]), diff(beforeField, afterField, beforeLabel?, afterLabel?), progress(label, query, field, max?, unit?, tone?), chart(title, kind:"bar"|"line"|"donut", query, xField, yField), callout(title, body, tone?), text(field?|text?, role?:"title"|"body"|"muted"|"display"|"code", mono?, align?), badge(field, toneMap?)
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

function attachSubsystemsIfMissing(presentation, contract, recommendedSubsystems) {
  if (!Array.isArray(recommendedSubsystems) || recommendedSubsystems.length < 2) return presentation;
  const next = structuredClone(presentation);
  next.subsystems = recommendedSubsystems.map((s) => ({ id: s.id, title: s.title || s.label || s.id }));
  const entityToGroup = new Map();
  for (const s of recommendedSubsystems) {
    for (const eid of s.entities || []) entityToGroup.set(eid, s.id);
  }
  const queryToEntity = new Map((contract.queries || []).map((q) => [q.id, q.entity]));
  const firstGroup = next.subsystems[0]?.id;
  for (const v of next.views || []) {
    if (v.group && next.subsystems.some((s) => s.id === v.group)) continue;
    let inferred = null;
    const scan = (node) => {
      if (!node || typeof node !== 'object' || inferred) return;
      if (node.query && queryToEntity.has(node.query)) {
        const g = entityToGroup.get(queryToEntity.get(node.query));
        if (g) { inferred = g; return; }
      }
      for (const child of node.children || []) scan(child);
      if (node.content) scan(node.content);
      if (node.item) scan(node.item);
    };
    scan(v.root);
    v.group = inferred || firstGroup;
  }
  return next;
}

function stabilizePresentationShell(presentation, contract, effectiveSubsystems, uiHints) {
  let next = Array.isArray(effectiveSubsystems) && effectiveSubsystems.length >= 2
    ? attachSubsystemsIfMissing(presentation, contract, effectiveSubsystems)
    : structuredClone(presentation);

  // Eliminate random subsystem hallucination when no multi-subsystem plan exists.
  if (!Array.isArray(effectiveSubsystems) || effectiveSubsystems.length < 2) {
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
  const effectiveSubsystems = Array.isArray(subsystems) && subsystems.length
    ? subsystems
    : (Array.isArray(design?.subsystems) && design.subsystems.length ? design.subsystems : null);
  const baseDesign = effectiveSubsystems?.length
    ? { ...(design || {}), subsystems: effectiveSubsystems }
    : design;
  const basePresentation = deriveFallbackPresentation(contract, labels, baseDesign, uiHints);
  const prevP = previous?.presentation || (previous?.contract ? deriveFallbackPresentation(previous.contract, previous.labels, previous.design, uiHints) : null);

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
    const refinementNote = '已提供确定性基底 basePresentation（含稳定视图骨架、导航与主题壳层）。请基于 basePresentation 做有界业务精修（优化中文标题、KPI metric 指标卡、状态徽章 toneMap、列序与表单标签），保留每个实体视图、新建放 modal 与目标操作放 table.rowActions；若 uiHints.lockShell 为 true 须严格保持 navigation 与 theme(preset/accent/density/radius) 一致；仅当输入提供 subsystems(>=2) 时保留 subsystems 与 view.group，否则不要自造 subsystems。';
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
          ...(design && Object.keys(design).length ? { design } : {}),
          ...(uiHints ? { uiHints } : {}),
          ...(uiPractices ? { uiPractices } : {}),
          ...(Array.isArray(effectiveSubsystems) && effectiveSubsystems.length ? { subsystems: effectiveSubsystems } : {}),
          ...(request ? { request } : {}),
          ...(prevP ? { previousPresentation: prevP } : {}),
          ...(lastErrors ? { failure: lastErrors } : {}),
        }, retry, { effort: 'low', responseFormat: 'json_object' });
        const parsed = parseJsonObject(raw);
        if (!parsed.version) parsed.version = PRESENTATION_VERSION;
        const withOverrides = normalizePresentation(
          contract,
          stabilizePresentationShell(preserveOverrides(parsed, prevP), contract, effectiveSubsystems, uiHints),
          labels,
        );
        const check = validatePresentation(contract, withOverrides);
        if (check.ok) {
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
    presentation = stabilizePresentationShell(preserveOverrides(basePresentation, prevP), contract, effectiveSubsystems, uiHints);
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
