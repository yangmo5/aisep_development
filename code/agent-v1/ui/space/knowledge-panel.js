import {knowledgeDisplayText, knowledgeDraftForEditing} from '../shared/knowledge-labels.js?v=20261125knowledgeenglish2';

const catalogPath = '/api/requirements-space/knowledge';
const rememberedPanels = new WeakMap();
const items = value => Array.isArray(value) ? value : [];
const json = value => JSON.stringify(value, null, 2);
const pinOf = value => value && {id: value.id, version: value.version, hash: value.hash};
const validPin = value => Boolean(value?.id && value?.version && value?.hash);
const pinLabel = value => `${value.id} @ ${value.version}`;
const samePin = (left, right) => validPin(left) && validPin(right) && left.id === right.id
  && left.version === right.version && left.hash === right.hash;
const mappingLabels = {
  unmapped: 'Unmapped', partial: 'Partially mapped', interpreted: 'Interpreted', compiled: 'Compiled',
  reference: 'Reference only', clarification: 'Needs clarification',
  pending_review: 'Pending review',
};
const contributionLabels = {
  'save-path': 'Persistence path', 'authorized-query': 'Authorized query', 'readback-scenario': 'Readback scenario',
  'readback-choice': 'Readback value choice', restart: 'Persistence after restart', 'history-continuity': 'History continuity check',
  'related-readback': 'Related fact readback', 'current-value': 'Current value', 'recorded-value': 'Value at event time',
  'fact.persist': 'Persistent fact required', 'fact.promised-later-observation': 'Subsequent observation promised',
  continuityRequired: 'Project requires history continuity',
};
const issueLabels = {
  APPLICABILITY_UNKNOWN: 'Rule applicability is unresolved',
  AUDIENCE_GRANT_REQUIRED: 'Project readback authorization evidence is required',
  TYPED_WRITE_SCENARIO_REQUIRED: 'A trial scenario identifying written fields is required',
  READBACK_INPUTS_REQUIRED: 'Readback scenario inputs are required',
  READBACK_TRAJECTORY_REQUIRED: 'A readback execution trace is required',
  HISTORY_OBSERVER_REQUIRED: 'A query or trace observing history continuity is required',
  RELATED_BINDING_AND_OBSERVER_REQUIRED: 'Related-fact bindings and observation evidence are required',
  RECORDED_VALUE_SEMANTICS_REVIEW: 'Review the rules for values at event time',
  KNOWLEDGE_POLICY_DECISION_CONFLICT: 'Shared rules conflict with existing project decisions',
  KNOWLEDGE_REBIND_REQUIRED: 'The working version changed; recheck project bindings',
  PROJECT_EXPECTATION_EVIDENCE_REQUIRED: 'Independent project expectations and verification evidence are required',
  RESOURCE_LIMIT: 'Impact calculation reached its resource limit',
  READBACK_RELEASE_REVIEW_REQUIRED: 'Confirm query access and source mappings in Requirements, then collect independent acceptance evidence.',
  READBACK_SOURCE_MAPPING_REQUIRED: 'Bind the command and query to confirmed source clauses and the same acceptance criterion.',
  READBACK_EXPECTATION_REQUIRED: 'Reviewed write/read expectations and query access denial scenarios are required.',
  READBACK_VALUE_SEMANTICS_REQUIRED: 'Select the value at event time or the current value.',
  READBACK_STAGE_BINDING_REQUIRED: 'The working version needs a business behavior or system verification stage.',
  RELATED_AUDIENCE_PERMISSION_MISMATCH: 'The same roles must be allowed to read both the primary and related records.',
  STALE_BASELINE: 'The knowledge baseline changed. Reload the current data.',
  STALE_REVISION: 'The catalog revision changed. Reload the editing baseline.',
  KNOWLEDGE_VERSION_EXISTS: 'This interpretation version is already published.',
  KNOWLEDGE_PUBLISH_BLOCKED: 'Publication requires passing checks for the current draft and checker.',
  KNOWLEDGE_STORAGE_INVALID: 'The current knowledge catalog snapshot could not be read.',
  KNOWLEDGE_SOURCE_UNKNOWN: 'The source asset was not found.',
  KNOWLEDGE_INTERPRETATION_UNKNOWN: 'The interpretation version was not found.',
  KNOWLEDGE_RUNNER_UNAVAILABLE: 'This interpretation has no trusted checker.',
  KNOWLEDGE_CHECK_CONTRACT_UNKNOWN: 'An independent check contract is missing.',
  KNOWLEDGE_CHECKER_MISMATCH: 'The check receipt does not match the registered checker.',
  KNOWLEDGE_WRITE_FORBIDDEN: 'Knowledge maintenance permission is required.',
  KNOWLEDGE_REQUEST_INVALID: 'The knowledge maintenance request is invalid.',
  KNOWLEDGE_DRAFT_UNKNOWN: 'The maintenance draft was not found.',
  KNOWLEDGE_DRAFT_INVALID: 'The knowledge draft is invalid. Inspect the diagnostic details.',
  KNOWLEDGE_CHECK_FAILED: 'Knowledge checks failed. Inspect the diagnostic details.',
  KNOWLEDGE_RELATION_REVIEW_STALE: 'The relation review changed. Prepare a new review.',
};
const explain = item => contributionLabels[item] ?? item;

function element(tag, options = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(options)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'className') node.className = value;
    else if (key === 'onClick') node.addEventListener('click', value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter(Boolean));
  return node;
}

const heading = text => element('h3', {}, text);
const muted = text => element('p', {className: 'kp-muted'}, text);
const statusChip = text => element('span', {className: 'kp-chip'}, text);
const button = (text, onClick, options = {}) => element('button', {type: 'button', onClick, ...options}, text);
const actions = (...content) => element('div', {className: 'kp-actions'}, ...content);
const details = (summary, ...content) => element('details', {}, element('summary', {}, summary), ...content);
const technical = (value, label = 'Technical details') => details(label, element('pre', {}, json(value)));
const namedField = (label, control) => element('label', {className: 'kp-field'}, element('span', {}, label), control);
const list = (entries, render) => element('ul', {className: 'kp-items'}, entries.map(entry => element('li', {}, render(entry))));
const section = (title, ...content) => element('section', {className: 'kp-section'}, heading(title), ...content);
const choice = (label, value) => element('option', {value}, label);

function diagnosticText(item) {
  const code = item?.code;
  if (Object.hasOwn(issueLabels, code)) return issueLabels[code];
  if (Object.hasOwn(relationReasons, code)) return relationReasons[code];
  if (code) return `System diagnostic (${code}). Inspect the diagnostic details.`;
  return typeof item?.message === 'string' && !/\p{Script=Han}/u.test(item.message)
    ? item.message : 'The operation could not be completed. Inspect the diagnostic details.';
}

function diagnosticView(item) {
  const message = diagnosticText(item);
  return element('div', {}, muted(message), item?.message && item.message !== message
    && technical({...item, code: item.code ?? null, message: item.message}, 'Original diagnostic'));
}

function mappingStatus(data) {
  const source = data.existingSource ?? data.asset ?? {};
  if (data.mappingStatus ?? source.mappingStatus) return data.mappingStatus ?? source.mappingStatus;
  const clauses = items(data.clauses ?? source.clauses);
  const mappings = items(data.bridgeMappings);
  const isMapped = clause => ['compiled', 'interpreted', 'mapped'].includes(clause.status ?? clause.use)
    || mappings.some(mapping => clauseMatches(clause, mapping));
  if (clauses.length && clauses.every(isMapped)) return 'interpreted';
  if (mappings.length || clauses.some(isMapped)) return 'partial';
  return clauses.length ? 'unmapped' : null;
}

function clauseMatches(clause, mapping) {
  return Boolean(mapping.clauseId) && (clause.id === mapping.clauseId || clause.id?.endsWith(`:${mapping.clauseId}`));
}

function entryLabel(entry) {
  if (typeof entry === 'string') return entry;
  return entry?.label ?? entry?.title ?? (entry?.code ? diagnosticText(entry) : entry?.message)
    ?? entry?.name ?? entry?.id ?? entry?.obligationId ?? 'Unnamed record';
}

function describedEntries(entries, empty) {
  return entries.length ? list(entries, entry => {
    if (typeof entry === 'string') return entry;
    const context = [entry.objectLabel ?? entry.fieldId, entry.stageLabel, entry.decisionLabel].filter(Boolean).join(' · ');
    const value = entry.projectValue ?? entry.value;
    return element('div', {}, element('strong', {}, entryLabel(entry)),
      entry.kind && element('span', {className: 'kp-muted'}, ` · ${explain(entry.kind)}`),
      context && muted(context), value !== undefined && muted(typeof value === 'object' ? json(value) : String(value)),
      entry.message && entryLabel(entry) !== (entry.code ? diagnosticText(entry) : entry.message)
        && muted(entry.code ? diagnosticText(entry) : entry.message),
      typeof entry.detail === 'string' && muted(entry.detail),
      entry.oldPolicy && muted(`Previous allowed values: ${items(entry.oldPolicy.allowedValues).map(explain).join(', ')}`),
      entry.newPolicy && muted(`Target allowed values: ${items(entry.newPolicy.allowedValues).map(explain).join(', ')}`),
      technical(entry));
  }) : muted(empty);
}

function pinList(pins, empty, open) {
  return pins.length ? list(pins, pin => element('div', {},
    open && validPin(pin) ? button(pinLabel(pin), () => open(pin)) : pinLabel(pin),
    pin.hash && technical(pin, 'Inspect pinned identity'))) : muted(empty);
}

function ruleList(rules) {
  return list(rules, rule => element('div', {}, element('strong', {}, knowledgeDisplayText(entryLabel(rule))),
    rule.explanation && muted(knowledgeDisplayText(rule.explanation)),
    items(rule.requires).length && muted(`Applicability: ${rule.requires.map(explain).join(', ')}`),
    items(rule.emits).length && muted(`Rule contributions: ${rule.emits.map(explain).join(', ')}`),
    rule.policy && muted(`Business choice: ${items(rule.policy.allowedValues).map(explain).join(', ')}`)));
}

function compare(before, after, {left, right, caption} = {}) {
  const changes = [];
  if (before?.title !== after?.title) changes.push({name: 'Interpretation title', a: knowledgeDisplayText(before?.title), b: knowledgeDisplayText(after?.title),
    raw: {before: before?.title, after: after?.title}});
  for (const [field, label] of [['sources', 'Source clauses'], ['rules', 'Rule contributions'], ['checks', 'Checks']]) {
    const first = new Map(items(before?.[field]).map(item => [item.id, item]));
    const second = new Map(items(after?.[field]).map(item => [item.id, item]));
    const asDraft = item => {
      if (!item) return undefined;
      if (field === 'sources') {
        const {id, template, clauseId, excerptHash} = item;
        return {id, template, clauseId, excerptHash};
      }
      const {hash, ...definition} = item;
      return definition;
    };
    const describe = item => item && [knowledgeDisplayText(item.title) ?? (item.clauseId ? `${item.template?.id ?? ''} / ${item.clauseId}` : item.id),
      knowledgeDisplayText(item.explanation ?? item.expectation), items(item.requires).map(explain).join(', '), items(item.emits).map(explain).join(', '),
      item.policy && items(item.policy.allowedValues).map(explain).join(', ')].filter(Boolean).join(' · ');
    for (const id of new Set([...first.keys(), ...second.keys()])) {
      const a = first.get(id);
      const b = second.get(id);
      if (json(asDraft(a)) !== json(asDraft(b))) changes.push({name: `${label} · ${id}`, a: describe(a), b: describe(b), raw: {before: asDraft(a), after: asDraft(b)}});
    }
  }
  return details(caption, element('div', {className: 'kp-comparison'}, element('strong', {}, left), element('strong', {}, right)),
    changes.length ? list(changes, change => element('div', {}, element('strong', {}, change.name),
      element('div', {className: 'kp-comparison'}, element('div', {}, change.a ?? 'Not included'), element('div', {}, change.b ?? 'Removed')),
      change.raw && technical(change.raw, 'Original field values and local edits'))) : muted('Sources, rules and checks have no content differences.'));
}

function deriveDraft(release) {
  if (!release || !/^\d+\.\d+\.\d+$/.test(release.version)) return null;
  const {review, hash, version, sources, rules, checks, ...base} = release;
  const [major, minor, patch] = version.split('.');
  return {...base, version: `${major}.${minor}.${Number(patch) + 1}`, status: 'draft',
    sources: items(sources).map(({id, template, clauseId, excerptHash}) => ({id, template, clauseId, excerptHash})),
    rules: items(rules).map(({hash, ...rule}) => rule), checks: items(checks).map(({hash, ...check}) => check)};
}

const relationReasons = {
  RELATED_RELATION_BASIS_REQUIRED: 'Select a reviewed project source that explicitly supports this relation.',
  RELATED_BINDING_AND_OBSERVER_REQUIRED: 'Use one trace observing the primary fields, history and related collections, with a query for each collection.',
  RELATED_LINK_BINDING_REQUIRED: 'The related-record key must contain a foreign key and an independent record key, fully mapping to the primary object key.',
  RELATED_PRIMARY_IDENTITY_REQUIRED: 'The primary object key differs from the project declaration. Check its fields and values.',
  RELATED_INDEPENDENT_ASSERTIONS_REQUIRED: 'Check write/read order, complete expected rows, unique record keys and matching object-key values.',
  RELATED_QUERY_BINDING_REQUIRED: 'The query must cover the related-record key and meet project access conditions.',
  RELATED_RELATION_CANDIDATE_REQUIRED: 'The working version has no verifiable business scenario.',
  RELATED_RELATION_HOLE_CONFLICT: 'The relation decision conflicts with the reviewed requirements.',
  RECORDED_VALUE_SEMANTICS_REVIEW: 'The field needs a valid decision about its value at event time.',
};
const fieldLabel = field => field?.name ?? field?.label ?? field?.id;
const unitLabel = unit => ({cent: 'cents', item: 'items'})[unit] ?? unit;
const businessName = query => [query?.entityName ?? query?.entityId, query?.fieldName ?? query?.fieldId].filter(Boolean).join(' · ');
const displayValue = value => value === null ? 'Null' : value === true ? 'Yes' : value === false ? 'No' : String(value ?? '');
const emptyExpectedRow = () => Object.create(null);
const blankAssertion = () => ({stepId: '', afterWriteStepId: '', rows: [emptyExpectedRow()]});
const relationDraft = () => ({bindingId: '', observerId: '', historyQueryId: '', relatedQueryId: '', basis: [], objectKey: Object.create(null),
  relatedKeyFields: [], linkFields: Object.create(null), history: [blankAssertion(), blankAssertion()], related: [blankAssertion()]});

function relationSelect(label, entries, selected, update, disabled = false, prompt = 'Select') {
  const control = element('select', {required: true, disabled}, choice(prompt, ''), entries.map(item => choice(item.label, item.id)));
  control.value = selected;
  control.addEventListener('change', () => update(control.value));
  return namedField(label, control);
}

function relationValue(field, label, saved, update, {disabled, key} = {}) {
  const {kind, values, unit} = field.valueType ?? {};
  const nullable = field.nullable && !key;
  const selected = saved?.value ?? '';
  const attributes = {'aria-label': label, required: (key || field.nonEmpty) && !nullable, disabled: disabled || saved?.empty};
  let control;
  if (['bool', 'enum'].includes(kind)) {
    const options = kind === 'bool' ? ['true', 'false'] : items(values);
    control = element('select', {...attributes, required: !saved?.empty}, choice('Select', ''),
      options.map(value => choice(kind === 'bool' ? displayValue(value === 'true') : value, value)));
  } else {
    control = element('input', {...attributes, type: kind === 'integer' ? 'number' : 'text', step: kind === 'integer' ? '1' : null,
      required: (kind === 'integer' || attributes.required) && !saved?.empty});
  }
  control.value = selected;
  let empty;
  if (nullable) {
    empty = element('input', {type: 'checkbox', checked: saved?.empty, disabled, 'aria-label': `${label} is null`});
    empty.addEventListener('change', () => {
      control.disabled = empty.checked;
      update({value: control.value, empty: empty.checked});
    });
  }
  control.addEventListener('input', () => update({value: control.value, empty: Boolean(empty?.checked)}));
  return element('div', {className: 'kp-relation-value'}, control, empty && element('label', {className: 'kp-check'}, empty, 'Null'),
    unit && element('small', {className: 'kp-muted'}, unitLabel(unit)));
}

function readRelationValue(field, entry, label, key = false) {
  if (entry?.empty && field.nullable && !key) return null;
  const value = entry?.value ?? '';
  const {kind, values} = field.valueType ?? {};
  if (kind === 'integer' && /^-?\d+$/.test(value) && value !== '-0' && Number.isSafeInteger(Number(value))) return Number(value);
  if (kind === 'bool' && ['true', 'false'].includes(value)) return value === 'true';
  if (kind === 'enum' && items(values).includes(value)) return value;
  if (kind === 'text' && (!(field.nonEmpty || key) || value.trim())) return value;
  throw new Error(`Enter a valid ${kind === 'integer' ? 'integer' : 'value'} for ${label}.`);
}

function relationTable(caption, fields, rows, render, remove) {
  const fieldHeading = field => `${fieldLabel(field)}${field.valueType?.unit ? ` (${unitLabel(field.valueType.unit)})` : ''}`;
  return element('div', {className: 'kp-table-scroll', tabindex: '0', role: 'region', 'aria-label': caption},
    element('table', {className: 'kp-relation-table'}, element('caption', {}, caption),
      element('thead', {}, element('tr', {}, fields.map(field => element('th', {scope: 'col'}, fieldHeading(field))),
        remove && element('th', {scope: 'col'}, 'Actions'))),
      element('tbody', {}, rows.map((row, index) => element('tr', {}, fields.map(field => element('td', {}, render(field, row, index))),
        remove && element('td', {}, remove(index)))))));
}

function relationSummary(summary) {
  const {terms, observer, historyQuery, relatedQuery, primaryIdentity} = summary;
  const names = (query, keys) => items(keys).map(id => fieldLabel(items(query?.fields).find(field => field.id === id)) ?? id).join(', ');
  const step = id => {
    const index = items(observer?.steps).findIndex(step => step.id === id);
    return index === -1 ? id : `${index + 1}. ${observer.steps[index].label || id}`;
  };
  const checks = (label, query, entries) => section(label, items(entries).map((assertion, index) => element('div', {},
    element('p', {}, `${step(assertion.afterWriteStepId)} → ${step(assertion.stepId)}`),
    relationTable(`Expectation ${index + 1}`, items(query?.projectedFields), items(assertion.rows),
      (field, row) => displayValue(row[field.id])))));
  return [heading('Review business relation'), muted(`Observation trace: ${observer?.name ?? observer?.id}`),
    element('dl', {className: 'kp-relation-pair'},
      element('dt', {}, 'Primary object and history'), element('dd', {}, `${businessName(historyQuery)} · ${historyQuery?.name}`,
        element('p', {}, `Object key: ${names(historyQuery, primaryIdentity?.columns ?? terms?.to?.keyFields)}`),
        element('p', {}, `History record key: ${names(historyQuery, historyQuery?.businessKey?.columns)}`)),
      element('dt', {}, 'Related records'), element('dd', {}, `${businessName(relatedQuery)} · ${relatedQuery?.name}`,
        element('p', {}, `Related record key: ${names(relatedQuery, terms?.from?.keyFields)}`),
        list(Object.entries(terms?.linkFields ?? {}), ([from, to]) => `${names(relatedQuery, [from])} → ${names(historyQuery, [to])}`))),
    muted(`Existing readback decision: ${explain(summary.valueSemantics?.value)}`),
    section('Reviewed original sources', list(items(summary.sources), source => element('blockquote', {}, source.text))),
    checks('Independent history-query expectations', historyQuery, summary.history), checks('Independent related-query expectations', relatedQuery, summary.related),
    technical({terms, primaryIdentity, decision: summary.valueSemantics}, 'Relation and decision identity')];
}

function relationConfiguration(options, draft) {
  const binding = items(options.bindings).find(item => item.id === draft.bindingId);
  const observers = items(options.observers).filter(item => binding && items(item.fieldIds).includes(binding.fieldId));
  const observer = observers.find(item => item.id === draft.observerId);
  const queries = items(options.queries).filter(query => items(observer?.fieldIds).includes(query.fieldId)
    && items(observer?.steps).some(step => step.queryId === query.id));
  const historyChoices = queries.filter(query => query.businessKey?.scope === query.fieldId
    && items(options.objectKeys).some(key => key.scope === query.entityId));
  const history = historyChoices.find(item => item.id === draft.historyQueryId);
  const relatedChoices = queries.filter(query => history && query.fieldId !== history.fieldId);
  const related = relatedChoices.find(item => item.id === draft.relatedQueryId);
  const objectKey = items(options.objectKeys).find(key => key.scope === history?.entityId);
  const objectFields = items(objectKey?.columns).map(id => items(history?.fields).find(field => field.id === id)).filter(Boolean);
  return {binding, observers, observer, historyChoices, history, relatedChoices, related, objectFields};
}

function relationSelection(draft, options, config) {
  const {observer, history, related, objectFields} = config;
  const {bindingId, observerId, historyQueryId, relatedQueryId, linkFields} = draft;
  if (!observer || !history || !related || !objectFields.length) throw new Error('Select a valid observation trace, history query, related query and existing object key first.');
  const basis = draft.basis.filter(id => items(options.sources).some(source => source.id === id));
  if (!basis.length) throw new Error(relationReasons.RELATED_RELATION_BASIS_REQUIRED);
  const relatedKeyFields = draft.relatedKeyFields.filter(id => items(related.projectedFields).some(field => field.id === id));
  const fk = Object.fromEntries(Object.entries(linkFields).filter(([from, to]) => relatedKeyFields.includes(from) && objectFields.some(field => field.id === to)));
  if (Object.keys(fk).length !== objectFields.length || new Set(Object.values(fk)).size !== objectFields.length
    || relatedKeyFields.length <= objectFields.length) throw new Error(relationReasons.RELATED_LINK_BINDING_REQUIRED);
  const objectKey = Object.fromEntries(objectFields.map(field => [field.id, readRelationValue(field, draft.objectKey[field.id], fieldLabel(field), true)]));
  const serialize = (assertions, query, keys) => assertions.map(({stepId, afterWriteStepId, rows}) => ({stepId, afterWriteStepId,
    rows: rows.map(row => Object.fromEntries(query.projectedFields.map(field => [field.id,
      readRelationValue(field, row[field.id], fieldLabel(field), keys.includes(field.id))])))}));
  return {bindingId, observerId, historyQueryId, relatedQueryId, basis, objectKey, relatedKeyFields, linkFields: fk,
    history: serialize(draft.history, history, items(history.businessKey.columns)), related: serialize(draft.related, related, relatedKeyFields)};
}

export function mountKnowledgePanel({root, project, api, locale='en', onAdopted, onIntroduce, onEditTemplate, initialView = 'catalog', initialQuery = '', initialSource = '', forceInitial = false}) {
  const tr=(zh,en)=>locale==='zh-CN'?zh:en;
  const labels=locale==='zh-CN'?{unmapped:'仅供参考',partial:'部分已映射',interpreted:'已有解读',compiled:'已编译',
    reference:'仅供参考',clarification:'待澄清',pending_review:'待审阅','provided-reference':'仅供参考'}:mappingLabels;
  const projectId = typeof project === 'string' ? project : project?.id;
  const projectLabel = project?.title || projectId;
  const panelByProject = rememberedPanels.get(root.ownerDocument) ?? new Map();
  rememberedPanels.set(root.ownerDocument, panelByProject);
  const reopened = panelByProject.get(projectId);
  const projectPath = projectId ? `/api/projects/${encodeURIComponent(projectId)}/requirement-space/knowledge` : null;
  const view = element('section', {className: 'kp-panel', 'aria-label': tr('知识库','Knowledge')});
  const search = element('input', {type: 'search', placeholder: tr('搜索标题、标准或编号','Search sources, standards or IDs'), maxlength: 250, 'aria-label': tr('搜索知识库','Search knowledge')});
  const catalogStatus = element('p', {className: 'kp-muted', role: 'status'});
  const sidebar = element('nav', {className: 'kp-catalog', 'aria-label': tr('知识目录','Knowledge catalog')});
  const pane = element('article', {className: 'kp-detail', 'aria-label': tr('资料详情','Knowledge details')});
  const notice = element('div', {className: 'kp-notices'},
    element('div', {role: 'status', 'aria-label': tr('操作状态','Knowledge operation status')}), element('div', {role: 'alert'}));
  const grid = element('div', {className: 'kp-layout'}, element('div', {className: 'kp-sidebar'},
    namedField(tr('查找资料','Search sources'), search), catalogStatus, sidebar), pane);
  view.append(notice, grid);
  root.append(view);

  const editors = reopened?.editors ?? new Map();
  const relation = {open: reopened?.relation?.open ?? false, draft: reopened?.relation?.draft ?? relationDraft(),
    prepared: null, problem: null};
  const readback = {proposalId: '', value: '', prepared: null, residual: [], decision: null};
  search.value = reopened?.query ?? initialQuery;
  const state = {choice: null, catalog: null, project: null, preview: null, target: '', stale: false, receipt: null, pending: false};
  let listing = 0;
  let selection = 0;
  let timer;
  let disposed = false;

  const get = path => api(path, {method: 'GET'});
  const post = (path, body) => api(path, {method: 'POST', body});
  const matches = choice => state.choice === choice && !disposed;
  const lookup = (id, version) => get(`${catalogPath}?${new URLSearchParams({interpretation: id, ...version && {version}})}`);
  const activeEditor = id => editors.get(id);

  function inform(text = '', error = false) {
    notice.firstElementChild.textContent = error ? '' : text;
    notice.lastElementChild.textContent = error ? text : '';
  }

  function explainError(error, recovery) {
    inform();
    notice.lastElementChild.replaceChildren(diagnosticView(error),
      ...error.status === 409 && recovery ? [muted(recovery)] : []);
  }

  function renderList() {
    const data = state.catalog;
    function navButton(kind, id, label, description) {
      const selected = state.choice?.kind === kind && state.choice.id === id;
      return button(element('span', {}, element('strong', {}, label), description && element('small', {}, description)),
        () => select(kind, id), {className: 'kp-link', 'aria-current': selected ? 'true' : null, 'data-kp-nav': `${kind}:${id ?? ''}`});
    }
    const focus = document.activeElement?.dataset.kpNav;
    const releases = new Map([...items(data?.releases), ...items(data?.drafts)].map(item => [item.id, item]));
    const background = items(data?.sources).filter(source => source.kind === 'project-background');
    const engineering = items(data?.sources).filter(source => source.kind !== 'project-background');
    const sourceGroup = (title, entries) => entries.length ? element('section', {className: 'kp-source-group'}, heading(title),
      element('div', {className: 'kp-source-list'}, entries.map(source => navButton('source', source.id,
        knowledgeDisplayText(source.title) || source.id, source.kind === 'project-background'
          ? [source.version, tr('参考','Reference')].filter(Boolean).join(' · ')
          : labels[source.mappingStatus] ?? source.mappingStatus ?? 'Source')))) : null;
    sidebar.replaceChildren(...[
      projectPath && navButton('project', projectId, 'Project knowledge', null),
      items(data?.practices).length ? element('section', {className:'kp-source-group'},heading(tr('工程默认实践','Engineering defaults')),
        element('div',{className:'kp-source-list'},data.practices.map(p=>navButton('practice',p.id,tr(...p.title),`v${p.version}`)))) : null,
      items(data?.unavailable).map(source=>muted(tr(`${source.title} 暂不可用 · ${source.missing.join(' / ')||'请核对原件'}`,`${source.title} unavailable · ${source.missing.join(' / ')||'Check original sources'}`))),
      sourceGroup(tr('项目参考资料','Background sources'), background), sourceGroup(tr('工程模板','Engineering sources'), engineering),
      data && !items(data.sources).length && !items(data.practices).length && muted(tr('没有匹配的资料。','No matching sources.')),
      releases.size ? details(tr('规则解读','Interpretations'), element('div', {}, [...releases.values()].map(item =>
        navButton('interpretation', item.id, knowledgeDisplayText(item.title) || item.id)))) : null].flat().filter(Boolean));
    if (focus) [...sidebar.querySelectorAll('[data-kp-nav]')].find(node => node.dataset.kpNav === focus)?.focus({preventScroll: true});
  }

  async function loadCatalog(initial = false) {
    const seq = ++listing;
    const query = search.value.trim();
    catalogStatus.textContent = tr('正在读取目录…','Loading catalog…');
    try {
      const data = await get(`${catalogPath}?${new URLSearchParams({q: query})}`);
      if (disposed || seq !== listing) return;
      state.catalog = data;
      const hits=items(data.sources), practices=items(data.practices);
      const count = query ? hits.length : data.totalSources;
      const enCount = `${count} ${count === 1 ? 'source' : 'sources'} · ${practices.length} ${practices.length === 1 ? 'practice' : 'practices'}`;
      catalogStatus.textContent = tr(query ? `找到 ${count} 份资料和 ${practices.length} 项实践` : `${count} 份资料 · ${practices.length} 项实践`,enCount);
      const present=state.choice?.kind==='source'?hits:state.choice?.kind==='practice'?practices:null;
      if(present&&!present.some(item=>item.id===state.choice.id)){state.choice=null;selection++;}
      renderList();
      if(!state.choice) {
        if(initial&&initialSource&&hits.some(item=>item.id===initialSource))await select('source',initialSource,false);
        else if(practices.length)await select('practice',practices[0].id,false);
        else if(hits.length)await select('source',hits[0].id,false);
        else showPane(mainHeading(tr('未找到匹配的资料','No matching sources')),muted(tr('试试其他标题、标准或编号。','Try another title, standard or source ID.')));
      }
    } catch (error) {
      if (disposed || seq !== listing) return;
      catalogStatus.textContent = tr('无法读取目录','Unable to load catalog');
      explainError(error);
      catalogStatus.append(' ', button(tr('重试','Retry'), () => loadCatalog(initial)));
    }
  }

  search.addEventListener('input', () => {
    clearTimeout(timer);
    listing += 1;
    timer = setTimeout(() => loadCatalog(), 220);
  });

  function showPane(...children) {
    const focusKey = pane.contains(document.activeElement) && document.activeElement.dataset.kpFocus;
    pane.replaceChildren(...children.flat().filter(Boolean));
    if (focusKey) [...pane.querySelectorAll('[data-kp-focus]')].find(node => node.dataset.kpFocus === focusKey)?.focus({preventScroll: true});
  }

  const mainHeading = text => element('h2', {tabindex: '-1', 'data-kp-focus': 'heading'}, text);
  const focusHeading = () => pane.querySelector('h2')?.focus();

  async function select(kind, id, focus = true) {
    const selected = {kind, id};
    state.choice = selected;
    const seq = ++selection;
    inform();
    renderList();
    // Keep the detail region at the top when moving between entries on a narrow viewport.
    const draw = (...content) => { showPane(...content); if (focus) focusHeading(); };
    if(kind==='practice') {
      const p=items(state.catalog?.practices).find(item=>item.id===id);
      if(!p)return;
      draw(mainHeading(tr(...p.title)),element('div',{className:'kp-meta'},statusChip(tr('工程默认实践','Engineering default')),statusChip(`v${p.version}`),statusChip(p.reviewedOn)),
        element('p',{},tr(...p.guidance)),muted(tr('只补充未指定的细节。用户明确指定的规则优先，旧项目沿用原版本。','Fills unspecified details only. Explicit choices take priority. Existing projects keep their original version.')),
        heading(tr('适用范围','Applies to')),element('p',{},tr(...p.scope)),
        p.exceptions && heading(tr('例外与边界','Exceptions and limits')),p.exceptions && element('p',{},tr(...p.exceptions)),
        heading(tr('怎么验证','How to verify')),element('p',{},tr(...p.check)),
        heading(tr('参考依据','References')),p.basis && muted(tr(...p.basis)),actions(p.sources.map(source=>element('a',{href:source.url,target:'_blank',rel:'noopener noreferrer'},source.label))),
        technical({id:p.id,version:p.version,sha256:p.hash},tr('版本指纹','Version identity')));
      return;
    }
    if (kind === 'project') {
      draw(mainHeading('Project knowledge'), muted('Loading project knowledge…'));
      await loadProject(selected);
      return;
    }
    draw(mainHeading(tr('正在读取资料…','Loading details…')));
    try {
      const data = kind === 'source' ? await get(`${catalogPath}?${new URLSearchParams({source: id})}`) : await lookup(id);
      if (disposed || seq !== selection) return;
      if (kind === 'source') renderSource(selected, data);
      else {
        const editor = activeEditor(id) ?? {};
        if (editor.dirty && editor.base?.revision !== data.revision) editor.stale = true;
        if (!editor.dirty) {
          if (editor.base?.release?.version !== data.release?.version) editor.selectedRelease = null;
          editor.base = data;
          editor.stale = false;
          editor.draft = null;
          if (data.draft) editDraft(editor, data.draft);
        }
        editor.loadingVersion = false;
        editors.set(id, editor);
        renderInterpretation(selected);
      }
    } catch (error) {
      if (disposed || seq !== selection) return;
      explainError(error);
      draw(mainHeading('Unable to load details'), button('Reload details', () => select(kind, id)));
    }
  }

  function renderSource(selected, data) {
    const source = data.existingSource ?? data.asset ?? {};
    if (source.kind === 'project-background') { renderBackgroundSource(selected, data, source); return; }
    const clauses = items(data.clauses ?? source.clauses);
    const mappings = items(data.bridgeMappings);
    const status = mappingStatus(data);
    const sourceText = data.text ?? source.text ?? source.markdown;
    const main = [mainHeading(knowledgeDisplayText(source.title) || selected.id), element('div', {className: 'kp-meta'},
      statusChip(tr('工程模板','Engineering source')), status && statusChip(labels[status] ?? status)),
      source.sourceChanged && muted('The file differs from the registered source. Review it before publication.')];
    if(onIntroduce)main.push(muted(tr('展开条款，选择要带入对话的原文。','Expand a clause to attach its exact text as reference.')));
    if(onEditTemplate)main.push(details(tr('维护','Maintenance'),
      muted(tr('编辑将建立工作副本，发布新版本后可检索。','Editing creates a working copy. Publish a new version to make it searchable.')),
      actions(button(tr('编辑模板','Edit template'),()=>onEditTemplate({id:source.id||selected.id,title:source.title||selected.id})))));
    if (mappings.length) {
      const byClause = new Map();
      for (const mapping of mappings) {
        const clauseId = mapping.clauseId || entryLabel(mapping);
        if (!byClause.has(clauseId)) byClause.set(clauseId, []);
        byClause.get(clauseId).push(mapping);
      }
      main.push(section('Clauses and knowledge interpretations', list([...byClause], ([clauseId, versions]) => {
        const excerpts = [...new Set(versions.map(mapping => mapping.text).filter(Boolean))];
        return element('div', {}, element('strong', {}, clauseId),
          actions(versions.filter(mapping => validPin(mapping.interpretation)).map(({interpretation}) =>
            button(`View ${pinLabel(interpretation)}`, () => openVersion(interpretation)))),
          excerpts.length && details('View original clause', excerpts.map(text => element('pre', {}, text))),
          technical(versions, 'Pinned clause identity'));
      })));
    }
    main.push(section(tr('原文内容','Source content'), sourceText && details(tr('查看完整原文','Show complete source'), element('pre', {}, sourceText)),
      !sourceText && clauses.length && muted('Source excerpts are provided by clause.'),
      clauses.length ? list(clauses, clause => {
        const mapping = mappings.find(value => clauseMatches(clause, value));
        const state = mapping ? mapping.status ?? 'interpreted' : clause.status ?? clause.use;
        const label = labels[state] ?? state;
        const span = clause.startLine ? `Lines ${clause.startLine}–${clause.endLine ?? clause.startLine}` : '';
        return details(element('span', {}, knowledgeDisplayText(clause.title) || clause.id, label && ` · ${label}`),
          span && muted(span), clause.text && element('pre', {}, clause.text),
          onIntroduce&&clause.text&&source.sourceHash&&button(tr('引用此条款','Attach this clause'),()=>matches(selected)&&onIntroduce({
            id:source.id,clauseId:clause.id,text:clause.text,version:source.managedVersion??'registered',hash:source.sourceHash})));
      }) : !sourceText && muted('The server did not provide the original source.')), technical({asset: data.asset, sourceHash: source.sourceHash, path: source.path}, tr('原文标识','Source identity')));
    showPane(main);
  }

  function renderBackgroundSource(selected, data, source) {
    const selectedIds = new Set(), excerpts = items(data.excerpts);
    const snapshot = data.provenance?.snapshot;
    const selectionStatus = element('p', {className: 'kp-muted', role: 'status'});
    const selectedMaterial = () => {
      const chosen = excerpts.filter(excerpt => selectedIds.has(excerpt.id));
      const header = `Knowledge reference: ${snapshot?.id || source.id} @ ${snapshot?.version || source.version || 'unknown'}\nSnapshot hash: ${snapshot?.hash || source.hash || 'unavailable'}\nProvided reference; source interpretation and requirements adoption remain separate.\n`;
      const text = header + chosen.map(excerpt => {
        const {snapshot: ignored, ...identity} = excerpt.provenance ?? {};
        return `\nSource: ${JSON.stringify(identity)}\n${excerpt.text}`;
      }).join('\n');
      return {chosen, text};
    };
    const introduce = onIntroduce ? button(tr('添加到需求对话','Add to requirements conversation'), () => {
      const {chosen, text} = selectedMaterial();
      if (!matches(selected) || !chosen.length || text.length > 4000) return;
      onIntroduce({id: source.id, title: `${source.title || selected.id} · ${chosen.map(excerpt => excerpt.clauseId || excerpt.id.split(':').at(-1)).join(', ')}`,
        text, provenance: {...data.provenance, excerpts: chosen.map(({id, provenance}) => ({id, ...provenance}))}});
    }, {className: 'kp-primary', disabled: true}) : null;
    const syncSelection = () => {
      const {chosen, text} = selectedMaterial(), count = chosen.length ? text.length : 0;
      selectionStatus.textContent = locale==='zh-CN' ? (chosen.length?`已选 ${chosen.length} 条 · ${count} / 4,000 字符${count>4000?' · 请减少条目':''}`:'选择摘录后可作为对话参考。') : chosen.length ? `${chosen.length} selected · ${count.toLocaleString('en-US')} / 4,000 characters${count > 4000 ? ' · Select fewer excerpts for this material.' : ''}`
        : 'Select exact source excerpts to add as a material.';
      if (introduce) introduce.disabled = !chosen.length || text.length > 4000;
    };
    function excerptRow(excerpt) {
      const input = element('input', {type: 'checkbox', 'aria-label':tr(`选择 ${excerpt.title}`,`Select ${excerpt.title}`), 'data-kp-excerpt': excerpt.id});
      input.checked = false;
      input.addEventListener('change', () => { input.checked ? selectedIds.add(excerpt.id) : selectedIds.delete(excerpt.id); syncSelection(); });
      return element('div', {className: 'kp-excerpt'}, element('label', {className: 'kp-excerpt-choice'}, input,
        element('span', {}, element('strong', {}, excerpt.title),
          element('small', {className: 'kp-muted'}, [excerpt.kind === 'standard-clause' ? tr('标准原文','Standard source') : tr('背景文档','Background document'),
            labels[excerpt.status] ?? excerpt.status].filter(Boolean).join(' · ')))),
        details(tr('查看摘录','Read excerpt'), element('pre', {}, excerpt.text), technical(excerpt.provenance, 'Exact source identity')));
    }
    const standards = excerpts.filter(excerpt => excerpt.kind === 'standard-clause');
    const documents = excerpts.filter(excerpt => excerpt.kind === 'document');
    const main = [mainHeading(source.title || selected.id), element('div', {className: 'kp-meta'},
      statusChip(tr('项目参考','Background source')), source.version && statusChip(source.version), statusChip(tr('参考','Reference'))),
      muted(tr('可将摘录作为对话参考。采用需求和确认供应商解释仍需另行处理。','Available reference material. Adding excerpts prepares conversation input; it does not adopt requirements or authorize supplier interpretations.')),
      onIntroduce && element('div', {className: 'kp-selection'}, selectionStatus, actions(introduce)),
      standards.length && section(tr('标准摘录','Standard excerpts'), standards.map(excerptRow)),
      documents.length && details(tr('背景文档','Background documents'), documents.map(excerptRow)),
      technical({provenance: data.provenance, snapshot: data.snapshot, sourceLedgers: data.sourceLedgers}, tr('完整来源信息','Complete source provenance'))];
    syncSelection(); showPane(main);
  }

  async function openVersion(pin) {
    await select('interpretation', pin.id);
    const selected = state.choice;
    if (selected?.id === pin.id && selected.kind === 'interpretation') await readVersion(selected, pin.version, pin.hash);
  }

  async function readVersion(selected, version, expectedHash) {
    const editor = activeEditor(selected.id);
    if (!editor) return;
    const request = Symbol();
    editor.versionRequest = request;
    editor.loadingVersion = true;
    renderInterpretation(selected);
    try {
      const data = await lookup(selected.id, version);
      if (!matches(selected) || editor.versionRequest !== request) return;
      if (!validPin(data.release) || data.release.id !== selected.id || data.release.version !== version
        || (expectedHash !== undefined && data.release.hash !== expectedHash)) {
        throw new Error('The server did not return the selected published identity.');
      }
      editor.selectedRelease = data.release;
      inform();
    } catch (error) {
      if (matches(selected) && editor.versionRequest === request) explainError(error);
    } finally {
      if (matches(selected) && editor.versionRequest === request) {
        editor.loadingVersion = false;
        renderInterpretation(selected);
      }
    }
  }

  function editorDraft(editor) {
    const {draft, title, version, definition} = editor;
    const parsed = JSON.parse(definition);
    if (!title.trim() || !version.trim()) throw new Error('Enter an interpretation title and version.');
    if (!['sources', 'rules', 'checks'].every(key => Array.isArray(parsed?.[key]))) throw new Error('Enter a knowledge definition with sources, rules and checks arrays.');
    const {sources, rules, checks} = parsed;
    return {...draft, title: title.trim(), version: version.trim(), sources, rules, checks};
  }

  function editDraft(editor, draft) {
    const edited = knowledgeDraftForEditing(draft);
    const {title, version, sources, rules, checks} = edited.draft;
    Object.assign(editor, {draft: edited.draft, title, version, definition: json({sources, rules, checks}),
      dirty: !editor.base.draft || edited.changed, confirm: false, compareSaved: edited.changed && Boolean(editor.base.draft)});
  }

  function renderInterpretation(selected) {
    if (!matches(selected)) return;
    const editor = activeEditor(selected.id);
    const {base} = editor;
    const release = base.release;
    const record = editor.selectedRelease ?? release;
    const versions = [...new Set([release?.version, ...items(state.catalog?.releases).filter(item => item.id === selected.id).map(item => item.version)].filter(Boolean))];
    const versionSelect = element('select', {'data-kp-focus': 'version-select'}, versions.map(version => choice(version, version)));
    if (record?.version) versionSelect.value = record.version;
    versionSelect.addEventListener('change', () => readVersion(selected, versionSelect.value));
    const main = [mainHeading(knowledgeDisplayText(release?.title ?? base.draft?.title) ?? selected.id)];
    if (record) {
      main.push(actions(namedField('Published versions', versionSelect), editor.loadingVersion && muted('Loading version…')));
      if (record.version !== release?.version && release) {
        main.push(compare(record, release, {left: `Previous ${record.version}`, right: `Editing baseline ${release.version}`, caption: 'Compare with selected publication'}));
      }
      main.push(details(`Rule contributions and checks · ${record.version}`, section('Rule contributions', ruleList(items(record.rules))),
        section('Checks', describedEntries(items(record.checks).map(check => ({...check, message: check.expectation})), 'No checks are provided.')),
        section('Pinned source clauses', list(items(record.sources), source => element('div', {},
          button(`${source.template?.id ?? 'Source'} / ${source.clauseId}`, () => select('source', source.template?.id)),
          source.text && details('View original clause', element('pre', {}, source.text))))),
        technical({schema: record.schema, id: record.id, version: record.version, status: record.status, hash: record.hash,
          review: record.review,
          sources: items(record.sources).map(({id, template, clauseId, excerptHash}) => ({id, template, clauseId, excerptHash})),
          checks: items(record.checks).map(({id, hash}) => ({id, hash}))}, 'Version identity and check records')));
    } else main.push(muted('This interpretation has no published versions.'));
    if (editor.draft) main.push(draftForm(selected, editor));
    else {
      const proposed = base.proposedDraft ?? deriveDraft(release);
      if (proposed) main.push(actions(button('Edit next draft', () => {
        editDraft(editor, proposed);
        renderInterpretation(selected);
        pane.querySelector('[data-kp-focus="draft-title"]')?.focus();
      }, {className: 'kp-primary'})));
    }
    showPane(main);
  }

  function draftForm(selected, editor) {
    const title = element('input', {type: 'text', value: editor.title, 'data-kp-focus': 'draft-title', disabled: state.pending});
    const version = element('input', {type: 'text', value: editor.version, 'data-kp-focus': 'draft-version', disabled: state.pending});
    const textarea = element('textarea', {rows: 13, spellcheck: 'false', 'data-kp-focus': 'draft-definition', disabled: state.pending}, editor.definition);
    const definitionDetails = details('Edit sources, rules and checks (JSON)', namedField('Knowledge definition', textarea));
    definitionDetails.open = Boolean(editor.expanded);
    definitionDetails.addEventListener('toggle', () => { if (definitionDetails.isConnected) editor.expanded = definitionDetails.open; });
    const fields = element('div', {className: 'kp-fields'}, namedField('Interpretation title', title), namedField('Draft version', version));
    const footer = element('div', {className: 'kp-editor-actions'});
    const difference = element('div');
    const {base} = editor;
    let parsed;
    try { parsed = editorDraft(editor); } catch { parsed = null; }
    const controls = details('Edit rule descriptions', list(items(parsed?.rules), (rule) => {
      const input = element('textarea', {rows: 2, disabled: state.pending}, rule.explanation ?? '');
      input.addEventListener('input', () => {
        try {
          const definition = JSON.parse(editor.definition);
          const target = definition.rules.find(item => item.id === rule.id);
          if (!target) throw new Error('Check the rule identity in the definition editor first.');
          target.explanation = input.value;
          textarea.value = editor.definition = json(definition);
          changed();
        } catch (error) { explainError(error); }
      });
      return namedField(knowledgeDisplayText(rule.title) ?? rule.id, input);
    }));
    controls.open = Boolean(editor.rulesExpanded);
    controls.addEventListener('toggle', () => { if (controls.isConnected) editor.rulesExpanded = controls.open; });

    function drawActions() {
      let draft;
      try { draft = editorDraft(editor); } catch { draft = null; }
      const scope = `${selected.id} @ ${editor.version}`;
      const check = editor.dirty ? null : editor.base.check;
      const canWrite = !state.pending && !editor.stale && editor.base.revision !== undefined && editor.base.revision !== null;
      const saved = !editor.dirty && editor.base.draft;
      const resultLabel = check?.passed === true ? 'Draft checks passed' : check?.passed === false ? 'Draft checks failed' : 'No checks for the current draft';
      const previous = editor.base.release;
      const open = difference.firstElementChild?.open;
      const comparisons = [];
      if (draft && previous) comparisons.push(compare(previous, draft, {
        left: `Published ${previous.version}`, right: `Draft ${draft.version}`, caption: 'Compare published version and draft',
      }));
      if (draft && editor.compareSaved && editor.base.draft) comparisons.push(compare(editor.base.draft, draft, {
        left: `Server draft ${editor.base.draft.version}`, right: `Local edits ${draft.version}`, caption: 'Compare server draft and local edits',
      }));
      difference.replaceChildren(...comparisons);
      if (open && difference.firstElementChild) difference.firstElementChild.open = true;
      const canPublish = Boolean(canWrite && saved && check?.passed === true && check.hash);
      const author = element('input', {required: true, 'data-kp-focus': 'publisher-name', value: editor.author ?? '', disabled: state.pending});
      author.addEventListener('input', () => { editor.author = author.value; });
      const confirmPublish = element('form', {className: 'kp-confirm'}, element('strong', {}, `Publish ${scope}`),
        muted('This publishes the global interpretation. Projects keep their current pinned versions.'), namedField('Publisher', author),
        actions(element('button', {className: 'kp-primary', type: 'submit', disabled: !canPublish}, `Confirm publication ${editor.version}`),
          button('Cancel', () => { editor.confirm = false; drawActions(); footer.querySelector('[data-kp-open-publish]')?.focus(); })));
      confirmPublish.addEventListener('submit', event => {
        event.preventDefault();
        if (!author.value.trim()) { author.setCustomValidity('Enter a publisher.'); author.reportValidity(); return; }
        void maintain(selected, editor, 'publish', {id: selected.id, version: editor.version, expectedCheckHash: check.hash, author: author.value.trim()});
      });
      author.addEventListener('input', () => author.setCustomValidity(''));
      footer.replaceChildren(
        element('p', {className: 'kp-muted'}, resultLabel),
        ...(check ? [details('View check results', list(items(check.results), result => element('div', {},
          element('strong', {}, `${entryLabel(result)} · ${result.passed === true ? 'Passed' : result.passed === false ? 'Failed' : 'Unknown'}`),
          list(items(result.observations).filter(value => value.message), diagnosticView),
          technical(result, 'Check observations and identity'))), technical(check, 'Check receipt identity'))] : []),
        ...(editor.stale ? [muted('The editing baseline changed. Reload it to review and save your current edits.')] : []),
        actions(button('Save draft', () => {
          try { void maintain(selected, editor, 'save-draft', {draft: editorDraft(editor)}); }
          catch (error) {
            explainError(error);
            if (!editor.title.trim()) title.focus();
            else if (!editor.version.trim()) version.focus();
            else { definitionDetails.open = true; textarea.focus(); }
          }
        }, {className: editor.dirty ? 'kp-primary' : '', 'data-kp-focus': 'save-draft', disabled: !canWrite || !editor.dirty}),
        button('Run checks', () => maintain(selected, editor, 'check-draft', {id: selected.id}),
          {className: saved && !canPublish ? 'kp-primary' : '', 'data-kp-focus': 'check-draft', disabled: !canWrite || !saved}),
        canPublish && !editor.confirm && button(`Publish ${editor.version}`, () => { editor.confirm = true; drawActions(); footer.querySelector('input')?.focus(); },
          {className: 'kp-primary', 'data-kp-open-publish': true}),
        editor.stale && button('Reload editing baseline', () => reloadEditor(selected, editor), {disabled: state.pending})),
        ...(editor.confirm && (canPublish || state.pending) ? [confirmPublish] : []));
    }

    function changed() {
      editor.dirty = true;
      editor.confirm = false;
      drawActions();
    }
    title.addEventListener('input', () => { editor.title = title.value; changed(); });
    version.addEventListener('input', () => { editor.version = version.value; changed(); });
    textarea.addEventListener('input', () => { editor.definition = textarea.value; changed(); });
    drawActions();
    return section('Edit draft', fields, controls, definitionDetails, difference, footer);
  }

  async function reloadEditor(selected, editor) {
    try {
      const data = await lookup(selected.id);
      if (!matches(selected)) return;
      const local = editor.dirty;
      Object.assign(editor, {base: data, stale: false, confirm: false, compareSaved: local && Boolean(data.draft)});
      if (!local) {
        editor.draft = null;
        if (data.draft) editDraft(editor, data.draft);
      }
      inform('Editing baseline reloaded.');
      renderInterpretation(selected);
      pane.querySelector('[data-kp-focus="draft-title"]')?.focus();
    } catch (error) { if (matches(selected)) explainError(error); }
  }

  async function maintain(selected, editor, action, body) {
    if (state.pending || editor.stale) return;
    state.pending = true;
    inform({ 'save-draft': 'Saving draft…', 'check-draft': 'Running checks…', publish: 'Publishing version…' }[action]);
    renderInterpretation(selected);
    try {
      const result = await post(catalogPath, {action, expectedRevision: editor.base.revision, ...body});
      if (disposed) return;
      if (action === 'publish') {
        if (!validPin(result.pin) || result.pin.id !== selected.id || result.pin.version !== body.version || !samePin(result.pin, result.record)) {
          throw new Error('The server did not return a verifiable publication identity. Reload the catalog.');
        }
        Object.assign(editor, {base: {revision: result.revision, release: result.record, draft: null, check: null},
          draft: null, selectedRelease: null, dirty: false, confirm: false});
        void loadCatalog();
        if (matches(selected)) inform(`Published ${pinLabel(result.pin)}.`);
      } else {
        if (!result.draft || result.draft.id !== selected.id || result.revision === undefined) throw new Error('The server did not return the current draft or revision.');
        editor.base = {...editor.base, ...result};
        editDraft(editor, result.draft);
        if (matches(selected)) inform(action === 'save-draft' ? `Saved draft ${result.draft.version}.` : 'Checks returned.');
      }
    } catch (error) {
      if (error.status === 409 || error.code === 'STALE_REVISION') editor.stale = true;
      if (matches(selected)) explainError(error, 'Reload the editing baseline.');
    } finally {
      state.pending = false;
      renderCurrent();
      if (matches(selected) && !pane.contains(document.activeElement)) {
        const focusTarget = action === 'save-draft' ? 'check-draft' : 'draft-title';
        pane.querySelector(`[data-kp-focus="${focusTarget}"]`)?.focus();
      }
    }
  }

  function upgradeTargets() {
    return items(state.project?.availableUpgrades).map(item => ({...item, pin: pinOf(item.to ?? item)})).filter(item => validPin(item.pin));
  }

  const pinKey = pin => `${pin.id}:${pin.version}:${pin.hash}`;
  const scopeLabel = scope => typeof scope === 'string' ? scope : scope?.title ?? scope?.label ?? scope?.name ?? scope?.description ?? scope?.id;

  function previewIsAdoptable(preview, target) {
    return !state.stale && !state.pending && preview?.status === 'review' && preview.baseline != null
      && preview.impact?.completeness === 'complete' && !needsReadbackBinding(preview)
      && preview.candidate?.eligibleForReview === true && Boolean(preview.candidate?.id)
      && validPin(target) && items(preview.candidate.pins).some(pin => samePin(pin, target)) && !items(preview.conflicts).length;
  }

  function renderProject(selected) {
    if (!matches(selected)) return;
    const current = state.project;
    const main = [mainHeading('Project knowledge'), muted(projectLabel)];
    if (!current) { showPane(main, button('Reload project knowledge', () => loadProject(selected))); return; }
    const targets = upgradeTargets();
    const target = targets.find(item => pinKey(item.pin) === state.target)?.pin;
    const selectTarget = element('select', {'data-kp-focus': 'upgrade-target', disabled: state.pending || !targets.length},
      choice('Select interpretation version', ''), targets.map(item => choice(`${knowledgeDisplayText(item.title) || item.pin.id} @ ${item.pin.version}`, pinKey(item.pin))));
    selectTarget.value = target ? state.target : '';
    selectTarget.addEventListener('change', () => {
      Object.assign(state, {target: selectTarget.value, preview: null, confirmAdoption: false});
      if (!state.stale) inform();
      renderProject(selected);
    });
    const participation = current.participation;
    const activeKnowledge = items(current.pins).length && participation?.contributions > 0 && participation?.supportCount > 0;
    main.push(section('Project pins', pinList(items(current.pins), 'The project has no pinned interpretations.', openVersion),
      activeKnowledge && muted(`Knowledge checks link ${participation.contributions} contributions and ${participation.supportCount} evidence records across ${participation.scenarioRuns ?? 0} scenario executions.`),
      current.baseline && technical(current.baseline, 'Project baseline identity')),
    section('Available versions and migration', targets.length ? actions(namedField('Migration target', selectTarget),
      button('Preview migration impact', () => previewProject(selected, target), {className: 'kp-primary', 'data-kp-focus': 'preview',
        disabled: state.pending || state.stale || !target || current.baseline == null})) : muted('No migration targets are available.'),
    current.baseline == null && muted('A valid requirements working version is required to preview migration.'),
    state.stale && muted('The working version or knowledge binding changed. Reload the project and review a new preview before adoption.'),
    button('Reload project knowledge', () => loadProject(selected, true), {'data-kp-focus': 'refresh-project', disabled: state.pending})),
    renderReadback(selected), renderRelation(selected),
    details('Current project decisions and residual items',
      section('Existing decisions', describedEntries(items(current.retainedDecisions), 'No existing decisions were reported.')),
      section('Residual items', describedEntries(items(current.residual), 'No residual items were reported.'))));
    if (state.preview) main.push(previewPanel(selected, state.preview, state.previewTarget));
    if (state.receipt ?? current.lastReceipt) {
      const receipt = state.receipt ?? current.lastReceipt;
      const scope = scopeLabel(receipt.scope) ?? projectLabel;
      main.push(section('Adoption receipt', element('p', {}, `Adopted · ${scope}`),
        receipt.revision !== undefined && muted(`Working revision ${receipt.revision}`),
        details('View adopted versions and receipt', section('Before adoption', pinList(items(receipt.oldPins), 'There were no pinned versions before adoption.')),
          section('After adoption', pinList(items(receipt.newPins), 'The receipt contains no pinned versions.')),
          muted(`Receipt ${receipt.id}`), technical(receipt))));
    }
    showPane(main);
  }

  function bindingFacts(binding) {
    const scenario = [binding?.writeScenario?.name, binding?.writeScenario?.stepLabel].filter(Boolean).join(' · ');
    const semantics = binding?.valueSemantics;
    return [scenario && muted(`Write scenario: ${scenario}`),
      semantics && muted(`${semantics.question === '回看事件时的值还是当前值？' || !semantics.question ? 'Readback value:' : semantics.question} ${explain(semantics.value) || 'Undecided'}`)];
  }

  function needsReadbackBinding(preview) {
    const project = state.project;
    return items(preview?.residual).some(item => item.code === 'KNOWLEDGE_BINDING_REQUIRED')
      || Boolean(project?.readbackReview && Array.isArray(project.bindingSummaries) && !project.bindingSummaries.length);
  }

  function renderReadback(selected) {
    const current = state.project;
    if (!current.readbackReview) return null;
    const {proposals, residual} = current.readbackReview;
    const available = items(proposals);
    const proposal = available.find(item => item.id === readback.proposalId) ?? (available.length === 1 ? available[0] : null);
    const value = readback.proposalId === proposal?.id ? readback.value : '';
    const prepared = readback.prepared?.summary?.id === proposal?.id ? readback.prepared : null;
    const scopeFields = ['entityId', 'fieldId', 'queryId'];
    const scoped = item => scopeFields.some(key => item[key]);
    const matchesScope = (item, target) => scopeFields.every(key => !item[key] || item[key] === target?.[key]);
    const projectIssues = items(residual).filter(item => !scoped(item));
    const scopedIssues = [...items(residual), ...readback.residual].filter(scoped);
    const proposalIssues = scopedIssues.filter(item => matchesScope(item, proposal));
    const fieldIssues = new Map();
    for (const item of scopedIssues) {
      if (available.some(target => matchesScope(item, target))) continue;
      const key = JSON.stringify(scopeFields.map(field => item[field] ?? null));
      if (!fieldIssues.has(key)) fieldIssues.set(key, []);
      fieldIssues.get(key).push(item);
    }
    const reviewGuidance = () => muted('Review sources, query access and independent acceptance evidence in Requirements.');
    const renderIssues = issues => list(issues, diagnosticView);
    const unmetFields = [...fieldIssues.values()].map(issues => {
      const [{entityId, fieldId, fieldName, queryId, queryName}] = issues;
      const title = [fieldName || fieldId, queryName || queryId].filter(Boolean).join(' · ') || entityId;
      return details(title, renderIssues(issues), reviewGuidance());
    });
    const children = [readback.decision && element('p', {}, 'Readback binding confirmed.'),
      readback.decision && muted('Continue to preview migration. Pinned versions change only through explicit adoption.'),
      projectIssues.length && renderIssues(projectIssues), projectIssues.length && reviewGuidance()];

    function update(proposalId, nextValue) {
      Object.assign(readback, {proposalId, value: nextValue, prepared: null, residual: []});
      renderProject(selected);
    }

    if (!available.length) {
      if (!projectIssues.length && !unmetFields.length && !readback.decision) children.push(muted(items(current.bindingSummaries).length
        ? 'An existing readback binding is available in the relation review.' : 'The working version has no reviewable readback proposals.'));
      return section('Project readback binding', children, unmetFields);
    }
    if (available.length > 1) {
      const picker = relationSelect('Readback proposal', available.map(item => ({id: item.id, label: `${item.fieldName} · ${item.queryName}`})),
        proposal?.id ?? '', id => update(id, ''), state.pending);
      picker.lastElementChild.dataset.kpFocus = 'readback-proposal';
      children.push(picker);
    }
    if (!proposal) return section('Project readback binding', children, unmetFields);
    const summary = prepared?.summary ?? proposal;
    const valueOptions = items(proposal.valueOptions);
    const picker = relationSelect('Readback value', valueOptions.map(item => ({id: item.value,
      label: Object.hasOwn(contributionLabels, item.value) ? explain(item.value) : item.label})),
      value, nextValue => update(proposal.id, nextValue), state.pending, 'Select a readback value');
    picker.lastElementChild.dataset.kpFocus = 'readback-value';
    const canSubmit = !state.pending && !state.stale && current.baseline != null && valueOptions.some(item => item.value === value);
    const roles = ids => items(ids).map(id => summary.roleNames?.[id] || id).join(', ');
    const allowed = roles(summary.allowedRoleIds);
    const denied = items(summary.deniedActorRoles).map(group => roles(group) || 'No role').join('; ');
    const issues = [...proposalIssues, ...readback.residual.filter(item => !scoped(item))];
    const summaryLabel = prepared ? 'Readback review summary' : 'Readback proposal';
    children.push(element('section', {className: 'kp-readback-summary', 'aria-label': summaryLabel}, heading(summaryLabel),
      element('p', {}, `${summary.fieldName} · ${summary.queryName}`),
      allowed && muted(`Read access: ${allowed}`), denied && muted(`Denied read access: ${denied}`),
      items(summary.scenarios).length && list(summary.scenarios, scenario => scenario.name ?? scenario.id),
      items(summary.sources).length && list(summary.sources, source => element('blockquote', {}, source.text)),
      prepared && element('p', {}, `Confirmed value: ${Object.hasOwn(contributionLabels, summary.valueSemantics)
        ? explain(summary.valueSemantics) : summary.valueLabel || summary.valueSemantics}`),
      prepared && technical(summary.checks, 'View independent inputs and expectations'),
      issues.length && renderIssues(issues), issues.length && reviewGuidance()),
    picker, prepared ? element('div', {className: 'kp-confirm'},
      muted(state.stale ? 'The summary is stale. Reload project knowledge and prepare a new review.' : 'Confirmation saves the readback rule using the reviewed query access scope.'),
      actions(button('Confirm readback binding', () => writeReadback(selected, prepared.input, prepared),
        {className: 'kp-primary', disabled: !canSubmit, 'data-kp-focus': 'readback-confirm'})))
      : actions(button('Prepare readback review', () => writeReadback(selected, {proposalId: proposal.id, valueSemantics: value}),
        {className: 'kp-primary', disabled: !canSubmit, 'data-kp-focus': 'readback-prepare'})));
    return section('Project readback binding', children, unmetFields);
  }

  async function writeReadback(selected, input, prepared) {
    if (!matches(selected) || state.pending || state.stale) return;
    const expectedBaseline = prepared?.baseline ?? state.project.baseline;
    if (expectedBaseline == null) return;
    state.pending = true;
    readback.residual = [];
    inform(prepared ? 'Confirming readback binding…' : 'Preparing readback review…');
    renderProject(selected);
    try {
      const result = await post(projectPath, {action: prepared ? 'confirm-readback-review' : 'prepare-readback-review',
        expectedBaseline, ...input, ...prepared && {reviewHash: prepared.reviewHash}});
      if (disposed) return;
      if (prepared) {
        if (!result.decision?.id || result.project?.baseline == null) throw new Error('The server did not return a readback decision and current project baseline.');
        Object.assign(readback, {proposalId: '', value: '', prepared: null, decision: result.decision});
        Object.assign(state, {project: result.project, receipt: result.project.lastReceipt ?? null, preview: null, confirmAdoption: false});
        relation.prepared = null;
        relation.problem = null;
        if (matches(selected)) inform('Readback binding saved.');
      } else if (result.status === 'ready' && result.baseline != null && result.reviewHash
        && result.summary?.id === input.proposalId && result.summary?.valueSemantics === input.valueSemantics) {
        readback.prepared = {...result, input};
        if (matches(selected)) inform('Review the readback summary and selected value.');
      } else {
        readback.residual = items(result.residual).length ? result.residual : [{message: 'The server did not return a confirmable readback summary.'}];
        if (matches(selected)) inform('Additional readback evidence is required.');
      }
    } catch (error) {
      if (error.status === 409) state.stale = true;
      if (matches(selected)) explainError(error, 'Reload project knowledge and prepare a new summary.');
    } finally {
      state.pending = false;
      renderCurrent();
      if (matches(selected)) pane.querySelector(`[data-kp-focus="${!prepared && readback.prepared ? 'readback-confirm' : 'readback-prepare'}"]`)?.focus();
    }
  }

  function renderRelation(selected) {
    const current = state.project;
    const {relationOptions: options} = current;
    const accordion = details('Business relation review');
    accordion.open = relation.open;
    accordion.addEventListener('toggle', () => { if (accordion.isConnected) relation.open = accordion.open; });
    const summaries = items(current.bindingSummaries);
    const baseText = muted('Review business relations and independent expectations against the same working version. Query access and knowledge adoption have separate reviews.');
    accordion.append(baseText);
    if (summaries.length) accordion.append(details('View project readback bindings', list(summaries, binding => element('div', {},
      element('strong', {}, binding.fieldName ?? binding.fieldId),
      bindingFacts(binding),
      items(binding.sources).length && details('Source evidence', list(binding.sources, source => element('blockquote', {}, source.text)))))));
    if (!options) {
      accordion.append(muted('A reviewable requirements working version or updated binding is required.'));
      return accordion;
    }
    const draft = relation.draft;
    const config = relationConfiguration(options, draft);
    const {binding, observers, observer, historyChoices, history, relatedChoices, related, objectFields} = config;
    const bindingDetail = binding && summaries.find(item => item.id === binding.id);
    const sources = items(options.sources);
    const permissionBlocks = items(options.permissionBlocks).filter(item => !binding || item.bindingId === binding.id);
    if (permissionBlocks.length) accordion.append(details('Relations with incompatible read access', list(permissionBlocks, item => element('div', {},
      item.queryName && element('strong', {}, item.queryName), diagnosticView(item)))));
    const blocked = [
      !items(options.bindings).length && 'No reviewable readback field binding is available.',
      !(binding ? observers : items(options.observers)).length && 'An existing business trace observing these fields is required.',
      !items(options.queries).length && 'An existing query reading persistent records is required.',
      !sources.length && 'Review the project sources first.',
      binding && bindingDetail?.valueSemantics?.value !== 'recorded-value' && relationReasons.RECORDED_VALUE_SEMANTICS_REVIEW,
      observer && !historyChoices.length && 'The trace needs a query containing the project object key and history record key.',
      history && !relatedChoices.length && 'The trace has no query for a related record collection.',
      history && !objectFields.length && 'The project object key has no matching history fields.',
      ...permissionBlocks.filter(item => binding && item.queryId === draft.relatedQueryId).map(diagnosticText),
    ].filter(Boolean);
    const form = element('form', {className: 'kp-relation-form', 'aria-label': 'Business relation form'});
    const fieldset = element('fieldset', {disabled: state.pending});
    const feedback = element('div', {className: 'kp-relation-feedback', tabindex: '-1', 'data-kp-focus': 'relation-result'});
    const setEdited = () => {
      relation.prepared = null;
      relation.problem = null;
      feedback.replaceChildren();
    };
    const redraw = () => {
      setEdited();
      renderProject(selected);
    };
    const setSource = (id, includes) => {
      draft.basis = includes ? [...draft.basis, id] : draft.basis.filter(item => item !== id);
      setEdited();
    };
    const setChoice = (key, value) => {
      draft[key] = value;
      if (key === 'bindingId') draft.observerId = '';
      if (key !== 'relatedQueryId') {
        if (key !== 'historyQueryId') draft.historyQueryId = '';
        Object.assign(draft, {objectKey: Object.create(null), history: [blankAssertion(), blankAssertion()], relatedQueryId: ''});
      }
      Object.assign(draft, {relatedKeyFields: [], linkFields: Object.create(null), related: [blankAssertion()]});
      redraw();
    };
    function selector(label, entries, key, identify, disabled) {
      const field = relationSelect(label, entries.map(item => ({id: item.id, label: identify(item)})), draft[key],
        value => setChoice(key, value), disabled);
      field.lastElementChild.dataset.kpFocus = key;
      return field;
    }
    function checked(label, has, update) {
      const input = element('input', {type: 'checkbox', checked: has});
      input.addEventListener('change', () => update(input.checked));
      return element('label', {className: 'kp-check'}, input, label);
    }
    const queryName = query => `${businessName(query)} / ${query.name}`;
    const bindingName = item => summaries.find(value => value.id === item.id)?.fieldName ?? item.fieldId;
    fieldset.append(element('legend', {}, 'Select project evidence'),
      selector('Readback field', items(options.bindings), 'bindingId', bindingName, !items(options.bindings).length),
      binding ? bindingFacts(bindingDetail) : items(options.bindings).length > 0 && muted('Select the business field, then its observation trace.'),
      selector('Observation trace', observers, 'observerId', item => item.name || item.id, !observers.length),
      selector('History query', historyChoices, 'historyQueryId', queryName, !historyChoices.length),
      selector('Related query', relatedChoices, 'relatedQueryId', queryName, !relatedChoices.length),
      sources.length && section('Relation evidence', list(sources, source => element('div', {},
        checked(`Use source ${source.id}`, draft.basis.includes(source.id), value => setSource(source.id, value)),
        element('blockquote', {}, source.text)))));
    if (blocked.length) fieldset.append(list(blocked, reason => muted(reason)));
    if (history && objectFields.length) fieldset.append(section('Primary object key', element('div', {className: 'kp-relation-fields'},
      objectFields.map(field => namedField(fieldLabel(field), relationValue(field, `Primary object key ${fieldLabel(field)}`, draft.objectKey[field.id],
        value => { draft.objectKey[field.id] = value; setEdited(); }, {key: true}))))));
    if (related) {
      const projected = items(related.projectedFields);
      const fields = projected.filter(field => items(related.fields).some(stored => stored.id === field.id));
      const compatible = (field, key) => (field.valueType?.kind === key.valueType?.kind && field.valueType?.unit === key.valueType?.unit);
      const keyChecks = fields.map(field => checked(fieldLabel(field), draft.relatedKeyFields.includes(field.id), value => {
        draft.relatedKeyFields = value ? [...draft.relatedKeyFields, field.id] : draft.relatedKeyFields.filter(id => id !== field.id);
        if (!value) delete draft.linkFields[field.id];
        setEdited();
        const group = fieldset.querySelector('[data-kp-link-fields]');
        group.replaceChildren(...linkSelectors());
      }));
      function linkSelectors() {
        return fields.filter(field => draft.relatedKeyFields.includes(field.id) && objectFields.some(key => compatible(field, key))).map(field => {
          const control = element('select', {}, choice('Independent record key', ''), objectFields.filter(key => compatible(field, key))
            .map(key => choice(fieldLabel(key), key.id)));
          control.value = draft.linkFields[field.id] ?? '';
          control.addEventListener('change', () => {
            if (control.value) draft.linkFields[field.id] = control.value;
            else delete draft.linkFields[field.id];
            setEdited();
          });
          return namedField(`${fieldLabel(field)} maps to primary object key`, control);
        });
      }
      fieldset.append(section('Related record key and foreign key', muted('Select columns uniquely identifying the related record, then map foreign keys to the primary object key.'),
        element('div', {className: 'kp-actions'}, keyChecks), element('div', {className: 'kp-relation-fields', 'data-kp-link-fields': true}, linkSelectors())));
    }
    function assertionEditor(kind, query, label, minimum) {
      const assertions = draft[kind];
      const steps = items(observer.steps).map((step, index) => ({...step, label: `${index + 1}. ${step.label || step.id}`}));
      const groups = assertions.map((assertion, index) => {
        const group = `${label} ${index + 1}`;
        const after = index === 0 ? -1 : steps.findIndex(step => step.id === assertions[index - 1].stepId);
        const selectedWrite = steps.findIndex(step => step.id === assertion.afterWriteStepId);
        const writes = steps.filter((step, i) => step.kind === 'action' && i > after
          && steps.some((read, j) => j > i && read.queryId === query.id));
        const reads = steps.filter((step, i) => step.kind === 'query' && step.queryId === query.id && selectedWrite >= 0 && i > selectedWrite);
        const relationKeys = kind === 'history' ? items(query.businessKey?.columns) : draft.relatedKeyFields;
        const reorder = (key, value) => {
          assertion[key] = value;
          if (key === 'afterWriteStepId') assertion.stepId = '';
          for (const later of assertions.slice(index + 1)) Object.assign(later, {stepId: '', afterWriteStepId: ''});
          redraw();
          pane.querySelector(`[data-kp-assert="${kind}-${index}-read"]`)?.focus();
        };
        const write = relationSelect(`${group} write step`, writes, assertion.afterWriteStepId, value => reorder('afterWriteStepId', value));
        const read = relationSelect(`${group} read step`, reads, assertion.stepId, value => reorder('stepId', value));
        write.lastElementChild.dataset.kpAssert = `${kind}-${index}-write`;
        read.lastElementChild.dataset.kpAssert = `${kind}-${index}-read`;
        return element('div', {className: 'kp-assertion'}, heading(group), element('div', {className: 'kp-relation-fields'}, write, read),
          relationTable(`${group} expected rows`, query.projectedFields, assertion.rows, (field, row, rowIndex) =>
            relationValue(field, `${group} row ${rowIndex + 1}: ${fieldLabel(field)}`, row[field.id],
              value => { row[field.id] = value; setEdited(); }, {key: relationKeys.includes(field.id)}), assertion.rows.length > 1
            ? row => button(`Remove row ${row + 1}`, () => { assertion.rows.splice(row, 1); redraw(); }) : null),
          actions(button(`Add row to ${group}`, () => { assertion.rows.push(emptyExpectedRow()); redraw(); }, {disabled: assertion.rows.length >= 128}),
            assertions.length > minimum && button(`Remove ${group}`, () => { assertions.splice(index, 1); redraw(); })));
      });
      return section(`${label} independent expectations`, groups, actions(button(`Add ${label} check`, () => { assertions.push(blankAssertion()); redraw(); },
        {disabled: assertions.length >= 64})));
    }
    if (history && related) fieldset.append(muted('Enter expected rows for every column of the selected query.'),
      assertionEditor('history', history, 'History readback', 2), assertionEditor('related', related, 'Related readback', 1));
    const canPrepare = current.baseline != null && !state.stale && !blocked.length && binding && history && related;
    fieldset.append(actions(element('button', {type: 'submit', className: 'kp-primary', disabled: !canPrepare}, 'Prepare relation review')));
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!canPrepare) return;
      try { void writeRelation(selected, relationSelection(draft, options, config)); }
      catch (error) { feedback.replaceChildren(element('p', {role: 'alert'}, error.message)); feedback.focus(); }
    });
    if (relation.problem?.length) feedback.append(heading('Review is blocked'), list(relation.problem, diagnosticView));
    if (relation.prepared) {
      const prepared = relation.prepared;
      feedback.append(element('div', {className: 'kp-confirm'}, relationSummary(prepared.summary),
        muted(state.stale ? 'Stale. Reload project knowledge and prepare a new summary.' : 'Confirmation records project relations and expectations. Read access and knowledge pins remain independently governed.'),
        actions(button('Confirm business relation', () => writeRelation(selected, prepared.selection, prepared),
          {className: 'kp-primary', disabled: state.stale || state.pending}))));
    }
    const decision = items(current.retainedDecisions).findLast(item => item.id?.startsWith('decision.knowledge.relation.'));
    if (decision) {
      accordion.append(section('Relation confirmation receipt', element('p', {}, 'Business relation and independent expectations confirmed.'),
        decision.atRevision !== undefined && muted(`Review baseline: working revision ${decision.atRevision}`), technical(decision, 'Decision identity')));
    }
    accordion.append(form);
    form.append(fieldset);
    accordion.append(feedback);
    return accordion;
  }

  async function writeRelation(selected, selection, prepared) {
    if (state.pending || state.stale || !matches(selected)) return;
    const action = prepared ? 'confirm-relation-review' : 'prepare-relation-review';
    const expectedBaseline = prepared?.baseline ?? state.project.baseline;
    state.pending = true;
    relation.problem = null;
    if (!prepared) relation.prepared = null;
    inform(prepared ? 'Confirming business relation…' : 'Checking business relation…');
    renderProject(selected);
    try {
      const result = await post(projectPath, {action, expectedBaseline, selection, ...prepared && {reviewHash: prepared.reviewHash}});
      if (disposed) return;
      if (prepared) {
        if (!result.decision?.id || !result.project?.baseline) throw new Error('The server did not return a relation decision and current project baseline.');
        relation.prepared = null;
        readback.prepared = null;
        Object.assign(state, {project: result.project, receipt: result.project.lastReceipt ?? null, preview: null, confirmAdoption: false});
        if (matches(selected)) inform('Business relation confirmed.');
      } else if (result.status === 'ready' && result.reviewHash && result.baseline != null && result.summary?.terms) {
        relation.prepared = {...result, selection};
        if (matches(selected)) inform('Review the relation summary and independent expectations.');
      } else {
        relation.problem = items(result.residual).length ? result.residual : [{message: 'The server did not return a confirmable relation summary.'}];
        if (matches(selected)) inform('Additional relation evidence is required.');
      }
    } catch (error) {
      if (error.status === 409 || ['STALE_BASELINE', 'KNOWLEDGE_RELATION_REVIEW_STALE'].includes(error.code)) state.stale = true;
      if (matches(selected)) explainError(error, 'Reload project knowledge and prepare a new relation review.');
    } finally {
      state.pending = false;
      renderCurrent();
      if (matches(selected)) pane.querySelector('[data-kp-focus="relation-result"]')?.focus();
    }
  }

  function previewPanel(selected, preview, target) {
    const scope = scopeLabel(preview.scope) ?? scopeLabel(preview.baseline?.scopeId) ?? projectLabel;
    const previous = items(state.previewOldPins).find(pin => pin.id === target?.id);
    const bindingRequired = needsReadbackBinding(preview);
    const status = bindingRequired ? 'Binding required' : ({review: preview.candidate?.eligibleForReview ? 'Ready for review' : 'Adoption unavailable',
      conflict: 'Conflict', unknown: 'Impact unresolved', invalid: 'Invalid migration'}[preview.status] ?? preview.status);
    const impact = preview.impact ?? {};
    const partial = impact.completeness === 'partial';
    const impactKinds = [['added', partial ? 'Potential additions' : 'Added'], ['removed', 'Removed'],
      ['changed', partial ? 'Potential changes' : 'Changed'], ['uncertain', 'Unresolved']];
    const affected = impactKinds.flatMap(([key, label]) => items(impact[key]).map(entry => ({entry, label})));
    const explicit = items(preview.retainedDecisions);
    const retained = [...explicit, ...items(preview.effectiveDecisions).filter(entry => !explicit.some(item => item.id && item.id === entry.id))];
    const canAdopt = previewIsAdoptable(preview, target);
    const focusConfirmation = () => pane.querySelector('[data-kp-focus="confirm-adoption"]')?.focus();
    return section('Migration impact preview', element('div', {className: 'kp-meta'}, status && statusChip(status), state.stale && statusChip('Stale preview')),
      bindingRequired && muted('Review the readback bindings and migration residual items, including applicable fields and evidence.'),
      element('p', {}, `Scope: ${scope}`),
      element('div', {className: 'kp-comparison'}, muted(`Current: ${previous ? pinLabel(previous) : 'Interpretation not pinned'}`),
        muted(`Target: ${target ? pinLabel(target) : 'No version returned'}`)),
      details('Compare full pinned versions', section('Current version', pinList(items(state.previewOldPins), 'No current pins.')),
        section('Candidate version', pinList(items(preview.candidate?.pins), 'No candidate pins returned.'))),
      section('Affected objects', impact.completeness && muted(impact.completeness === 'complete' ? 'Impact calculation complete.' : 'Some impact remains unknown.'),
        affected.length ? list(affected, ({entry, label}) => element('div', {}, element('strong', {}, `${label} · ${explain(entry.kind ?? entryLabel(entry))}`),
          (entry.label ?? entry.detail ?? entry.fieldId) && muted(entry.label ?? entry.detail ?? entry.fieldId), technical(entry)))
          : muted('No affected objects were reported.')),
      section('Conflicts and project decisions', describedEntries(items(preview.conflicts), 'No conflicts were reported.'),
        details(`Retained decisions (${retained.length})`, describedEntries(retained, 'No displayable decisions were reported.'))),
      section('Migration residual items', describedEntries(items(preview.residual).map(item => item.queryName && item.message
        ? {...item, label: `${item.queryName} · ${diagnosticText(item)}`} : item), 'No residual items were reported.')),
      technical({baseline: preview.baseline, candidate: preview.candidate, impact}, 'Candidate and baseline identity'),
      canAdopt && !state.confirmAdoption && actions(button(`Adopt ${target.version}`, () => {
        state.confirmAdoption = true; renderProject(selected); focusConfirmation();
      }, {className: 'kp-primary', 'data-kp-focus': 'adopt'})),
      state.confirmAdoption && (canAdopt || state.pending) && element('div', {className: 'kp-confirm'},
        element('strong', {}, `Adopt ${pinLabel(target)}`), muted(`Apply to ${scope}. Existing decisions and residual items are shown above.`),
        actions(button(`Confirm adoption ${target.version}`, () => adoptProject(selected, preview, target),
          {className: 'kp-primary', 'data-kp-focus': 'confirm-adoption', disabled: !canAdopt}),
        button('Cancel', () => { state.confirmAdoption = false; renderProject(selected); pane.querySelector('[data-kp-focus="adopt"]')?.focus(); }, {disabled: state.pending}))));
  }

  let projectRequest = 0;
  async function loadProject(selected, refresh = false) {
    const request = ++projectRequest;
    if (refresh) inform('Loading project knowledge…');
    try {
      const result = await get(projectPath);
      if (!matches(selected) || request !== projectRequest) return;
      const revisionChanged = state.project && json(state.project.baseline) !== json(result.baseline);
      if (state.stale || revisionChanged) {
        Object.assign(state, {preview: null, confirmAdoption: false});
        relation.prepared = null;
        relation.problem = null;
      }
      if (refresh || state.stale || revisionChanged) {
        readback.prepared = null;
        readback.residual = [];
      }
      Object.assign(state, {project: result, receipt: result.lastReceipt ?? null, stale: false});
      if (refresh) inform('Project knowledge reloaded.');
    } catch (error) { if (matches(selected) && request === projectRequest) explainError(error); }
    if (request === projectRequest) renderProject(selected);
  }

  async function previewProject(selected, target) {
    if (!validPin(target) || state.pending || state.stale || state.project?.baseline == null) return;
    Object.assign(state, {pending: true, confirmAdoption: false, preview: null});
    inform('Calculating migration impact…');
    renderProject(selected);
    try {
      const result = await post(projectPath, {action: 'preview-migration', expectedBaseline: state.project.baseline, targetPin: target});
      if (!matches(selected)) return;
      Object.assign(state, {preview: result, previewTarget: target, previewOldPins: state.project.pins});
      inform('Migration impact returned.');
    } catch (error) {
      if (error.status === 409 || error.code === 'STALE_BASELINE') state.stale = true;
      if (matches(selected)) explainError(error, 'Reload project knowledge.');
    } finally {
      state.pending = false;
      renderCurrent();
      if (matches(selected) && !pane.contains(document.activeElement)) pane.querySelector('[data-kp-focus="preview"]')?.focus();
    }
  }

  async function adoptProject(selected, preview, target) {
    if (!previewIsAdoptable(preview, target)) return;
    state.pending = true;
    inform('Adopting knowledge version…');
    renderProject(selected);
    try {
      const result = await post(projectPath, {action: 'adopt-migration', targetPin: target,
        candidateId: preview.candidate.id, expectedBaseline: preview.baseline});
      if (disposed) return;
      const receipt = result.receipt;
      if (!receipt?.id || !Array.isArray(receipt.oldPins) || !items(receipt.newPins).some(pin => samePin(pin, target))) {
        throw new Error('The server did not return a verifiable adoption receipt. Reload project knowledge.');
      }
      state.receipt = receipt;
      state.confirmAdoption = false;
      state.preview = null;
      relation.prepared = null;
      readback.prepared = null;
      if (result.project) state.project = result.project;
      else if (matches(selected)) {
        try { state.project = await get(projectPath); }
        catch { state.project = {...state.project, baseline: null, pins: receipt.newPins, lastReceipt: receipt}; }
      }
      if (matches(selected)) {
        inform(`Adopted ${pinLabel(target)}.`);
        renderProject(selected);
      }
      try { await onAdopted?.(receipt); }
      catch (error) { if (matches(selected)) {
        inform(`Adopted ${pinLabel(target)}. Workspace refresh failed.`);
        notice.lastElementChild.replaceChildren(diagnosticView(error));
      } }
    } catch (error) {
      if (error.status === 409 || error.code === 'STALE_BASELINE') state.stale = true;
      state.confirmAdoption = false;
      if (matches(selected)) explainError(error, 'Reload project knowledge, then preview and review the impact.');
    } finally {
      state.pending = false;
      renderCurrent();
      if (matches(selected) && !pane.contains(document.activeElement)) focusHeading();
    }
  }

  function renderCurrent() {
    if (disposed) return;
    if (state.choice?.kind === 'project') renderProject(state.choice);
    if (state.choice?.kind === 'interpretation' && activeEditor(state.choice.id)) renderInterpretation(state.choice);
  }

  function refresh() {
    if (disposed) return Promise.resolve();
    const selected = state.choice;
    return Promise.all([loadCatalog(), selected?.kind === 'source' ? select('source', selected.id, false)
      : selected?.kind === 'project' && !state.pending ? loadProject(selected) : null]);
  }

  showPane(mainHeading('Select a source'), muted('Inspect its content, versions and exact source identity.'));
  renderList();
  const previous = forceInitial ? null : reopened?.choice;
  const initialChoice = previous || (initialView === 'project' && projectPath ? {kind: 'project', id: projectId} : null);
  void loadCatalog(!initialChoice).then(() => {
    if (!initialChoice || disposed || state.choice) return;
    if (initialChoice.kind === 'source' && !items(state.catalog?.sources).some(source => source.id === initialChoice.id)) return;
    return select(initialChoice.kind, initialChoice.id, false);
  });
  return {refresh, destroy() {
    panelByProject.set(projectId, {choice: state.choice, query: search.value, editors, relation});
    disposed = true;
    clearTimeout(timer);
    view.remove();
  }};
}
