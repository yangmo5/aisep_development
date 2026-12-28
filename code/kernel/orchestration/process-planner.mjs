// AISEP Module B: Process Planning (Project Characterization -> Methodology Selection -> Process Plan)
// Directly derived from formal AISEP-RDL M = <R, S, C, Q, I, K, A, P> (zero keyword guesswork).
// Zero external dependencies, zero domain literals.

import { METHODOLOGY_CATALOG } from './catalogs.mjs';

const list = v => (Array.isArray(v) ? v : []);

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

/**
 * Controlled Methodology Selector (Module B Step 2): auditable deterministic scoring over METHODOLOGY_CATALOG.
 */
export function selectMethodology(characterization) {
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
  const characterization = characterizeProject(spec, options);
  const methodology = selectMethodology(characterization);
  return {
    version: 'aisep-process-plan/1',
    specVersion: Number.isInteger(spec.number) ? spec.number : 1,
    characterization,
    methodology,
    stages: methodology.stages,
    gates: methodology.gates,
  };
}
