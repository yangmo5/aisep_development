// AISEP Module B: Process Planning (Project Characterization -> Methodology Selection -> Process Plan)
// Directly derived from formal AISEP-RDL M = <R, S, C, Q, I, K, A, P> (zero keyword guesswork).
// Zero external dependencies, zero domain literals.

import { COMPONENT_CATALOG, METHODOLOGY_CATALOG } from './catalogs.mjs';

const list = v => (Array.isArray(v) ? v : []);
const MAX_METHODOLOGY_GUIDANCE_BOOST = 2;

function collectExprEntities(expr, out = new Set()) {
  if (!Array.isArray(expr) || !expr.length) return out;
  const [op, arg1] = expr;
  if ((op === 'exists' || op === 'count' || op === 'sum') && typeof arg1 === 'string') out.add(arg1);
  for (let i = 1; i < expr.length; i++) collectExprEntities(expr[i], out);
  return out;
}

export function analyzeFormalMetrics(spec = {}) {
  const c = spec.contract ?? spec;
  const roles = list(c.roles);
  const entities = list(c.entities);
  const commands = list(c.commands);
  const queries = list(c.queries);
  const invariants = list(c.invariants);
  const qualityContracts = list(c.qualityContracts);
  const scenarios = list(c.scenarios);
  const gaps = list(c.gaps);
  const subsystems = list(spec.presentation?.subsystems);
  const views = list(spec.presentation?.views);

  let refFieldCount = 0;
  let enumFieldCount = 0;
  for (const ent of entities) {
    for (const f of list(ent.fields)) {
      if (typeof f.type === 'string' && f.type.startsWith('ref(')) refFieldCount++;
      if (f.type === 'enum') enumFieldCount++;
    }
  }

  let crossEntityCommandCount = 0;
  let externCount = 0;
  for (const cmd of commands) {
    if (cmd.impl?.extern) externCount++;
    const touched = new Set();
    if (cmd.target?.entity) touched.add(cmd.target.entity);
    for (const eff of list(cmd.effects)) if (eff?.entity) touched.add(eff.entity);
    for (const ref of collectExprEntities(cmd.guard)) touched.add(ref);
    if (touched.size >= 2) crossEntityCommandCount++;
  }
  for (const q of queries) if (q.impl?.extern) externCount++;

  return {
    roles: roles.length,
    entities: entities.length,
    commands: commands.length,
    queries: queries.length,
    invariants: invariants.length,
    qualityContracts: qualityContracts.length,
    scenarios: scenarios.length,
    gaps: gaps.length,
    subsystems: subsystems.length,
    views: views.length,
    refFields: refFieldCount,
    enumFields: enumFieldCount,
    crossEntityCommands: crossEntityCommandCount,
    externCount,
  };
}

/**
 * 7-Dimensional Project Characterization (Module B Step 1), computed deterministically from M.
 */
export function characterizeProject(spec = {}, options = {}) {
  const m = analyzeFormalMetrics(spec);
  const versionNumber = Number.isInteger(spec.number) ? spec.number : 1;
  const primaryNature = versionNumber > 1 ? 'enhancement' : 'new_build';

  const secondaryNatures = [];
  if (m.subsystems >= 2) secondaryNatures.push('multi_subsystem');
  if (m.roles >= 2) secondaryNatures.push('access_control');
  if (m.enumFields >= 1 || m.crossEntityCommands >= 1) secondaryNatures.push('workflow_state_machine');
  if (m.crossEntityCommands >= 1 || m.refFields >= 1) secondaryNatures.push('cross_entity_coupling');
  if (m.externCount >= 1) secondaryNatures.push('sandbox_extension');
  if (m.qualityContracts >= 1) secondaryNatures.push('quality_governed');

  const systemType = m.subsystems >= 2 || m.entities >= 4
    ? 'enterprise_platform'
    : m.enumFields >= 1 || m.crossEntityCommands >= 1
      ? 'workflow_system'
      : m.entities >= 2
        ? 'data_management_app'
        : 'lightweight_tool';

  const complexityTier = (m.subsystems >= 2 || m.entities >= 4 || m.commands >= 7)
    ? 'enterprise'
    : (m.entities >= 2 || m.roles >= 2 || m.invariants >= 2)
      ? 'standard'
      : 'compact';

  let riskScore = 0;
  if (m.roles >= 3) riskScore += 2; else if (m.roles >= 2) riskScore += 1;
  if (m.crossEntityCommands >= 1) riskScore += 2;
  if (m.invariants >= 3) riskScore += 1;
  if (m.externCount >= 1) riskScore += 2;
  if (versionNumber > 1) riskScore += 1;
  if (m.qualityContracts >= 1) riskScore += 1;
  const riskLevel = riskScore >= 5 ? 'high' : riskScore >= 2 ? 'medium' : 'low';

  const unresolvedCount = Number(options.unresolvedExpectations ?? 0);
  const ambiguityLevel = (m.gaps > 0 || unresolvedCount > 0)
    ? 'high'
    : (m.scenarios === 0 ? 'medium' : 'low');

  const integrationLevel = m.externCount > 0 ? 'sandbox_extern' : 'none';
  const deliveryContext = m.roles >= 2 ? 'internal_multi_role' : 'single_operator_desktop';

  return {
    primaryNature,
    secondaryNatures,
    systemType,
    complexityTier,
    deliveryContext,
    riskLevel,
    ambiguityLevel,
    integrationLevel,
    metrics: m,
  };
}

function bindStagePractices(stages, guidancePack) {
  const stageByComponent = new Map(COMPONENT_CATALOG.map(c => [c.id, c.stage]));
  const matchedTemplates = list(guidancePack?.layers?.L2?.matchedTemplates);
  const matchedPractices = list(guidancePack?.layers?.L2?.matchedPractices).filter(p => p?.status !== 'excluded');
  const matchedUiPractices = list(guidancePack?.layers?.L2?.matchedUiPractices);
  const localRules = list(guidancePack?.layers?.L3?.localRules);
  const matchedCurated = list(guidancePack?.layers?.L4?.matchedCurated);

  const templateIds = new Set();
  const practiceIds = new Set();
  const titleById = new Map();

  for (const t of matchedTemplates) {
    const id = typeof t === 'string' ? t : t?.id;
    if (!id) continue;
    templateIds.add(id);
    if (typeof t === 'object' && t.title) titleById.set(id, t.title);
  }
  for (const p of [...matchedPractices, ...matchedUiPractices, ...localRules, ...matchedCurated]) {
    const id = typeof p === 'string' ? p : p?.id;
    if (!id) continue;
    practiceIds.add(id);
    if (typeof p === 'object' && p.title) titleById.set(id, p.title);
  }

  const buckets = new Map();
  for (const stage of stages) {
    buckets.set(stage, {
      stage,
      templates: new Set(),
      practices: new Set(),
      sourceIds: new Set(),
      items: [],
      seenKeys: new Set(),
    });
  }

  const boundAnywhere = new Set();
  const addBinding = (stage, { sourceId, kind, title = null, component = null }) => {
    const sid = typeof sourceId === 'string' ? sourceId.trim() : '';
    if (!sid || !buckets.has(stage)) return;
    const bucket = buckets.get(stage);
    bucket.sourceIds.add(sid);
    boundAnywhere.add(sid);
    const isPracticeKind = kind === 'practice' || kind === 'ui_practice' || kind === 'local_adaptation' || kind === 'curated_practice';
    if (practiceIds.has(sid) || (isPracticeKind && !templateIds.has(sid))) {
      bucket.practices.add(sid);
    } else {
      bucket.templates.add(sid);
    }
    const itemKey = `${kind}:${sid}:${component ?? ''}`;
    if (!bucket.seenKeys.has(itemKey)) {
      bucket.seenKeys.add(itemKey);
      const resolvedTitle = title || titleById.get(sid) || null;
      bucket.items.push({
        sourceId: sid,
        kind,
        ...(resolvedTitle ? { title: resolvedTitle } : {}),
        ...(component ? { component } : {}),
      });
    }
  };

  const slices = guidancePack?.slices ?? {};
  const processHints = slices.processHints ?? {};

  for (const item of list(slices.intakeChecks)) {
    addBinding('requirement', { sourceId: item?.sourceId, kind: 'intake_check' });
  }
  for (const item of list(slices.contractRules)) {
    addBinding('requirement', { sourceId: item?.sourceId, kind: 'contract_rule' });
    if (item?.kind === 'rule' || item?.kind === 'boundary') {
      addBinding('architecture', { sourceId: item?.sourceId, kind: 'contract_rule' });
    }
  }
  for (const item of list(slices.verificationChecks)) {
    addBinding('verification', { sourceId: item?.sourceId, kind: 'verification_check' });
  }
  for (const pat of list(slices.uiHints?.patterns)) {
    const id = typeof pat === 'string' ? pat : pat?.id;
    addBinding('implementation', { sourceId: id, kind: 'ui_practice' });
  }
  for (const sig of list(processHints.methodologySignals)) {
    addBinding('requirement', { sourceId: sig?.sourceId, kind: 'methodology_signal' });
  }
  if (processHints.taskCriteriaByComponent && typeof processHints.taskCriteriaByComponent === 'object') {
    for (const [compId, entries] of Object.entries(processHints.taskCriteriaByComponent)) {
      const stage = stageByComponent.get(compId);
      if (!stage) continue;
      for (const entry of list(entries)) {
        addBinding(stage, { sourceId: entry?.sourceId, kind: 'task_criterion', component: compId });
      }
    }
  }
  for (const edge of list(processHints.templateEdges)) {
    const targetStage = stageByComponent.get(edge?.targetComponent) ?? stageByComponent.get(edge?.sourceComponent);
    if (targetStage) {
      addBinding(targetStage, { sourceId: edge?.sourceId, kind: 'template_edge', component: edge?.targetComponent ?? edge?.sourceComponent ?? null });
    }
  }
  for (const ev of list(processHints.deliveryEvidence)) {
    addBinding('verification', { sourceId: ev?.sourceId, kind: 'delivery_evidence' });
    addBinding('delivery', { sourceId: ev?.sourceId, kind: 'delivery_evidence' });
  }
  for (const p of matchedPractices) {
    addBinding('requirement', { sourceId: p?.id, kind: 'practice', title: p?.title });
  }
  for (const p of matchedUiPractices) {
    addBinding('implementation', { sourceId: p?.id, kind: 'ui_practice', title: p?.title });
  }
  for (const r of localRules) {
    addBinding('requirement', { sourceId: r?.id, kind: 'local_adaptation', title: r?.title });
  }
  for (const c of matchedCurated) {
    addBinding('requirement', { sourceId: c?.id, kind: 'curated_practice', title: c?.title });
  }
  for (const t of matchedTemplates) {
    const id = typeof t === 'string' ? t : t?.id;
    if (!id || boundAnywhere.has(id)) continue;
    const fallbackStage = t?.layer === 'module-bc' && buckets.has('delivery') ? 'delivery' : 'requirement';
    addBinding(fallbackStage, { sourceId: id, kind: 'template', title: t?.title });
  }

  return [...buckets.values()].map(b => ({
    stage: b.stage,
    templates: [...b.templates],
    practices: [...b.practices],
    sourceIds: [...b.sourceIds],
    items: b.items,
  }));
}

/**
 * Controlled Methodology Selector (Module B Step 2): auditable deterministic scoring over METHODOLOGY_CATALOG.
 */
export function selectMethodology(characterization, { guidancePack = null } = {}) {
  const methodologySignals = list(guidancePack?.slices?.processHints?.methodologySignals);
  const scores = [];
  for (const meth of METHODOLOGY_CATALOG) {
    let score = 0;
    const reasons = [];
    if (meth.id === 'prototype_first') {
      if (characterization.complexityTier === 'compact') { score += 4; reasons.push('compact_scope'); }
      if (characterization.ambiguityLevel !== 'low') { score += 3; reasons.push('clarification_needed'); }
      if (characterization.riskLevel === 'low') { score += 2; reasons.push('low_risk_fast_loop'); }
    } else if (meth.id === 'iterative_incremental') {
      if (characterization.complexityTier === 'standard') { score += 4; reasons.push('standard_modular_scope'); }
      if (characterization.primaryNature === 'enhancement') { score += 3; reasons.push('incremental_revision'); }
      if (characterization.systemType === 'workflow_system') { score += 2; reasons.push('workflow_system'); }
    } else if (meth.id === 'v_model') {
      if (characterization.riskLevel === 'high' && characterization.ambiguityLevel === 'low') { score += 4; reasons.push('high_risk_low_ambiguity'); }
      if (characterization.secondaryNatures.includes('access_control')) { score += 2; reasons.push('strict_authz_verification'); }
      if (characterization.secondaryNatures.includes('quality_governed')) { score += 2; reasons.push('quality_contracts_present'); }
    } else if (meth.id === 'hybrid_iterative_v_model') {
      if (characterization.complexityTier === 'enterprise') { score += 5; reasons.push('enterprise_multi_subsystem'); }
      if (characterization.riskLevel === 'high') { score += 3; reasons.push('high_risk_paired_checks'); }
      if (characterization.primaryNature === 'enhancement') { score += 2; reasons.push('regression_preserving_upgrade'); }
      if (characterization.secondaryNatures.includes('cross_entity_coupling')) { score += 2; reasons.push('cross_entity_coupling'); }
    }

    if (methodologySignals.length) {
      let appliedBoost = 0;
      for (const sig of methodologySignals) {
        if (sig?.methodologyId !== meth.id) continue;
        const raw = Number(sig.boost ?? 1);
        if (!Number.isFinite(raw) || raw <= 0) continue;
        const remaining = MAX_METHODOLOGY_GUIDANCE_BOOST - appliedBoost;
        if (remaining <= 0) break;
        const delta = Math.min(remaining, raw);
        appliedBoost += delta;
        score += delta;
        const reasonTag = `template_guidance:${sig.sourceId || 'pack'}`;
        if (!reasons.includes(reasonTag)) reasons.push(reasonTag);
      }
    }

    scores.push({ id: meth.id, label: meth.label, labelZh: meth.labelZh, family: meth.family, score, reasons, catalog: meth });
  }

  scores.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const winner = scores[0];
  return {
    selectedId: winner.id,
    label: winner.label,
    labelZh: winner.labelZh,
    family: winner.family,
    rationale: winner.reasons,
    stages: winner.catalog.stages,
    gates: winner.catalog.gates,
    ranking: scores.map(({ id, label, score, reasons }) => ({ id, label, score, reasons })),
  };
}

/**
 * Compiles the full Module B Process Plan from a confirmed AISEP-RDL specification.
 */
export function compileProcessPlan(spec = {}, options = {}) {
  const guidancePack = options.guidancePack ?? spec?.guidancePack ?? null;
  const characterization = characterizeProject(spec, options);
  const methodology = selectMethodology(characterization, { guidancePack });
  const matchedTemplates = guidancePack
    ? list(guidancePack.layers?.L2?.matchedTemplates)
        .map(t => (typeof t === 'string' ? t : t?.id))
        .filter(Boolean)
    : [];

  return {
    version: 'aisep-process-plan/1',
    specVersion: Number.isInteger(spec.number) ? spec.number : 1,
    characterization,
    methodology,
    stages: methodology.stages,
    gates: methodology.gates,
    ...(guidancePack ? {
      boundPractices: bindStagePractices(methodology.stages, guidancePack),
      guidanceProvenance: {
        packHash: guidancePack.packHash ?? null,
        round: Number.isInteger(guidancePack.round) ? guidancePack.round : 0,
        matchedTemplates,
      },
    } : {}),
  };
}
