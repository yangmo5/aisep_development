// Unified AISEP Execution Core ("One Core, Two Planning Modes"):
// Shared TaskNode contract, SharedWorkspace (static invariants + dynamic artifacts +
// deterministic artifact inheritance), topological wave planner, and unified ledger bridge.
// Consumed by BOTH Stage 1-3 dynamic interactive turns and Stage 4 static Module B/C DAGs.
// Zero external dependencies, zero domain literals.

export const EXECUTION_MODES = Object.freeze({
  DYNAMIC: 'dynamic',
  STATIC: 'static',
});

export function createTaskNode(spec = {}) {
  const id = typeof spec.id === 'string' && spec.id.trim() ? spec.id.trim() : '';
  const stage = typeof spec.stage === 'string' && spec.stage.trim() ? spec.stage.trim() : '';
  if (!id || !stage) {
    throw Object.assign(new TypeError('TASK_NODE_INVALID'), {
      code: 'TASK_NODE_INVALID',
      diagnostic: { code: 'TASK_NODE_INVALID', reason: 'TaskNode requires non-empty id and stage.' },
    });
  }
  const mode = spec.mode === EXECUTION_MODES.STATIC ? EXECUTION_MODES.STATIC : EXECUTION_MODES.DYNAMIC;
  const dependsOn = Array.isArray(spec.dependsOn)
    ? [...new Set(spec.dependsOn.filter((d) => typeof d === 'string' && d.trim()).map((d) => d.trim()))]
    : [];
  const reads = Array.isArray(spec.reads) ? [...new Set(spec.reads.filter((r) => typeof r === 'string' && r.trim()))] : [];
  const writes = Array.isArray(spec.writes) ? [...new Set(spec.writes.filter((w) => typeof w === 'string' && w.trim()))] : [];
  const constraints = spec.constraints && typeof spec.constraints === 'object' && !Array.isArray(spec.constraints)
    ? { ...spec.constraints }
    : {};

  return {
    id,
    mode,
    stage,
    agent: typeof spec.agent === 'string' && spec.agent.trim() ? spec.agent.trim() : 'coordinator',
    ...(spec.lane && { lane: spec.lane }),
    ...(spec.component && { component: spec.component }),
    ...(spec.executor && { executor: spec.executor }),
    ...(spec.artifact && { artifact: spec.artifact }),
    dependsOn,
    reads,
    writes,
    constraints,
    ...(typeof spec.run === 'function' && { run: spec.run }),
  };
}

/**
 * Computes deterministic parallel execution waves from any TaskNode[] DAG.
 * Strictly rejects unknown dependencies or cycles without silently dropping edges.
 */
export function computeTopologicalWaves(nodes = []) {
  const byId = new Map();
  for (const raw of nodes) {
    const node = raw?.dependsOn ? raw : createTaskNode(raw);
    if (byId.has(node.id)) {
      throw Object.assign(new TypeError(`DUPLICATE_TASK_NODE: ${node.id}`), {
        code: 'DUPLICATE_TASK_NODE',
        taskId: node.id,
      });
    }
    byId.set(node.id, node);
  }
  for (const node of byId.values()) {
    for (const dep of node.dependsOn) {
      if (!byId.has(dep)) {
        throw Object.assign(new TypeError(`UNKNOWN_TASK_DEPENDENCY: ${node.id} -> ${dep}`), {
          code: 'UNKNOWN_TASK_DEPENDENCY',
          taskId: node.id,
          dependency: dep,
        });
      }
    }
  }

  const remaining = new Map(byId);
  const completed = new Set();
  const waves = [];

  while (remaining.size > 0) {
    const ready = [];
    for (const node of remaining.values()) {
      if (node.dependsOn.every((dep) => completed.has(dep))) ready.push(node);
    }
    if (!ready.length) {
      throw Object.assign(new TypeError(`TASK_GRAPH_CYCLE: ${[...remaining.keys()].join(', ')}`), {
        code: 'TASK_GRAPH_CYCLE',
        nodes: [...remaining.keys()],
      });
    }
    waves.push(ready);
    for (const node of ready) {
      completed.add(node.id);
      remaining.delete(node.id);
    }
  }
  return waves;
}

/**
 * Deterministic artifact inheritance across versions inside a SharedWorkspace.
 * Ensures reusing an unchanged HTML view never drops `presentation` or `subsystems`
 * metadata needed by downstream 1-hop picked-element edits and blueprint rendering.
 */
export function inheritPreservedArtifacts({ previous = null, page = null, design = null, reusedView = false, suppressSubsystems = false } = {}) {
  const inheritedSubsystems = Array.isArray(design?.subsystems) && design.subsystems.length
    ? design.subsystems
    : (Array.isArray(previous?.design?.subsystems) && previous.design.subsystems.length
      ? previous.design.subsystems
      : (Array.isArray(previous?.presentation?.subsystems) && previous.presentation.subsystems.length
        ? previous.presentation.subsystems
        : null));

  let nextPage = page;
  if (page && reusedView && !page.presentation && previous?.presentation) {
    nextPage = {
      ...page,
      presentation: structuredClone(previous.presentation),
    };
  }
  const hasGroupedViews = Boolean(nextPage?.presentation?.views?.some((v) => typeof v?.group === 'string' && v.group));
  const shouldBackfillPresentationSubsystems = !suppressSubsystems
    && Array.isArray(inheritedSubsystems)
    && (reusedView ? inheritedSubsystems.length >= 1 : (inheritedSubsystems.length >= 2 && hasGroupedViews));
  if (nextPage?.presentation && shouldBackfillPresentationSubsystems && (!Array.isArray(nextPage.presentation.subsystems) || !nextPage.presentation.subsystems.length)) {
    nextPage = {
      ...nextPage,
      presentation: {
        ...nextPage.presentation,
        subsystems: inheritedSubsystems.map((s) => ({ id: s.id, title: s.title || s.label || s.id })),
      },
    };
  }

  let nextDesign = design;
  if (inheritedSubsystems && (!nextDesign || !Array.isArray(nextDesign.subsystems) || !nextDesign.subsystems.length)) {
    nextDesign = nextDesign
      ? { ...nextDesign, subsystems: structuredClone(inheritedSubsystems) }
      : { subsystems: structuredClone(inheritedSubsystems) };
  }

  return {
    page: nextPage,
    design: nextDesign,
    subsystems: inheritedSubsystems,
    inheritedPresentation: Boolean(reusedView && !page?.presentation && nextPage?.presentation),
  };
}

/**
 * Shared Workspace state container used across multi-agent turns (Stage 1-3 dynamic
 * planning AND Stage 4 static Module B/C delivery).
 */
export function createSharedWorkspace({
  mode = EXECUTION_MODES.DYNAMIC,
  previous = null,
  platformInvariants = null,
  ledger = null,
} = {}) {
  const artifacts = {
    contract: previous?.contract ?? null,
    presentation: previous?.presentation ?? null,
    html: previous?.html ?? null,
    labels: previous?.labels ?? null,
    design: previous?.design ?? null,
    extern: previous?.extern ?? null,
    subsystems: Array.isArray(previous?.design?.subsystems) && previous.design.subsystems.length
      ? structuredClone(previous.design.subsystems)
      : (Array.isArray(previous?.presentation?.subsystems) && previous.presentation.subsystems.length
        ? structuredClone(previous.presentation.subsystems)
        : []),
    verification: previous?.verification ?? null,
    preservation: null,
    compiledWorkflow: null,
  };
  const timeline = [];

  function setArtifact(key, value) {
    if (key in artifacts) artifacts[key] = value;
    if (key === 'design' && Array.isArray(value?.subsystems) && value.subsystems.length) {
      artifacts.subsystems = structuredClone(value.subsystems);
    }
    if (key === 'presentation' && Array.isArray(value?.subsystems) && value.subsystems.length && !artifacts.subsystems.length) {
      artifacts.subsystems = structuredClone(value.subsystems);
    }
    return artifacts[key];
  }

  function recordEvent({
    wave = null,
    lane = 'lane-4-structural',
    agent = 'coordinator',
    kind = 'route',
    status = 'completed',
    taskId = null,
    deps = [],
    reusedArtifacts = [],
    summary = '',
    edgeType = null,
    strategyDecision = null,
  }) {
    const event = {
      seq: timeline.length + 1,
      mode,
      ...(Number.isInteger(wave) && { wave }),
      lane,
      agent,
      kind,
      status,
      ...(taskId && { taskId }),
      ...(deps.length && { deps: [...deps] }),
      ...(reusedArtifacts.length && { reusedArtifacts: [...reusedArtifacts] }),
      summary,
      at: new Date().toISOString(),
    };
    timeline.push(event);
    if (ledger?.record) {
      ledger.record({
        lane,
        agent,
        kind,
        status,
        refs: taskId ? [taskId, ...deps] : deps,
        reusedArtifacts,
        ...(edgeType && { edgeType }),
        ...(strategyDecision && { strategyDecision }),
        summary,
      });
    }
    return event;
  }

  return {
    mode,
    platformInvariants,
    artifacts,
    setArtifact,
    getArtifact: (key) => artifacts[key],
    inheritArtifacts: ({ page, design, reusedView }) =>
      inheritPreservedArtifacts({ previous: artifacts, page, design, reusedView }),
    recordEvent,
    snapshot: () => ({
      mode,
      hasContract: Boolean(artifacts.contract),
      entityCount: artifacts.contract?.entities?.length ?? 0,
      hasPresentation: Boolean(artifacts.presentation),
      subsystemsCount: artifacts.subsystems?.length ?? 0,
      eventsCount: timeline.length,
    }),
    timeline: () => structuredClone(timeline),
  };
}
