import {createTranslator} from '../shared/i18n.js?v=20261123english';

// Legacy projection templates are translated at their display boundary. Original
// source quotations, canonical objects and stored projection records stay intact.
function rewriteLegacyTemplate(value, rewrite, {actors = false} = {}) {
  let prefix = '\uE000';
  while (value.includes(prefix)) prefix += '\uE000';
  const saved = [];
  const pairs = {'「': '」', '“': '”', '"': '"', ...(actors ? {'（': '）'} : {})};
  let masked = '';
  for (let index = 0; index < value.length;) {
    const open = value[index], close = pairs[open];
    if (!close) { masked += value[index++]; continue; }
    let end = index + 1, depth = 1;
    for (; end < value.length; end++) {
      if (open === '"' && value[end] === '\\') { end++; continue; }
      if (open !== close && value[end] === open) depth++;
      else if (value[end] === close && --depth === 0) break;
    }
    // The legacy server text has no escaping contract for unmatched delimiters.
    // Preserve ambiguous prose rather than rewriting a possible business value.
    if (end >= value.length) return value;
    const token = `${prefix}${saved.length}\uE001`;
    saved.push({token, text: value.slice(index + 1, end)});
    masked += open + token + close;
    index = end + 1;
  }
  let translated = rewrite(masked);
  for (const {token, text} of saved) translated = translated.split(token).join(text);
  return translated;
}

export function understandingDisplayText(value) {
  if (typeof value !== 'string') return value;
  if (value.startsWith('原话要点：')) return 'Original requirement: ' + value.slice(5);
  if (/^(?:执行|查询)「/u.test(value)) return rewriteLegacyTemplate(value, text => text
    .replace(/^执行「([^」]+)」/u, 'Run "$1"').replace(/^查询「([^」]+)」/u, 'Query "$1"')
    .replace(/（([^）]+)）/gu, ' ($1)').replace(/：/u, ': ')
    .replace(/=(空字符串|空值|真|假)(?=[、，。]|$)/gu, (_, scalar) => '=' + ({空字符串: 'an empty string', 空值: 'null', 真: 'true', 假: 'false'})[scalar])
    .replace(/[、，]/gu, ', ').replace(/「([^」]*)」/gu, '"$1"').replace(/。$/u, '.'), {actors: true});
  if (/^(?:输入「|「|并非（|仅当)/u.test(value)) return rewriteLegacyTemplate(value, text => text
    .replace(/输入「([^」]+)」/gu, 'Input "$1"').replace(/「([^」]+)」/gu, '"$1"')
    .replace(/不等于/gu, ' does not equal ').replace(/大于等于/gu, ' is at least ')
    .replace(/小于等于/gu, ' is at most ').replace(/等于/gu, ' equals ')
    .replace(/大于/gu, ' is greater than ').replace(/小于/gu, ' is less than ')
    .replace(/空字符串/gu, 'an empty string').replace(/空值/gu, 'null').replace(/真/gu, 'true').replace(/假/gu, 'false')
    .replace(/，且/gu, ' and ').replace(/，或/gu, ' or ')
    .replace(/^并非（(.*)）$/u, 'Not ($1)').replace(/^仅当(.*)时可见$/u, 'Visible only when $1'));
  if (/^(?:在「|按 )/u.test(value) && /(?:新增一行|更新「)/u.test(value)) return rewriteLegacyTemplate(value, text => text
    .replace(/^在「([^」]+)」新增一行：/u, 'Append a record to "$1": ')
    .replace(/^按 (.*?) 更新「([^」]+)」中对应的一行：/u, 'Update the matching record in "$2" by $1: ')
    .replace(/取输入「([^」]+)」/gu, 'input "$1"').replace(/保留原值/gu, 'keep the existing value')
    .replace(/空字符串/gu, 'an empty string').replace(/空值/gu, 'null').replace(/真/gu, 'true').replace(/假/gu, 'false')
    .replace(/「([^」]*)」/gu, '"$1"')
    .replace(/，等 (\d+) 列/gu, ', $1 columns in total').replace(/，/gu, ', ').replace(/。$/u, '.'));
  if (value.startsWith('拒绝：')) return 'Denied: ' + value.slice(3);
  if (value.startsWith('约束：')) return 'Constraint: ' + value.slice(3);
  return value;
}

const DIAGNOSTIC_SUMMARIES = Object.freeze({
  UNDERSTANDING_EXPRESSION_OPAQUE: 'Some expressions have no supported business description.',
  UNDERSTANDING_NO_EXECUTABLE_SPECIFICATION: 'No verified executable specification is available.',
  UNDERSTANDING_INPUT_EMPTY: 'No requirement text or materials were supplied.',
  UNDERSTANDING_NO_TRAJECTORIES: 'No business scenarios are declared in this working version.',
  UNDERSTANDING_NO_ROLES: 'No roles are declared in this working version.',
  UNDERSTANDING_STEP_NOT_DECLARED: 'A scenario step has no declared command or query.',
  UNDERSTANDING_ROLE_NOT_DECLARED: 'A referenced role is not declared in the model.',
  UNDERSTANDING_PERMISSION_RULE_INVALID: 'A record permission rule could not be projected.',
  UNDERSTANDING_SOURCE_REF_UNKNOWN: 'An unknown source reference was omitted.',
  UNDERSTANDING_DSL_VIEW_STALE: 'The DSL view does not match the current working version.',
});

/** Known historical system diagnostics are localized only when displayed.
 * New English diagnostic details may quote Chinese names or business data and
 * must remain complete. Original source evidence never passes through here.
 */
export function understandingDiagnosticText(diagnostic) {
  const message = typeof diagnostic?.message === 'string' ? diagnostic.message : '';
  const summary = DIAGNOSTIC_SUMMARIES[diagnostic?.code];
  return summary && (!message || /^(?:\p{Script=Han}|DSL 视图)/u.test(message)) ? summary : message;
}
// ui/studio/understanding.js — 业务理解展示（T4）。
//
// 边界（方案 §3.3 / §3.5 / §T4）：
// - 只消费服务端 `understanding`（`aisep-business-understanding/1`），不在浏览器里重算业务事实；
//   故事、简图、权限、未决项与右侧原型 / DSL 指向同一对象 ID。
// - 所有模型 / 用户文本用 textContent 渲染，绝不作为 HTML 执行。
// - 只点选故事步骤或图节点不会产生写请求；定位失败返回 false，调用方决定提示。
// - 默认紧凑摘要，展开后才有故事 / 简图 / 权限例外 / 未决项；开关不触发模型调用。
export const UNDERSTANDING_SCHEMA = 'aisep-business-understanding/1';

const STATUS_LABELS = Object.freeze({
  adopted: 'Adopted', pending: 'Pending', reviewed: 'Reviewed', authorized: 'Authorized',
  'not-applicable': 'Not applicable', open: 'Pending confirmation', resolved: 'Resolved', blocked: 'Blocked', failed: 'Failed',
});

function labelOf(status) {
  if (typeof status !== 'string' || !status.length) return 'Pending';
  return STATUS_LABELS[status] ?? status;
}

function textOf(value) {
  return typeof value === 'string' ? value : '';
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function refObject(ref) {
  if (!ref || typeof ref !== 'object' || typeof ref.kind !== 'string' || typeof ref.id !== 'string') return null;
  return {kind: ref.kind, id: ref.id};
}

/** 紧凑摘要：默认只显示一句理解、一项最重要问题与当前版本依据。 */
export function understandingHeadline(view) {
  const understanding = view?.understanding ?? view ?? null;
  if (!understanding || understanding.schema !== UNDERSTANDING_SCHEMA) {
    return {available: false, maturity: null, text: 'No business understanding is available yet.', question: null, version: null, basisText: null};
  }
  const basis = understanding.basis ?? {};
  const working = basis.working ?? null;
  const version = understanding.maturity === 'working'
    ? `Working revision r${working?.revision ?? '?'} · ${String(working?.hash ?? '').slice(0, 8)}`
    : 'Initial understanding (no verified executable specification yet)';
  const unresolved = asArray(understanding.unresolved);
  const question = unresolved.find(item => item?.status === 'open')?.question
    ?? unresolved[0]?.question ?? null;
  const basisParts = [];
  if (working?.revision !== undefined) basisParts.push(`Work r${working.revision}`);
  if (basis.candidateId) basisParts.push(`Candidate ${basis.candidateId}`);
  if (basis.specificationHash) basisParts.push(`Specification ${String(basis.specificationHash).slice(0, 10)}`);
  return {
    available: true,
    maturity: understanding.maturity ?? null,
    text: /^(?:工作版本|当前工作版本)/u.test(understanding.summary?.text || '')
      ? asArray(understanding.stories).length
        ? `This working version declares ${understanding.stories.length} business ${understanding.stories.length === 1 ? 'scenario' : 'scenarios'}: ${understanding.stories.slice(0, 4).map(story => story.title || story.id).join(', ')}${understanding.stories.length > 4 ? ', and more' : ''}.`
        : 'This working version has no declared business scenarios. Role and permission facts are shown.'
      : understandingDisplayText(textOf(understanding.summary?.text)) || 'The understanding summary has not been generated yet.',
    question,
    version,
    basisText: basisParts.length ? basisParts.join(' · ') : null,
  };
}

/** 一个故事步骤能定位到的第一个对象（动作优先，其次查询）；没有则 null。 */
export function stepTarget(step) {
  const action = typeof step?.actionRef === 'string' && step.actionRef.length ? {kind: 'action', id: step.actionRef} : null;
  if (action) return action;
  const query = typeof step?.queryRef === 'string' && step.queryRef.length ? {kind: 'query', id: step.queryRef} : null;
  return query;
}

export function workingUnderstanding(view) {
  const understanding = view?.understanding;
  const working = view?.workingDraft;
  const basis = understanding?.basis?.working;
  return understanding?.schema === UNDERSTANDING_SCHEMA && understanding.maturity === 'working'
    && working?.hash && basis?.hash === working.hash && basis.revision === working.revision ? understanding : null;
}

export function businessSourceLabels(view, entries) {
  const sourceTexts = new Map();
  const catalog = view?.sourceCatalog;
  if (catalog) {
    const current = catalog.schema === 'aisep-workbench-source-catalog/1' && catalog.working?.hash
      && catalog.working.hash === view?.workingDraft?.hash && catalog.working.revision === view?.workingDraft?.revision;
    if (current) for (const source of asArray(catalog.entries)) {
      if (source?.id && typeof source.text === 'string') sourceTexts.set(source.id, source.text);
    }
  } else {
    for (const ref of asArray(view?.requirements).flatMap(requirement => asArray(requirement.sourceRefs))) {
      if (ref?.sourceId && ref.text && !sourceTexts.has(ref.sourceId)) sourceTexts.set(ref.sourceId, ref.text);
    }
  }
  return [...new Set(entries.flatMap(entry => asArray(entry?.sourceRefs)).filter(ref => ref?.id)
    .map(ref => sourceTexts.get(ref.id) || ref.id))];
}

/**
 * 挂载业务理解面板。返回 {element, destroy, update(view)}，不发起任何网络请求。
 * @param {{root: object, view: object, onLocate?: (target:{kind:string,id:string}) => boolean|void,
 *   documentRef?: object}} options
 */
export function mountBusinessUnderstanding({root, view, onLocate = null, onReference = null, expanded = false, documentRef = null, translation = createTranslator()} = {}) {
  const t = translation;
  const display = value => t.narrative(understandingDisplayText(value));
  const doc = documentRef ?? (typeof document !== 'undefined' ? document : null);
  if (!root || !doc) return {element: null, destroy() {}, update() {}};
  let current = view;

  const el = (tag, attrs = {}, ...children) => {
    const node = doc.createElement(tag);
    for (const [key, value] of Object.entries(attrs ?? {})) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'text') node.textContent = String(value);
      else if (key === 'class') node.className = String(value);
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else if (key === 'on') for (const [event, handler] of Object.entries(value)) node.addEventListener(event, handler);
      else node.setAttribute(key, String(value));
    }
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      node.append(typeof child === 'object' ? child : doc.createTextNode(String(child)));
    }
    return node;
  };
  const button = (text, handler, attrs = {}) => el('button', {type: 'button', class: 'btn small', ...attrs,
    on: {click: event => { event?.preventDefault?.(); handler(event); }}}, text);

  let host = null;
  let body = null;
  let summaryLine = null;
  let detailToggle = null;
  let expandedBox = null;

  function locate(target) {
    if (target) onLocate?.(target, current?.understanding?.basis);
  }

  function referenceStep(story, step) {
    const target = stepTarget(step);
    const basis = current?.understanding?.basis;
    if (!onReference || !target || !basis?.working?.hash || !basis.projectId) return null;
    return button('Reference step', () => onReference({
      objectId: target.id, objectKind: target.kind, [target.kind === 'action' ? 'actionId' : 'queryId']: target.id,
      scenarioId: story.scenarioRef, stepId: step.id, projectId: basis.projectId, workingRevision: basis.working.revision,
      workingHash: basis.working.hash, ...(basis.specificationHash ? {specificationHash: basis.specificationHash} : {}), quote: step.text,
    }), {dataset: {referenceStep: step.id}});
  }

  function renderStory(story) {
    const section = el('section', {class: 'studio-understanding-story', dataset: {storyId: story.id ?? ''}},
      el('h4', {text: t.narrative(story.title) || story.id || 'Usage story'}));
    const list = el('ol', {class: 'studio-understanding-steps'});
    for (const step of asArray(story.steps)) {
      const item = el('li', {class: 'studio-understanding-step', dataset: {stepId: step.id ?? ''}},
        el('p', {text: display(step.text) || '(Not defined yet)'}));
      const labels = new Map(asArray(current?.understanding?.actors).map(actor => [actor.id, t.narrative(actor.label)]));
      const details = el('dl', {class: 'studio-business-rules'});
      const groups = [
        ['Actor', asArray(step.actorRefs).map(id => labels.get(id) || id)],
        ['Preconditions', asArray(step.preconditions).map(entry => display(entry.text))],
        ['State changes', asArray(step.changes).map(entry => display(entry.text))],
        ['Refusals and exceptions', asArray(step.refusal).map(entry => display(entry.text))],
        ['Source', businessSourceLabels(current, [step, ...asArray(step.changes)])],
      ];
      for (const [label, values] of groups) if (values.some(Boolean)) {
        details.append(el('dt', {text: label}), el('dd', {}, el('ul', {}, values.filter(Boolean).map(text => el('li', {text})))));
      }
      if (details.firstChild) item.append(details);
      const refs = [];
      if (step.actionRef) refs.push({kind: 'action', id: step.actionRef, label: 'Locate prototype command'});
      if (step.queryRef) refs.push({kind: 'query', id: step.queryRef, label: 'Locate query'});
      if (refs.length) {
        const row = el('div', {class: 'studio-understanding-locate'});
        for (const ref of refs) row.append(button(t.narrative(ref.label), () => locate(refObject(ref)),
          {dataset: {locateKind: ref.kind, locateId: ref.id}}));
        const reference = referenceStep(story, step);
        if (reference) row.append(reference);
        item.append(row);
      } else {
        item.append(el('p', {class: 'studio-muted', text: 'This step has no bound command or query.'}));
      }
      if (step.executable === false) item.append(el('p', {class: 'studio-muted', text: 'Some expressions have no natural-language description. Object references are retained.'}));
      list.append(item);
    }
    section.append(list);
    return section;
  }

  function renderGraph(graph) {
    const nodes = asArray(graph?.nodes);
    const edges = asArray(graph?.edges);
    const section = el('section', {class: 'studio-understanding-graph'},
      el('h4', {text: 'Workflow (declared scenario order)'}));
    if (!nodes.length) {
      section.append(el('p', {class: 'studio-muted', text: 'No scenario steps are available yet.'}));
      return section;
    }
    const list = el('ul', {class: 'studio-understanding-nodes'});
    const byId = new Map(nodes.map(node => [node.id, node]));
    const storySteps = new Map(asArray(current?.understanding?.stories).flatMap(story =>
      asArray(story.steps).map(step => [step.id, {story, step}])));
    const edgeLabels = {sequence: 'Scenario order', condition: 'Declared condition'};
    const kindLabels = {step: 'Step', actor: 'Actor', decision: 'Decision'};
    for (const node of nodes) {
      const item = el('li', {dataset: {nodeId: node.id ?? ''}}, el('span', {text: t.narrative(node.label) || node.id || ''}),
        kindLabels[node.kind] ? el('small', {class: 'studio-muted', text: ` · ${kindLabels[node.kind]}`}) : null);
      const target = refObject(asArray(node.refs).find(ref => ref && (ref.kind === 'action' || ref.kind === 'query')));
      if (target) item.append(button('Locate', () => locate(target),
        {dataset: {locateKind: target.kind, locateId: target.id}}));
      const stepEntry = storySteps.get(asArray(node.refs).find(ref => ref?.kind === 'step')?.id);
      const reference = stepEntry && referenceStep(stepEntry.story, stepEntry.step);
      if (reference) item.append(reference);
      if (node.kind === 'step' && !target) item.append(el('small', {class: 'studio-muted', text: ' · No bound operation'}));
      const outgoing = edges.filter(edge => edge.from === node.id);
      if (outgoing.length) item.append(el('ul', {class: 'studio-understanding-edges'}, outgoing.map(edge => {
        const next = byId.get(edge.to);
        return el('li', {dataset: {edgeId: edge.id ?? ''}, text: next
          ? `${t.narrative(node.label) || node.id} → ${t.narrative(next.label) || next.id} · ${edgeLabels[edge.kind] || edge.kind || 'Declared relationship'}`
          : `Missing edge endpoint ${edge.to || '—'}`});
      })));
      list.append(item);
    }
    section.append(list);
    const missingStarts = edges.filter(edge => !byId.has(edge.from));
    for (const edge of missingStarts) section.append(el('p', {class: 'studio-muted', text: `Missing edge endpoint ${edge.from || '—'}`}));
    return section;
  }

  function renderPermissions(permissions) {
    const section = el('section', {class: 'studio-understanding-permissions'}, el('h4', {text: 'Permissions, exceptions and receipts'}));
    if (!permissions.length) {
      section.append(el('p', {class: 'studio-muted', text: 'This version declares no role record scopes.'}));
      return section;
    }
    const table = el('table', {class: 'studio-understanding-table'});
    table.append(el('thead', {}, el('tr', {}, el('th', {text: 'Role'}), el('th', {text: 'Object / operation'}), el('th', {text: 'Scope'}), el('th', {text: 'Review / policy / access'}))));
    const tbody = el('tbody');
    for (const entry of permissions) {
      const scope = entry.scopeKind === 'allOf'
        ? 'Combined scope (AND)'
        : `${labelOf(entry.scopeKind)}${entry.fieldId ? ` · ${entry.fieldId}` : ''}`;
      const receipts = [
        `Interpretation: ${labelOf(entry.interpretationReview?.status)}`,
        `Policy: ${labelOf(entry.policyDecision?.status)}`,
        `Access: ${labelOf(entry.accessAuthorization?.status)}`,
      ].join(' · ');
      tbody.append(el('tr', {dataset: {permissionId: entry.id ?? ''}},
        el('td', {text: t.narrative(entry.roleName) || entry.roleRef || '—'}),
        el('td', {text: `${entry.entityRef || '—'} · ${asArray(entry.operations).join('/') || '—'}`}),
        el('td', {text: scope}),
        el('td', {text: receipts})));
    }
    table.append(tbody);
    section.append(table);
    section.append(el('p', {class: 'studio-muted', text: 'Pending states mean no corresponding receipt exists. Other states do not establish confirmation.'}));
    return section;
  }

  function renderUnresolved(unresolved) {
    const section = el('section', {class: 'studio-understanding-unresolved'}, el('h4', {text: 'Open questions'}));
    if (!unresolved.length) {
      section.append(el('p', {class: 'studio-muted', text: 'No open questions.'}));
      return section;
    }
    const list = el('ul');
    for (const item of unresolved) list.append(el('li', {dataset: {questionId: item.id ?? ''}},
      el('span', {text: t.narrative(item.question || item.text) || item.id || ''}),
      item.affects?.length ? el('small', {class: 'studio-muted', text: ` · Affects ${asArray(item.affects).length} objects`}) : null));
    section.append(list);
    return section;
  }

  function renderDecisions(decisions) {
    const entries = decisions.filter(item => ['ai-decided','user-stated'].includes(item.origin));
    if (!entries.length) return null;
    const section = el('section', {class:'studio-understanding-decisions'},el('h4',{text:'Current decisions'}));
    for (const item of entries) section.append(el('div',{class:'studio-understanding-decision',dataset:{decisionId:item.id}},
      el('strong',{text:t.narrative(item.title) || item.holeId}),
      el('span',{class:'studio-source-tag',text:item.origin === 'ai-decided' ? 'AI-decided' : 'User-stated'}),
      el('p',{text:t.narrative(item.rationale)})));
    return section;
  }

  function renderScope(scope) {
    const included = asArray(scope?.included).map(item => item?.text).filter(Boolean);
    const excluded = asArray(scope?.excluded).map(item => item?.text).filter(Boolean);
    const provisional = asArray(scope?.provisional).map(item => item?.text).filter(Boolean);
    if (!included.length && !excluded.length && !provisional.length) return null;
    const display = items => items.map(t.narrative).join('; ');
    const joined = included.length > 1 && !excluded.length ? [included.join('; '), included.join(';'), included.join('\n')] : [];
    const fullScope = joined.map(t.narrative).find((value, index) => value !== joined[index]);
    return el('section', {class: 'studio-understanding-scope'}, el('h4', {text: 'Goals and scope'}),
      fullScope || included.length ? el('p', {text: fullScope || `In scope: ${display(included)}`}) : null,
      provisional.length ? el('p', {class: 'studio-muted', text: `Provisional trial: ${display(provisional)}`}) : null,
      excluded.length ? el('p', {class: 'studio-muted', text: `Out of scope: ${display(excluded)}`}) : null);
  }

  function renderDiagnostics(diagnostics) {
    const list = asArray(diagnostics);
    if (!list.length) return null;
    const details = el('details', {class: 'studio-understanding-diagnostics'}, el('summary', {text: `Diagnostics · ${list.length}`}));
    const ul = el('ul');
    for (const item of list.slice(0, 20)) ul.append(el('li', {text: `${item.code || 'DIAGNOSTIC'}: ${understandingDiagnosticText(item)}`}));
    details.append(ul);
    return details;
  }

  function renderExpanded() {
    const understanding = current?.understanding ?? current ?? null;
    const box = el('div', {class: 'studio-understanding-expanded'});
    const scope = renderScope(understanding?.scope);
    if (scope) box.append(scope);
    const decisions = renderDecisions(asArray(understanding?.decisions));
    if (decisions) box.append(decisions);
    const stories = asArray(understanding?.stories);
    if (stories.length) for (const story of stories) box.append(renderStory(story));
    else box.append(el('p', {class: 'studio-muted', text: 'This version has no usage stories yet.'}));
    box.append(renderGraph(understanding?.graph));
    box.append(renderPermissions(asArray(understanding?.permissions)));
    box.append(renderUnresolved(asArray(understanding?.unresolved)));
    const diagnostics = renderDiagnostics(understanding?.diagnostics);
    if (diagnostics) box.append(diagnostics);
    return box;
  }

  function render() {
    const headline = understandingHeadline(current);
    host = el('section', {class: 'studio-understanding', dataset: {maturity: headline.maturity ?? 'none'}});
    const head = el('div', {class: 'studio-understanding-head'});
    const understanding = current?.understanding ?? current;
    const titles = asArray(understanding?.stories).slice(0, 4).map(story => story.title);
    const summary = t.narrative(headline.text);
    const displaySummary = summary;
    summaryLine = el('p', {class: 'studio-understanding-summary', text: displaySummary});
    head.append(el('strong', {text: 'Current understanding'}), el('span', {class: 'studio-muted', text: headline.version || 'No version yet'}));
    host.append(head, summaryLine);
    if (headline.question) host.append(el('p', {class: 'studio-understanding-question', text: `To confirm: ${t.narrative(headline.question)}`}));
    if (headline.basisText) host.append(el('p', {class: 'studio-muted', text: `Basis: ${headline.basisText}`}));
    if (!headline.available) {
      host.append(el('p', {class: 'studio-muted', text: 'Stories, workflow and permissions will appear after generation and validation.'}));
      body = null;
      return host;
    }
    detailToggle = el('button', {type: 'button', class: 'btn ghost small', dataset: {testid: 'studio-understanding-toggle'},
      on: {click: () => { expanded = !expanded; drawExpanded(); }}}, expanded ? 'Collapse understanding' : 'Expand understanding');
    host.append(detailToggle);
    expandedBox = el('div', {class: 'studio-understanding-detail'});
    host.append(expandedBox);
    drawExpanded();
    return host;
  }

  function drawExpanded() {
    if (!expandedBox) return;
    while (expandedBox.firstChild) expandedBox.removeChild(expandedBox.firstChild);
    expandedBox.hidden = false;
    if (!expanded) {
      expandedBox.hidden = true;
      if (detailToggle) detailToggle.textContent = 'Expand understanding';
      return;
    }
    if (detailToggle) detailToggle.textContent = 'Collapse understanding';
    expandedBox.append(renderExpanded());
  }

  function update(next) {
    current = next;
    while (root.firstChild) root.removeChild(root.firstChild);
    root.append(render());
  }

  update(view);
  function destroy() { while (root.firstChild) root.removeChild(root.firstChild); }
  return {element: host, destroy, update, get expanded() { return expanded; }};
}
