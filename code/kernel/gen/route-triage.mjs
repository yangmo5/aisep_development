import { parseUnique } from '../parse-unique.mjs';
import { localRuleContext } from './route-turn.mjs';

const routes = new Set(['direct', 'clarify', 'plan', 'rule', 'structure']);
const efforts = new Set(['off', 'low', 'high', 'max']);
const prompt = `判断本轮需求应怎样继续。结合 text 原话、实际回答、已有契约、点选引用、可用能力与数据证据；点选只定位，不能据此推断只改外观。historyScope.recordScope 为 trial 时统计的是试用记录，不代表真实业务存量；unknown 不是空库，总记录数也不等于受影响或在途数。问题预设、推荐和未选项不是用户决定。
区分只读、纯样式、规则、结构、重大分歧和需要方案审阅的变更。只为影响结果且尚未解决的业务选择澄清；需要方案审阅时仍须用户批准。不得把回答或建议视作批准。给出一个可公开核对的简短理由，不输出内部推理。
返回 JSON：{"route":"direct|clarify|plan|rule|structure","plan":true或false,"boost":true或false,"reason":"简短理由"}。plan 表示后续是否需要方案，clarify 可与 plan 同时为真。`;

export async function triageTurn({ ask, text, previous, selection, selectedTarget, answers, historyScope, attachmentsContext, priorFailure, effort, ledger }) {
  const handle = ledger?.begin({
    lane: previous ? 'lane-3-local-rule' : 'lane-4-structural', agent: 'coordinator', kind: 'route',
    edgeType: 'artifact', summary: 'Assessing a consequential or uncertain turn.',
  });
  const data = {
    text,
    ...(previous?.contract && { previous: localRuleContext(previous) }),
    ...(selection && { selection }), ...(selectedTarget && { selectedTarget }),
    ...(answers && Object.keys(answers).length && answers),
    ...(historyScope && { historyScope }),
    ...(Array.isArray(attachmentsContext) && attachmentsContext.length && { attachments: attachmentsContext }),
    ...(priorFailure && { priorFailure }),
    capabilities: ['clarify', 'plan', 'verify', 'render', 'preserve'],
  };
  let raw;
  try {
    raw = await ask('triage', prompt, data, 0, {
      effort: efforts.has(effort) ? effort : 'off', lockEffort: true, responseFormat: 'json_object',
      onCallEnd: facts => handle?.addUsage(facts),
    });
  } catch (error) {
    handle?.finish({ status: 'failed', summary: 'Triage call failed; the turn remains recoverable.' });
    throw error;
  }
  let value;
  try { value = typeof raw === 'string' ? parseUnique(raw) : raw; } catch { /* fallback below */ }
  if (!value || typeof value !== 'object' || !routes.has(value.route) ||
      typeof value.plan !== 'boolean' || typeof value.boost !== 'boolean' ||
      typeof value.reason !== 'string' || !value.reason.trim() || /[<>\p{Cc}]/u.test(value.reason)) {
    handle?.finish({ status: 'failed', summary: 'Invalid triage result; retained the existing routing decision.' });
    return null;
  }
  return { route: value.route, plan: value.plan, boost: value.boost, reason: [...value.reason.trim()].slice(0, 200).join(''), handle };
}

export function applyTriage(previous, proposal, { enablePlanGate, approvedPlan, pendingPlanGate } = {}) {
  const triggerGrillMe = proposal.route === 'clarify';
  const triggerPlanGate = Boolean(!approvedPlan && (pendingPlanGate || (enablePlanGate && (previous.triggerPlanGate || proposal.plan || proposal.route === 'plan'))));
  const triggerBoost = proposal.boost;
  const activeStrategies = [triggerGrillMe && 'grill-me', triggerPlanGate && 'plan', triggerBoost && 'boost'].filter(Boolean);
  const shape = triggerGrillMe ? 'clarify-gate' : triggerPlanGate ? 'plan-gate'
    : triggerBoost ? 'dynamic-dag' : proposal.route === 'direct' ? 'direct' : 'single-hop';
  const changed = shape !== previous.shape || activeStrategies.join('|') !== previous.activeStrategies.join('|') ||
    (proposal.route === 'structure' && !previous.triggerBoost);
  const decision = { ...previous, source: 'model', semanticRoute: proposal.route, previousShape: previous.shape, shape,
    topology: triggerBoost ? 'boost_goal' : triggerGrillMe || triggerPlanGate ? 'focused' : previous.topology,
    activeStrategies, reasons: [proposal.reason], triggerGrillMe, triggerPlanGate, triggerBoost };
  proposal.handle?.finish({
    status: 'completed', strategyDecision: decision, edgeType: changed ? 'replan' : 'artifact', replanInserted: changed,
    summary: changed ? `Model triage selected ${proposal.route}; changed ${previous.shape} to ${shape}.`
      : `Model triage selected ${proposal.route}; retained ${shape}.`,
  });
  return decision;
}
