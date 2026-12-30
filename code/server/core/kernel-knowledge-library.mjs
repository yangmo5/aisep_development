import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { practiceDisplay } from '../knowledge/practices.mjs';
import {
  computePracticeDiff,
  extractCandidateSuggestions,
  readCuratedLibraryState,
  readProjectAdaptations,
} from '../knowledge/practice-adaptation.mjs';
import { readOrAssembleGuidancePack } from '../knowledge/guidance-pack.mjs';
import { getTemplateCatalogSummary } from '../knowledge/template-index.mjs';
import { getUiPatternCatalog } from '../knowledge/ui-pattern-library.mjs';
import { fileHash } from '../../kernel/export/release-record.mjs';
import { items, libraryState } from './kernel-library-state.mjs';

const practiceFolder = new URL('../../software_engineering_templates/practices/', import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(name, practiceFolder), 'utf8'));
const { current, editions } = read('manifest.json');
const displayFields = ['title', 'scope', 'guidance', 'exceptions', 'check', 'basis'];
const fieldText = value => typeof value === 'string' ? value
  : Array.isArray(value) && value.every(item => typeof item === 'string') ? value.slice(0, 2) : undefined;
const published = Object.keys(editions).reverse().flatMap(version => read(`${version}.json`).map(entry => {
  const row = practiceDisplay(entry);
  return { id: row.id, version, reviewedOn: row.reviewedOn, hash: fileHash(JSON.stringify(entry)),
    source: `code/software_engineering_templates/practices/${version}.json`,
    ...Object.fromEntries(displayFields.map(key => [key, fieldText(row[key])])),
    sources: items(row.sources).map(({ label, url }) => ({ label, url })),
  };
}));

const uiSource = 'code/docs/ui/generated-app.md';
const uiDoc = readFileSync(new URL(`../../../${uiSource}`, import.meta.url), 'utf8');
const uiRules = readFileSync(new URL('../../kernel/gen/view-design.mjs', import.meta.url), 'utf8');
const uiRevision = fileHash(JSON.stringify([uiDoc, uiRules]));
const uiTranslations = {
  'role-handoff': ['角色交接', '写入可能影响另一角色可读取的记录，而执行者没有对应读取路径。',
    '执行者在操作旁看到回执，接收角色可核对自己获准读取的结果。', '在选择显示回执或记录之前，核对当前身份的实际读回。'],
  'first-entry': ['首笔录入', '新增动作无需指定目标，且有查询能标识新记录并将业务字段返回给执行角色。',
    '第一笔记录进入空工作区时，仍能辨认入口和结果。', '查询没有返回可见记录时，保留当前角色收到的反馈。'],
  'state-feedback': ['状态反馈', '更新设置了枚举字段，执行角色可以通过查询读回该记录上的字段。',
    '用可见的阶段名称表达结果，读者可以据此判断下一步。', '用于分类的字段可以直接显示它的值。'],
  'record-action': ['记录旁操作', '执行角色能读取操作目标和用于辨认它的字段。',
    '用户在操作旁就能辨认正在处理的记录。', '动作需要额外输入时，就地打开带标签的表单。'],
};
const uiPractices = [...uiDoc.matchAll(/^\| `([a-z-]+)` \| ([^|]*) \| ([^|]*) \| ([^|]*) \|$/gmu)]
  .flatMap(([, id, scope, basis, exceptions]) => {
    const translated = uiTranslations[id];
    if (!translated) return [];
    return [{ id, title: [translated[0], id.split('-').join(' ').replace(/^./u, c => c.toUpperCase())],
      scope: [translated[1], scope.trim()], basis: [translated[2], basis.trim()],
      exceptions: [translated[3], exceptions.trim()], category: 'ui', revision: uiRevision, source: uiSource,
      check: ['用对应角色在实际页面检查操作、结果反馈和读回。', 'Use the relevant role to check the action, feedback and readback in the real page.'] }];
  });
const catalog = { current, editions: Object.keys(editions).reverse(), entries: [...published, ...uiPractices] };

const ruleKinds = ['entities', 'commands', 'queries', 'invariants'];
const text = value => typeof value === 'string' && value.trim() ? value : undefined;
const group = turn => turn?.result?.intake ?? turn?.result?.clarification;
const parent = turn => turn.intakeRequestId ?? turn.feedbackRequestId;

function provenance(turns) {
  const origins = new Map();
  const remember = (value, data) => {
    if (!text(value)) return;
    let entries = origins.get(value);
    if (!entries) {
      entries = [];
      origins.set(value, entries);
    }
    entries.push(data);
  };
  for (const turn of turns) {
    const blocked = turn.status === 'blocked';
    if (!items(turn.answers).length) remember(turn.text, { requestId: turn.requestId, from: 'request', blocked });
    for (const answer of items(turn.answers)) remember(answer.text, { requestId: turn.requestId,
      from: 'answer', questionId: answer.questionId, blocked });
    if (items(turn.answers).length > 1) remember(turn.answers.map(a => a.text).join('\n'),
      { requestId: turn.requestId, from: 'submission', blocked });
  }
  return origins;
}

function resolveOrigin(entries, associated) {
  if (!entries?.length) return undefined;
  const nonBlocked = entries.filter(item => !item.blocked);
  const pool = nonBlocked.length ? nonBlocked : entries;
  const inRound = pool.filter(item => associated.has(item.requestId));
  const pick = list => {
    const requestIds = new Set(list.map(item => item.requestId));
    if (requestIds.size !== 1) return undefined;
    const { blocked, ...origin } = list[0];
    return origin;
  };
  return pick(inRound) ?? pick(pool);
}

function associatedRequestIds(turn, turns) {
  const associated = new Set([turn.requestId, parent(turn)].filter(Boolean));
  for (const stepId of items(turn.result?.preview?.steps)) {
    associated.add(stepId);
    const stepTurn = turns.find(row => row.requestId === stepId);
    if (stepTurn && parent(stepTurn)) associated.add(parent(stepTurn));
  }
  return associated;
}

function citationsFor(snapshot, versions, turns) {
  const position = turns.findIndex(turn => turn.requestId === snapshot.requestId);
  if (position === -1) return [];
  const associated = associatedRequestIds(turns[position], turns);
  const origins = provenance(turns.slice(0, position + 1));
  const sources = new Map(snapshot.contract.sources.map(({ id, text }) => [id, {
    id, text, origin: resolveOrigin(origins.get(text), associated),
  }]));
  const later = versions.slice(versions.indexOf(snapshot) + 1);
  return ruleKinds.flatMap(kind => snapshot.contract[kind].flatMap(rule => {
    const cited = items(rule.sources).map(id => sources.get(id)).filter(source => source?.origin);
    const currentTurn = cited.filter(source => associated.has(source.origin.requestId));
    if (!currentTurn.length) return [];
    let next;
    for (const revision of later) {
      const changed = revision.contract[kind].find(item => item.id === rule.id);
      const newTexts = items(changed?.sources).map(id => revision.contract.sources.find(source => source.id === id)?.text);
      const withoutSources = ({ sources, ...body }) => body;
      const change = !changed ? 'removed' : !isDeepStrictEqual(withoutSources(rule), withoutSources(changed)) ? 'modified'
        : currentTurn.some(source => !newTexts.includes(source.text)) ? 'citations' : undefined;
      if (change) { next = { requestId: revision.requestId, number: revision.number, change }; break; }
    }
    return [{ kind, id: rule.id, path: `${kind}.${rule.id}`, requestId: snapshot.requestId,
      number: snapshot.number, sources: currentTurn, ...(next && { next }) }];
  }));
}

function recommendations(owner, turn) {
  const questions = items(group(owner)?.questions);
  return questions.map(q => {
    const options = items(q.options).map(o => ({ id: o.id, text: text(o.text) ?? text(o.label) }));
    const matches = items(turn.answers).filter(a => a.questionId === q.id);
    const answer = q.id && matches.length === 1 && questions.filter(item => item.id === q.id).length === 1
      ? text(matches[0].text) : undefined;
    const sameText = answer ? options.filter(o => o.text === answer) : [];
    const first = q.recommendation?.optionId === options[0]?.id && options[0]?.id ? q.recommendation : null;
    const practice = first?.kind === 'practice' && text(first.practice?.id) ? {
      id: first.practice.id.replace(/^knowledge\.practice\./u, ''), version: first.practice.version, hash: first.practice.hash,
    } : undefined;
    return { id: q.id, text: text(q.text), options, ...(answer && { answer }),
      ...(sameText.length === 1 && { optionId: sameText[0].id }),
      ...(first && { recommendation: { optionId: first.optionId, kind: first.kind,
        reason: text(first.reason), ...(practice && { practice }) } }),
    };
  });
}

function buildModuleCoverage(pack, workflow) {
  const slices = pack?.slices ?? {};
  const intakeItems = items(slices.intakeChecks);
  const contractItems = items(slices.contractRules);
  const verifyItems = items(slices.verificationChecks);
  const uiHints = slices.uiHints ?? {};
  const uiGuidelines = items(uiHints.layoutGuidelines);
  const uiPatterns = items(uiHints.patterns);
  const processHints = slices.processHints ?? {};
  const signals = items(processHints.methodologySignals);
  const templateEdges = items(processHints.templateEdges);
  const criteriaByComponent = processHints.taskCriteriaByComponent && typeof processHints.taskCriteriaByComponent === 'object'
    ? processHints.taskCriteriaByComponent
    : {};
  const criteriaCount = Object.values(criteriaByComponent).reduce((sum, list) => sum + items(list).length, 0);
  const deliveryEvidence = items(processHints.deliveryEvidence);
  const workflowTemplateEdges = items(workflow?.graph?.edges).filter((edge) => edge?.family === 'template').length;

  return {
    intake: {
      id: 'module-a1',
      active: intakeItems.length > 0,
      count: intakeItems.length,
      items: intakeItems,
    },
    contract: {
      id: 'module-a2',
      active: contractItems.length > 0,
      count: contractItems.length,
      items: contractItems,
    },
    verification: {
      id: 'module-a3',
      active: verifyItems.length > 0,
      count: verifyItems.length,
      items: verifyItems,
    },
    ui: {
      id: 'module-a4',
      active: Boolean(uiHints.patternId || uiHints.themePreset || uiGuidelines.length || uiPatterns.length),
      count: uiGuidelines.length + uiPatterns.length + (uiHints.patternId ? 1 : 0),
      patternId: uiHints.patternId ?? null,
      layoutMode: uiHints.layoutMode ?? (uiHints.preservedLayout ? 'user-preserved' : 'suggested'),
      ...(uiHints.preservedLayout ? { preservedLayout: uiHints.preservedLayout } : {}),
      lockShell: uiHints.lockShell === true,
      themePreset: uiHints.themePreset ?? null,
      accent: uiHints.accent ?? null,
      density: uiHints.density ?? null,
      radius: uiHints.radius ?? null,
      navigationHint: uiHints.navigationHint ?? null,
      patterns: uiPatterns,
      items: uiGuidelines,
    },
    orchestration: {
      id: 'module-bc',
      active: signals.length > 0 || templateEdges.length > 0 || criteriaCount > 0 || deliveryEvidence.length > 0,
      count: signals.length + templateEdges.length + criteriaCount + deliveryEvidence.length,
      methodologySignals: signals,
      templateEdges,
      activeWorkflowTemplateEdges: workflowTemplateEdges,
      criteriaCount,
      taskCriteriaByComponent: criteriaByComponent,
      deliveryEvidence,
    },
  };
}

function buildGuidanceRevisions(turns, projectAdaptations, currentPack) {
  const revisions = [];
  const seen = new Set();
  for (const turn of items(turns)) {
    const summary = turn?.result?.guidanceSummary;
    if (!summary?.packHash) continue;
    const key = `turn:${turn.requestId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    revisions.push({
      kind: 'turn',
      requestId: turn.requestId,
      round: Number.isInteger(summary.round) ? summary.round : 0,
      specNumber: Number.isInteger(summary.specNumber) ? summary.specNumber : 0,
      at: turn.finishedAt ?? turn.createdAt ?? null,
      packHash: summary.packHash,
      matchedTemplates: items(summary.matchedTemplates),
      matchedPractices: items(summary.matchedPractices),
      ...((summary.patternId || summary.matchedUiPattern) && { matchedUiPattern: summary.patternId || summary.matchedUiPattern }),
      slicesActive: items(summary.slicesActive),
    });
  }
  for (const rev of items(projectAdaptations?.revisions)) {
    const key = `adapt:${rev.round}`;
    if (seen.has(key)) continue;
    seen.add(key);
    revisions.push({
      kind: 'adapt',
      round: rev.round,
      specNumber: rev.specNumber ?? 0,
      at: rev.at ?? null,
      ...(currentPack?.round === rev.round && currentPack?.packHash ? { packHash: currentPack.packHash } : {}),
      feedback: rev.feedback || '',
      summary: rev.diff?.summary ?? null,
      methodologyId: rev.methodologyId ?? null,
    });
  }
  if (!revisions.length && currentPack?.packHash) {
    const matchedPatternId = currentPack.layers?.L2?.matchedUiPattern?.patternId
      ?? currentPack.layers?.L2?.matchedUiPattern?.id
      ?? currentPack.slices?.uiHints?.patternId;
    revisions.push({
      kind: 'baseline',
      round: Number.isInteger(currentPack.round) ? currentPack.round : 0,
      specNumber: Number.isInteger(currentPack.specNumber) ? currentPack.specNumber : 0,
      at: currentPack.assembledAt ?? null,
      packHash: currentPack.packHash,
      matchedTemplates: items(currentPack.layers?.L2?.matchedTemplates).map((item) => item.id).filter(Boolean),
      matchedPractices: items(currentPack.layers?.L2?.matchedPractices).filter((item) => item.status !== 'excluded').map((item) => item.id).filter(Boolean),
      ...(matchedPatternId && { matchedUiPattern: matchedPatternId }),
      summary: currentPack.layers?.L3?.summary ?? null,
    });
  }
  return revisions;
}

export function readKernelKnowledge(directory, { dataRoot = null, projectId = '', activeSpec = null, deliveryWorkflow = null, guidancePack = null } = {}) {
  const { turns, snapshots, current, previews, interrupted } = libraryState(directory);
  const versions = [...snapshots, ...previews];
  const ruleLinks = new Map();
  for (const version of versions.filter(version => !version.presentationOnly)) {
    for (const rule of citationsFor(version, versions, turns)) {
      for (const requestId of new Set([rule.requestId, ...rule.sources.map(source => source.origin.requestId)])) {
        if (!ruleLinks.has(requestId)) ruleLinks.set(requestId, []);
        ruleLinks.get(requestId).push({ ...rule, sources: requestId === rule.requestId ? rule.sources
          : rule.sources.filter(source => source.origin.requestId === requestId) });
      }
    }
  }
  const adoptedSteps = new Map();
  for (const version of snapshots) {
    const headTurn = turns.find(row => row.requestId === version.requestId);
    for (const stepId of items(headTurn?.result?.preview?.steps)) {
      if (!adoptedSteps.has(stepId)) adoptedSteps.set(stepId, version);
    }
  }
  const rounds = turns.map(turn => {
    const owner = parent(turn) ? turns.find(row => row.requestId === parent(turn)) : turn;
    const snapshot = versions.find(row => row.requestId === turn.requestId) ?? adoptedSteps.get(turn.requestId);
    const questions = recommendations(owner, turn);
    const linkedAnswers = new Set(questions.filter(q => q.answer).map(q => q.id));
    const unmatchedAnswers = items(turn.answers).filter(a => !linkedAnswers.has(a.questionId))
      .map(({ questionId, text }) => ({ questionId, text }));
    const trace = items(turn.result?.knowledge).flatMap(row => {
      const { id, title, version, purpose, reason, status } = row ?? {};
      return text(id) || text(title) ? [{ id, title, version, purpose, reason,
        status: ['provided', 'excluded'].includes(status) ? status : 'unrecorded' }] : [];
    });
    return { requestId: turn.requestId, at: turn.finishedAt ?? turn.createdAt, status: turn.status,
      ...(owner && text(owner.text) && { text: owner.text }), ...(owner && owner !== turn && { cardRequestId: owner.requestId }),
      trace, review: items(turn.workSteps).some(step => step.key === 'productReview') ? 'productReview' : undefined,
      rules: ruleLinks.get(turn.requestId) ?? [],
      questions, unmatchedAnswers,
      visual: items(turn.result?.visualReview?.practices).filter(value => text(value)),
      ...(turn.result?.guidanceSummary && { guidanceSummary: turn.result.guidanceSummary }),
      ...(snapshot && { number: snapshot.number, presentationOnly: snapshot.presentationOnly === true,
        state: previews.includes(snapshot) ? 'preview' : snapshot === current ? 'current' : 'history' }),
      ...(turn.requestId === interrupted && { interrupted: true }),
    };
  });
  if (interrupted && !rounds.some(r => r.requestId === interrupted))
    rounds.push({ requestId: interrupted, interrupted: true, trace: [], questions: [], unmatchedAnswers: [], visual: [], rules: [] });
  const spec = activeSpec ?? current ?? null;
  const projectAdaptations = readProjectAdaptations(directory);
  const liveDiff = spec?.contract ? computePracticeDiff(spec, deliveryWorkflow) : null;
  const liveSuggestions = spec?.contract ? extractCandidateSuggestions(spec, projectId || '', deliveryWorkflow) : [];
  const evolution = dataRoot ? readCuratedLibraryState(dataRoot) : null;
  const effectivePack = guidancePack ?? readOrAssembleGuidancePack(directory, {
    dataRoot,
    activeSpec: spec,
    turns,
    workflow: deliveryWorkflow,
  });
  const templateCatalog = getTemplateCatalogSummary();
  const uiPatternCatalog = getUiPatternCatalog();
  return {
    catalog,
    rounds,
    adaptation: {
      ...projectAdaptations,
      liveDiff,
      liveSuggestions,
    },
    evolution,
    guidancePack: effectivePack ? {
      ...effectivePack,
      moduleCoverage: buildModuleCoverage(effectivePack, deliveryWorkflow),
      revisions: buildGuidanceRevisions(turns, projectAdaptations, effectivePack),
    } : null,
    templateCatalog,
    uiPatternCatalog,
  };
}
