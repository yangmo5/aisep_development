// AISEP Module C §3.6: Dependency Resolver — Paper Eq. (18)-(20)
// G = (T, E), E = E_artifact U E_stage U E_template U E_gate U E_ambiguity U E_resource
// Strict cycle detection (never silently removes cycles) + topological layering for concurrent execution.
// Zero external dependencies, zero domain literals.

import { STAGE_ORDER } from './catalogs.mjs';

export const EDGE_FAMILIES = Object.freeze([
  'artifact',
  'stage',
  'template',
  'gate',
  'ambiguity',
  'resource',
]);

const EXTERNAL_ARTIFACTS = new Set(['contract.json', 'presentation.json']);

function addEdge(edgeMap, source, target, family, reason, sourceId = null) {
  if (!source || !target || source === target) return;
  const key = `${source}->${target}`;
  if (!edgeMap.has(key)) {
    edgeMap.set(key, { source, target, rules: new Set(), reasons: [], sourceIds: [] });
  }
  const entry = edgeMap.get(key);
  entry.rules.add(family);
  if (reason && !entry.reasons.includes(reason)) entry.reasons.push(reason);
  if (sourceId && !entry.sourceIds.includes(sourceId)) entry.sourceIds.push(sourceId);
}

/**
 * Resolves all 6 dependency edge families and computes topological ordering & parallel waves.
 */
export function resolveDependencies(tasks = [], { spec = null, externalArtifacts = EXTERNAL_ARTIFACTS, guidancePack = null } = {}) {
  const effectiveGuidance = guidancePack ?? spec?.guidancePack ?? null;
  const byId = new Map(tasks.map(t => [t.id, t]));
  const edgeMap = new Map();
  const diagnostics = {
    missingProducers: [],
    competingProducers: [],
    unknownHints: [],
    unresolvedAmbiguities: [],
    ...(effectiveGuidance ? { skippedTemplateEdges: [] } : {}),
  };

  // 1. Artifact producer index — Paper Eq. (19)
  const producer = new Map();
  for (const t of tasks) {
    for (const out of t.outputs ?? []) {
      if (producer.has(out) && producer.get(out) !== t.id) {
        diagnostics.competingProducers.push({ artifact: out, producers: [producer.get(out), t.id] });
      } else {
        producer.set(out, t.id);
      }
    }
  }

  for (const t of tasks) {
    for (const inp of t.inputs ?? []) {
      if (externalArtifacts.has(inp)) continue;
      const prod = producer.get(inp);
      if (prod) {
        addEdge(edgeMap, prod, t.id, 'artifact', `Consumes artifact "${inp}" produced by ${prod}.`);
      } else {
        diagnostics.missingProducers.push({ taskId: t.id, artifact: inp });
      }
    }
  }

  // 2. Template rules (component dependencyHints)
  for (const t of tasks) {
    for (const hint of t.dependencyHints ?? []) {
      if (byId.has(hint)) {
        addEdge(edgeMap, hint, t.id, 'template', `Component contract requires ${hint} before ${t.id}.`);
      } else {
        diagnostics.unknownHints.push({ taskId: t.id, hint });
      }
    }
  }

  // 2b. Project Guidance Template Rules (Paper Eq. 18: E_template from T_p^(r))
  const templateEdges = Array.isArray(effectiveGuidance?.slices?.processHints?.templateEdges)
    ? effectiveGuidance.slices.processHints.templateEdges
    : [];
  if (templateEdges.length > 0) {
    const byComponent = new Map();
    for (const t of tasks) {
      if (t.component && !byComponent.has(t.component)) byComponent.set(t.component, t);
    }
    for (const rule of templateEdges) {
      if (!rule || typeof rule !== 'object') continue;
      const srcTask = rule.sourceTaskId
        ? byId.get(rule.sourceTaskId)
        : (rule.sourceComponent ? byComponent.get(rule.sourceComponent) : null);
      const dstTask = rule.targetTaskId
        ? byId.get(rule.targetTaskId)
        : (rule.targetComponent ? byComponent.get(rule.targetComponent) : null);
      const sourceId = typeof rule.sourceId === 'string' && rule.sourceId.trim() ? rule.sourceId.trim() : null;
      if (!srcTask || !dstTask) {
        diagnostics.skippedTemplateEdges.push({
          ...(rule.sourceComponent ? { sourceComponent: rule.sourceComponent } : {}),
          ...(rule.targetComponent ? { targetComponent: rule.targetComponent } : {}),
          ...(rule.sourceTaskId ? { sourceTaskId: rule.sourceTaskId } : {}),
          ...(rule.targetTaskId ? { targetTaskId: rule.targetTaskId } : {}),
          ...(sourceId ? { sourceId } : {}),
          reason: !srcTask && !dstTask
            ? 'both_endpoints_inactive'
            : !srcTask
              ? 'source_inactive'
              : 'target_inactive',
        });
        continue;
      }
      if (srcTask.id === dstTask.id) {
        diagnostics.skippedTemplateEdges.push({
          ...(rule.sourceComponent ? { sourceComponent: rule.sourceComponent } : {}),
          ...(rule.targetComponent ? { targetComponent: rule.targetComponent } : {}),
          ...(rule.sourceTaskId ? { sourceTaskId: rule.sourceTaskId } : {}),
          ...(rule.targetTaskId ? { targetTaskId: rule.targetTaskId } : {}),
          ...(sourceId ? { sourceId } : {}),
          reason: 'self_loop_ignored',
        });
        continue;
      }
      const reason = rule.reason || `Template guidance (${sourceId || 'pack'}) requires ${srcTask.id} before ${dstTask.id}.`;
      addEdge(edgeMap, srcTask.id, dstTask.id, 'template', reason, sourceId);
    }
  }

  // 3. Stage & Gate rules (risk/review gates + delivery barrier without over-serializing independent peers)
  const reqTask = tasks.find(t => t.stage === 'requirement');
  const secArch = tasks.find(t => t.component === 'ARCH-SECURITY');
  const authDev = tasks.find(t => t.component === 'BE-AUTHZ');
  const asmTask = tasks.find(t => t.stage === 'delivery');

  if (reqTask) {
    for (const t of tasks) {
      if (t.id !== reqTask.id && t.stage === 'architecture') {
        addEdge(edgeMap, reqTask.id, t.id, 'stage', `Architecture stage follows requirement baseline ${reqTask.id}.`);
      }
    }
  }
  if (secArch && authDev) {
    addEdge(edgeMap, secArch.id, authDev.id, 'gate', `Security policy review ${secArch.id} gates authorization implementation.`);
  }
  if (asmTask) {
    for (const t of tasks) {
      if (t.stage === 'verification') {
        addEdge(edgeMap, t.id, asmTask.id, 'gate', `Verification gate ${t.id} must pass before release assembly.`);
      }
    }
  }

  // 4. Ambiguity dependencies (if spec carries unresolved gaps/ambiguities, block delivery explicitly)
  const gaps = Array.isArray(spec?.contract?.gaps) ? spec.contract.gaps : [];
  if (gaps.length > 0 && reqTask) {
    for (const g of gaps) diagnostics.unresolvedAmbiguities.push(typeof g === 'string' ? g : g.text);
    for (const t of tasks) {
      if (t.stage === 'delivery' || t.stage === 'implementation') {
        addEdge(edgeMap, reqTask.id, t.id, 'ambiguity', `Unresolved requirement ambiguity (${gaps.length}) gates ${t.id}.`);
      }
    }
  }

  // 5. Resource constraints (only serialize tasks explicitly sharing an exclusive resourceGroup)
  const byResource = new Map();
  for (const t of tasks) {
    if (!t.resourceGroup) continue;
    if (!byResource.has(t.resourceGroup)) byResource.set(t.resourceGroup, []);
    byResource.get(t.resourceGroup).push(t);
  }
  for (const [resGroup, groupTasks] of byResource.entries()) {
    groupTasks.sort((a, b) => STAGE_ORDER.indexOf(a.stage) - STAGE_ORDER.indexOf(b.stage) || a.id.localeCompare(b.id));
    for (let i = 1; i < groupTasks.length; i++) {
      addEdge(edgeMap, groupTasks[i - 1].id, groupTasks[i].id, 'resource', `Exclusive resource "${resGroup}" serializes ${groupTasks[i - 1].id} -> ${groupTasks[i].id}.`);
    }
  }

  // 6. Extra explicit edges passed directly via task.explicitEdges (for cycle tests & manual overrides)
  for (const t of tasks) {
    for (const extra of t.explicitEdges ?? []) {
      if (byId.has(extra.source)) {
        addEdge(edgeMap, extra.source, t.id, extra.rule ?? 'template', extra.reason ?? 'Explicit precedence rule.');
      }
    }
  }

  const edges = [...edgeMap.values()].map(e => ({
    source: e.source,
    target: e.target,
    rules: [...e.rules],
    primaryRule: [...e.rules][0],
    reasons: e.reasons,
    ...(e.sourceIds.length ? { sourceId: e.sourceIds[0], sourceIds: e.sourceIds } : {}),
  }));

  // Build adjacency & in-degree for Kahn topological ordering & strict cycle detection
  const inDegree = new Map(tasks.map(t => [t.id, 0]));
  const adj = new Map(tasks.map(t => [t.id, []]));
  const preds = new Map(tasks.map(t => [t.id, []]));
  for (const e of edges) {
    adj.get(e.source).push(e.target);
    preds.get(e.target).push(e.source);
    inDegree.set(e.target, inDegree.get(e.target) + 1);
  }

  const waves = [];
  const topologicalOrder = [];
  let frontier = tasks.filter(t => inDegree.get(t.id) === 0).map(t => t.id).sort();

  while (frontier.length > 0) {
    waves.push(frontier);
    const nextFrontier = [];
    for (const u of frontier) {
      topologicalOrder.push(u);
      for (const v of adj.get(u)) {
        const d = inDegree.get(v) - 1;
        inDegree.set(v, d);
        if (d === 0) nextFrontier.push(v);
      }
    }
    frontier = nextFrontier.sort();
  }

  const acyclic = topologicalOrder.length === tasks.length;
  const cycleNodes = acyclic ? [] : tasks.map(t => t.id).filter(id => !topologicalOrder.includes(id));

  const resolvedTasks = tasks.map(t => ({
    ...t,
    dependsOn: [...preds.get(t.id)].sort(),
    dependencyStatus: acyclic ? 'resolved' : 'cyclic',
    topologicalRank: acyclic ? topologicalOrder.indexOf(t.id) + 1 : null,
  }));

  const edgeFamilyCounts = Object.fromEntries(EDGE_FAMILIES.map(f => [f, 0]));
  for (const e of edges) for (const r of e.rules) if (Object.hasOwn(edgeFamilyCounts, r)) edgeFamilyCounts[r]++;

  return {
    version: 'aisep-dependency-graph/1',
    ok: acyclic && diagnostics.missingProducers.length === 0 && diagnostics.competingProducers.length === 0,
    acyclic,
    cycleNodes,
    tasks: resolvedTasks,
    edges,
    edgeFamilyCounts,
    topologicalOrder,
    waves,
    diagnostics,
  };
}
