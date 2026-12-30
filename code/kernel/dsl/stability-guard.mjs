// Deterministic 8-Tuple Change Stability & Requirement Decoupling Gate
// Computes Static Impact Graph (In-Scope vs Frozen), SHA-256 Frozen-Scope Locks,
// beta_P static soundness, Style-Memory (overrides[]) survival audit,
// and optional Control-Scenario non-regression replay via openKernel.

import { createHash } from 'node:crypto';
import { openKernel } from '../runtime/runtime.mjs';
import { collectPresentationNodeIds, validatePresentation, walkPresentationNode } from './presentation.mjs';

export function canonicalJson(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export function shortHash(value) {
  return createHash('sha256').update(canonicalJson(value)).digest('hex').slice(0, 10);
}

function stripSources(rule) {
  if (!rule || typeof rule !== 'object') return rule;
  const { sources, ...rest } = rule;
  return rest;
}

export function extractViewDependencies(view, contract) {
  const queries = new Set();
  const commands = new Set();
  const entities = new Set();
  const nodeIds = new Set();

  if (view?.id) nodeIds.add(`view.${view.id}`);
  walkPresentationNode(view?.root, (node) => {
    if (node.id) nodeIds.add(node.id);
    if (node.query) queries.add(node.query);
    if (node.command) commands.add(node.command);
    if (node.entity) entities.add(node.entity);
  });

  for (const qId of queries) {
    const q = (contract?.queries || []).find((x) => x.id === qId);
    if (q?.entity) entities.add(q.entity);
  }
  for (const cId of commands) {
    const c = (contract?.commands || []).find((x) => x.id === cId);
    if (c?.target?.entity) entities.add(c.target.entity);
    for (const eff of c?.effects || []) {
      if (eff?.entity) entities.add(eff.entity);
    }
    for (const mod of c?.modifies || []) {
      const [ent] = String(mod).split('.');
      if (ent) entities.add(ent);
    }
  }

  return {
    viewId: view.id,
    title: view.title || view.id,
    queries: [...queries],
    commands: [...commands],
    entities: [...entities],
    nodeIds: [...nodeIds],
  };
}

function nodeSnapshot(node, parent, slot) {
  const { children, headerActions, rowActions, content, item, items, steps, ...properties } = node;
  return { properties, parent: parent?.id || null, slot: slot || null,
    ...(Array.isArray(items) && { items: items.map(({ content: _content, ...rest }) => rest) }),
    ...(Array.isArray(steps) && { steps: steps.map(({ content: _content, ...rest }) => rest) }) };
}

function viewMetadata(view) {
  const { root, ...metadata } = view;
  return metadata;
}

function overrideSnapshot(override) {
  return { target: override.target, style: override.style, semanticAnchor: override.semanticAnchor ?? null };
}

function entitiesTouchedByExpr(expr, out = new Set()) {
  if (expr && typeof expr === 'object' && !Array.isArray(expr)) {
    for (const value of Object.values(expr)) entitiesTouchedByExpr(value, out);
    return out;
  }
  if (!Array.isArray(expr)) return out;
  const [op, ...args] = expr;
  if ((op === 'count' || op === 'sum' || op === 'exists') && typeof args[0] === 'string') {
    out.add(args[0]);
  }
  for (const a of typeof op === 'string' ? args : expr) entitiesTouchedByExpr(a, out);
  return out;
}

/**
 * Builds the 8-tuple Static Impact Graph partitioning every artifact into
 * `inScope` (unlocked for this change) vs `frozen` (SHA-256 hash-locked).
 */
export function buildImpactGraph(contract, presentation, scopeConfig = {}) {
  const views = presentation?.views || [];
  const overrides = Array.isArray(presentation?.overrides) ? presentation.overrides : [];
  const viewDepsList = views.map((v) => extractViewDependencies(v, contract));
  const viewDepMap = new Map(viewDepsList.map((vd) => [vd.viewId, vd]));

  const unlockedEntities = new Set(scopeConfig.entities || []);
  const unlockedViews = new Set(
    Array.isArray(scopeConfig.views) && scopeConfig.views.length
      ? scopeConfig.views.filter((id) => viewDepMap.has(id))
      : [],
  );

  const unlockedQueries = new Set(scopeConfig.queries || []);
  const unlockedCommands = new Set(scopeConfig.commands || []);
  const unlockedInvariants = new Set(scopeConfig.invariants || []);

  const artifacts = [];

  for (const role of contract?.roles || []) {
    artifacts.push({ key: `role:${role}`, kind: 'role', id: role, label: `Role ${role}`,
      status: (scopeConfig.roles || []).includes(role) ? 'in-scope' : 'frozen', hash: shortHash(role), deps: [] });
  }

  for (const e of contract?.entities || []) {
    artifacts.push({
      key: `entity:${e.id}`,
      kind: 'entity',
      id: e.id,
      label: `Entity ${e.id}`,
      status: unlockedEntities.has(e.id) ? 'in-scope' : 'frozen',
      hash: shortHash(e),
      deps: [],
    });
  }

  for (const q of contract?.queries || []) {
    const isUnlocked = unlockedQueries.has(q.id);
    artifacts.push({
      key: `query:${q.id}`,
      kind: 'query',
      id: q.id,
      label: `Query ${q.id}`,
      status: isUnlocked ? 'in-scope' : 'frozen',
      hash: shortHash(stripSources(q)),
      deps: [...new Set([`entity:${q.entity}`, ...[...entitiesTouchedByExpr(q.where)].map(id => `entity:${id}`),
        ...(q.roles || []).map(id => `role:${id}`)])],
    });
  }

  for (const c of contract?.commands || []) {
    const touched = new Set();
    if (c.target?.entity) touched.add(c.target.entity);
    for (const eff of c.effects || []) if (eff?.entity) touched.add(eff.entity);
    for (const mod of c.modifies || []) {
      const [ent] = String(mod).split('.');
      if (ent) touched.add(ent);
    }
    entitiesTouchedByExpr(c, touched);
    const isUnlocked = unlockedCommands.has(c.id);
    artifacts.push({
      key: `command:${c.id}`,
      kind: 'command',
      id: c.id,
      label: `Command ${c.id}`,
      status: isUnlocked ? 'in-scope' : 'frozen',
      hash: shortHash(stripSources(c)),
      deps: [...[...touched].map((e) => `entity:${e}`), ...(c.roles || []).map(id => `role:${id}`)],
    });
  }

  for (const quality of contract?.qualityContracts || []) {
    artifacts.push({ key: `quality:${quality.id}`, kind: 'quality', id: quality.id, label: `Quality ${quality.id}`,
      status: (scopeConfig.qualityContracts || []).includes(quality.id) ? 'in-scope' : 'frozen',
      hash: shortHash(stripSources(quality)), deps: (quality.roles || []).map(id => `role:${id}`) });
  }

  for (const inv of contract?.invariants || []) {
    const touched = entitiesTouchedByExpr(inv.check);
    const isUnlocked = unlockedInvariants.has(inv.id);
    artifacts.push({
      key: `invariant:${inv.id}`,
      kind: 'invariant',
      id: inv.id,
      label: `Invariant ${inv.id}`,
      status: isUnlocked ? 'in-scope' : 'frozen',
      hash: shortHash(stripSources(inv)),
      deps: [...touched].map((e) => `entity:${e}`),
    });
  }

  for (const v of views) {
    const vd = viewDepMap.get(v.id);
    artifacts.push({
      key: `view:${v.id}`,
      kind: 'view',
      id: v.id,
      label: `View ${v.title || v.id}`,
      status: unlockedViews.has(v.id) ? 'in-scope' : 'frozen',
      hash: shortHash(v),
      deps: [`view-meta:${v.id}`, ...vd.queries.map((q) => `query:${q}`), ...vd.commands.map((c) => `command:${c}`)],
      nodeCount: vd.nodeIds.length,
    });
    artifacts.push({ key: `view-meta:${v.id}`, kind: 'view-meta', id: v.id, label: `View properties ${v.id}`,
      status: (scopeConfig.viewProperties || []).includes(v.id) ? 'in-scope' : 'frozen',
      hash: shortHash(viewMetadata(v)), deps: [] });
    walkPresentationNode(v.root, (node, parent, slot) => {
      if (!node.id) return;
      const editable = unlockedViews.has(v.id) && ((scopeConfig.nodes || []).includes(node.id)
        || unlockedCommands.has(node.command) || unlockedQueries.has(node.query)
        || (node.entity && unlockedEntities.has(node.entity)));
      artifacts.push({ key: `node:${node.id}`, kind: 'node', id: node.id, label: `Node ${node.id}`,
        parent: parent?.id || null, slot: slot || null,
        status: editable ? 'in-scope' : 'frozen', hash: shortHash(nodeSnapshot(node, parent, slot)),
        deps: [
          ...(node.query ? [`query:${node.query}`] : []), ...(node.command ? [`command:${node.command}`] : []),
          ...(node.entity ? [`entity:${node.entity}`] : []),
        ] });
    });
  }

  if (presentation) {
    const shellSnapshot = {
      navigation: presentation.navigation || 'single',
      brandTitle: presentation.brandTitle || null,
      theme: presentation.theme || {},
      homeByRole: presentation.homeByRole || {},
      subsystems: presentation.subsystems || [],
    };
    artifacts.push({
      key: 'app:shell-theme',
      kind: 'shell',
      id: 'app:shell-theme',
      label: 'Shell & Theme',
      status: scopeConfig.allowShellChange ? 'in-scope' : 'frozen',
      hash: shortHash(shellSnapshot),
      deps: [],
    });
  }

  for (const ovr of overrides) {
    const baseNode = String(ovr.target || '').split('::')[0];
    const ownerView = viewDepsList.find((vd) => vd.nodeIds.includes(baseNode))?.viewId || (baseNode === 'app' ? 'app-shell' : 'unknown');
    artifacts.push({
      key: `override:${ovr.target}`,
      kind: 'override',
      id: ovr.target,
      label: `Override ${ovr.target}`,
      status: scopeConfig.allowOverrideDeletion || (scopeConfig.styleTargets || []).includes(ovr.target) ? 'in-scope' : 'frozen',
      hash: shortHash(overrideSnapshot(ovr)),
      ownerView,
      deps: [ownerView === 'app-shell' ? 'app:shell-theme' : `view:${ownerView}`],
    });
  }

  for (const scenario of contract?.scenarios || []) {
    artifacts.push({ key: `scenario:${scenario.id}`, kind: 'scenario', id: scenario.id,
      label: `Scenario ${scenario.id}`, status: (scopeConfig.scenarios || []).includes(scenario.id) ? 'in-scope' : 'frozen',
      hash: shortHash(scenario), deps: (scenario.steps || []).flatMap(step => [
        ...(step.command ? [`command:${step.command}`] : []), ...(step.query ? [`query:${step.query}`] : []),
      ]).concat(Object.keys(scenario.initial || {}).map(id => `entity:${id}`),
        (scenario.qualityRefs || []).map(id => `quality:${id}`)) });
  }

  return {
    unlockedViews: [...unlockedViews],
    frozenViews: views.map((v) => v.id).filter((id) => !unlockedViews.has(id)),
    unlockedEntities: [...unlockedEntities],
    artifacts,
    inScope: artifacts.filter((a) => a.status === 'in-scope'),
    frozen: artifacts.filter((a) => a.status === 'frozen'),
    viewDeps: viewDepsList,
  };
}

function runControlScenario(contract, scenario) {
  try {
    const overlay = { ...contract, scenarios: [structuredClone(scenario)] };
    const kernel = openKernel(overlay, { scenarioId: scenario.id });
    try {
      for (const [index, step] of scenario.steps.entries()) {
        const before = step.command && step.expect?.status !== 'ok' ? kernel.stateDigest() : null;
        const actual = step.command
          ? kernel.command(step.command, step.actor, step.input || {})
          : kernel.query(step.query, step.actor, step.input || {}, step.id !== undefined ? { id: step.id } : {});
        if (canonicalJson(actual) !== canonicalJson(step.expect) || (before !== null && before !== kernel.stateDigest())) {
          return { pass: false, failedStep: index + 1 };
        }
      }
      return { pass: true, failedStep: null };
    } finally {
      kernel.close();
    }
  } catch (error) {
    return { pass: false, error: error?.code || 'REPLAY_FAILED' };
  }
}

function replayControlScenarios(beforeContract, afterContract, frozenKeys) {
  const results = [];
  const scenarios = beforeContract?.scenarios || [];
  for (const scenario of scenarios) {
    // A scenario is an untouched control scenario if ALL of its steps reference frozen commands/queries
    const steps = scenario.steps || [];
    const allFrozen = steps.length > 0 && steps.every((s) =>
      (s.command && frozenKeys.has(`command:${s.command}`)) ||
      (s.query && frozenKeys.has(`query:${s.query}`)),
    );
    if (!allFrozen) continue;

    // Compare the same old scenario and initial state in two in-memory stores.
    // A broken baseline is incomplete evidence, not a candidate regression.
    const baseline = runControlScenario(beforeContract, scenario);
    const candidate = baseline.pass ? runControlScenario(afterContract, scenario) : null;
    results.push({ scenarioId: scenario.id, pass: baseline.pass && Boolean(candidate?.pass),
      baselinePass: baseline.pass, candidatePass: candidate?.pass ?? null,
      ...(baseline.pass ? candidate : { baselineError: baseline.error, failedStep: baseline.failedStep }) });
  }
  return results;
}

function commandWrites(command, entity) {
  return {
    effects: (command?.effects || []).filter(effect => effect?.entity === entity),
    modifies: (command?.modifies || []).filter(field => String(field).split('.')[0] === entity),
  };
}

function reorderedNodes(before, after, frozenOnly = false) {
  const old = before.artifacts.filter(item => item.kind === 'node' && item.parent && item.slot);
  const eligible = new Set(old.filter(item => !frozenOnly || item.status === 'frozen').map(item => item.key));
  const group = item => JSON.stringify([item.parent, item.slot]);
  const next = after.artifacts.filter(item => item.kind === 'node' && eligible.has(item.key));
  const nextByKey = new Map(next.map(item => [item.key, item]));
  const oldByKey = new Map(old.map(item => [item.key, item]));
  const groups = new Map();
  for (const item of old) {
    if (!eligible.has(item.key) || group(item) !== group(nextByKey.get(item.key) || {})) continue;
    const key = group(item);
    if (!groups.has(key)) groups.set(key, { before: [], after: [] });
    groups.get(key).before.push(item.key);
  }
  for (const item of next) {
    const key = group(item);
    if (groups.has(key) && group(oldByKey.get(item.key) || {}) === key) groups.get(key).after.push(item.key);
  }
  return [...groups.values()].flatMap(({ before: a, after: b }) =>
    a.length > 1 && a.length === b.length ? a.filter((key, index) => key !== b[index]) : []);
}

function changeInventory(before, after) {
  const old = new Map(before.artifacts.map(item => [item.key, item]));
  const next = new Map(after.artifacts.map(item => [item.key, item]));
  const changes = [...new Set([...old.keys(), ...next.keys()])].flatMap(key => {
    const a = old.get(key), b = next.get(key);
    if (a && b && a.hash === b.hash) return [];
    return [{ key, kind: (a || b).kind, id: (a || b).id,
      change: !a ? 'added' : !b ? 'removed' : 'modified' }];
  });
  for (const key of reorderedNodes(before, after)) {
    const existing = changes.find(item => item.key === key);
    if (existing) existing.detail = 'order';
    else changes.push({ key, kind: 'node', id: old.get(key).id, change: 'modified', detail: 'order' });
  }
  return changes;
}

function retestDependencies(before, after, changes) {
  const items = [...before.artifacts, ...after.artifacts];
  const pending = changes.map(change => change.key);
  for (const item of items) {
    if (item.kind === 'command' && pending.includes(item.key)) pending.push(...item.deps);
  }
  const affected = new Set(pending);
  while (pending.length) {
    const key = pending.shift();
    for (const item of items) {
      if (item.deps.includes(key) && !affected.has(item.key)) {
        affected.add(item.key);
        pending.push(item.key);
      }
    }
  }
  return [...affected];
}

/**
 * Runs the deterministic Change Stability & Decoupling Gate across
 * Frozen-Scope SHA-256 locks, beta_P static validation, overrides[] survival,
 * and untouched control-scenario replay.
 */
export function verifyChangeStability({
  beforeContract,
  afterContract,
  beforePresentation,
  afterPresentation,
  scopeConfig = {},
  replayControls = true,
}) {
  const graph = buildImpactGraph(beforeContract, beforePresentation, scopeConfig);
  const candidateGraph = buildImpactGraph(afterContract, afterPresentation, scopeConfig);
  const actualChanges = changeInventory(graph, candidateGraph);
  const beforeOverrides = Array.isArray(beforePresentation?.overrides) ? beforePresentation.overrides : [];
  const afterOverrides = Array.isArray(afterPresentation?.overrides) ? afterPresentation.overrides : [];
  const scopeKnown = scopeConfig.status !== 'unknown' && (scopeConfig.status === 'known'
    || ['entities', 'commands', 'queries', 'views', 'nodes', 'roles', 'invariants', 'qualityContracts', 'scenarios', 'styleTargets']
      .some(key => scopeConfig[key]?.length) || Boolean(scopeConfig.allowShellChange || scopeConfig.allowOverrideDeletion));

  const frozenReport = [];
  const violations = [];
  const unresolvedChanges = (scopeConfig.unverifiedViews || []).map(id => `view:${id}`);
  const allowedKeys = new Set(graph.inScope.map(item => item.key));

  for (const item of graph.frozen) {
    let afterObj = null;
    if (item.kind === 'role') {
      afterObj = (afterContract?.roles || []).includes(item.id) ? item.id : null;
    } else if (item.kind === 'entity') {
      afterObj = (afterContract?.entities || []).find((e) => e.id === item.id) || null;
    } else if (item.kind === 'query') {
      const found = (afterContract?.queries || []).find((q) => q.id === item.id);
      afterObj = found ? stripSources(found) : null;
    } else if (item.kind === 'command') {
      const found = (afterContract?.commands || []).find((c) => c.id === item.id);
      afterObj = found ? stripSources(found) : null;
    } else if (item.kind === 'invariant') {
      const found = (afterContract?.invariants || []).find((i) => i.id === item.id);
      afterObj = found ? stripSources(found) : null;
    } else if (item.kind === 'quality') {
      const found = (afterContract?.qualityContracts || []).find(rule => rule.id === item.id);
      afterObj = found ? stripSources(found) : null;
    } else if (item.kind === 'scenario') {
      afterObj = (afterContract?.scenarios || []).find(s => s.id === item.id) || null;
    } else if (item.kind === 'view') {
      afterObj = (afterPresentation?.views || []).find((v) => v.id === item.id) || null;
    } else if (item.kind === 'view-meta') {
      const view = (afterPresentation?.views || []).find((v) => v.id === item.id);
      afterObj = view ? viewMetadata(view) : null;
    } else if (item.kind === 'node') {
      for (const view of afterPresentation?.views || []) {
        walkPresentationNode(view.root, (node, parent, slot) => {
          if (node.id === item.id) afterObj = nodeSnapshot(node, parent, slot);
        });
      }
    } else if (item.kind === 'shell' && afterPresentation) {
      afterObj = {
        navigation: afterPresentation.navigation || 'single',
        brandTitle: afterPresentation.brandTitle || null,
        theme: afterPresentation.theme || {},
        homeByRole: afterPresentation.homeByRole || {},
        subsystems: afterPresentation.subsystems || [],
      };
    } else if (item.kind === 'override') {
      const found = afterOverrides.find((o) => o.target === item.id);
      afterObj = found ? overrideSnapshot(found) : null;
    }

    const afterHash = afterObj === null ? 'MISSING' : shortHash(afterObj);
    const intact = afterHash === item.hash;
    frozenReport.push({ ...item, beforeHash: item.hash, afterHash, intact });

    const dependentChange = (item.kind === 'view' && (scopeConfig.unverifiedViews || []).includes(item.id))
      || (item.kind === 'view-meta' && (scopeConfig.views || []).includes(item.id))
      || (['command', 'query', 'invariant', 'scenario', 'node'].includes(item.kind)
        && item.deps.some(key => allowedKeys.has(key)));
    if (!intact && (!scopeKnown || dependentChange)) {
      if (!unresolvedChanges.includes(item.key)) unresolvedChanges.push(item.key);
    } else if (!intact) {
      violations.push({
        code: 'SCOPE_VIOLATION',
        key: item.key,
        kind: item.kind,
        id: item.id,
        label: item.label,
        beforeHash: item.hash,
        afterHash,
        reason: afterObj === null
          ? `Frozen artifact "${item.label}" was removed outside declared scope.`
          : `Frozen artifact "${item.label}" drifted (${item.hash} -> ${afterHash}).`,
      });
    }
  }

  for (const key of reorderedNodes(graph, candidateGraph, true)) {
    if (!unresolvedChanges.includes(key)) unresolvedChanges.push(key);
  }

  // Permission to edit an artifact does not by itself authorize removing it.
  for (const change of actualChanges.filter(item => item.change === 'removed' && allowedKeys.has(item.key))) {
    const styleRemoval = change.kind === 'override'
      && (scopeConfig.allowOverrideDeletion || (scopeConfig.styleTargets || []).includes(change.id));
    if (!styleRemoval && !(scopeConfig.removals || []).includes(change.key) && !unresolvedChanges.includes(change.key)) {
      unresolvedChanges.push(change.key);
    }
  }

  for (const change of actualChanges.filter(item => item.kind === 'override' && item.change === 'modified')) {
    const old = beforeOverrides.find(item => item.target === change.id);
    const next = afterOverrides.find(item => item.target === change.id);
    if (canonicalJson(old?.semanticAnchor) !== canonicalJson(next?.semanticAnchor)) {
      (change.details ||= []).push({ path: 'semanticAnchor', change: 'modified', supported: false });
      if (!unresolvedChanges.includes(change.key)) unresolvedChanges.push(change.key);
    }
  }

  // An editable rule can still contain a separate access or interface change.
  // Do not certify those details from the artifact's name alone.
  const detailGroups = { entity: ['entities', 'fields'], query: ['queries', 'fields'], command: ['commands', 'input'], quality: ['qualityContracts', null] };
  for (const change of actualChanges.filter(item => item.change === 'modified' && allowedKeys.has(item.key) && detailGroups[item.kind])) {
    const [group, list] = detailGroups[change.kind];
    const old = (beforeContract?.[group] || []).find(item => item.id === change.id);
    const next = (afterContract?.[group] || []).find(item => item.id === change.id);
    const details = [];
    const oldRoles = new Set(old?.roles || []), nextRoles = new Set(next?.roles || []);
    for (const role of new Set([...oldRoles, ...nextRoles])) {
      if (oldRoles.has(role) === nextRoles.has(role)) continue;
      const roleChange = nextRoles.has(role) ? 'added' : 'removed';
      const supported = (scopeConfig.roleChanges || []).some(item => item.key === change.key && item.role === role && item.change === roleChange);
      details.push({ path: `roles.${role}`, change: roleChange, supported });
    }
    const identity = item => typeof item === 'string' ? item : item?.id || item?.name || canonicalJson(item);
    if (list) {
      const remaining = new Set((next?.[list] || []).map(identity));
      for (const item of old?.[list] || []) {
        const id = identity(item);
        if (!remaining.has(id)) details.push({ path: `${list}.${id}`, change: 'removed', supported: false });
      }
    }
    if (change.kind === 'query') {
      const inputs = new Map((next?.input || []).map(item => [identity(item), item]));
      for (const item of old?.input || []) {
        const id = identity(item), replacement = inputs.get(id);
        if (replacement === undefined) details.push({ path: `input.${id}`, change: 'removed', supported: false });
        else if (canonicalJson(item) !== canonicalJson(replacement)) {
          details.push({ path: `input.${id}`, change: 'modified', supported: false });
        }
      }
    }
    if (details.length) {
      change.details = details;
      if (details.some(detail => !detail.supported) && !unresolvedChanges.includes(change.key)) unresolvedChanges.push(change.key);
    }
  }

  // A selected command may change its own behavior. A new or modified write
  // to a second entity still needs independent authorization.
  for (const id of scopeConfig.commands || []) {
    const old = (beforeContract?.commands || []).find(c => c.id === id);
    const next = (afterContract?.commands || []).find(c => c.id === id);
    if (!next) continue;
    const primary = old?.target?.entity || old?.effects?.find(e => e?.entity)?.entity;
    const entities = new Set([...old?.effects || [], ...next.effects || []].map(e => e?.entity).filter(Boolean));
    for (const field of [...old?.modifies || [], ...next.modifies || []]) entities.add(String(field).split('.')[0]);
    const derived = scopeConfig.status === 'unknown' || Array.isArray(scopeConfig.basis);
    const allows = (entity, op) => scopeConfig.status !== 'unknown'
      && (scopeConfig.writeOperations || []).some(item => item.entity === entity && item.op === op);
    const noteWrite = (entity, supported) => {
      const change = actualChanges.find(item => item.key === `command:${id}`);
      if (change) (change.details ||= []).push({ path: `writes.${entity}`, change: 'modified', supported });
      if (!supported && !unresolvedChanges.includes(`command:${id}`)) unresolvedChanges.push(`command:${id}`);
    };
    if (derived && primary) {
      const oldOps = new Set(commandWrites(old, primary).effects.map(effect => effect.op));
      const introduced = commandWrites(next, primary).effects.filter(effect => !oldOps.has(effect.op));
      if (introduced.length) noteWrite(primary, introduced.every(effect => allows(primary, effect.op)));
    }
    for (const entity of entities) {
      if (entity === primary) continue;
      const beforeWrite = commandWrites(old, entity), afterWrite = commandWrites(next, entity);
      if (canonicalJson(beforeWrite) !== canonicalJson(afterWrite)) {
        if (derived) {
          const changedEffects = [...beforeWrite.effects.filter(effect => !afterWrite.effects.some(nextEffect => canonicalJson(effect) === canonicalJson(nextEffect))),
            ...afterWrite.effects.filter(effect => !beforeWrite.effects.some(oldEffect => canonicalJson(effect) === canonicalJson(oldEffect)))];
          const supported = (scopeConfig.entities || []).includes(entity) && changedEffects.length > 0
            && changedEffects.every(effect => allows(entity, effect.op));
          noteWrite(entity, supported);
          continue;
        }
        if ((scopeConfig.entities || []).includes(entity)) continue;
        if (!old && !(scopeConfig.entities || []).length) {
          if (!unresolvedChanges.includes(`command:${id}`)) unresolvedChanges.push(`command:${id}`);
        } else {
          violations.push({ code: 'CROSS_ENTITY_WRITE', key: `command:${id}`, kind: 'command', id,
            label: `Command ${id}`, reason: `Write to ${entity} changed without a separate target.` });
        }
      }
    }
  }

  // 2. Style-Memory survival audit
  const afterNodeIds = afterPresentation ? collectPresentationNodeIds(afterPresentation) : new Set();
  const overrideAudit = beforeOverrides.map((ovr) => {
    const baseNode = String(ovr.target || '').split('::')[0];
    const exactHit = afterNodeIds.has(baseNode);
    const hasAnchor = Boolean(ovr.semanticAnchor && (ovr.semanticAnchor.query || ovr.semanticAnchor.command || ovr.semanticAnchor.field));
    const exists = afterOverrides.some(item => item.target === ovr.target);
    const artifactKey = baseNode === 'app' ? 'app:shell-theme' : baseNode.startsWith('view.') ? `view:${baseNode.slice(5)}` : `node:${baseNode}`;
    const oldTarget = graph.artifacts.find(item => item.key === artifactKey);
    const nextTarget = candidateGraph.artifacts.find(item => item.key === artifactKey);
    if (exists && exactHit && (!String(ovr.target).includes('::') || (oldTarget && oldTarget.hash === nextTarget?.hash))) {
      return { target: ovr.target, status: 'SURVIVED_EXACT' };
    }
    if (exists && exactHit) return { target: ovr.target, status: 'TARGET_UNVERIFIED' };
    if (exists && hasAnchor) return { target: ovr.target, status: 'ANCHOR_UNVERIFIED' };
    if (!scopeKnown) {
      if (!unresolvedChanges.includes(`override:${ovr.target}`)) unresolvedChanges.push(`override:${ovr.target}`);
      return { target: ovr.target, status: 'ORPHANED_UNRESOLVED' };
    }
    if (!scopeConfig.allowOverrideDeletion && !(scopeConfig.styleTargets || []).includes(ovr.target)) {
      violations.push({
        code: 'OVERRIDE_ORPHANED',
        key: `override:${ovr.target}`,
        kind: 'override',
        id: ovr.target,
        label: `Override ${ovr.target}`,
        beforeHash: shortHash(ovr.style),
        afterHash: 'ORPHANED',
        reason: `Saved style override "${ovr.target}" lost its target node "${baseNode}".`,
      });
    }
    return { target: ovr.target, status: scopeConfig.allowOverrideDeletion || (scopeConfig.styleTargets || []).includes(ovr.target) ? 'REMOVED_IN_SCOPE' : 'ORPHANED_BLOCKED' };
  });

  // 3. Beta_P static validation on candidate Presentation
  const presentationValidation = afterPresentation
    ? validatePresentation(afterContract, afterPresentation)
    : { ok: true, errors: [] };
  for (const err of presentationValidation.errors) {
    violations.push({
      code: err.code,
      key: `presentation:${err.path}`,
      kind: 'presentation',
      id: err.path,
      label: `Binding ${err.path}`,
      beforeHash: 'VALID',
      afterHash: 'INVALID',
      reason: err.detail,
    });
  }

  // 4. Control scenario non-regression replay
  const frozenKeys = new Set(graph.frozen.map((x) => x.key));
  const scenarioReplays = (scopeKnown && replayControls && beforeContract && afterContract && afterContract.version === 'rdl-k/1')
    ? replayControlScenarios(beforeContract, afterContract, frozenKeys)
    : [];
  for (const rep of scenarioReplays) {
    if (rep.baselinePass && !rep.candidatePass) {
      violations.push({
        code: 'CONTROL_REGRESSION',
        key: `scenario:${rep.scenarioId}`,
        kind: 'scenario',
        id: rep.scenarioId,
        label: `Control Scenario ${rep.scenarioId}`,
        beforeHash: 'PASS',
        afterHash: 'FAIL',
        reason: rep.error ? `Replay failed (${rep.error}).` : `Control scenario diverged at step ${rep.failedStep}.`,
      });
    }
  }

  const controlChecks = [
    {
      id: 'frozen-views-zero-diff',
      pass: frozenReport.filter((x) => x.kind === 'view').every((x) => x.intact),
    },
    {
      id: 'frozen-rules-zero-drift',
      pass: frozenReport.filter((x) => ['entity', 'query', 'command', 'invariant'].includes(x.kind)).every((x) => x.intact),
    },
    {
      id: 'beta-p-static-soundness',
      pass: presentationValidation.ok,
    },
    {
      id: 'style-memory-survival',
      pass: overrideAudit.every((x) => ['SURVIVED_EXACT', 'REMOVED_IN_SCOPE'].includes(x.status)),
    },
    ...(scenarioReplays.length
      ? [{ id: 'control-scenarios-replay', pass: scenarioReplays.every((r) => r.pass) }]
      : []),
  ];

  const candidateByKey = new Map(candidateGraph.artifacts.map(item => [item.key, item]));
  const declaredBindings = new Set(['entities', 'commands', 'queries'].flatMap(group =>
    (scopeConfig[group] || []).map(id => `${{ entities: 'entity', commands: 'command', queries: 'query' }[group]}:${id}`)));
  for (const change of actualChanges.filter(item => item.change === 'added')) {
    const candidate = candidateByKey.get(change.key);
    const allowed = { role: 'roles', entity: 'entities', command: 'commands', query: 'queries', invariant: 'invariants', quality: 'qualityContracts', scenario: 'scenarios', view: 'views', 'view-meta': 'viewProperties', override: 'styleTargets' }[change.kind];
    const relatedNode = change.kind === 'node' && candidate?.status === 'in-scope'
      && candidate.deps.length > 0 && candidate.deps.every(key => declaredBindings.has(key));
    if (!relatedNode && (!allowed || !(scopeConfig[allowed] || []).includes(change.id))) unresolvedChanges.push(change.key);
  }
  const unknown = !scopeKnown || unresolvedChanges.length > 0 || scenarioReplays.some(result => !result.baselinePass)
    || overrideAudit.some(result => ['ANCHOR_UNVERIFIED', 'TARGET_UNVERIFIED'].includes(result.status));
  const passed = violations.length === 0 && !unknown;
  return {
    passed,
    verdict: violations.length ? 'BLOCKED_SCOPE_VIOLATION' : unknown ? 'UNKNOWN_SCOPE' : 'PASS',
    graph,
    actualChanges,
    retest: retestDependencies(graph, candidateGraph, actualChanges),
    ...(unresolvedChanges.length && { unresolvedChanges }),
    ...(unknown && { scopeDiagnostic: scopeConfig.ambiguityDiagnostic || scopeConfig.styleTargetDiagnostic || 'Change scope or control evidence remains unresolved; do not treat this receipt as protection passed.' }),
    frozenReport,
    violations,
    overrideAudit,
    scenarioReplays,
    controlChecks,
  };
}
