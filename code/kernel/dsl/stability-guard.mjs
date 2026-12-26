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

function entitiesTouchedByExpr(expr, out = new Set()) {
  if (!Array.isArray(expr)) return out;
  const [op, ...args] = expr;
  if ((op === 'count' || op === 'sum' || op === 'exists') && typeof args[0] === 'string') {
    out.add(args[0]);
  }
  for (const a of args) entitiesTouchedByExpr(a, out);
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

  // If caller unlocked entities only, auto-unlock views bound to those entities
  if (!unlockedViews.size && unlockedEntities.size) {
    for (const vd of viewDepsList) {
      if (vd.entities.some((e) => unlockedEntities.has(e))) unlockedViews.add(vd.viewId);
    }
  }
  // If neither views nor entities specified, default to first view (callers should pass explicit scope)
  if (!unlockedViews.size && !unlockedEntities.size && views.length) {
    unlockedViews.add(views[0].id);
  }

  const unlockedQueries = new Set(scopeConfig.queries || []);
  const unlockedCommands = new Set(scopeConfig.commands || []);

  for (const vId of unlockedViews) {
    const vd = viewDepMap.get(vId);
    if (!vd) continue;
    vd.entities.forEach((e) => unlockedEntities.add(e));
    vd.queries.forEach((q) => unlockedQueries.add(q));
    vd.commands.forEach((c) => unlockedCommands.add(c));
  }

  const artifacts = [];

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
    const isUnlocked = unlockedQueries.has(q.id) || unlockedEntities.has(q.entity);
    artifacts.push({
      key: `query:${q.id}`,
      kind: 'query',
      id: q.id,
      label: `Query ${q.id}`,
      status: isUnlocked ? 'in-scope' : 'frozen',
      hash: shortHash(stripSources(q)),
      deps: [`entity:${q.entity}`],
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
    const isUnlocked = unlockedCommands.has(c.id) || [...touched].some((e) => unlockedEntities.has(e));
    artifacts.push({
      key: `command:${c.id}`,
      kind: 'command',
      id: c.id,
      label: `Command ${c.id}`,
      status: isUnlocked ? 'in-scope' : 'frozen',
      hash: shortHash(stripSources(c)),
      deps: [...touched].map((e) => `entity:${e}`),
    });
  }

  for (const inv of contract?.invariants || []) {
    const touched = entitiesTouchedByExpr(inv.check);
    const isUnlocked = [...touched].some((e) => unlockedEntities.has(e));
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
      deps: [...vd.queries.map((q) => `query:${q}`), ...vd.commands.map((c) => `command:${c}`)],
      nodeCount: vd.nodeIds.length,
    });
  }

  if (presentation) {
    const shellSnapshot = {
      navigation: presentation.navigation || 'single',
      brandTitle: presentation.brandTitle || null,
      theme: presentation.theme || {},
      homeByRole: presentation.homeByRole || {},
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
      status: scopeConfig.allowOverrideDeletion ? 'in-scope' : 'frozen',
      hash: shortHash({ target: ovr.target, style: ovr.style }),
      ownerView,
      deps: [ownerView === 'app-shell' ? 'app:shell-theme' : `view:${ownerView}`],
    });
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

    try {
      const kernel = openKernel(afterContract, { scenarioId: scenario.id });
      try {
        let ok = true;
        let failedStep = null;
        for (let i = 0; i < steps.length; i++) {
          const step = steps[i];
          const actual = step.command
            ? kernel.command(step.command, step.actor, step.input || {})
            : kernel.query(step.query, step.actor, step.input || {}, step.id !== undefined ? { id: step.id } : {});
          if (canonicalJson(actual) !== canonicalJson(step.expect)) {
            ok = false;
            failedStep = i + 1;
            break;
          }
        }
        results.push({ scenarioId: scenario.id, pass: ok, failedStep });
      } finally {
        kernel.close();
      }
    } catch (err) {
      results.push({ scenarioId: scenario.id, pass: false, error: err?.code || 'REPLAY_FAILED' });
    }
  }
  return results;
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
  const beforeOverrides = Array.isArray(beforePresentation?.overrides) ? beforePresentation.overrides : [];
  const afterOverrides = Array.isArray(afterPresentation?.overrides) ? afterPresentation.overrides : [];

  const frozenReport = [];
  const violations = [];

  for (const item of graph.frozen) {
    let afterObj = null;
    if (item.kind === 'entity') {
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
    } else if (item.kind === 'view') {
      afterObj = (afterPresentation?.views || []).find((v) => v.id === item.id) || null;
    } else if (item.kind === 'shell' && afterPresentation) {
      afterObj = {
        navigation: afterPresentation.navigation || 'single',
        brandTitle: afterPresentation.brandTitle || null,
        theme: afterPresentation.theme || {},
        homeByRole: afterPresentation.homeByRole || {},
      };
    } else if (item.kind === 'override') {
      const found = afterOverrides.find((o) => o.target === item.id);
      afterObj = found ? { target: found.target, style: found.style } : null;
    }

    const afterHash = afterObj === null ? 'MISSING' : shortHash(afterObj);
    const intact = afterHash === item.hash;
    frozenReport.push({ ...item, beforeHash: item.hash, afterHash, intact });

    if (!intact) {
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

  // 2. Style-Memory survival audit
  const afterNodeIds = afterPresentation ? collectPresentationNodeIds(afterPresentation) : new Set();
  const overrideAudit = beforeOverrides.map((ovr) => {
    const baseNode = String(ovr.target || '').split('::')[0];
    const exactHit = afterNodeIds.has(baseNode);
    const hasAnchor = Boolean(ovr.semanticAnchor && (ovr.semanticAnchor.query || ovr.semanticAnchor.command || ovr.semanticAnchor.field));
    if (exactHit) return { target: ovr.target, status: 'SURVIVED_EXACT' };
    if (hasAnchor) return { target: ovr.target, status: 'SURVIVED_ANCHOR' };
    if (!scopeConfig.allowOverrideDeletion) {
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
    return { target: ovr.target, status: 'ORPHANED_BLOCKED' };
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
  const scenarioReplays = (replayControls && beforeContract && afterContract && afterContract.version === 'rdl-k/1')
    ? replayControlScenarios(beforeContract, afterContract, frozenKeys)
    : [];
  for (const rep of scenarioReplays) {
    if (!rep.pass) {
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
      pass: overrideAudit.every((x) => x.status !== 'ORPHANED_BLOCKED'),
    },
    ...(scenarioReplays.length
      ? [{ id: 'control-scenarios-replay', pass: scenarioReplays.every((r) => r.pass) }]
      : []),
  ];

  const passed = violations.length === 0;
  return {
    passed,
    verdict: passed ? 'PASS' : 'BLOCKED_SCOPE_VIOLATION',
    graph,
    frozenReport,
    violations,
    overrideAudit,
    scenarioReplays,
    controlChecks,
  };
}
