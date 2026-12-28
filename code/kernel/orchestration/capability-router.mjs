// AISEP Module C §3.7: Capability Router — Paper Eq. (21)-(22)
// Skills-only routing with deterministic rule scoring, feedback layer (similarCandidates),
// optional LLM judge + bounded <=2-round reverse decomposition, and honest bottom symbol (⊥) on miss.
// Zero external dependencies, zero domain literals.

import { CAPABILITY_REGISTRY } from './catalogs.mjs';

export const ROUTING_SCORE_HIGH = 4.0;
export const ROUTING_SCORE_LOW = 2.0;
export const RESOLVED_THRESHOLD = 2.5;
export const ROUTING_LOOP_MAX_ROUNDS = 2;

const list = v => (Array.isArray(v) ? v : []);

export function inferRiskTags(task = {}) {
  const hay = `${task.title ?? ''} ${task.taskType ?? ''} ${(task.outputs ?? []).join(' ')} ${task.stage ?? ''}`.toLowerCase();
  const tags = [];
  if (/auth|security|permission|role|isolation/.test(hay)) tags.push('security');
  if (/audit|log|trace/.test(hay)) tags.push('audit');
  if (/extern|integration|sandbox/.test(hay)) tags.push('integration');
  if (/workflow|state|guard|invariant/.test(hay)) tags.push('business_rule');
  if (/release|assembly|delivery/.test(hay)) tags.push('delivery');
  return tags;
}

/**
 * Deterministic rule score & hard compatibility check — Paper Eq. (21) E(t).
 */
export function scoreSkillForTask(task, skill, riskLevel = 'medium') {
  const matched = [];
  const missing = [];
  let score = 0;

  // Hard constraint check: risk_level_allowed
  const allowedRisks = list(skill.riskLevelAllowed);
  const riskCompatible = !allowedRisks.length || allowedRisks.includes(riskLevel);

  if (list(skill.canHandle).includes(task.taskType)) {
    score += 3.0;
    matched.push(`taskType:${task.taskType}`);
  } else {
    missing.push(`taskType:${task.taskType}`);
  }

  if (list(skill.supportsStages).includes(task.stage)) {
    score += 1.5;
    matched.push(`stage:${task.stage}`);
  } else {
    missing.push(`stage:${task.stage}`);
  }

  const taskOutputs = new Set(list(task.outputs));
  const overlap = list(skill.outputs).filter(o => taskOutputs.has(o));
  if (overlap.length > 0) {
    score += Math.min(2.0, overlap.length * 0.5);
    matched.push(`outputs:${overlap.join(',')}`);
  } else if (taskOutputs.size > 0) {
    missing.push(`outputs:${[...taskOutputs].slice(0, 2).join(',')}`);
  }

  const hintMatch = task.ownerHint === skill.id
    || list(skill.aliases).includes(task.ownerHint)
    || list(task.companionSkills).includes(skill.id);
  if (hintMatch) {
    score += 2.0;
    matched.push('ownerHint');
  }

  if (riskCompatible) {
    score += 0.5;
  } else {
    score -= 2.0;
    missing.push(`riskLevel:${riskLevel}`);
  }

  const band = score >= ROUTING_SCORE_HIGH ? 'strong' : score >= ROUTING_SCORE_LOW ? 'partial' : 'none';
  return {
    skillId: skill.id,
    label: skill.label,
    labelZh: skill.labelZh,
    skillPath: skill.skillPath ?? null,
    score: Number(score.toFixed(2)),
    band,
    compatible: riskCompatible && score >= RESOLVED_THRESHOLD,
    riskCompatible,
    whatMatches: matched,
    whatsMissing: missing,
  };
}

/**
 * Paper Eq. (22) deterministic TieBreak + feedback layer + bounded reverse decomposition.
 */
export async function routeSingleTask(task, {
  registry = CAPABILITY_REGISTRY,
  riskLevel = 'medium',
  judge = null,
  round = 0,
  maxRounds = ROUTING_LOOP_MAX_ROUNDS,
} = {}) {
  const scored = registry
    .map(skill => scoreSkillForTask(task, skill, riskLevel))
    .sort((a, b) => b.score - a.score || a.skillId.localeCompare(b.skillId));

  const riskTags = inferRiskTags(task);
  const eligible = scored.filter(c => c.compatible);

  // Optional LLM judge receives deterministic rule scores as evidence (never bypasses hard constraints)
  if (typeof judge === 'function') {
    const verdict = await judge(task, scored.slice(0, 6), { riskLevel, round });
    if (verdict?.decision === 'single' && verdict.skillId) {
      const picked = scored.find(s => s.skillId === verdict.skillId && s.riskCompatible);
      if (picked) {
        const fallback = eligible.find(s => s.skillId !== picked.skillId) ?? null;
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
          reason: verdict.reason || `LLM judge confirmed ${picked.skillId} (rule score ${picked.score}).`,
          evidence: { scorer: 'llm+rules', ruleBand: picked.band, matched: picked.whatMatches },
        };
      }
    }
    if (verdict?.decision === 'multi' && Array.isArray(verdict.subTasks) && verdict.subTasks.length >= 2 && round < maxRounds) {
      const subResults = [];
      for (let i = 0; i < verdict.subTasks.length; i++) {
        const sub = {
          ...task,
          ...verdict.subTasks[i],
          id: `${task.id}.S${i + 1}`,
        };
        subResults.push(await routeSingleTask(sub, { registry, riskLevel, judge, round: round + 1, maxRounds }));
      }
      const allResolved = subResults.every(r => r.status === 'resolved' || r.status === 'split');
      if (allResolved) {
        return {
          taskId: task.id,
          status: 'split',
          feasibility: 'split',
          owner: subResults[0].owner,
          ownerType: 'skill',
          skillPath: subResults[0].skillPath,
          subTasks: subResults,
          riskTags,
          reason: verdict.reason || `Reverse-decomposed into ${subResults.length} single-skill sub-tasks (round ${round + 1}).`,
          evidence: { scorer: 'llm+rules', reverseRounds: round + 1 },
        };
      }
    }
  }

  // Deterministic Eq. (22) selection with strict TieBreak on id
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

  // Honest bottom symbol ⊥ — never weaken task requirements to force a match
  const similarCandidates = scored
    .filter(c => c.score > 0)
    .slice(0, 3)
    .map(c => ({
      skillId: c.skillId,
      score: c.score,
      whatMatches: c.whatMatches,
      whatsMissing: c.whatsMissing,
      source: 'rules',
    }));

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
    suggestedAction: `Register or synthesize a skill covering taskType "${task.taskType}" in stage "${task.stage}".`,
    similarCandidates,
  };
}

/**
 * Routes every task in a resolved dependency graph to a registered skill or ⊥.
 */
export async function routeTasks(resolvedGraph, options = {}) {
  const tasks = list(resolvedGraph?.tasks);
  const routedTasks = [];
  for (const t of tasks) {
    routedTasks.push(await routeSingleTask(t, options));
  }

  const executable = routedTasks.filter(r => r.feasibility === 'execute').map(r => r.taskId);
  const split = routedTasks.filter(r => r.feasibility === 'split').map(r => r.taskId);
  const infeasible = routedTasks.filter(r => r.feasibility === 'infeasible').map(r => r.taskId);
  const uniqueSkills = [...new Set(routedTasks.flatMap(r => [
    ...(r.owner ? [r.owner] : []),
    ...list(r.subTasks).map(s => s.owner).filter(Boolean),
  ]))];

  return {
    version: 'aisep-routed-tasks/1',
    ok: infeasible.length === 0,
    routedTasks,
    uniqueSkills,
    feasibility: {
      allFeasible: infeasible.length === 0,
      executable,
      split,
      infeasible,
    },
    report: {
      total: routedTasks.length,
      resolved: executable.length + split.length,
      unresolved: infeasible.length,
    },
  };
}
