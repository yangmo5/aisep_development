// AISEP Module C §3.5: Task Decomposer — Paper Eq. (16)-(17)
// T = Decompose(M, T_p, L), Gamma subseteq B_M x T (100% declared identifier coverage).
// t_i = <id_i, stage_i, B_i, In_i, Out_i, Acc_i, OwnerHint_i, DepHint_i>
// Zero external dependencies, zero domain literals.

import { COMPONENT_CATALOG } from './catalogs.mjs';
import { analyzeFormalMetrics } from './process-planner.mjs';

const list = v => (Array.isArray(v) ? v : []);

/**
 * Extracts B_M: the stable set of requirement object identifiers across M = <R, S, C, Q, I, K, A, P>.
 */
export function extractRequirementObjects(spec = {}) {
  const c = spec.contract ?? spec;
  const objects = [];
  for (const r of list(c.roles)) objects.push({ id: `R:${r}`, category: 'R', rawId: r });
  for (const e of list(c.entities)) objects.push({ id: `S:${e.id}`, category: 'S', rawId: e.id });
  for (const cmd of list(c.commands)) objects.push({ id: `C:${cmd.id}`, category: 'C', rawId: cmd.id });
  for (const q of list(c.queries)) objects.push({ id: `Q:${q.id}`, category: 'Q', rawId: q.id });
  for (const inv of list(c.invariants)) objects.push({ id: `I:${inv.id}`, category: 'I', rawId: inv.id });
  for (const k of list(c.qualityContracts)) objects.push({ id: `K:${k.id}`, category: 'K', rawId: k.id });
  for (const a of list(c.scenarios)) objects.push({ id: `A:${a.id}`, category: 'A', rawId: a.id });
  for (const v of list(spec.presentation?.views)) if (v?.id) objects.push({ id: `P:${v.id}`, category: 'P', rawId: v.id });
  return objects;
}

function evaluateCondition(condition, metrics) {
  switch (condition) {
    case 'multiEntityOrInvariants': return metrics.entities >= 2 || metrics.invariants >= 2;
    case 'hasWorkflowOrCrossEntity': return metrics.enumFields >= 1 || metrics.crossEntityCommands >= 1;
    case 'hasMultiRole': return metrics.roles >= 2;
    case 'hasExtern': return metrics.externCount >= 1;
    case 'hasSubsystems': return metrics.subsystems >= 2;
    case 'hasQualityOrMultiRole': return metrics.qualityContracts >= 1 || metrics.roles >= 2;
    default: return false;
  }
}

/**
 * Deterministic Component Selector from formal M: keeps simple specs lean and scales cleanly to large ERPs.
 */
export function selectComponents(spec = {}, processPlan = null) {
  const metrics = processPlan?.characterization?.metrics ?? analyzeFormalMetrics(spec);
  const selected = [];
  const dropped = [];
  for (const comp of COMPONENT_CATALOG) {
    if (comp.status === 'required') {
      selected.push({ component: comp, reason: 'required_core' });
    } else {
      const hit = evaluateCondition(comp.activateWhen, metrics);
      if (hit) selected.push({ component: comp, reason: `activated:${comp.activateWhen}` });
      else dropped.push({ id: comp.id, taskTemplate: comp.taskTemplate, reason: `not_needed:${comp.activateWhen}` });
    }
  }
  return { selected, dropped, metrics };
}

function mapRequirementRefs(compId, objects) {
  const byCat = cat => objects.filter(o => o.category === cat).map(o => o.id);
  const all = () => objects.map(o => o.id);
  switch (compId) {
    case 'REQ-SPEC': return all();
    case 'ARCH-DOMAIN': return [...byCat('S'), ...byCat('I')];
    case 'ARCH-WORKFLOW': return [...byCat('C'), ...byCat('S')];
    case 'ARCH-SECURITY': return [...byCat('R'), ...byCat('C'), ...byCat('Q')];
    case 'BE-STORAGE': return [...byCat('S'), ...byCat('I')];
    case 'BE-ENGINE': return [...byCat('C'), ...byCat('Q'), ...byCat('I')];
    case 'BE-AUTHZ': return [...byCat('R'), ...byCat('Q'), ...byCat('C')];
    case 'BE-EXTERN': return [...byCat('C'), ...byCat('Q')];
    case 'UI-WORKSPACE': return [...byCat('P'), ...byCat('C'), ...byCat('Q')];
    case 'UI-SUBSYSTEMS': return [...byCat('P'), ...byCat('S')];
    case 'QA-SCENARIOS': return [...byCat('A'), ...byCat('C'), ...byCat('Q')];
    case 'QA-QUALITY': return [...byCat('K'), ...byCat('R'), ...byCat('A')];
    case 'ASM-SYSTEM': return all();
    default: return [];
  }
}

// A scenario is a usable design input only when the version already names
// its source, operations, actors and observable outcomes. A bare identifier
// is not a test, and a design is not itself an acceptance result.
function explicitScenarios(spec) {
  const contract = spec.contract ?? spec;
  const sources = new Set(list(contract.sources).map(item => item?.id));
  const commands = new Set(list(contract.commands).map(item => item?.id));
  const queries = new Set(list(contract.queries).map(item => item?.id));
  const roles = new Set(list(contract.roles));
  return list(contract.scenarios).filter(scenario =>
    typeof scenario?.id === 'string' && scenario.id && list(scenario.sources).length > 0 &&
    scenario.sources.every(id => sources.has(id)) && list(scenario.steps).length > 0 &&
    scenario.steps.every(step => step?.actor?.id && list(step.actor.roles).length > 0 &&
      step.actor.roles.every(role => roles.has(role)) &&
      step.expect && ['ok', 'invalid', 'denied', 'error'].includes(step.expect.status) &&
      ((step.command && !step.query && commands.has(step.command)) ||
       (step.query && !step.command && queries.has(step.query)))));
}

function applyMethodAdaptation(spec, processPlan, tasks, gamma) {
  const method = processPlan?.methodology?.selectedId ?? null;
  const paired = method === 'v_model' || method === 'hybrid_iterative_v_model';
  const scenarios = paired ? explicitScenarios(spec) : [];
  if (!paired || !scenarios.length) return { methodologyId: method, changes: [],
    reason: paired ? 'no_explicit_scenarios' : 'no_applicable_adaptation' };

  const refs = [...new Set(scenarios.flatMap(s => [`A:${s.id}`, ...s.steps.map(step =>
    step.command ? `C:${step.command}` : `Q:${step.query}`)]))];
  const operationRefs = new Set(refs.filter(ref => ref.startsWith('C:') || ref.startsWith('Q:')));
  const task = {
    id: 'TASK-REQ-V-ACCEPTANCE', component: 'REQ-VERIFICATION-DESIGN', stage: 'requirement',
    title: 'Design verification from explicit versioned scenarios',
    titleZh: '依据明确场景提前设计对应核验', taskType: 'requirements', granularity: 'deliverable_task',
    requirementRefs: refs, inputs: ['specification_baseline.json'], outputs: ['verification_design.json'],
    acceptanceCriteria: [
      'Map each listed scenario and its referenced operations to observable checks and the specification version.',
      'Identify checks requiring a later running-system or user observation; do not report the design as passed acceptance.',
    ],
    ownerHint: 'requirement_skill', companionSkills: ['requirement_skill'],
    dependencyHints: ['TASK-REQ-001'], selectionReason: 'v_model:explicit_scenarios',
    producesGates: ['verification_design_accepted'],
    methodologyEvidence: { template: 'v_model', scenarioIds: scenarios.map(s => s.id) },
    dependencyStatus: 'unresolved',
  };
  tasks.push(task);
  for (const ref of refs) gamma.push({ requirementId: ref, taskId: task.id });
  for (const candidate of tasks) {
    if (candidate.stage === 'implementation' && candidate.requirementRefs.some(ref => operationRefs.has(ref))) {
      candidate.dependencyHints.push(task.id);
      candidate.requiredGates = [...new Set([...(candidate.requiredGates ?? []), 'verification_design_accepted'])];
    }
    if (candidate.component === 'QA-SCENARIOS') {
      candidate.inputs.push(task.outputs[0]);
      candidate.dependencyHints.push(task.id);
      candidate.requiredGates = [...new Set([...(candidate.requiredGates ?? []), 'verification_design_accepted'])];
    }
  }
  return { methodologyId: method, changes: [{ taskId: task.id, output: task.outputs[0],
    gate: 'verification_design_accepted', reason: 'explicit_scenarios_early_verification_design',
    scenarioIds: scenarios.map(s => s.id) }] };
}

/**
 * Paper Eq. (16)-(17) Task Decomposer: emits deliverable-level task contracts with full Gamma traceability.
 */
export function decomposeTasks(spec = {}, processPlan = null, { guidancePack = null } = {}) {
  const effectiveGuidance = guidancePack ?? processPlan?.guidancePack ?? spec?.guidancePack ?? null;
  const criteriaByComponent = effectiveGuidance?.slices?.processHints?.taskCriteriaByComponent ?? null;
  const deliveryEvidence = list(effectiveGuidance?.slices?.processHints?.deliveryEvidence);

  const objects = extractRequirementObjects(spec);
  const selection = selectComponents(spec, processPlan);
  const activeTaskIds = new Set(selection.selected.map(s => s.component.taskTemplate));
  const producedArtifacts = new Set(['contract.json', 'presentation.json']);
  for (const { component } of selection.selected) {
    for (const out of component.outputs) producedArtifacts.add(out);
  }

  const tasks = [];
  const gamma = [];

  for (const { component, reason } of selection.selected) {
    const reqRefs = [...new Set(mapRequirementRefs(component.id, objects))];
    // Keep only inputs that exist either as external inputs or outputs of active tasks
    const inputs = component.inputs.filter(inp => producedArtifacts.has(inp));
    // Recompute dependency hints over active tasks only; assembly depends on every emitted dev & QA task
    let dependencyHints = component.dependsHint.filter(id => activeTaskIds.has(id));
    if (component.id === 'ASM-SYSTEM') {
      dependencyHints = selection.selected
        .map(s => s.component)
        .filter(c => c.stage === 'implementation' || c.stage === 'verification')
        .map(c => c.taskTemplate);
    }

    const acceptanceCriteria = [...component.acceptanceCriteria];
    const seenCriteria = new Set(acceptanceCriteria.map(item => String(item).trim()));
    const templateGuidanceRefs = [];

    const appendGuidanceItem = (entry) => {
      const text = typeof entry === 'string' ? entry.trim() : String(entry?.text ?? '').trim();
      if (!text) return false;
      const sourceId = typeof entry === 'object' && typeof entry?.sourceId === 'string' && entry.sourceId.trim()
        ? entry.sourceId.trim()
        : null;
      if (sourceId && !templateGuidanceRefs.includes(sourceId)) templateGuidanceRefs.push(sourceId);
      if (seenCriteria.has(text)) return false;
      seenCriteria.add(text);
      acceptanceCriteria.push(text);
      return true;
    };

    if (criteriaByComponent && typeof criteriaByComponent === 'object') {
      for (const entry of list(criteriaByComponent[component.id])) {
        appendGuidanceItem(entry);
      }
    }

    if ((component.id === 'ASM-SYSTEM' || component.id === 'QA-SCENARIOS') && deliveryEvidence.length) {
      let addedEvidence = 0;
      for (const entry of deliveryEvidence) {
        if (addedEvidence >= 3) break;
        if (appendGuidanceItem(entry)) addedEvidence++;
      }
    }

    const task = {
      id: component.taskTemplate,
      component: component.id,
      stage: component.stage,
      title: component.title,
      titleZh: component.titleZh,
      taskType: component.taskType,
      granularity: 'deliverable_task',
      requirementRefs: reqRefs,
      inputs,
      outputs: [...component.outputs],
      acceptanceCriteria,
      ...(templateGuidanceRefs.length ? { templateGuidanceRefs } : {}),
      ownerHint: component.ownerHint,
      companionSkills: [...component.companionSkills],
      dependencyHints: [...new Set(dependencyHints)],
      ...(component.resourceGroup && { resourceGroup: component.resourceGroup }),
      selectionReason: reason,
      dependencyStatus: 'unresolved',
    };
    tasks.push(task);

    for (const b of reqRefs) {
      gamma.push({ requirementId: b, taskId: task.id });
    }
  }

  const methodAdaptation = applyMethodAdaptation(spec, processPlan, tasks, gamma);
  const coveredSet = new Set(gamma.map(pair => pair.requirementId));
  const uncovered = objects.map(o => o.id).filter(id => !coveredSet.has(id));

  return {
    version: 'aisep-task-nodes/1',
    componentSelection: {
      activeCount: selection.selected.length,
      droppedCount: selection.dropped.length,
      active: selection.selected.map(s => ({ id: s.component.id, taskId: s.component.taskTemplate, reason: s.reason })),
      dropped: selection.dropped,
    },
    methodAdaptation,
    requirementObjects: objects,
    tasks,
    traceabilityGamma: gamma,
    coverage: {
      totalObjects: objects.length,
      coveredObjects: coveredSet.size,
      uncoveredObjects: uncovered,
      ratio: objects.length ? Number((coveredSet.size / objects.length).toFixed(4)) : 1,
    },
  };
}
