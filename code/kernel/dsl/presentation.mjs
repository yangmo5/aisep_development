// 8-tuple AISEP-RDL Presentation (P) Compiler, Patch Engine & Deterministic Derivation
// Zero third-party dependencies, zero domain literals.
// P = <version, theme, navigation, brandTitle?, homeByRole?, views[], overrides[]>

export const PRESENTATION_VERSION = 'aisep-p/1';

export const ALLOWED_NAVIGATION = new Set(['single', 'top-tabs', 'sidebar']);
export const ALLOWED_PRESETS = new Set(['clean-saas', 'compact-erp', 'editorial']);
export const ALLOWED_ACCENTS = new Set(['indigo', 'blue', 'emerald', 'slate', 'amber', 'rose']);
export const ALLOWED_DENSITIES = new Set(['comfortable', 'compact']);
export const ALLOWED_RADII = new Set(['sharp', 'medium', 'soft']);

export const CONTAINER_TYPES = new Set(['stack', 'grid', 'tabs', 'stepper', 'card', 'drawer', 'modal', 'repeat']);
export const DISPLAY_TYPES = new Set(['metric', 'table', 'tree', 'workflow', 'diff', 'progress', 'chart', 'callout', 'text', 'badge']);
export const INTERACTION_TYPES = new Set(['form', 'checkbox', 'button']);
export const ALL_NODE_TYPES = new Set([...CONTAINER_TYPES, ...DISPLAY_TYPES, ...INTERACTION_TYPES]);

export const STYLE_COLOR_TOKENS = new Set([
  'accent', 'ink', 'muted', 'indigo', 'blue', 'emerald', 'amber', 'rose', 'purple', 'slate', 'white',
]);
export const STYLE_BG_TOKENS = new Set([
  'transparent', 'surface', 'subtle', 'dark', 'accent-soft', 'info-soft', 'success-soft', 'warning-soft', 'danger-soft',
]);
export const STYLE_SIZE_TOKENS = new Set(['xs', 'sm', 'md', 'lg', 'xl', '2xl', '3xl']);
export const STYLE_WEIGHT_TOKENS = new Set(['normal', 'medium', 'semibold', 'bold']);
export const STYLE_RADIUS_TOKENS = new Set(['sharp', 'medium', 'soft', 'pill']);
export const STYLE_WIDTH_TOKENS = new Set(['narrow', 'normal', 'wide']);
export const STYLE_EDGE_TOKENS = new Set(['none', 'info', 'warning', 'danger', 'success']);

const HEX_COLOR_RE = /^#[0-9a-f]{3,8}$/iu;
const UNSAFE_HTML_RE = /<\s*script\b|javascript\s*:|on[a-z]+\s*=/iu;
const SYSTEM_FIELDS = new Set(['_id', '_rev', '_createdAt', '_createdBy']);

export function walkPresentationNode(node, visit, parent = null, slot = null) {
  if (!node || typeof node !== 'object') return;
  visit(node, parent, slot);
  for (const key of ['children', 'headerActions', 'rowActions']) {
    if (Array.isArray(node[key])) {
      for (const child of node[key]) walkPresentationNode(child, visit, node, key);
    }
  }
  for (const key of ['content', 'item']) {
    if (node[key]) walkPresentationNode(node[key], visit, node, key);
  }
  if (Array.isArray(node.items)) {
    for (const tab of node.items) {
      if (tab?.content) walkPresentationNode(tab.content, visit, tab, 'content');
    }
  }
  if (Array.isArray(node.steps)) {
    for (const step of node.steps) {
      if (step?.content) walkPresentationNode(step.content, visit, step, 'content');
    }
  }
}

export function collectPresentationNodeIds(presentation) {
  const ids = new Set(['app']);
  for (const view of presentation?.views || []) {
    if (view?.id) ids.add(`view.${view.id}`);
    walkPresentationNode(view?.root, (node) => {
      if (typeof node.id === 'string' && node.id) ids.add(node.id);
    });
  }
  return ids;
}

function scanForUnsafeMarkup(value, path, errors) {
  if (typeof value === 'string') {
    if (UNSAFE_HTML_RE.test(value)) {
      errors.push({ code: 'UNSAFE_MARKUP', path, detail: 'Presentation DSL forbids executable script or inline event handlers.' });
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => scanForUnsafeMarkup(item, `${path}[${idx}]`, errors));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      scanForUnsafeMarkup(v, `${path}.${k}`, errors);
    }
  }
}

function isValidColor(v) {
  return typeof v === 'string' && (STYLE_COLOR_TOKENS.has(v) || HEX_COLOR_RE.test(v.trim()));
}

function isValidBg(v) {
  return typeof v === 'string' && (STYLE_BG_TOKENS.has(v) || HEX_COLOR_RE.test(v.trim()));
}

/**
 * Normalizes LLM-authored Presentation (P) structures before strict validation:
 * - Converts shorthand string/partial entries in table.rowActions into canonical button nodes.
 * - Upgrades horizontal pure-metric stacks into equal-column grids so KPI rows stretch cleanly.
 * - Wraps array-valued single-node slots (modal/drawer/tab/step content, repeat item) into a stack node.
 */
export function normalizePresentation(contract, presentation, labels = {}) {
  if (!presentation || typeof presentation !== 'object' || Array.isArray(presentation)) return presentation;
  const next = structuredClone(presentation);
  const commandMap = new Map((contract?.commands || []).map((c) => [c.id, c]));
  const usedIds = new Set();

  const collectIds = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(collectIds); return; }
    if (typeof node.id === 'string' && node.id.trim()) usedIds.add(node.id.trim());
    for (const key of ['children', 'headerActions', 'rowActions']) {
      if (Array.isArray(node[key])) node[key].forEach(collectIds);
    }
    for (const key of ['content', 'item']) {
      if (node[key]) collectIds(node[key]);
    }
    if (Array.isArray(node.items)) node.items.forEach((tab) => collectIds(tab?.content));
    if (Array.isArray(node.steps)) node.steps.forEach((step) => collectIds(step?.content));
  };
  for (const v of next.views || []) collectIds(v?.root);

  const allocId = (base) => {
    const clean = String(base || 'node').replace(/[^a-zA-Z0-9_-]/gu, '_');
    if (!usedIds.has(clean)) { usedIds.add(clean); return clean; }
    let n = 2;
    while (usedIds.has(`${clean}_${n}`)) n++;
    const candidate = `${clean}_${n}`;
    usedIds.add(candidate);
    return candidate;
  };

  const normalizeSingleSlot = (slotVal, baseId) => {
    if (!Array.isArray(slotVal) || slotVal.length === 0) return slotVal;
    const isPlainNode = (v) => v && typeof v === 'object' && !Array.isArray(v);
    if (slotVal.length === 1 && isPlainNode(slotVal[0])) return slotVal[0];
    return {
      id: allocId(`${baseId}__body`),
      type: 'stack',
      dir: 'v',
      gap: 'md',
      children: slotVal,
    };
  };

  function visit(node) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return;
    if (
      node.type === 'stack'
      && node.dir === 'h'
      && Array.isArray(node.children)
      && node.children.length >= 2
      && node.children.every((c) => c && typeof c === 'object' && c.type === 'metric')
    ) {
      node.type = 'grid';
      node.cols = Math.min(4, node.children.length);
      delete node.dir;
    }

    if (Array.isArray(node.content)) {
      node.content = normalizeSingleSlot(node.content, node.id || node.type || 'slot');
    }
    if (Array.isArray(node.item)) {
      node.item = normalizeSingleSlot(node.item, `${node.id || 'repeat'}_item`);
    }
    if (Array.isArray(node.items)) {
      node.items.forEach((tab, idx) => {
        if (tab && typeof tab === 'object' && Array.isArray(tab.content)) {
          tab.content = normalizeSingleSlot(tab.content, `${node.id || 'tabs'}_${tab.id || idx}`);
        }
      });
    }
    if (Array.isArray(node.steps)) {
      node.steps.forEach((step, idx) => {
        if (step && typeof step === 'object' && Array.isArray(step.content)) {
          step.content = normalizeSingleSlot(step.content, `${node.id || 'stepper'}_${step.id || idx}`);
        }
      });
    }

    if (node.type === 'table' && Array.isArray(node.rowActions)) {
      node.rowActions = node.rowActions
        .map((entry, idx) => {
          if (typeof entry === 'string' && entry.trim()) {
            const cmdId = entry.trim();
            const cmd = commandMap.get(cmdId);
            const isDelete = Boolean(cmd?.effects?.some((e) => e.op === 'delete'));
            return {
              id: allocId(`btn_${node.id || 'tbl'}_${cmdId}`),
              type: 'button',
              label: displayLabel(labels, 'commands', cmdId, cmdId),
              command: cmdId,
              variant: isDelete ? 'danger' : idx === 0 ? 'primary' : 'secondary',
              size: 'sm',
            };
          }
          if (entry && typeof entry === 'object') {
            const copy = { ...entry };
            if (!copy.type && copy.command) copy.type = 'button';
            if (copy.type === 'button' && copy.command) {
              if (!copy.id) copy.id = allocId(`btn_${node.id || 'tbl'}_${copy.command}`);
              if (!copy.label) copy.label = displayLabel(labels, 'commands', copy.command, copy.command);
              if (!copy.size) copy.size = 'sm';
            }
            return copy;
          }
          return null;
        })
        .filter(Boolean);
    }

    for (const key of ['children', 'headerActions', 'rowActions']) {
      if (Array.isArray(node[key])) node[key].forEach(visit);
    }
    for (const key of ['content', 'item']) {
      if (node[key]) visit(node[key]);
    }
    if (Array.isArray(node.items)) node.items.forEach((tab) => visit(tab?.content));
    if (Array.isArray(node.steps)) node.steps.forEach((step) => visit(step?.content));
  }

  for (const v of next.views || []) visit(v?.root);
  return next;
}

/**
 * Validates Presentation (P) structure, controlled style tokens, zero-script policy,
 * and beta_P static bindings against an rdl-k/1 contract.
 */
export function validatePresentation(contract, presentation) {
  const errors = [];
  if (!presentation || typeof presentation !== 'object' || Array.isArray(presentation)) {
    return { ok: false, errors: [{ code: 'INVALID_SHAPE', path: '$', detail: 'Presentation must be an object.' }], nodeCount: 0 };
  }

  scanForUnsafeMarkup(presentation, '$', errors);

  if (presentation.navigation && !ALLOWED_NAVIGATION.has(presentation.navigation)) {
    errors.push({ code: 'INVALID_NAVIGATION', path: '$.navigation', detail: `Unsupported navigation: ${presentation.navigation}` });
  }
  const theme = presentation.theme || {};
  if (theme.preset && !ALLOWED_PRESETS.has(theme.preset)) {
    errors.push({ code: 'INVALID_THEME', path: '$.theme.preset', detail: `Unsupported theme preset: ${theme.preset}` });
  }
  if (theme.accent && !ALLOWED_ACCENTS.has(theme.accent)) {
    errors.push({ code: 'INVALID_THEME', path: '$.theme.accent', detail: `Unsupported theme accent: ${theme.accent}` });
  }
  if (theme.density && !ALLOWED_DENSITIES.has(theme.density)) {
    errors.push({ code: 'INVALID_THEME', path: '$.theme.density', detail: `Unsupported theme density: ${theme.density}` });
  }
  if (theme.radius && !ALLOWED_RADII.has(theme.radius)) {
    errors.push({ code: 'INVALID_THEME', path: '$.theme.radius', detail: `Unsupported theme radius: ${theme.radius}` });
  }

  const roleSet = new Set(Array.isArray(contract?.roles) ? contract.roles.map((r) => (typeof r === 'string' ? r : r.id)) : []);
  const entityMap = new Map((contract?.entities || []).map((e) => [e.id, e]));
  const queryMap = new Map((contract?.queries || []).map((q) => [q.id, q]));
  const commandMap = new Map((contract?.commands || []).map((c) => [c.id, c]));
  const workflowMap = new Map((contract?.workflows || []).map((w) => [w.id, w]));

  const views = presentation.views;
  if (!Array.isArray(views) || views.length === 0) {
    errors.push({ code: 'EMPTY_VIEWS', path: '$.views', detail: 'Presentation requires at least one view.' });
    return { ok: false, errors, nodeCount: 0 };
  }

  const seenViewIds = new Set();
  const seenNodeIds = new Set();
  let nodeCount = 0;

  for (let vi = 0; vi < views.length; vi++) {
    const view = views[vi];
    const vp = `$.views[${vi}]`;
    if (!view || typeof view !== 'object' || typeof view.id !== 'string' || !view.id.trim()) {
      errors.push({ code: 'INVALID_VIEW', path: vp, detail: 'View requires a non-empty string id.' });
      continue;
    }
    if (seenViewIds.has(view.id)) {
      errors.push({ code: 'DUPLICATE_VIEW_ID', path: `${vp}.id`, detail: `Duplicate view id: ${view.id}` });
    }
    seenViewIds.add(view.id);

    if (Array.isArray(view.roles)) {
      for (const r of view.roles) {
        if (roleSet.size && !roleSet.has(r)) {
          errors.push({ code: 'UNKNOWN_ROLE', path: `${vp}.roles`, detail: `View ${view.id} references unknown role: ${r}` });
        }
      }
    }
    if (!view.root || typeof view.root !== 'object') {
      errors.push({ code: 'MISSING_ROOT', path: `${vp}.root`, detail: `View ${view.id} requires a root node.` });
      continue;
    }

    walkPresentationNode(view.root, (node) => {
      nodeCount++;
      const np = `${vp}:${node.id || '<anon>'}`;
      if (typeof node.id !== 'string' || !node.id.trim()) {
        errors.push({ code: 'MISSING_NODE_ID', path: np, detail: 'Every node requires a stable string id.' });
      } else if (seenNodeIds.has(node.id)) {
        errors.push({ code: 'DUPLICATE_NODE_ID', path: np, detail: `Duplicate node id: ${node.id}` });
      } else {
        seenNodeIds.add(node.id);
      }

      if (!ALL_NODE_TYPES.has(node.type)) {
        errors.push({ code: 'UNKNOWN_PRIMITIVE', path: np, detail: `Unsupported primitive type: ${node.type}` });
      }

      if (Array.isArray(node.visibleTo)) {
        for (const r of node.visibleTo) {
          if (roleSet.size && !roleSet.has(r)) {
            errors.push({ code: 'UNKNOWN_ROLE', path: `${np}.visibleTo`, detail: `Node ${node.id} references unknown role: ${r}` });
          }
        }
      }

      // beta_P: Query & Field projection checks
      if (node.query) {
        const q = queryMap.get(node.query);
        if (!q) {
          errors.push({ code: 'INVALID_QUERY_BINDING', path: `${np}.query`, detail: `Node ${node.id} references unknown query: ${node.query}` });
        } else {
          const projected = new Set([...(q.fields || []), ...SYSTEM_FIELDS]);
          if (node.type === 'table' && Array.isArray(node.columns)) {
            for (const col of node.columns) {
              if (col?.field && !projected.has(col.field)) {
                errors.push({
                  code: 'UNPROJECTED_FIELD',
                  path: `${np}.columns.${col.field}`,
                  detail: `Table ${node.id} column "${col.field}" is not projected by query "${q.id}".`,
                });
              }
            }
          }
          if (node.type === 'table' && Array.isArray(node.rowActions)) {
            node.rowActions.forEach((act, aIdx) => {
              if (!act || typeof act !== 'object') {
                errors.push({
                  code: 'INVALID_ROW_ACTION',
                  path: `${np}.rowActions[${aIdx}]`,
                  detail: `Table ${node.id} rowActions[${aIdx}] must be a button/interactive node object, not a bare ${typeof act}.`,
                });
              }
            });
          }
          if (node.type === 'metric' && node.field && !projected.has(node.field)) {
            errors.push({
              code: 'UNPROJECTED_FIELD',
              path: `${np}.field`,
              detail: `Metric ${node.id} field "${node.field}" is not projected by query "${q.id}".`,
            });
          }
          if ((node.type === 'text' || node.type === 'badge') && node.field && !projected.has(node.field)) {
            errors.push({
              code: 'UNPROJECTED_FIELD',
              path: `${np}.field`,
              detail: `${node.type === 'text' ? 'Text' : 'Badge'} ${node.id} field "${node.field}" is not projected by query "${q.id}".`,
            });
          }
          if (node.type === 'chart') {
            for (const key of ['xField', 'yField']) {
              if (node[key] && !projected.has(node[key])) {
                errors.push({
                  code: 'UNPROJECTED_FIELD',
                  path: `${np}.${key}`,
                  detail: `Chart ${node.id} ${key} "${node[key]}" is not projected by query "${q.id}".`,
                });
              }
            }
          }
        }
      }

      // beta_P: Command & Input binding checks
      if (node.command) {
        const cmd = commandMap.get(node.command);
        if (!cmd) {
          errors.push({ code: 'INVALID_COMMAND_BINDING', path: `${np}.command`, detail: `Node ${node.id} references unknown command: ${node.command}` });
        } else if (node.type === 'form' && Array.isArray(node.fields)) {
          const inputSet = new Set((cmd.input || []).map((f) => f.id));
          for (const f of node.fields) {
            if (f?.name && !inputSet.has(f.name)) {
              errors.push({
                code: 'INVALID_FORM_FIELD',
                path: `${np}.fields.${f.name}`,
                detail: `Form ${node.id} field "${f.name}" is not declared in command "${cmd.id}".input.`,
              });
            }
          }
        }
      }

      // beta_P: Workflow binding check
      if (node.type === 'workflow') {
        if (node.workflowId && workflowMap.size && !workflowMap.has(node.workflowId)) {
          errors.push({ code: 'INVALID_WORKFLOW_BINDING', path: `${np}.workflowId`, detail: `Unknown workflowId: ${node.workflowId}` });
        } else if (node.entity && entityMap.size && !entityMap.has(node.entity)) {
          errors.push({ code: 'INVALID_WORKFLOW_ENTITY', path: `${np}.entity`, detail: `Workflow references unknown entity: ${node.entity}` });
        }
      }
    });
  }

  // Validate optional subsystem groups
  if (Array.isArray(presentation.subsystems)) {
    presentation.subsystems.forEach((sub, idx) => {
      if (!sub || typeof sub.id !== 'string' || !sub.id.trim()) {
        errors.push({ code: 'INVALID_SUBSYSTEM', path: `$.subsystems[${idx}]`, detail: 'Subsystem requires a non-empty string id.' });
      }
    });
  }

  // Validate homeByRole references
  if (presentation.homeByRole && typeof presentation.homeByRole === 'object') {
    for (const [r, vId] of Object.entries(presentation.homeByRole)) {
      if (roleSet.size && !roleSet.has(r)) {
        errors.push({ code: 'UNKNOWN_ROLE', path: `$.homeByRole.${r}`, detail: `homeByRole references unknown role: ${r}` });
      }
      if (!seenViewIds.has(vId)) {
        errors.push({ code: 'INVALID_HOME_VIEW', path: `$.homeByRole.${r}`, detail: `homeByRole points to unknown view: ${vId}` });
      }
    }
  }

  // Validate style overrides vocabulary
  if (Array.isArray(presentation.overrides)) {
    presentation.overrides.forEach((ovr, idx) => {
      const op = `$.overrides[${idx}]`;
      if (!ovr || typeof ovr.target !== 'string' || !ovr.target.trim() || !ovr.style || typeof ovr.style !== 'object') {
        errors.push({ code: 'INVALID_OVERRIDE', path: op, detail: 'Override requires non-empty target and style object.' });
        return;
      }
      const s = ovr.style;
      if (s.color !== undefined && !isValidColor(s.color)) {
        errors.push({ code: 'INVALID_STYLE_TOKEN', path: `${op}.style.color`, detail: `Invalid color token: ${s.color}` });
      }
      if (s.bg !== undefined && !isValidBg(s.bg)) {
        errors.push({ code: 'INVALID_STYLE_TOKEN', path: `${op}.style.bg`, detail: `Invalid bg token: ${s.bg}` });
      }
      if (s.fontSize !== undefined && !STYLE_SIZE_TOKENS.has(s.fontSize)) {
        errors.push({ code: 'INVALID_STYLE_TOKEN', path: `${op}.style.fontSize`, detail: `Invalid fontSize token: ${s.fontSize}` });
      }
      if (s.fontWeight !== undefined && !STYLE_WEIGHT_TOKENS.has(s.fontWeight)) {
        errors.push({ code: 'INVALID_STYLE_TOKEN', path: `${op}.style.fontWeight`, detail: `Invalid fontWeight token: ${s.fontWeight}` });
      }
      if (s.radius !== undefined && !STYLE_RADIUS_TOKENS.has(s.radius)) {
        errors.push({ code: 'INVALID_STYLE_TOKEN', path: `${op}.style.radius`, detail: `Invalid radius token: ${s.radius}` });
      }
      if (s.width !== undefined && !STYLE_WIDTH_TOKENS.has(s.width)) {
        errors.push({ code: 'INVALID_STYLE_TOKEN', path: `${op}.style.width`, detail: `Invalid width token: ${s.width}` });
      }
      if (s.accentEdge !== undefined && !STYLE_EDGE_TOKENS.has(s.accentEdge)) {
        errors.push({ code: 'INVALID_STYLE_TOKEN', path: `${op}.style.accentEdge`, detail: `Invalid accentEdge token: ${s.accentEdge}` });
      }
      if (s.borderColor !== undefined && !isValidColor(s.borderColor)) {
        errors.push({ code: 'INVALID_STYLE_TOKEN', path: `${op}.style.borderColor`, detail: `Invalid borderColor token: ${s.borderColor}` });
      }
    });
  }

  return {
    ok: errors.length === 0,
    errors,
    nodeCount,
    viewCount: views.length,
    overrideCount: Array.isArray(presentation.overrides) ? presentation.overrides.length : 0,
  };
}

/**
 * Applies a surgical patch (appPatch, themePatch, ops[], styleOverrides[]) onto Presentation (P),
 * preserving existing style overrides cleanly inside P.overrides[].
 */
export function applyPresentationPatch(presentation, patch, { userPrompt = '', selectedTarget = null } = {}) {
  const next = structuredClone(presentation);
  if (!Array.isArray(next.overrides)) next.overrides = [];

  if (patch?.appPatch && typeof patch.appPatch === 'object') {
    if (ALLOWED_NAVIGATION.has(patch.appPatch.navigation)) next.navigation = patch.appPatch.navigation;
    if (typeof patch.appPatch.brandTitle === 'string' && patch.appPatch.brandTitle.trim()) {
      next.brandTitle = patch.appPatch.brandTitle.trim();
    }
    if (Array.isArray(patch.appPatch.subsystems)) {
      next.subsystems = structuredClone(patch.appPatch.subsystems);
    }
  }
  if (patch?.themePatch && typeof patch.themePatch === 'object') {
    next.theme = { ...(next.theme || {}), ...patch.themePatch };
  }

  const index = new Map();
  const reindex = () => {
    index.clear();
    for (const v of next.views || []) {
      walkPresentationNode(v.root, (node, parent, slot) => {
        if (node.id) index.set(node.id, { node, parent, slot, viewId: v.id });
      });
    }
  };
  reindex();

  let structuralOpsApplied = 0;
  for (const op of patch?.ops || []) {
    if (!op || typeof op !== 'object') continue;
    if (op.op === 'addView' && op.view && typeof op.view === 'object' && op.view.id) {
      if (!Array.isArray(next.views)) next.views = [];
      const existingIdx = next.views.findIndex((v) => v.id === op.view.id);
      if (existingIdx >= 0) next.views[existingIdx] = structuredClone(op.view);
      else next.views.push(structuredClone(op.view));
      structuralOpsApplied++;
      reindex();
      continue;
    }
    if (op.op === 'setViewGroup' && typeof op.viewId === 'string' && typeof op.group === 'string') {
      const targetView = (next.views || []).find((v) => v.id === op.viewId);
      if (targetView) {
        targetView.group = op.group;
        structuralOpsApplied++;
      }
      continue;
    }
    if (op.op === 'update' && index.has(op.id) && op.set && typeof op.set === 'object') {
      const targetNode = index.get(op.id).node;
      if (op.set.mergeColumnToneMap && Array.isArray(targetNode.columns)) {
        const { field, entries } = op.set.mergeColumnToneMap;
        const col = targetNode.columns.find((c) => c.field === field);
        if (col) col.toneMap = { ...(col.toneMap || {}), ...entries };
        const { mergeColumnToneMap, ...rest } = op.set;
        Object.assign(targetNode, rest);
      } else {
        Object.assign(targetNode, op.set);
      }
      structuralOpsApplied++;
    } else if (op.op === 'reorder' && index.has(op.parentId) && Array.isArray(op.order)) {
      const parent = index.get(op.parentId).node;
      const slot = op.slot || 'children';
      if (Array.isArray(parent[slot])) {
        const byId = new Map(parent[slot].map((c) => [c.id, c]));
        const reordered = op.order.map((id) => byId.get(id)).filter(Boolean);
        for (const c of parent[slot]) if (!reordered.includes(c)) reordered.push(c);
        parent[slot] = reordered;
        structuralOpsApplied++;
      }
    } else if (op.op === 'move' && index.has(op.id) && index.has(op.toParentId)) {
      const entry = index.get(op.id);
      const target = index.get(op.toParentId).node;
      const targetSlot = op.slot || 'children';
      if (entry.parent && Array.isArray(entry.parent[entry.slot])) {
        entry.parent[entry.slot] = entry.parent[entry.slot].filter((c) => c.id !== op.id);
        if (!Array.isArray(target[targetSlot])) target[targetSlot] = [];
        const idx = Number.isInteger(op.index)
          ? Math.max(0, Math.min(target[targetSlot].length, op.index))
          : target[targetSlot].length;
        target[targetSlot].splice(idx, 0, entry.node);
        reindex();
        structuralOpsApplied++;
      }
    } else if (op.op === 'insert' && index.has(op.parentId) && op.node?.id) {
      const target = index.get(op.parentId).node;
      const slot = op.slot || 'children';
      if (!Array.isArray(target[slot])) target[slot] = [];
      target[slot] = target[slot].filter((c) => c?.id !== op.node.id);
      const idx = Number.isInteger(op.index)
        ? Math.max(0, Math.min(target[slot].length, op.index))
        : target[slot].length;
      target[slot].splice(idx, 0, structuredClone(op.node));
      reindex();
      structuralOpsApplied++;
    } else if (op.op === 'remove' && index.has(op.id)) {
      const entry = index.get(op.id);
      if (entry.parent && Array.isArray(entry.parent[entry.slot])) {
        entry.parent[entry.slot] = entry.parent[entry.slot].filter((c) => c.id !== op.id);
        reindex();
        structuralOpsApplied++;
      }
    }
  }

  let overrideCount = 0;
  for (const raw of patch?.styleOverrides || []) {
    if (!raw || typeof raw.target !== 'string' || !raw.target.trim() || !raw.style || typeof raw.style !== 'object') continue;
    const target = raw.target.trim();
    const existingIdx = next.overrides.findIndex((item) => item.target === target);
    const entry = {
      id: existingIdx >= 0 ? next.overrides[existingIdx].id : `ovr_${target.replace(/[^a-zA-Z0-9_-]/gu, '_')}`,
      target,
      targetLabel: raw.targetLabel || selectedTarget?.label || target,
      ...(raw.semanticAnchor || selectedTarget?.semanticAnchor
        ? { semanticAnchor: raw.semanticAnchor || selectedTarget?.semanticAnchor }
        : {}),
      ...(userPrompt ? { userPrompt } : {}),
      style: existingIdx >= 0 ? { ...next.overrides[existingIdx].style, ...raw.style } : { ...raw.style },
    };
    if (existingIdx >= 0) next.overrides[existingIdx] = entry;
    else next.overrides.unshift(entry);
    overrideCount++;
  }

  return {
    presentation: next,
    applied: structuralOpsApplied + overrideCount,
    structuralOpsApplied,
    overrideCount,
  };
}

function displayLabel(labels, group, id, fallback = id) {
  const fromGroup = labels?.[group]?.[id];
  if (typeof fromGroup === 'string' && fromGroup.trim()) return fromGroup.trim();
  if (fromGroup && typeof fromGroup === 'object') {
    const pick = fromGroup.zh || fromGroup.en || fromGroup.label;
    if (typeof pick === 'string' && pick.trim()) return pick.trim();
  }
  return fallback;
}

function widgetForField(field) {
  if (field.type === 'integer') return 'number';
  if (field.type === 'boolean') return 'checkbox';
  if (field.type === 'enum') return 'select';
  if (field.type === 'time') return 'datetime-local';
  if (field.type === 'text' && (!field.maxLength || field.maxLength > 120)) return 'textarea';
  return 'text';
}

const ENUM_TONE_CYCLE = ['info', 'warning', 'success', 'danger', 'neutral'];

function toneMapForEnum(values = []) {
  const map = {};
  values.forEach((val, idx) => {
    map[val] = ENUM_TONE_CYCLE[idx % ENUM_TONE_CYCLE.length];
  });
  return map;
}

const FK_TIER_META = [
  { id: 'sub_tier_0', title: '基础资料' },
  { id: 'sub_tier_1', title: '核心单据' },
  { id: 'sub_tier_2', title: '关联流转' },
];
const REF_TYPE_RE = /^ref\(([^)]+)\)$/u;

/**
 * Pure, deterministic foreign-key topological tier partition for multi-entity contracts.
 * Tier 0: entities with no outgoing FK refs; Tier 1: direct refs to Tier 0; Tier 2: depth >= 2.
 * Returns undefined when fewer than 2 non-empty tiers exist. Zero domain vocabulary.
 */
export function deriveDeterministicFkSubsystems(contract) {
  const entities = Array.isArray(contract?.entities) ? contract.entities.filter((e) => e && typeof e.id === 'string' && e.id.trim()) : [];
  if (entities.length < 2) return undefined;
  const entityIds = new Set(entities.map((e) => e.id));
  const deps = new Map();
  for (const entity of entities) {
    const refs = new Set();
    for (const field of entity.fields || []) {
      const m = typeof field?.type === 'string' ? REF_TYPE_RE.exec(field.type.trim()) : null;
      if (m && m[1] !== entity.id && entityIds.has(m[1])) refs.add(m[1]);
    }
    deps.set(entity.id, [...refs]);
  }
  // Synchronous fixed-point relaxation capped at tier 2 (order-independent & cycle-safe).
  let depth = new Map(entities.map((e) => [e.id, 0]));
  for (let iter = 0; iter < entities.length; iter++) {
    const next = new Map();
    let changed = false;
    for (const entity of entities) {
      const refs = deps.get(entity.id) || [];
      let d = 0;
      for (const target of refs) {
        const candidate = Math.min(2, (depth.get(target) ?? 0) + 1);
        if (candidate > d) d = candidate;
      }
      next.set(entity.id, d);
      if (d !== depth.get(entity.id)) changed = true;
    }
    depth = next;
    if (!changed) break;
  }
  const buckets = [[], [], []];
  for (const entity of entities) {
    buckets[Math.min(2, depth.get(entity.id) ?? 0)].push(entity.id);
  }
  const tiers = FK_TIER_META
    .map((meta, idx) => (buckets[idx].length ? { id: meta.id, title: meta.title, entities: buckets[idx] } : null))
    .filter(Boolean);
  return tiers.length >= 2 ? tiers : undefined;
}

/**
 * Deterministically derives a clean, fully-valid Composable Native Presentation (P)
 * from any rdl-k/1 contract (+ optional labels & design metadata).
 * Serves both as zero-LLM fallback and as the clean upgrade path for legacy projects.
 */
export function deriveFallbackPresentation(contract, labels = {}, design = {}, uiHints = null) {
  const entities = contract?.entities || [];
  const queries = contract?.queries || [];
  const commands = contract?.commands || [];
  const roles = contract?.roles || [];
  const hints = uiHints && typeof uiHints === 'object' ? uiHints : null;
  const policy = hints?.subsystemPolicy;
  const rawSubsystems = policy === 'flat'
    ? []
    : policy === 'fk-tier'
      ? (deriveDeterministicFkSubsystems(contract) ?? [])
      : (Array.isArray(design?.subsystems) ? design.subsystems : []);
  const validSubsystems = rawSubsystems.length >= 2
    ? rawSubsystems.filter((s) => s && typeof s.id === 'string' && s.id.trim())
    : [];
  const entityToGroup = new Map();
  for (const s of validSubsystems) {
    for (const eid of Array.isArray(s.entities) ? s.entities : []) entityToGroup.set(eid, s.id.trim());
  }

  const views = [];
  const isInlineConsole = hints?.createPlacement === 'inline-console' && entities.length === 1;
  const hasNoExtraRequiredInputs = (cmd) => {
    const targetBy = cmd?.target?.by;
    return (cmd?.input || []).every((inp) => {
      if (!inp || typeof inp !== 'object') return true;
      if (targetBy && inp.id === targetBy) return true;
      return !inp.required || inp.default !== undefined;
    });
  };

  for (const entity of entities) {
    const entityTitle = displayLabel(labels, 'entities', entity.id, entity.id);
    const entityQueries = queries.filter((q) => q.entity === entity.id);
    const primaryQuery = entityQueries.find((q) => !q.input?.length) || entityQueries[0] || null;
    const createCmds = commands.filter((c) => !c.target && c.effects?.some((e) => e.op === 'insert' && e.entity === entity.id));
    const rowCmds = commands.filter((c) => c.target?.entity === entity.id);
    const enumField = (entity.fields || []).find((f) => f.type === 'enum' && Array.isArray(f.values) && f.values.length >= 2);
    const viewRoles = [...new Set([
      ...entityQueries.flatMap((q) => q.roles || []),
      ...createCmds.flatMap((c) => c.roles || []),
      ...rowCmds.flatMap((c) => c.roles || []),
    ])];

    const rootChildren = [];

    if (isInlineConsole) {
      const entityCmds = commands.filter(
        (c) => c.target?.entity === entity.id || c.effects?.some((e) => e.entity === entity.id),
      );
      const directCmds = entityCmds.filter(hasNoExtraRequiredInputs);
      const directCmdIds = new Set(directCmds.map((c) => c.id));
      const modalCreateCmds = createCmds.filter((c) => !directCmdIds.has(c.id));
      const headerActions = modalCreateCmds.map((cmd) => {
        const cmdLabel = displayLabel(labels, 'commands', cmd.id, cmd.id);
        return {
          id: `modal_${cmd.id}`,
          type: 'modal',
          title: cmdLabel,
          triggerLabel: cmdLabel,
          triggerVariant: 'primary',
          visibleTo: cmd.roles,
          content: {
            id: `form_${cmd.id}`,
            type: 'form',
            command: cmd.id,
            submitLabel: cmdLabel,
            layout: (cmd.input || []).length <= 2 ? 'inline' : 'vertical',
            fields: (cmd.input || []).map((inp) => ({
              name: inp.id,
              label: displayLabel(labels, 'fields', `${cmd.id}.${inp.id}`, displayLabel(labels, 'fields', `${entity.id}.${inp.id}`, inp.id)),
              widget: widgetForField(inp),
              ...(inp.required ? { required: true } : {}),
              ...(Array.isArray(inp.values) ? { options: inp.values.map((v) => ({ value: v, label: displayLabel(labels, 'values', v, v) })) } : {}),
            })),
          },
        };
      });

      const projectedFields = new Set(primaryQuery?.fields || []);
      const intFields = primaryQuery
        ? (entity.fields || []).filter((f) => f.type === 'integer' && projectedFields.has(f.id))
        : [];
      const heroChildren = [];

      if (enumField && primaryQuery && projectedFields.has(enumField.id)) {
        const tones = toneMapForEnum(enumField.values);
        heroChildren.push({
          id: `console_status_${entity.id}`,
          type: 'stack',
          dir: 'h',
          gap: 'sm',
          align: 'center',
          children: [
            {
              id: `badge_${entity.id}_${enumField.id}`.replace(/[^a-zA-Z0-9_-]/gu, '_'),
              type: 'badge',
              query: primaryQuery.id,
              field: enumField.id,
              toneMap: tones,
            },
          ],
        });
      }

      if (primaryQuery && intFields.length > 0) {
        const displayFields = intFields.slice(0, 2);
        if (displayFields.length >= 2) {
          heroChildren.push({
            id: `console_display_${entity.id}`,
            type: 'grid',
            cols: displayFields.length,
            gap: 'md',
            children: displayFields.map((f) => {
              const fLabel = displayLabel(labels, 'fields', `${entity.id}.${f.id}`, f.id);
              const safeId = `${entity.id}_${f.id}`.replace(/[^a-zA-Z0-9_-]/gu, '_');
              return {
                id: `console_slot_${safeId}`,
                type: 'stack',
                dir: 'v',
                gap: 'sm',
                align: 'center',
                children: [
                  {
                    id: `lbl_${safeId}`,
                    type: 'text',
                    text: fLabel,
                    role: 'muted',
                    align: 'center',
                  },
                  {
                    id: `disp_${safeId}`,
                    type: 'text',
                    query: primaryQuery.id,
                    field: f.id,
                    role: 'display',
                    emptyValue: '0',
                    mono: true,
                    align: 'center',
                  },
                ],
              };
            }),
          });
        } else {
          const primaryInt = displayFields[0];
          const safeId = `${entity.id}_${primaryInt.id}`.replace(/[^a-zA-Z0-9_-]/gu, '_');
          heroChildren.push({
            id: `disp_${safeId}`,
            type: 'text',
            query: primaryQuery.id,
            field: primaryInt.id,
            role: 'display',
            emptyValue: '0',
            mono: true,
            align: 'center',
          });
        }

        const metricNodes = intFields.slice(0, 4).map((f, idx) => ({
          id: `m_${entity.id}_${f.id}`.replace(/[^a-zA-Z0-9_-]/gu, '_'),
          type: 'metric',
          label: displayLabel(labels, 'fields', `${entity.id}.${f.id}`, f.id),
          query: primaryQuery.id,
          aggregate: 'last',
          field: f.id,
          emptyValue: 0,
          tone: idx === 0 ? 'info' : idx === 1 ? 'success' : 'neutral',
        }));
        heroChildren.push({
          id: `metrics_${entity.id}`,
          type: 'grid',
          cols: Math.min(4, metricNodes.length),
          gap: 'sm',
          children: metricNodes,
        });
      } else if (primaryQuery) {
        heroChildren.push({
          id: `metrics_${entity.id}`,
          type: 'grid',
          cols: 1,
          gap: 'sm',
          children: [
            {
              id: `m_${entity.id}_total`,
              type: 'metric',
              label: entityTitle,
              query: primaryQuery.id,
              aggregate: 'count',
              tone: 'neutral',
            },
          ],
        });
      }

      if (enumField && primaryQuery && projectedFields.has(enumField.id)) {
        const tones = toneMapForEnum(enumField.values);
        heroChildren.push({
          id: `wf_${entity.id}_${enumField.id}`,
          type: 'workflow',
          label: displayLabel(labels, 'fields', `${entity.id}.${enumField.id}`, enumField.id),
          entity: entity.id,
          query: primaryQuery.id,
          field: enumField.id,
          states: enumField.values.map((val) => ({
            id: val,
            label: displayLabel(labels, 'values', `${entity.id}.${enumField.id}.${val}`, displayLabel(labels, 'values', val, val)),
            tone: tones[val] || 'neutral',
          })),
        });
      }

      if (heroChildren.length > 0 || headerActions.length > 0) {
        rootChildren.push({
          id: `card_console_hero_${entity.id}`,
          type: 'card',
          title: entityTitle,
          surface: 'elevated',
          ...(headerActions.length ? { headerActions } : {}),
          children: heroChildren,
        });
      }

      if (directCmds.length > 0) {
        let primaryAssigned = 0;
        const directButtons = directCmds.map((cmd) => {
          const isDelete = Boolean(cmd.effects?.some((e) => e.op === 'delete'));
          let variant = 'secondary';
          if (isDelete) variant = 'danger';
          else if (primaryAssigned < 2) {
            variant = 'primary';
            primaryAssigned += 1;
          }
          return {
            id: `btn_console_${cmd.id}`.replace(/[^a-zA-Z0-9_-]/gu, '_'),
            type: 'button',
            label: displayLabel(labels, 'commands', cmd.id, cmd.id),
            command: cmd.id,
            variant,
            size: 'lg',
            visibleTo: cmd.roles,
          };
        });
        rootChildren.push({
          id: `card_console_actions_${entity.id}`,
          type: 'card',
          surface: 'subtle',
          children: [
            {
              id: `console_actions_${entity.id}`,
              type: 'stack',
              dir: 'h',
              gap: 'md',
              align: 'center',
              children: directButtons,
            },
          ],
        });
      }

      for (const q of entityQueries) {
        const qTitle = displayLabel(labels, 'queries', q.id, entityTitle);
        const visibleFields = (q.fields || []).filter((f) => f !== '_rev');
        const columns = visibleFields.map((fieldName) => {
          const spec = (entity.fields || []).find((f) => f.id === fieldName);
          const col = {
            field: fieldName,
            label: displayLabel(labels, 'fields', `${entity.id}.${fieldName}`, fieldName === '_id' ? '#' : fieldName === '_createdBy' ? '创建人' : fieldName === '_createdAt' ? '时间' : fieldName),
            kind: spec?.type === 'enum' ? 'badge' : spec?.type === 'integer' ? 'number' : 'text',
          };
          if (spec?.type === 'enum' && Array.isArray(spec.values)) {
            col.toneMap = toneMapForEnum(spec.values);
          }
          return col;
        });
        const isPrimary = primaryQuery && q.id === primaryQuery.id;
        const remainingRowCmds = rowCmds.filter((cmd) => !directCmdIds.has(cmd.id));
        const rowActions = (isPrimary && q.fields.includes('_id'))
          ? remainingRowCmds.map((cmd, idx) => ({
              id: `btn_${q.id}_${cmd.id}`,
              type: 'button',
              label: displayLabel(labels, 'commands', cmd.id, cmd.id),
              command: cmd.id,
              targetIdField: '_id',
              variant: cmd.effects?.some((e) => e.op === 'delete') ? 'danger' : idx === 0 ? 'primary' : 'secondary',
            }))
          : [];

        rootChildren.push({
          id: `card_${q.id}`,
          type: 'card',
          title: qTitle,
          surface: 'plain',
          visibleTo: q.roles,
          children: [
            {
              id: `tbl_${q.id}`,
              type: 'table',
              query: q.id,
              columns,
              ...(rowActions.length ? { rowActions } : {}),
            },
          ],
        });
      }

      views.push({
        id: `view_${entity.id}`,
        title: entityTitle,
        roles: viewRoles.length ? viewRoles : [...roles],
        root: {
          id: `root_${entity.id}`,
          type: 'stack',
          dir: 'v',
          gap: 'md',
          children: rootChildren,
        },
      });
      continue;
    }

    // 1. Metric strip for primary query + enum state counts (when available)
    if (primaryQuery) {
      const metricNodes = [
        {
          id: `m_${entity.id}_total`,
          type: 'metric',
          label: entityTitle,
          query: primaryQuery.id,
          aggregate: 'count',
          tone: 'neutral',
        },
      ];
      if (enumField && primaryQuery.fields.includes(enumField.id)) {
        const tones = toneMapForEnum(enumField.values);
        for (const val of enumField.values.slice(0, 3)) {
          metricNodes.push({
            id: `m_${entity.id}_${enumField.id}_${val}`.replace(/[^a-zA-Z0-9_-]/gu, '_'),
            type: 'metric',
            label: displayLabel(labels, 'values', `${entity.id}.${enumField.id}.${val}`, displayLabel(labels, 'values', val, val)),
            query: primaryQuery.id,
            aggregate: 'count',
            filter: { field: enumField.id, op: 'eq', value: val },
            tone: tones[val] || 'info',
          });
        }
      }
      rootChildren.push({
        id: `metrics_${entity.id}`,
        type: 'grid',
        cols: Math.min(4, metricNodes.length),
        gap: 'sm',
        children: metricNodes,
      });
    }

    // 2. Workflow strip when entity has a status-like enum field
    if (enumField && primaryQuery && primaryQuery.fields.includes(enumField.id)) {
      const tones = toneMapForEnum(enumField.values);
      rootChildren.push({
        id: `wf_${entity.id}_${enumField.id}`,
        type: 'workflow',
        label: displayLabel(labels, 'fields', `${entity.id}.${enumField.id}`, enumField.id),
        entity: entity.id,
        query: primaryQuery.id,
        field: enumField.id,
        states: enumField.values.map((val) => ({
          id: val,
          label: displayLabel(labels, 'values', `${entity.id}.${enumField.id}.${val}`, displayLabel(labels, 'values', val, val)),
          tone: tones[val] || 'neutral',
        })),
      });
    }

    // 3. Creation forms (first creation command inline card, additional ones as header drawers)
    const headerActions = [];
    createCmds.forEach((cmd, idx) => {
      const cmdLabel = displayLabel(labels, 'commands', cmd.id, cmd.id);
      const formNode = {
        id: `form_${cmd.id}`,
        type: 'form',
        command: cmd.id,
        submitLabel: cmdLabel,
        layout: (cmd.input || []).length <= 2 ? 'inline' : 'vertical',
        fields: (cmd.input || []).map((inp) => ({
          name: inp.id,
          label: displayLabel(labels, 'fields', `${cmd.id}.${inp.id}`, displayLabel(labels, 'fields', `${entity.id}.${inp.id}`, inp.id)),
          widget: widgetForField(inp),
          ...(inp.required ? { required: true } : {}),
          ...(Array.isArray(inp.values) ? { options: inp.values.map((v) => ({ value: v, label: displayLabel(labels, 'values', v, v) })) } : {}),
        })),
      };
      if (idx === 0 && entities.length === 1 && hints?.createPlacement !== 'modal') {
        rootChildren.push({
          id: `card_form_${cmd.id}`,
          type: 'card',
          title: cmdLabel,
          surface: 'subtle',
          visibleTo: cmd.roles,
          children: [formNode],
        });
      } else {
        headerActions.push({
          id: `modal_${cmd.id}`,
          type: 'modal',
          title: cmdLabel,
          triggerLabel: cmdLabel,
          triggerVariant: 'primary',
          visibleTo: cmd.roles,
          content: formNode,
        });
      }
    });

    // 4. Primary data table with row actions bound strictly to cmd.ids
    for (const q of entityQueries) {
      const qTitle = displayLabel(labels, 'queries', q.id, entityTitle);
      const visibleFields = (q.fields || []).filter((f) => f !== '_rev');
      const columns = visibleFields.map((fieldName) => {
        const spec = (entity.fields || []).find((f) => f.id === fieldName);
        const col = {
          field: fieldName,
          label: displayLabel(labels, 'fields', `${entity.id}.${fieldName}`, fieldName === '_id' ? '#' : fieldName === '_createdBy' ? '创建人' : fieldName === '_createdAt' ? '时间' : fieldName),
          kind: spec?.type === 'enum' ? 'badge' : spec?.type === 'integer' ? 'number' : 'text',
        };
        if (spec?.type === 'enum' && Array.isArray(spec.values)) {
          col.toneMap = toneMapForEnum(spec.values);
        }
        return col;
      });

      const isPrimary = primaryQuery && q.id === primaryQuery.id;
      const rowActions = (isPrimary && q.fields.includes('_id'))
        ? rowCmds.map((cmd, idx) => ({
            id: `btn_${q.id}_${cmd.id}`,
            type: 'button',
            label: displayLabel(labels, 'commands', cmd.id, cmd.id),
            command: cmd.id,
            targetIdField: '_id',
            variant: cmd.effects?.some((e) => e.op === 'delete') ? 'danger' : idx === 0 ? 'primary' : 'secondary',
          }))
        : [];

      rootChildren.push({
        id: `card_${q.id}`,
        type: 'card',
        title: qTitle,
        surface: 'plain',
        visibleTo: q.roles,
        ...(isPrimary && headerActions.length ? { headerActions } : {}),
        children: [
          {
            id: `tbl_${q.id}`,
            type: 'table',
            query: q.id,
            columns,
            ...(rowActions.length ? { rowActions } : {}),
          },
        ],
      });
    }

    const groupId = validSubsystems.length >= 2 ? (entityToGroup.get(entity.id) || validSubsystems[0].id.trim()) : undefined;
    views.push({
      id: `view_${entity.id}`,
      title: entityTitle,
      ...(groupId && { group: groupId }),
      roles: viewRoles.length ? viewRoles : [...roles],
      root: {
        id: `root_${entity.id}`,
        type: 'stack',
        dir: 'v',
        gap: 'md',
        children: rootChildren,
      },
    });
  }

  const hintedNav = typeof hints?.navigationHint === 'string' && ALLOWED_NAVIGATION.has(hints.navigationHint)
    ? hints.navigationHint
    : null;
  const navigation = views.length > 1 ? (hintedNav || 'sidebar') : 'single';
  const preset = typeof hints?.themePreset === 'string' && ALLOWED_PRESETS.has(hints.themePreset)
    ? hints.themePreset
    : (views.length > 1 ? 'compact-erp' : 'clean-saas');
  const accent = typeof hints?.accent === 'string' && ALLOWED_ACCENTS.has(hints.accent)
    ? hints.accent
    : 'indigo';
  const density = typeof hints?.density === 'string' && ALLOWED_DENSITIES.has(hints.density)
    ? hints.density
    : (views.length > 1 ? 'compact' : 'comfortable');
  const radius = typeof hints?.radius === 'string' && ALLOWED_RADII.has(hints.radius)
    ? hints.radius
    : 'medium';
  const homeByRole = {};
  for (const r of roles) {
    const firstForRole = views.find((v) => !v.roles?.length || v.roles.includes(r)) || views[0];
    if (firstForRole) homeByRole[r] = firstForRole.id;
  }

  return {
    version: PRESENTATION_VERSION,
    brandTitle: typeof design?.title === 'string' && design.title.trim() ? design.title.trim() : (views[0]?.title || 'Workspace'),
    navigation,
    ...(validSubsystems.length >= 2 && {
      subsystems: validSubsystems.map((s) => ({ id: s.id.trim(), title: (s.title || s.label || s.id).trim() })),
    }),
    theme: {
      preset,
      accent,
      density,
      radius,
    },
    homeByRole,
    views,
    overrides: [],
  };
}
