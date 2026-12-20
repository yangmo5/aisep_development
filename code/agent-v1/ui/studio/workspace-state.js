export const list = value => Array.isArray(value) ? value : [];

export function sameStudioWorking(left, right) {
  return Boolean(left && right && left.revision === right.revision && left.hash && left.hash === right.hash);
}

export const CANVAS_TAB_IDS = Object.freeze(['prototype', 'understanding', 'dsl', 'build', 'app']);
const LEGACY_CANVAS_TABS = Object.freeze({development: 'build'});

export function studioRoute(params) {
  const stage = params.get('stage');
  const view = params.get('view');
  const dock = params.get('dock');
  const details = ['deps', 'requirements', 'knowledge', 'legacy', 'task'];
  const detailByView = {dependencies: 'deps', knowledge: 'knowledge', spec: 'requirements'};
  const detail = [params.get('detail'), stage === 'prototype' ? dock : '', detailByView[view]].find(value => details.includes(value)) || '';
  const review = params.get('review') === 'scope' || stage === 'spec' || view === 'handoff';
  const requested = params.get('tab');
  // A stored or linked `development` tab belongs to the retired combined engineering
  // canvas; it maps to Build without discarding the rest of the project session.
  const tab = CANVAS_TAB_IDS.includes(requested) ? requested
    : LEGACY_CANVAS_TABS[requested] ?? (view === 'dsl' || (stage === 'prototype' && dock === 'dsl') || detail && detail !== 'legacy' ? 'dsl' : 'prototype');
  return {tab, review, detail};
}

export function currentStudioRelease(view, releases) {
  const working = view?.workingDraft;
  return list(releases?.versions).find(({confirmation,needsReview}) => !needsReview&&sameStudioWorking(working, {
    revision: confirmation?.workingRevision,
    hash: confirmation?.workingHash,
  })) ?? null;
}

export function projectStudioTasks(view, releases, turns = []) {
  if (!view) return [];
  const tasks = new Map();
  const add = task => {
    const key = JSON.stringify([task.action, task.target]);
    if (!tasks.has(key)) tasks.set(key, task);
  };
  for (const task of list(view.tasks)) {
    const actions = list(task.actions);
    for (const action of actions.length ? actions : [{action: task.kind}]) {
      const name = action.action || action.id || task.kind;
      const payload = action.payload || {};
      const id = task.target?.id || task.requirementId || task.id;
      const requirementId = payload.requirementId || task.requirementId || id;
      const route = name === 'review-source' && payload.obligationId ? 'source'
        : name === 'open-decision' ? 'decision' : 'engineering';
      const label = name === 'review-source' && route === 'engineering' ? 'This requirement has no source obligation to review.'
        : name === 'accept-baseline' ? 'The engineering baseline records stage artifacts. Confirm requirements in the review panel.' : task.reason;
      add({...task, route, action: name, payload, requirementId, reason: label,
        target: route === 'source' ? payload.obligationId : route === 'decision' ? payload.decisionId || id : id || name,
        title: name === 'accept-baseline' ? 'Accept engineering baseline' : task.title,
        priority: route === 'source' || name === 'review-source' ? 0 : route === 'decision' ? 1
          : name === 'open-change-preview' ? 2 : 3});
    }
  }
  for (const decision of list(view.decisions).filter(item => ['undecided', 'replaced'].includes(item.status))) {
    add({route: 'decision', action: 'open-decision', target: decision.id, title: decision.title,
      reason: 'The business policy has not been decided.', priority: 1});
  }
  const adopted = new Set(list(turns).filter(turn => turn.status === 'adopted').map(turn => turn.result?.candidateId));
  for (const turn of list(turns).filter(turn => turn.status === 'candidate' && !adopted.has(turn.requestId))) {
    const basis = turn.result?.generation ?? turn.result?.preview?.generation;
    const stale = basis && !sameStudioWorking(view.workingDraft, {revision: basis.workingRevision, hash: basis.workingHash});
    add({route: 'candidate', action: 'inspect-candidate', target: turn.requestId, title: 'Review changes',
      reason: stale ? 'This candidate uses an earlier working revision. Historical differences remain available.' : 'Compare the current working version, candidate and affected operations.',
      priority: 2, turn});
  }
  if (sameStudioWorking(view.workingDraft, releases?.working) && !currentStudioRelease(view, releases)) {
    add({route: 'release', action: 'open-release', target: 'working', title: 'Confirm requirements', priority: 4,
      reason: releases.contract ? 'Review scope, sources, access and acceptance before confirming the specification.' : 'Review the current scope and prepare independent acceptance.'});
  }
  return [...tasks.values()].sort((left, right) => left.priority - right.priority);
}

export function studioTrialOrigin(trial) {
  const working = trial?.continuedFrom?.working;
  return Number.isInteger(working?.revision) ? `Working revision r${working.revision}` : '';
}

export function studioTrialStatus(view, trial, locale='en') {
  const zh = locale==='zh-CN';
  if (sameStudioWorking(view?.workingDraft, trial?.working ?? (trial?.version && {
    revision: trial.version.workingRevision, hash: trial.version.workingHash,
  }))) {
    const origin = studioTrialOrigin(trial);
    if (origin) return zh ? `沿用工作版 r${trial.continuedFrom.working.revision} 的试用记录` : `Simulation continued from ${origin}`;
    const operations = list(trial.history).filter(item => ['command', 'query'].includes(item.kind)).length;
    if (operations) return zh ? `已记录 ${operations} 次试用操作` : `${operations} simulated ${operations === 1 ? 'operation' : 'operations'} recorded`;
  }
  return [...list(view?.scenarios), ...list(view?.prototype?.scenarios)].some(item => item.available !== false) ? (zh?'可以试用':'Ready to try') : '';
}

export function studioReadback(view, trial) {
  const requirements = list(view?.requirements);
  const scenarios = list(view?.scenarios).filter(item => item.available !== false);
  const roles = sameStudioWorking(view?.workingDraft, trial?.working) ? list(trial.roles) : [];
  const limited = values => [...new Set(values.filter(Boolean))].slice(0, 3);
  return [
    ['Business scope', limited([view?.space?.scopeDescription, ...list(view?.capabilities).map(item => item.name)])],
    ['Roles', limited(roles.map(role => role.name || role.label))],
    ['Conditions and operations', limited([...requirements.map(item => item.fields?.condition), ...scenarios.map(item => item.title)])],
    ['Saved state and changes', limited(requirements.filter(item => /保存|记录|回看|写入|更新/.test(item.statement || '')).map(item => item.interpretation?.text || item.statement))],
    ['Refusals and exceptions', limited([...requirements.flatMap(item => list(item.fields?.exceptions)), ...scenarios.flatMap(item => list(item.candidates).flatMap(candidate => list(candidate.steps)
      .filter(step => ['denied', 'rejected'].includes(step.status)).map(step => step.label)))])],
  ];
}

export function studioTrialExplanation(reasonCodes) {
  const codes = list(reasonCodes);
  if (codes.includes('RECORD_SCOPE_UNDECIDABLE')) return 'The current simulated identity cannot determine record access. The operation was not performed.';
  if (codes.includes('RECORD_SCOPE_DENIED')) return 'The record is outside the current simulated identity\'s permitted scope.';
  if (codes.includes('ROLE_DENIED')) return 'The current trial role is not authorized to perform this operation.';
  return '';
}

// Review is a temporary canvas view. Keep the underlying tab for Back, Escape and reload.
export function canvasNavigation({tab,review},canReview,phase) {
  const pane = review && canReview ? 'review' : tab;
  const selected = pane === 'review' ? 'understanding' : tab;
  const promoted = ['development','verification'].includes(phase) ? 'build' : phase === 'delivered' ? 'app' : null;
  const tabs = CANVAS_TAB_IDS.filter(id=>['prototype',selected,promoted].includes(id));
  return {pane,selected,tabs,more:CANVAS_TAB_IDS.filter(id=>!tabs.includes(id))};
}
