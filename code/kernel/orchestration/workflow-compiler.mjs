// AISEP Module C §3.8: Workflow Compilation, Constraint Binder (lambda_t), and Dispatchable Gate
// Paper Eq. (23)-(24):
//   lambda_t = Bind(t, Route(t), P_project, P_stage)
//   W = <G, {(t, Route(t), lambda_t)}, nu>
//   Dispatchable(t, sigma) <=> Pred_G(t) subseteq AcceptedTasks(sigma)
//                              ^ GateSatisfied(lambda_t, sigma)
//                              ^ PolicySatisfied(lambda_t, sigma)
//                              ^ ResourceAvailable(t, sigma)
// Zero external dependencies, zero domain literals.

import { digest } from '../runtime/storage.mjs';
import { computeTopologicalWaves, createTaskNode, EXECUTION_MODES } from './execution-core.mjs';
import { CAPABILITY_REGISTRY } from './catalogs.mjs';
import { compileProcessPlan } from './process-planner.mjs';
import { decomposeTasks } from './task-decomposer.mjs';
import { resolveDependencies } from './dependency-resolver.mjs';
import { inferRiskTags, routeTasks, scoreSkillForTask } from './capability-router.mjs';

export const DEFAULT_PROJECT_POLICY = Object.freeze({
  sandboxMode: 'workspace-write',
  allowProductionDeploy: false,
  allowNetworkAccess: false,
  maxTaskTimeoutSec: 900,
  requireAcceptanceBeforeDelivery: true,
  prohibitions: ['modify_outside_workspace', 'bypass_kernel_invariants', 'leak_trial_data_into_release'],
});

export const DEFAULT_STAGE_POLICIES = Object.freeze({
  requirement: {
    allowedTools: ['read_file', 'write_artifact'],
    requiredGates: [],
    maxConcurrent: 2,
  },
  architecture: {
    allowedTools: ['read_file', 'write_artifact'],
    requiredGates: [],
    maxConcurrent: 3,
  },
  implementation: {
    allowedTools: ['read_file', 'write_file', 'edit_file', 'run_tests'],
    requiredGates: [],
    maxConcurrent: 2,
  },
  verification: {
    allowedTools: ['read_file', 'run_acceptance', 'run_quality_probes'],
    requiredGates: [],
    maxConcurrent: 2,
  },
  delivery: {
    allowedTools: ['read_file', 'write_artifact', 'run_acceptance'],
    requiredGates: ['acceptance_verified'],
    maxConcurrent: 1,
  },
});

/**
 * Paper Eq. (23) Constraint Binder: combines project policy, stage policy, and routed capability constraints.
 * Explicit prohibitions can never be overridden; conflicting permissions produce an explicit conflict.
 */
export function bindConstraints(task, routed, {
  projectPolicy = DEFAULT_PROJECT_POLICY,
  stagePolicies = DEFAULT_STAGE_POLICIES,
} = {}) {
  const stagePol = stagePolicies[task.stage] ?? DEFAULT_STAGE_POLICIES.implementation;
  const prohibitions = [...new Set([...(projectPolicy.prohibitions ?? [])])];
  const requiredGates = [...new Set([...(stagePol.requiredGates ?? []), ...(task.requiredGates ?? [])])];
  if (task.stage === 'delivery' && projectPolicy.requireAcceptanceBeforeDelivery && !requiredGates.includes('acceptance_verified')) {
    requiredGates.push('acceptance_verified');
  }
  const requestedTools = task.requestedTools ?? stagePol.allowedTools;
  const conflicts = [];
  if (requestedTools.includes('deploy_production') && !projectPolicy.allowProductionDeploy) {
    conflicts.push('PROHIBITED_PRODUCTION_DEPLOY');
  }
  if (requestedTools.includes('network_fetch') && !projectPolicy.allowNetworkAccess) {
    conflicts.push('PROHIBITED_NETWORK_ACCESS');
  }
  if (routed?.status === 'unresolved') {
    conflicts.push('UNRESOLVED_CAPABILITY');
  }

  return {
    taskId: task.id,
    valid: conflicts.length === 0,
    conflicts,
    sandboxMode: projectPolicy.sandboxMode,
    allowedTools: [...stagePol.allowedTools],
    artifactAccess: {
      read: [...(task.inputs ?? [])],
      write: [...(task.outputs ?? [])],
    },
    requiredGates,
    resourceLimits: {
      maxTimeoutSec: projectPolicy.maxTaskTimeoutSec,
      maxConcurrent: stagePol.maxConcurrent,
      ...(task.resourceGroup && { exclusiveResource: task.resourceGroup }),
    },
    prohibitions,
  };
}

/**
 * Paper Eq. (24) Dispatchable predicate: verifies predecessors, gates, policy, and resources.
 */
export function isDispatchable(workflow, taskId, state = {}) {
  const binding = workflow?.bindings?.find(b => b.task.id === taskId);
  if (!binding) return { dispatchable: false, reasons: ['UNKNOWN_TASK'] };

  const accepted = new Set(state.acceptedTasks ?? []);
  const running = new Set(state.runningTasks ?? []);
  const satisfiedGates = new Set(state.satisfiedGates ?? []);
  const availableResources = state.availableResources ?? {};
  const busyExclusiveResources = new Set(state.busyExclusiveResources ?? []);
  const reasons = [];

  if (accepted.has(taskId) || running.has(taskId)) {
    return { dispatchable: false, reasons: ['ALREADY_DONE_OR_RUNNING'] };
  }

  // 1. Pred_G(t) subseteq AcceptedTasks(sigma)
  const missingPreds = (binding.task.dependsOn ?? []).filter(p => !accepted.has(p));
  if (missingPreds.length) reasons.push(`PENDING_PREDECESSORS:${missingPreds.join(',')}`);

  // 2. GateSatisfied(lambda_t, sigma)
  const missingGates = (binding.constraints.requiredGates ?? []).filter(g => !satisfiedGates.has(g));
  if (missingGates.length) reasons.push(`UNSATISFIED_GATES:${missingGates.join(',')}`);

  // 3. PolicySatisfied(lambda_t, sigma)
  if (!binding.constraints.valid || binding.routed?.status === 'unresolved') {
    reasons.push(`POLICY_CONFLICT:${(binding.constraints.conflicts ?? ['UNRESOLVED']).join(',')}`);
  }

  // 4. ResourceAvailable(t, sigma)
  const maxStageConc = binding.constraints.resourceLimits?.maxConcurrent ?? 1;
  const stageRunningCount = [...running].filter(id => {
    const b = workflow.bindings.find(x => x.task.id === id);
    return b?.task.stage === binding.task.stage;
  }).length;
  if (stageRunningCount >= maxStageConc) {
    reasons.push(`STAGE_CONCURRENCY_FULL:${binding.task.stage}`);
  }
  const exRes = binding.constraints.resourceLimits?.exclusiveResource;
  if (exRes && busyExclusiveResources.has(exRes)) {
    reasons.push(`RESOURCE_BUSY:${exRes}`);
  }
  if (availableResources.slots !== undefined && availableResources.slots <= 0) {
    reasons.push('NO_EXECUTION_SLOTS');
  }

  return {
    dispatchable: reasons.length === 0,
    reasons,
  };
}

/**
 * Returns every task currently eligible for concurrent dispatch under state sigma.
 */
export function getNextDispatchableTasks(workflow, state = {}) {
  if (!workflow?.dispatchable) return [];
  const out = [];
  for (const b of workflow.bindings) {
    const check = isDispatchable(workflow, b.task.id, state);
    if (check.dispatchable) out.push(b);
  }
  return out;
}

function routeTasksSync(resolvedGraph, { registry = CAPABILITY_REGISTRY, riskLevel = 'medium' } = {}) {
  const tasks = Array.isArray(resolvedGraph?.tasks) ? resolvedGraph.tasks : [];
  const routedTasks = tasks.map(task => {
    const scored = registry
      .map(skill => scoreSkillForTask(task, skill, riskLevel))
      .sort((a, b) => b.score - a.score || a.skillId.localeCompare(b.skillId));
    const eligible = scored.filter(c => c.compatible);
    const riskTags = inferRiskTags(task);
    if (eligible.length > 0) {
      const picked = eligible[0];
      const fallback = eligible[1] ?? null;
      return {
        taskId: task.id,
        status: 'resolved',
        feasibility: 'execute',
        owner: picked.skillId,
        ownerType: 'skill',
        skillPath: picked.skillPath,
        fallbackOwner: fallback?.skillId ?? null,
        score: picked.score,
        riskTags,
        reason: `Matched ${picked.skillId} (${picked.band}, score ${picked.score}; ${picked.whatMatches.join(', ')}).`,
        evidence: { scorer: 'rules', ruleBand: picked.band, matched: picked.whatMatches },
      };
    }
    return {
      taskId: task.id,
      status: 'unresolved',
      symbol: '⊥',
      feasibility: 'infeasible',
      owner: null,
      ownerType: null,
      skillPath: null,
      fallbackOwner: null,
      score: scored[0]?.score ?? 0,
      riskTags,
      reason: `No registered skill satisfies task "${task.id}" (${task.taskType} @ ${task.stage}).`,
      similarCandidates: scored.filter(c => c.score > 0).slice(0, 3).map(c => ({
        skillId: c.skillId, score: c.score, whatMatches: c.whatMatches, whatsMissing: c.whatsMissing, source: 'rules',
      })),
    };
  });
  const executable = routedTasks.filter(r => r.feasibility === 'execute').map(r => r.taskId);
  const infeasible = routedTasks.filter(r => r.feasibility === 'infeasible').map(r => r.taskId);
  const uniqueSkills = [...new Set(routedTasks.map(r => r.owner).filter(Boolean))];
  return {
    version: 'aisep-routed-tasks/1',
    ok: infeasible.length === 0,
    routedTasks,
    uniqueSkills,
    feasibility: { allFeasible: infeasible.length === 0, executable, split: [], infeasible },
    report: { total: routedTasks.length, resolved: executable.length, unresolved: infeasible.length },
  };
}

function finalizeWorkflow(spec, processPlan, decomposition, graph, routing, options) {
  const routedById = new Map(routing.routedTasks.map(r => [r.taskId, r]));
  const bindings = graph.tasks.map(task => {
    const routed = routedById.get(task.id);
    const constraints = bindConstraints(task, routed, {
      projectPolicy: options.projectPolicy ?? DEFAULT_PROJECT_POLICY,
      stagePolicies: options.stagePolicies ?? DEFAULT_STAGE_POLICIES,
    });
    return { task, routed, constraints };
  });

  const blockingIssues = [];
  if (!graph.acyclic) blockingIssues.push({ code: 'CYCLE_DETECTED', nodes: graph.cycleNodes });
  if (graph.diagnostics.missingProducers.length) blockingIssues.push({ code: 'MISSING_PRODUCER', details: graph.diagnostics.missingProducers });
  if (graph.diagnostics.competingProducers.length) blockingIssues.push({ code: 'COMPETING_PRODUCER', details: graph.diagnostics.competingProducers });
  if (!routing.ok) blockingIssues.push({ code: 'INFEASIBLE_TASKS', tasks: routing.feasibility.infeasible });
  const invalidConstraints = bindings.filter(b => !b.constraints.valid).map(b => ({ taskId: b.task.id, conflicts: b.constraints.conflicts }));
  if (invalidConstraints.length) blockingIssues.push({ code: 'CONSTRAINT_CONFLICT', details: invalidConstraints });

  const contractHash = spec?.contract ? digest(spec.contract) : 'unknown';
  const unifiedTasks = bindings.map(({ task, routed, constraints }) => createTaskNode({
    id: task.id,
    mode: EXECUTION_MODES.STATIC,
    stage: task.stage,
    agent: routed?.owner ?? routed?.skillId ?? 'delivery-worker',
    component: task.component,
    dependsOn: task.dependsOn ?? [],
    reads: task.inputs ?? [],
    writes: task.outputs ?? [],
    constraints,
  }));
  const unifiedWaveCount = graph.acyclic ? computeTopologicalWaves(unifiedTasks).length : graph.waves.length;

  const guidancePack = options?.guidancePack ?? null;
  const matchedTemplateIds = guidancePack
    ? (Array.isArray(guidancePack.layers?.L2?.matchedTemplates)
        ? guidancePack.layers.L2.matchedTemplates
            .map(entry => (typeof entry === 'string' ? entry : entry?.id))
            .filter(Boolean)
        : [])
    : [];

  return {
    version: 'aisep-workflow/1',
    mode: EXECUTION_MODES.STATIC,
    dispatchable: blockingIssues.length === 0,
    blockingIssues,
    provenance: {
      specNumber: Number.isInteger(spec?.number) ? spec.number : 1,
      contractHash,
      methodologyId: processPlan.methodology.selectedId,
      catalogVersion: 'component-catalog-v1.1/capability-registry-v2',
      ...(guidancePack ? {
        guidancePackHash: guidancePack.packHash ?? null,
        guidanceRound: Number.isInteger(guidancePack.round) ? guidancePack.round : 0,
        matchedTemplateIds,
      } : {}),
    },
    processPlan,
    decomposition,
    graph,
    routing,
    bindings,
    unifiedTasks,
    summary: {
      mode: EXECUTION_MODES.STATIC,
      methodology: processPlan.methodology.labelZh,
      complexityTier: processPlan.characterization.complexityTier,
      riskLevel: processPlan.characterization.riskLevel,
      taskCount: graph.tasks.length,
      edgeCount: graph.edges.length,
      waveCount: unifiedWaveCount,
      requirementCoverageRatio: decomposition.coverage.ratio,
      coveredObjects: decomposition.coverage.coveredObjects,
      totalObjects: decomposition.coverage.totalObjects,
      routedSkills: routing.uniqueSkills,
      infeasibleCount: routing.feasibility.infeasible.length,
    },
  };
}

/**
 * Synchronous deterministic Module B + Module C Compilation Facade (for handoff export & live Studio inspection).
 */
export function compileDeliveryWorkflowSync(spec, options = {}) {
  const guidancePack = options.guidancePack ?? spec?.guidancePack ?? null;
  const processPlan = compileProcessPlan(spec, { ...options, guidancePack });
  const decomposition = decomposeTasks(spec, processPlan, { guidancePack });
  const graph = resolveDependencies(decomposition.tasks, { spec, guidancePack });
  const routing = routeTasksSync(graph, {
    registry: options.registry,
    riskLevel: processPlan.characterization.riskLevel,
  });
  return finalizeWorkflow(spec, processPlan, decomposition, graph, routing, { ...options, guidancePack });
}

/**
 * Unified Module B + Module C Compilation Facade (supports async LLM judge & reverse decomposition).
 */
export async function compileDeliveryWorkflow(spec, options = {}) {
  const guidancePack = options.guidancePack ?? spec?.guidancePack ?? null;
  const processPlan = compileProcessPlan(spec, { ...options, guidancePack });
  const decomposition = decomposeTasks(spec, processPlan, { guidancePack });
  const graph = resolveDependencies(decomposition.tasks, { spec, guidancePack });
  const routing = await routeTasks(graph, {
    registry: options.registry,
    riskLevel: processPlan.characterization.riskLevel,
    judge: options.judge,
  });
  return finalizeWorkflow(spec, processPlan, decomposition, graph, routing, { ...options, guidancePack });
}
