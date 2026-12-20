// Approved document presentation for the understanding subview (A06):
// Goal, Workflow, Rules, Data and Changes.
//
// Boundary: this module consumes only the server projection
// (`aisep-business-understanding/1`), trial guide and knowledge usage bound to the
// exact working identity of the current view. Explicit authored story notes are
// displayed separately as design drafts; they are never adoption receipts.
// It never derives facts from labels, never fabricates
// source references and never authors an origin tag that the projection does
// not carry. All model and user text is rendered as text, never as HTML.
import {createTranslator} from '../shared/i18n.js?v=20261123english';
import {UNDERSTANDING_SCHEMA, businessSourceLabels, stepTarget, understandingDiagnosticText, understandingDisplayText,
  understandingHeadline} from './understanding.js?v=20261125live2';

const asArray = value => (Array.isArray(value) ? value : []);
const STATUS_LABELS = Object.freeze({
  adopted: 'Adopted', pending: 'Pending', reviewed: 'Reviewed', authorized: 'Authorized',
  'not-applicable': 'Not applicable', open: 'Pending confirmation', resolved: 'Resolved', blocked: 'Blocked', failed: 'Failed',
});
const labelOf = status => (typeof status !== 'string' || !status.length ? 'Pending' : STATUS_LABELS[status] ?? status);

const STORY_CHANGE_SCHEMA = 'aisep-authored-story-change/1';
const STORY_ORIGIN = 'authored-requirement-target';
const storyStages = {'CR-01': ['S1', 'S2'], 'CR-02': ['S2', 'S3']};
function safeStoryChange(change) {
  const expected = storyStages[change?.id];
  if (change?.schema !== STORY_CHANGE_SCHEMA || !expected || change.beforeStage !== expected[0] || change.afterStage !== expected[1] ||
      typeof change.summary !== 'string' || !change.summary.trim() || change.summary.length > 1200 ||
      !Array.isArray(change.affectedAreas) || !change.affectedAreas.length || change.affectedAreas.length > 12 ||
      change.affectedAreas.some(area => typeof area !== 'string' || !area.trim() || area.length > 160)) return null;
  return {schema: STORY_CHANGE_SCHEMA, artifactOrigin: STORY_ORIGIN, id: change.id, beforeStage: change.beforeStage,
    afterStage: change.afterStage, summary: change.summary, affectedAreas: [...change.affectedAreas]};
}

/** Read-only story summaries; live or failed conversation turns cannot become draft changes. */
export function authoredStoryChanges(turns) {
  const changes = new Map();
  for (const turn of asArray(turns)) {
    if (turn?.artifactOrigin !== STORY_ORIGIN || turn.status !== 'note' || turn.intent !== 'note') continue;
    const change = safeStoryChange(turn.result?.storyChange);
    if (change) changes.set(change.id, change);
  }
  return [...changes.values()];
}

/** Display label for a declared command or query; canonical text stays in the description. */
export function workflowStepLabel(step) {
  const declaredLabel = step?.actionLabel || step?.queryLabel || step?.label;
  if (typeof declaredLabel === 'string' && declaredLabel.trim()) return declaredLabel.trim();
  const canonicalText = understandingDisplayText(step?.text);
  const namedOperation = typeof canonicalText === 'string' ? canonicalText.match(/^(?:Run|Query)\s+"([^"]+)"/u) : null;
  if (namedOperation) return namedOperation[1];
  const ref = typeof step?.actionRef === 'string' && step.actionRef ? step.actionRef
    : typeof step?.queryRef === 'string' && step.queryRef ? step.queryRef : '';
  if (!ref) return '';
  const last = ref.split(/[./]/u).filter(Boolean).pop() || ref;
  const words = last.replace(/[_-]+/gu, ' ').replace(/([a-z0-9])([A-Z])/gu, '$1 $2').replace(/\s+/gu, ' ').trim();
  const actionLabel = words ? words.charAt(0).toUpperCase() + words.slice(1) : '';
  return actionLabel;
}

export function understandingDocumentTitle(context = {}) {
  const raw = String(context.applicationTitle || context.projectTitle || 'Requirements').trim();
  const title = raw.replace(/\s+[—–-]\s+(?:complete requirements|requirements draft|requirements version|requirements v\d).*$/iu, '').trim();
  return /^galaxy phone inspection$/iu.test(title) ? 'Galaxy Phone Inspection' : title || 'Requirements';
}

function firstSentenceOf(text, limit = 150) {
  const value = typeof text === 'string' ? text.replace(/\s+/gu, ' ').trim() : '';
  if (!value) return '';
  const stop = value.search(/[.!?。]/u);
  return stop > 0 && stop < limit ? value.slice(0, stop + 1) : value.length > limit ? value.slice(0, limit - 1) + '…' : value;
}

// A local suggestion only. The author can edit the counting convention before submitting.
export function textRangeFeedback(row, basis, locale) {
  const {min, max} = row?.requested ?? {};
  if (!['missing', 'different'].includes(row?.status) || !row.actionId || !row.field || !row.sourceText?.trim() ||
      !Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 0 || min > max ||
      !basis?.projectId || !basis.working?.hash || !basis.working.revision || !basis.specificationHash) return null;
  const target = `${row.actionName || row.actionId} · ${row.field}`;
  const text = locale === 'zh-CN'
    ? `请按原文核对「${target}」的长度要求（${min}–${max} 个字符）。建议去掉首尾空白后按 Unicode 码点计数，保存时保留原文。`
    : `Please check ${target} against the source range of ${min}–${max} characters. I suggest counting Unicode code points after trimming surrounding whitespace and preserving the original input when saved.`;
  return {text, reference: {projectId: basis.projectId, workingRevision: basis.working.revision,
    workingHash: basis.working.hash, specificationHash: basis.specificationHash,
    objectKind: 'action', objectId: row.actionId, quote: row.sourceText.slice(0, 900)}};
}

export function mountUnderstandingDocument({root, view, onLocate = null, onRequestReview = null, onPreviewRule = null, translation = createTranslator(),
  documentRef = null, context = {}} = {}) {
  const t = translation;
  const tr = (cn,en) => t.locale === 'zh-CN' ? cn : en;
  const display = value => t.narrative(understandingDisplayText(value));
  const doc = documentRef ?? (typeof document !== 'undefined' ? document : null);
  if (!root || !doc) return {element: null, destroy() {}, update() {}};
  let current = view;
  const openSections = new Map();
  const openDetails = new Map();
  let notesBySection = new Map();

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

  const understandingOf = () => current?.understanding ?? current ?? null;

  function section(id, title, ...children) {
    const details = el('details', {class: 'doc-section', dataset: {section: id}, open: openSections.get(id) !== false});
    details.addEventListener('toggle', () => { if (details.open !== undefined) openSections.set(id, details.open); });
    details.append(el('summary', {class: 'doc-section-summary'},
      el('h2', {class: 'doc-section-title', text: title})));
    details.append(el('div', {class: 'doc-section-body'}, ...children, requirementsNotes(id)));
    return details;
  }

  function details(id, title, ...children) {
    const node = el('details', {class: 'doc-details', open: openDetails.get(id) === true});
    node.addEventListener('toggle', () => openDetails.set(id, node.open === true));
    node.append(el('summary', {text: title}), ...children);
    return node;
  }

  function sourceList(refs) {
    const labels = businessSourceLabels(current, [{sourceRefs: asArray(refs)}]);
    if (!labels.length) return null;
    const identity = asArray(refs).map(ref => `${ref?.kind || ''}:${ref?.id || ''}`).join('|');
    const sourceGroup = details(`sources:${identity}`, labels.length === 1 ? tr('来源','Source') : `${tr('来源','Sources')} · ${labels.length}`);
    sourceGroup.className = 'doc-sources';
    const list = el('ul');
    for (const [index, label] of labels.entries()) {
      // Source quotations remain verbatim; only their surrounding UI is translated.
      const text = String(label);
      const preview = firstSentenceOf(text, 120) || text.slice(0, 120);
      const item = el('li');
      const sourceDetails = details(`source:${identity}:${index}`, preview);
      sourceDetails.className = 'doc-source-text';
      sourceDetails.append(el('pre', {class: 'doc-source-verbatim', text}));
      item.append(sourceDetails);
      list.append(item);
    }
    sourceGroup.append(list);
    return sourceGroup;
  }

  function originTag(entry) {
    if (entry?.origin === 'user-stated') return el('span', {class: 'doc-tag is-user', text: tr('用户明确提出','User-stated')});
    if (entry?.origin !== 'ai-decided') return null;
    const origin = el('details', {class: 'doc-origin', open: openDetails.get(`origin:${entry.id}`) === true});
    origin.addEventListener('toggle', () => openDetails.set(`origin:${entry.id}`, origin.open === true));
    origin.append(el('summary', {}, el('span', {class: 'doc-tag', text: tr('AI 推断','AI-decided')})));
    const box = el('div', {class: 'doc-origin-body'});
    if (entry.rationale) box.append(el('p', {text: display(entry.rationale)}));
    const sources = sourceList(entry.sourceRefs);
    if (sources) box.append(sources);
    if (!box.firstChild) box.append(el('p', {class: 'doc-muted', text: tr('这项决策尚未记录依据。','No recorded rationale is available for this decision.')}));
    origin.append(box);
    return origin;
  }

  function goalSection() {
    const understanding = understandingOf() ?? {};
    const scope = understanding.scope ?? {};
    const goals = asArray(understanding.goals);
    const included = asArray(scope.included).map(item => display(item?.text)).filter(Boolean);
    const excluded = asArray(scope.excluded).map(item => display(item?.text)).filter(Boolean);
    const provisional = asArray(scope.provisional).map(item => display(item?.text)).filter(Boolean);
    const paragraphs = [];
    if(context.guide?.summary)paragraphs.push(el('p',{class:'doc-lede',text:context.guide.summary}));
    else if (goals.length) paragraphs.push(el('p', {class: 'doc-lede', text: goals.map(goal => display(goal.label)).join(' ')}));
    else if (included.length) paragraphs.push(el('p', {class: 'doc-lede', text: included.join(' ')}));
    else paragraphs.push(el('p', {class: 'doc-muted', text: tr('尚未定义目标。','The goal has not been defined yet.')}));
    if (context.suggested?.length) paragraphs.push(el('p',{class:'doc-muted',dataset:{testid:'suggested-values'},
      text:tr(`${context.suggested.join('、')}采用试用建议值。`,
        `Suggested trial values for ${context.suggested.join(', ')}. `)}));
    const guide=context.guide;
    if(guide?.pending.length)paragraphs.push(el('p',{class:'doc-notice',dataset:{testid:'doc-pending'},text:
      tr(`尚未开放试用 · ${guide.pending.join('、')}`,`Not available to try yet · ${guide.pending.join(', ')}`)}));
    if(guide?.excluded.length)paragraphs.push(el('p',{class:'doc-muted',dataset:{testid:'doc-excluded'},text:
      tr(`本期不做 · ${guide.excluded.join('、')}`,`Out of scope · ${guide.excluded.join(', ')}`)}));
    const secondary = [];
    const goalText = goals.map(goal => display(goal.label)).join(' ').trim();
    if(context.guide?.summary&&goalText&&goalText!==context.guide.summary)secondary.push(el('p',{text:goalText}));
    if ((goals.length||context.guide?.summary) && included.length && included.join(' ').trim() !== goalText) {
      secondary.push(el('p', {text: `${tr('本期范围','In scope')} · ${included.join('; ')}`}));
    }
    if (provisional.length) secondary.push(el('p', {class: 'doc-muted', text: `${tr('暂定','Provisional')} · ${provisional.join('; ')}`}));
    if (excluded.length) secondary.push(el('p', {class: 'doc-muted', text: `Out of scope: ${excluded.join('; ')}`}));
    const source = sourceList(goals.flatMap(goal => asArray(goal.sourceRefs)));
    if (source) secondary.push(source);
    if (secondary.length) paragraphs.push(details('scope', tr('范围与来源','Scope and sources'), ...secondary));
    return section('goal', tr('目标','Goal'), ...paragraphs);
  }

  function workflowSection() {
    const understanding = understandingOf() ?? {};
    const stories = asArray(understanding.stories);
    const actorLabels = new Map(asArray(understanding.actors).filter(actor => actor?.id).map(actor => [actor.id, actor.label || actor.id]));
    if (!stories.length) {
      return section('workflow', tr('业务流程','Workflow'),
        el('p', {class: 'doc-muted', text: tr('尚未定义业务流程。','The workflow has not been defined yet.')}));
    }
    const blocks = [];
    const roles = asArray(understanding.actors);
    if (roles.length) blocks.push(el('div', {class: 'doc-roles'},
      el('span', {class: 'doc-roles-label', text: tr('角色','Roles')}),
      ...roles.map(role => el('span', {class: 'doc-role-name', text: display(role.label || role.id)}))));
    function storyOverview(story, index) {
      const steps = asArray(story?.steps);
      const block = el('div', {class: 'doc-story'});
      if (story?.title) block.append(el('h3', {class: 'doc-story-title', text: display(story.title)}));
      if (!steps.length) {
        block.append(el('p', {class: 'doc-muted', text: tr('该场景尚未定义步骤。','The steps for this scenario have not been defined yet.')}));
        return block;
      }
      // Repeated operations can represent distinct business steps, such as independent reviews.
      // Keep their declared order while leaving concrete test values in the scenario details.
      const list = el('ol', {class: 'doc-workflow', dataset: {storyId: story?.id ?? ''},
        style: `--doc-workflow-columns:${Math.min(Math.max(steps.length, 1), 5)}`});
      for (const [stepIndex, step] of steps.entries()) {
        const label = workflowStepLabel(step) || `Step ${stepIndex + 1}`;
        const roleText = asArray(step?.actorRefs).map(id => display(actorLabels.get(id) || id)).join(' · ');
        const item = el('li', {class: 'doc-workflow-step', dataset: {stepId: step?.id ?? ''}});
        item.append(el('span', {class: 'doc-workflow-index', text: String(stepIndex + 1).padStart(2, '0')}),
          el('strong', {class: 'doc-workflow-label', text: label}));
        if (roleText) item.append(el('span', {class: 'doc-workflow-text', text: roleText}));
        const target = stepTarget(step);
        if (target && onLocate) {
          item.append(el('button', {type: 'button', class: 'doc-link', dataset: {locateKind: target.kind, locateId: target.id},
            on: {click: event => { event.preventDefault?.(); onLocate(target); }}}, tr('在原型中定位','Locate in prototype')));
        }
        list.append(item);
      }
      block.append(list);
      const complete = el('ol', {class: 'doc-scenario-steps'});
      for (const step of steps) {
        const item = el('li', {}, el('p', {text: display(step.text)}));
        for (const [label, entries] of [[tr('前置条件','Before this step'), step.preconditions], [tr('状态变化','What changes'), step.changes], [tr('拒绝条件','When blocked'), step.refusal]]) {
          const texts = asArray(entries).map(entry => display(entry?.text)).filter(Boolean);
          if (texts.length) item.append(el('strong', {text: label}), el('ul', {}, texts.map(value => el('li', {text: value}))));
        }
        const sources = sourceList(step.sourceRefs);
        if (sources) item.append(sources);
        if (step?.executable === false) item.append(el('p', {class: 'doc-muted', text: tr('部分内容请查看 DSL 源码中的完整定义。','Some details cannot be explained here. View the DSL source for the complete definition.')}));
        complete.append(item);
      }
      block.append(details(`story:${story.id || index}`, tr('场景详情','Scenario details'), complete));
      return block;
    }
    blocks.push(storyOverview(stories[0], 0));
    for (let index = 1; index < stories.length; index++) {
      blocks.push(details(`path:${stories[index].id || index}`, display(stories[index].title) || `Alternative path ${index + 1}`,
        storyOverview(stories[index], index)));
    }
    if(context.guide){
      const {steps,check}=context.guide;
      return section('workflow',tr('业务流程','Workflow'),
        el('ol',{class:'doc-task-steps',dataset:{testid:'doc-trial-steps'}},steps.map(text=>el('li',{text}))),
        check&&el('p',{class:'doc-muted',text:check}),
        details('trial-workflow',tr('查看操作与场景详情','View operations and example scenarios'), ...blocks));
    }
    return section('workflow', tr('业务流程','Workflow'), ...blocks);
  }

  function ruleRows() {
    const understanding = understandingOf() ?? {};
    const rows = [];
    for (const rule of asArray(understanding.rules)) {
      const label = rule?.kind === 'refusal'
        ? (rule.actionLabel || rule.entityLabel || tr('拒绝条件','When blocked'))
        : (rule?.entityLabel || tr('始终满足','Always required'));
      rows.push(el('div', {class: 'doc-rule', dataset: {ruleId: rule?.id ?? ''}},
        el('dt', {class: 'doc-rule-label', text: display(label)}),
        el('dd', {class: 'doc-rule-value'}, el(rule?.kind === 'invariant' ? 'strong' : 'span', {text: display(rule?.text)}),
          originTag(rule?.origin === 'ai-decided' ? rule : null),
          rule?.executable === false ? details(`rule:${rule.id}`, tr('检查详情','Check details'),
            el('p', {class: 'doc-muted', text: tr('此规则尚未定义自动检查。','An automatic check has not been defined for this rule.')})) : null,
          sourceList(rule?.sourceRefs))));
    }
    for (const decision of asArray(understanding.decisions)) {
      rows.push(el('div', {class: 'doc-rule', dataset: {decisionId: decision?.id ?? ''}},
        el('dt', {class: 'doc-rule-label', text: display(decision.title || decision.holeId || tr('决策','Decision'))}),
        el('dd', {class: 'doc-rule-value'}, decisionValue(decision), originTag(decision))));
    }
    return rows;
  }

  function decisionValue(decision) {
    const scalarText = value => value == null ? tr('未提供','Not provided')
      : typeof value === 'boolean' ? (value ? tr('是','Yes') : tr('否','No')) : display(String(value));
    const settingLabel = key => {
      const words = key.replace(/([a-z0-9])([A-Z])/gu, '$1 $2').replace(/[_-]+/gu, ' ');
      return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
    };
    const renderValue = value => {
      if (value === null || typeof value !== 'object') return el('span', {text: scalarText(value)});
      if (Array.isArray(value)) {
        if (!value.length) return el('span', {class: 'doc-muted', text: tr('暂无条目','No entries')});
        return el('ol', {}, ...value.map(entry => el('li', {}, renderValue(entry))));
      }
      const entries = Object.entries(value);
      if (!entries.length) return el('span', {class: 'doc-muted', text: tr('暂无设置','No settings')});
      const list = el('dl', {class: 'doc-field-list'});
      for (const [key, entry] of entries) {
        list.append(el('dt', {text: settingLabel(key), title: key}), el('dd', {}, renderValue(entry)));
      }
      return list;
    };
    const value = decision.value;
    if (value === null || typeof value !== 'object') return renderValue(value);
    const count = Array.isArray(value) ? value.length : Object.keys(value).length;
    const noun = Array.isArray(value) ? (count === 1 ? 'entry' : 'entries') : (count === 1 ? 'setting' : 'settings');
    const disclosure = details(`decision-value:${decision.id}`, `${count} ${noun}`, renderValue(value));
    disclosure.dataset.decisionSettings = decision.id;
    return disclosure;
  }

  function rulesSection() {
    const rows = ruleRows();
    const operationConditions = operationConditionsDetails();
    const trialRules=context.guide?.rules;
    return section('rules', context.guide?tr('当前试用规则','Current trial rules'):tr('业务规则','Rules'),
      trialRules?.length?el('ul',{class:'doc-task-steps',dataset:{testid:'doc-trial-rules'}},trialRules.map(text=>el('li',{text}))):null,
      rows.length ? el('dl', {class: 'doc-rules'}, ...rows)
        : operationConditions||trialRules?.length ? null : el('p', {class: 'doc-muted', text: tr('尚未定义业务规则。','No business rules have been defined yet.')}),
      operationConditions,
      permissionsDetails());
  }

  function operationConditionsDetails() {
    const understanding = understandingOf() ?? {};
    const operations = new Map();
    for (const story of asArray(understanding.stories)) for (const step of asArray(story?.steps)) {
      const target = stepTarget(step);
      if (!target) continue;
      const key = `${target.kind}:${target.id}`;
      if (!operations.has(key)) operations.set(key, {target, label: workflowStepLabel(step), conditions: new Map()});
      const entry = operations.get(key);
      for (const [kind, values] of [[tr('必要条件','Required'), step.preconditions], [tr('拒绝条件','When blocked'), step.refusal]]) {
        for (const condition of asArray(values)) {
          const text = display(condition?.text);
          if (!text) continue;
          const conditionKey = `${kind}:${text}`;
          if (!entry.conditions.has(conditionKey)) entry.conditions.set(conditionKey,
            {kind, text, sourceRefs: asArray(condition.sourceRefs).length ? condition.sourceRefs : step.sourceRefs});
        }
      }
    }
    const blocks = [];
    for (const {target, label, conditions} of operations.values()) {
      if (!conditions.size) continue;
      const list = el('ul', {class: 'doc-operation-conditions'});
      for (const condition of conditions.values()) {
        list.append(el('li', {}, el('span', {class: 'doc-muted', text: `${condition.kind}: `}),
          el('span', {text: condition.text}), sourceList(condition.sourceRefs)));
      }
      const block = details(`operation-conditions:${target.id}`, `${label || target.id} · ${conditions.size}`, list);
      block.dataset.operationConditions = target.id;
      blocks.push(block);
    }
    if (!blocks.length) return null;
    return el('div', {class: 'doc-operation-rules'},
      el('p', {class: 'doc-muted', text: t.locale==='zh-CN'?`操作条件 · ${blocks.length} 项`:`Requirements for each action · ${blocks.length} ${blocks.length === 1 ? 'action' : 'actions'}`}),
      ...blocks);
  }

  function permissionsDetails() {
    const understanding = understandingOf() ?? {};
    const permissions = asArray(understanding.permissions);
    if (!permissions.length) return null;
    const entityLabels = new Map(asArray(understanding.data?.entities).map(entity => [entity.id, display(entity.label)]));
    const table = el('table', {class: 'doc-table doc-access-table'});
    table.append(el('thead', {}, el('tr', {}, el('th', {text: tr('角色','Role')}), el('th', {text: tr('记录范围','Records')}), el('th', {text: tr('操作','Operations')}))));
    const body = el('tbody');
    for (const entry of permissions) {
      const scope = entry?.scopeKind === 'allOf' ? tr('组合范围','Combined scope')
        : entry?.scopeKind === 'all' ? tr('所有记录','All records')
          : entry?.scopeKind ? labelOf(entry.scopeKind) : tr('未声明范围','Scope not declared');
      const receipt = details(`permission:${entry.id}`, tr('授权依据','Authorization evidence'),
        el('p', {class: 'doc-muted', text: `Interpretation: ${labelOf(entry?.interpretationReview?.status)} · Policy: ${labelOf(entry?.policyDecision?.status)} · Access: ${labelOf(entry?.accessAuthorization?.status)}`}),
        el('p', {class: 'doc-muted', text: 'Pending means no corresponding receipt exists.'}));
      body.append(el('tr', {dataset: {permissionId: entry?.id ?? ''}},
        el('td', {text: display(entry.roleName || entry.roleRef) || '—'}),
        el('td', {}, el('span', {text: entityLabels.get(entry.entityRef) || entry.entityRef || '—'}),
          el('small', {class: 'doc-muted', text: scope})),
        el('td', {}, el('span', {text: asArray(entry.operations).join(', ') || tr('未声明','Not declared')}), receipt)));
    }
    table.append(body);
    return details('permissions', `${tr('角色与权限','Roles and permissions')} · ${permissions.length}`, el('div', {class: 'doc-table-wrap'}, table));
  }

  function entityTable(entities) {
    const table = el('table', {class: 'doc-table'});
    table.append(el('thead', {}, el('tr', {}, el('th', {text: tr('记录类型','Record')}), el('th', {text: tr('字段','Fields')}))));
    const body = el('tbody');
    for (const entity of entities) {
      const fields = asArray(entity?.fields);
      const details = el('details', {class: 'doc-fields', open: openDetails.get(`entity:${entity?.id}`) === true});
      details.addEventListener('toggle', () => openDetails.set(`entity:${entity?.id}`, details.open === true));
      details.append(el('summary', {text: t.locale==='zh-CN'?`${fields.length} 个字段`:`${fields.length} ${fields.length === 1 ? 'field' : 'fields'}`}));
      const list = el('dl', {class: 'doc-field-list'});
      for (const field of fields) {
        const flags = [field?.nullable === false ? 'required' : field?.nullable === true ? 'optional' : '', field?.nonEmpty ? 'not empty' : ''].filter(Boolean);
        list.append(el('dt', {text: display(field?.label)}), el('dd', {text: [field?.valueType, ...flags].filter(Boolean).join(' · ') || 'declared'}));
      }
      if (!fields.length) list.append(el('dd', {class: 'doc-muted', text: tr('暂未声明字段','No fields declared')}));
      details.append(list);
      const source = sourceList(entity?.sourceRefs);
      if (source) details.append(source);
      body.append(el('tr', {}, el('td', {text: display(entity?.label)}), el('td', {}, details)));
    }
    table.append(body);
    return table;
  }

  function dataSection() {
    const understanding = understandingOf() ?? {};
    const entities = asArray(understanding.data?.entities);
    const references = asArray(understanding.data?.references);
    const children = [];
    if (entities.length) {
      children.push(el('div', {class: 'doc-table-wrap'}, entityTable(entities)));
      if (references.length) {
        const labels = new Map(entities.map(entity => [entity.id, display(entity.label)]));
        const fields = new Map(entities.flatMap(entity => asArray(entity.fields).map(field => [field.id, display(field.label)])));
        const table = el('table', {class: 'doc-table'});
        table.append(el('thead', {}, el('tr', {}, el('th', {text: tr('关系','Relationship')}), el('th', {text: tr('关联字段','Linked by')}), el('th', {text: tr('关联记录','Related record')}))));
        const body = el('tbody');
        for (const reference of references) {
          body.append(el('tr', {},
            el('td', {text: `${labels.get(reference?.fromEntityId) || reference?.fromEntityId} → ${labels.get(reference?.toEntityId) || reference?.toEntityId}`}),
            el('td', {text: fields.get(reference?.fieldId) || reference?.fieldId}),
            el('td', {text: labels.get(reference?.toEntityId) || reference?.toEntityId})));
        }
        table.append(body);
        children.push(details('relationships', tr('关联关系','Relationships'), el('div', {class: 'doc-table-wrap'}, table)));
      }
    } else {
      children.push(el('p', {class: 'doc-muted', text: tr('尚未定义要保存的记录。','The records this system keeps have not been defined yet.')}));
    }
    if(context.guide?.fields?.length){
      const fields=el('dl',{class:'doc-rules',dataset:{testid:'doc-trial-inputs'}});
      for(const field of context.guide.fields)fields.append(el('dt',{text:field.label}),el('dd',{text:field.description}));
      return section('data',tr('表单与结果','Form and results'),fields,
        details('trial-data',tr('查看数据结构','View data structure'),...children));
    }
    return section('data', tr('数据','Data'), ...children);
  }

  function changesSection() {
    const understanding = understandingOf() ?? {};
    const changes = asArray(understanding.changes);
    const children = [];
    if (context.pendingCandidate) children.push(el('p', {class: 'doc-muted', text: tr('有一项变更待审阅。采用前将继续使用当前需求。','A proposed change is under review. The current requirements stay in use until you apply it.')}));
    if (changes.length) {
      const list = el('ul', {class: 'doc-changes'});
      for (const change of changes) {
        const text = display(change?.text || change?.summary || change?.title);
        if (!text) continue;
        list.append(el('li', {dataset: {changeId: change.id || ''}}, el('span', {text}),
          sourceList(change.sourceRefs)));
      }
      if (list.firstChild) children.push(list);
    }
    const authored = asArray(context.authoredChanges).filter(change => change?.artifactOrigin === STORY_ORIGIN).map(safeStoryChange).filter(Boolean);
    if (authored.length) {
      const list = el('ul', {class: 'doc-changes'});
      for (const change of authored) {
        list.append(el('li', {dataset: {authoredChangeId: change.id}},
          el('span', {class: 'doc-tag', text: tr('设计草稿','Design draft')}),
          el('strong', {text: `${change.id} · ${change.beforeStage} → ${change.afterStage}`}),
          el('p', {text: display(change.summary)}),
          el('p', {class: 'doc-muted', text: change.affectedAreas.join(' · ')})));
      }
      children.push(list);
    }
    return children.length ? section('changes', tr('变更','Changes'), ...children) : null;
  }

  function groupRequirementsNotes(understanding) {
    const sectionForKind = {goal: 'goal', capability: 'goal', scope: 'goal', role: 'workflow', action: 'workflow',
      query: 'workflow', scenario: 'workflow', step: 'workflow', entity: 'data', field: 'data', inputField: 'data',
      constraint: 'rules', rule: 'rules', quality: 'rules', permission: 'rules', decision: 'rules', hole: 'rules'};
    const objectSections = new Map();
    const register = (id, sectionId) => { if (id && !objectSections.has(id)) objectSections.set(id, sectionId); };
    const registerEntry = (entry, sectionId) => {
      register(entry?.id, sectionId);
      for (const ref of asArray(entry?.objectRefs)) register(ref?.id, sectionForKind[ref?.kind] || sectionId);
    };
    for (const goal of asArray(understanding.goals)) registerEntry(goal, 'goal');
    for (const entries of Object.values(understanding.scope ?? {})) for (const entry of asArray(entries)) registerEntry(entry, 'goal');
    for (const actor of asArray(understanding.actors)) registerEntry(actor, 'workflow');
    for (const story of asArray(understanding.stories)) {
      registerEntry(story, 'workflow'); register(story?.scenarioRef, 'workflow');
      for (const step of asArray(story?.steps)) {
        registerEntry(step, 'workflow'); register(step?.actionRef, 'workflow'); register(step?.queryRef, 'workflow');
      }
    }
    for (const entity of asArray(understanding.data?.entities)) {
      registerEntry(entity, 'data');
      for (const field of asArray(entity?.fields)) registerEntry(field, 'data');
    }
    for (const entries of [understanding.rules, understanding.decisions, understanding.permissions]) {
      for (const entry of asArray(entries)) registerEntry(entry, 'rules');
    }
    const diagnosticSections = {UNDERSTANDING_NO_TRAJECTORIES: 'workflow', UNDERSTANDING_NO_ROLES: 'workflow',
      UNDERSTANDING_STEP_NOT_DECLARED: 'workflow', UNDERSTANDING_ROLE_NOT_DECLARED: 'workflow',
      UNDERSTANDING_PERMISSION_RULE_INVALID: 'rules'};
    const groups = new Map();
    for (const [kind, entries] of [['unresolved', understanding.unresolved], ['diagnostics', understanding.diagnostics]]) {
      for (const item of asArray(entries)) {
        const refs = [item?.objectRef, ...asArray(item?.objectRefs)].filter(Boolean);
        const declaredSection = [...asArray(item?.affects), ...refs.map(ref => ref.id)].map(id => objectSections.get(id)).find(Boolean);
        // Only declared identities, typed references and known projection codes determine placement.
        // Unbound notes stay with Goal; prose is never interpreted to invent a relationship.
        const sectionId = declaredSection || refs.map(ref => sectionForKind[ref.kind]).find(Boolean)
          || diagnosticSections[item?.code] || 'goal';
        if (!groups.has(sectionId)) groups.set(sectionId, {unresolved: [], diagnostics: []});
        groups.get(sectionId)[kind].push(item);
      }
    }
    return groups;
  }

  function requirementsNotes(sectionId) {
    const group = notesBySection.get(sectionId);
    if (!group) return null;
    const {unresolved, diagnostics} = group;
    const children = [];
    if (unresolved.length) {
      const list = el('ul', {class: 'doc-requirement-notes'});
      for (const item of unresolved) {
        list.append(el('li', {dataset: {questionId: item?.id ?? ''}},
          el('span', {class: 'doc-note-status', text: `${labelOf(item?.status)}: `}),
          el('span', {text: display(item?.question || item?.text) || tr('需要澄清','Clarification required')}),
          asArray(item?.affects).length ? details(`question-refs:${item.id}`, `${tr('涉及的需求','Affected requirements')} · ${item.affects.length}`,
            el('ul', {}, item.affects.map(id => el('li', {text: id})))) : null,
          sourceList(item?.sourceRefs)));
      }
      children.push(list);
    }
    if (diagnostics.length) {
      const list = el('ul');
      for (const item of diagnostics) list.append(el('li', {},
        el('span', {text: `${item?.code || 'DIAGNOSTIC'}: ${t.narrative(understandingDiagnosticText(item))}`}),
        item?.objectRef?.id ? el('span', {class: 'doc-muted', text: ` · ${item.objectRef.id}`}) : null));
      const disclosure = details(`diagnostics:${sectionId}`, `${tr('诊断','Diagnostics')} · ${diagnostics.length}`, list);
      disclosure.className = 'doc-diagnostics';
      children.push(disclosure);
    }
    return el('div', {class: 'doc-section-notes'}, ...children);
  }

  function knowledgeUsage() {
    const usage = context.knowledgeUsage;
    if (!usage) return null;
    const node = details('knowledge-usage', tr('知识与资料','Knowledge'));
    node.dataset.knowledgeUsage = 'true';
    const statusText = {
      loading: tr('正在加载项目引用…','Loading project references…'),
      failed: tr('项目引用加载失败。','Project references could not be loaded.'),
      unavailable: tr('暂无项目引用。','Project references are unavailable.'),
    };
    if (usage.status !== 'ready') {
      node.append(el('p', {class: 'doc-muted', text: statusText[usage.status] || statusText.unavailable}));
      return node;
    }
    const working = current?.workingDraft;
    if (!working?.hash || usage.working?.hash !== working.hash || usage.working?.revision !== working.revision) {
      node.append(el('p', {class: 'doc-muted', text: tr('项目引用属于较早的工作版。','Project references belong to an earlier working version.')}));
      return node;
    }
    const pins = asArray(usage.pins).filter(pin => pin?.id && pin?.version && pin?.hash);
    node.append(el('h3', {class: 'doc-story-title', text: tr('固定版本','Pinned versions')}));
    if (pins.length) {
      const list = el('ul', {class: 'doc-changes'});
      for (const pin of pins) {
        list.append(el('li', {}, el('strong', {text: pin.id}), el('span', {text: ` · ${pin.version}`}),
          details(`knowledge-pin:${pin.id}:${pin.version}:${pin.hash}`, tr('版本标识','Version identity'),
            el('p', {class: 'doc-muted', text: `Hash ${pin.hash}`}))));
      }
      node.append(list);
      const participation = usage.participation;
      const counts = [
        [participation?.contributions, 'contribution'],
        [participation?.supportCount, 'evidence record'],
        [participation?.scenarioRuns, 'scenario run'],
      ].filter(([count]) => Number.isSafeInteger(count) && count >= 0)
        .map(([count, label]) => `${count} ${label}${count === 1 ? '' : 's'}`);
      if (counts.length) node.append(el('p', {class: 'doc-muted', text: counts.join(' · ')}));
    } else node.append(el('p', {class: 'doc-muted', text: tr('尚未固定知识版本。','No knowledge versions are pinned.')}));
    const materials = asArray(usage.materials).filter(material => typeof material?.name === 'string' && material.name);
    if (materials.length) {
      node.append(el('h3', {class: 'doc-story-title', text: tr('项目材料','Project materials')}));
      const states = {
        applied: tr('已用于工作版','In working version'), adopted: tr('已采用','Adopted'), candidate: tr('已提出变更','Changes proposed'),
        'intake-clarification': tr('澄清时提供','Provided during clarification'), blocked: tr('待处理','Pending'), running: tr('处理中','Processing'), failed: tr('失败','Failed'),
      };
      const list = el('ul', {class: 'doc-changes'});
      for (const material of materials) {
        list.append(el('li', {}, el('span', {text: material.name}),
          el('span', {class: 'doc-muted', text: ` · ${states[material.status] || tr('已提供','Provided')}`})));
      }
      node.append(list);
    }
    return node;
  }

  function textRangeSection(working,basis) {
    const review=current?.textRangeReview;
    if (!working?.hash || review?.working?.hash!==working.hash || review.working.revision!==working.revision ||
      review.candidateId!==basis?.candidateId || review.specificationHash!==basis?.specificationHash || !review.rows?.length) return null;
    const zh=t.locale==='zh-CN';
    const labels=zh?{matched:'数值一致',different:'数值不同',missing:'未找到直接上限',unresolved:'待定位'}:
      {matched:'Range matches',different:'Range differs',missing:'No direct upper bound',unresolved:'Unresolved field'};
    const pending=review.rows.filter(row=>row.status!=='matched').length;
    const name=zh?`原文与文本长度 · ${pending} 项待核对`:`Source text limits · ${pending} to review`;
    const list=el('dl',{class:'doc-rules'});
    for (const [index,row] of review.rows.entries()) {
      const limit=value=>`${value.min??0}–${value.max??'∞'}`;
      const actual=row.actual?` · ${zh?'原型':'Prototype'} ${limit(row.actual)}`:'';
      const action=el('dd',{class:'doc-rule-value'},el('strong',{text:labels[row.status]}),
        el('p',{text:`${zh?'原文':'Source'} ${limit(row.requested)}${actual}`}),
        details(`bounds-${row.clauseId}-${index}`,`${zh?'查看原文':'Source'} · ${row.clauseId}`,
          el('pre',{class:'doc-source-verbatim',text:row.sourceText})));
      if (row.actionId && onLocate) action.append(el('button',{type:'button',class:'doc-link',dataset:{rangeAction:row.actionId},
        on:{click:()=>onLocate({kind:'action',id:row.actionId},basis)}},zh?'在原型中试用':'Try in prototype'));
      const suggestion = context.canDraftFeedback && onRequestReview && textRangeFeedback(row,basis,t.locale);
      if (context.canDraftFeedback && onPreviewRule && row.status==='missing' && row.actionId && row.field && row.requested.max<=4000)
        action.append(el('button',{type:'button',class:'doc-link',dataset:{previewRule:row.field},
          on:{click:()=>onPreviewRule(row)}},tr('按原文预览修订','Preview source rule')));
      if (suggestion) action.append(el('button',{type:'button',class:'doc-link',title:suggestion.text,
        dataset:{rangeFeedback:row.field},on:{click:()=>onRequestReview(suggestion)}},zh?'写入反馈草稿':'Add to feedback draft'));
      list.append(el('div',{class:'doc-rule',dataset:{rangeStatus:row.status}},
        el('dt',{class:'doc-rule-label',text:[row.actionName,row.field??row.name].filter(Boolean).join(' · ')}),action));
    }
    return section('text-ranges',name,el('p',{class:'doc-muted',text:zh?
      '仅对照原文中识别到的字符区间与直接输入条件。原型去掉首尾空白后按 Unicode 码点计数。其他规则和应用行为仍需验证。':
      'Only recognized ranges and direct guards are compared. The prototype counts trimmed Unicode code points. Other conditions and application behavior need separate checks.'}),list);
  }

  function render() {
    const headline = understandingHeadline(current);
    const working = current?.workingDraft ?? null;
    const title = understandingDocumentTitle(context);
    const article = el('article', {class: 'doc', 'aria-label': tr('当前需求理解','Current understanding')});
    article.append(el('h1', {class: 'doc-title', text: title}),
      el('hr', {class: 'doc-rule-line'}));
    if (!headline.available) {
      article.append(el('p', {class: 'doc-muted', text: tr('需求理解准备好后会显示在这里。','Your requirements are not ready to view yet.')}));
      return article;
    }
    const understanding = understandingOf();
    const basisWorking = understanding?.basis?.working;
    if (understanding?.maturity === 'working' && working &&
      (basisWorking?.hash !== working.hash || basisWorking?.revision !== working.revision)) {
      article.append(el('p', {class: 'doc-notice', role: 'status',
        text: tr('这份需求理解对应旧版本，请刷新查看当前需求。','This understanding belongs to an earlier working version. Refresh to view the current requirements.')}));
      return article;
    }
    if (understanding?.schema && understanding.schema !== UNDERSTANDING_SCHEMA) {
      article.append(el('p', {class: 'doc-muted', text: tr('部分内容无法解析，以下保留原始记录。','Some details use a format this view cannot read. The recorded information is shown without interpretation.')}));
    }
    notesBySection = groupRequirementsNotes(understanding);
    const interactions=current?.interactions;
    const chart=current?.trialView;
    const effects=interactions||chart?section('interactions',tr('试用时可以核对什么','What to check in the prototype'),
      chart?el('p',{class:chart.ok?'doc-muted':'doc-notice',text:chart.ok?
        tr('试用图表只读取筛选后的记录。请核对刻度和排列。离线副本仅保留原生视图。','The chart reads filtered records. Check scale and order. Offline copies retain only the native view.'):
        tr('图表暂不可用。原要求已保留，可在对话中重新描述。','The requested chart is unavailable. Revisit the request in chat.')}):null,
      ...(interactions?.gaps??[]).map(e=>el('p',{class:'doc-notice',text:tr(`还不能试「${e.quote}」。这项要求仍保留。`,`Not available to try yet · “${e.quote}”. This requirement is retained.`)})),
      ...(interactions?.bound??[]).map(e=>el('p',{text:tr(`可在原型中试「${e.quote}」，请核对实际结果。`,`Try “${e.quote}” and check the actual result.`)})),
      interactions?.audio?el('p',{class:'doc-muted',text:tr('音频只在本次页面停留期间可用，刷新后需重新选择文件。','Audio stays on this page. Select the file again after refreshing.')}):null):null;
    const sections = [textRangeSection(working,understanding?.basis),goalSection(), effects, workflowSection(), rulesSection(), dataSection(), changesSection(), knowledgeUsage()];
    article.append(...sections.filter(node => node !== null && node !== undefined));
    if (working) {
      const basisDetails = details('version-basis', tr('版本依据','Version basis'));
      basisDetails.className = 'doc-basis';
      basisDetails.append(el('p', {class: 'doc-muted', text: `${tr('工作版','Working revision')} r${working.revision} · hash ${working.hash || '—'}`}));
      const basis = understanding?.basis ?? null;
      if (basis?.candidateId) basisDetails.append(el('p', {class: 'doc-muted', text: `Candidate ${basis.candidateId}`}));
      if (basis?.specificationHash) basisDetails.append(el('p', {class: 'doc-muted', text: `Specification ${basis.specificationHash}`}));
      article.append(basisDetails);
    }
    return article;
  }

  function update(next, nextContext = context) {
    const scroll = root.scrollTop;
    current = next;
    context = nextContext ?? {};
    while (root.firstChild) root.removeChild(root.firstChild);
    root.append(render());
    if (typeof scroll === 'number') root.scrollTop = scroll;
  }

  update(view);
  return {element: root, destroy() { while (root.firstChild) root.removeChild(root.firstChild); }, update};
}
