import {createProjectSession, currentProjectDeployment} from '../shared/project-session.js?v=20261214direct';
import {displayLocale} from '../shared/i18n.js';
import {buildDecisions} from './build-decisions.js?v=20261219run';
import {displayCheckDiagnostic} from '../shared/check-diagnostics.js';
import {statusPresentation} from '../shared/conversation-content.js';
import {lifecycleText, lifecycleTerm, lifecycleError} from './lifecycle-labels.js?v=20261215three';
import {layoutDevelopmentTaskGraph, navigateDevelopmentTaskGraph, developmentTaskStage,
  developmentTaskGroups, developmentTaskNeighborhood, projectDevelopmentTaskConnections,
  developmentTaskConnectionPath} from './task-graph-layout.js?v=20261125directcurves1';

import {progressSnapshot,progressText} from './build-progress.js';

const array = value => Array.isArray(value) ? value : [];
let instanceNumber = 0;

export function safeProjectPreviewUrl(value, projectId) {
  if (typeof value !== 'string' || !value.startsWith('/p/') || value.includes('\\') || /%(?:2f|5c|2e)/iu.test(value)) return '';
  let parsed;
  try { parsed = new URL(value, 'http://aisep.local'); } catch { return ''; }
  const parts = parsed.pathname.split('/');
  if (parsed.origin !== 'http://aisep.local' || parts[1] !== 'p' || !/^live$|^rev_\d+$/u.test(parts[3] ?? '')) return '';
  try { if (decodeURIComponent(parts[2]) !== projectId) return ''; } catch { return ''; }
  return parsed.pathname + parsed.search + parsed.hash;
}

export function publishedPreview(lifecycle, projectId) {
  const development = lifecycle?.development, preview = lifecycle?.preview;
  const published = development?.publication?.published;
  if (lifecycle?.schema !== 'aisep-project-lifecycle/1' || lifecycle.projectId !== projectId ||
      !development?.current || !development.taskPlan?.current || published?.status !== 'published' ||
      published.projectId !== projectId || published.source?.inputHash !== development.inputHash ||
      published.planHash !== development.taskPlan.planHash || !/^rev_\d+$/u.test(preview?.revision ?? '') ||
      published.revision !== preview.revision || !/^[a-f0-9]{64}$/u.test(preview.buildHash ?? '') ||
      published.buildHash !== preview.buildHash) return '';
  const url = safeProjectPreviewUrl(preview.url, projectId);
  return url === `/p/${encodeURIComponent(projectId)}/${preview.revision}/index.html` ? url : '';
}

export function applicationEvidence(view, projectId) {
  if (!publishedPreview(view, projectId)) return null;
  const published = view.development.publication.published;
  const steps = array(view.development.requirementEvidence).filter(({binding,external}) =>
    external?.origin === 'external_frozen' && ['passed','failed'].includes(external.status) &&
    binding?.inputHash === published.source.inputHash &&
    ['projectId','runId','attempt','planHash','revision','buildHash'].every(key => published[key] && binding[key] === published[key])
  ).map(({scenarioId,stepId,basis,external}) => ({scenarioId,stepId,operation:basis.operationId,
    status:external.status,httpStatus:external.httpStatus,recordedAt:external.recordedAt,observation:external.observation}));
  const samples = view.development.inputComparison;
  const inputComparison = published.applicationCertified && samples?.binding &&
    ['projectId','runId','attempt','planHash','revision','buildHash'].every(k=>published[k] && samples.binding[k]===published[k]) &&
    ['baselineId','releaseHash','inputHash'].every(k=>published.source[k] && samples.binding[k]===published.source[k]) ? samples : null;
  return {confirmed:view.delivery?.confirmed === true,steps,inputComparison,runId:published.runId,attempt:published.attempt,
    accepted:array(published.predecessors).filter(item => item.accepted).length,total:array(published.predecessors).length};
}

function applicationOrigin(value) {
  if (typeof value !== 'string' || !/^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}\/?$/u.test(value)) return '';
  try {
    const parsed=new URL(value),port=Number(parsed.port);
    return port>=1024&&port<=65535&&![5185,62077].includes(port)?parsed.href:'';
  } catch {return '';}
}
export function previousApplicationUrl(view, projectId) {
  const deployment=view?.deployment,previous=deployment?.previous;
  if(!projectId || view?.projectId!==projectId || deployment?.projectId!==projectId || deployment.schema!=='aisep-project-deployment/1' ||
     deployment.scope!=='source_generated_application'||previous?.schema!=='aisep-running-predecessor/1'||previous.projectId!==projectId||
     previous.current!==false||previous.status!=='running'||!/^rev_[0-9]+$/u.test(previous.revision)||
     ![previous.buildHash,previous.inputHash].every(hash=>/^[a-f0-9]{64}$/u.test(hash)))return '';
  return applicationOrigin(previous.url);
}

export function safeProjectSystemUrl(value, locale = displayLocale(), deployment = null) {
  if (typeof value !== 'string' || /[\u0000-\u0020\u007f\\]/u.test(value)) return '';
  // Generic application launches publish their exact bound origin. Callers pass
  // only the deployment returned by currentProjectDeployment for this project.
  if (deployment?.scope === 'source_generated_application') {
    if (deployment.schema !== 'aisep-project-deployment/1' || deployment.supported !== true || deployment.current !== true ||
        deployment.status !== 'running' || deployment.url !== value || !/^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}\/?$/u.test(value)) return '';
    return applicationOrigin(value);
  }
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}\/phone-inspection(?:\?|$)/u.test(value)) return '';
  let parsed;
  try { parsed = new URL(value); } catch { return ''; }
  const port = Number(parsed.port);
  if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' || parsed.username || parsed.password ||
      port < 1024 || port > 65535 || [5185, 62077].includes(port) || parsed.pathname !== '/phone-inspection' || parsed.hash) return '';
  const allowed = new Set(['lang', 'inspection']);
  for (const key of parsed.searchParams.keys()) {
    if (!allowed.delete(key)) return '';
  }
  const language = parsed.searchParams.get('lang');
  const inspection = parsed.searchParams.get('inspection');
  if (language !== null && !['en', 'zh-CN'].includes(language) ||
      inspection !== null && !/^[a-z0-9][a-z0-9._-]{0,199}$/iu.test(inspection)) return '';
  parsed.searchParams.set('lang', locale === 'zh-CN' ? 'zh-CN' : 'en');
  return parsed.href;
}

export function mountProjectLifecycle({root, actionsRoot, api, getProject, onState, onError, onEvent, onOpenApp, onOpenChecks,
  views = ['tasks', 'execution', 'checks', 'versions', 'preview'],
  locale = displayLocale(), sessionOptions = {}}) {
  const t = key => lifecycleText(key, locale);
  const term = (group, key) => lifecycleTerm(group, key, locale);
  const id = 'studio-lifecycle-' + ++instanceNumber;
  const concise=views.includes('progress'),zh=locale==='zh-CN';
  let tick,waitTimer;
  let view = concise?'progress':'tasks', selectedRevision = '', frame = null, frameIdentity = '', destroyed = false;
  let taskView = 'graph', selectedNodeId = '', graphControls = new Map();
  let expandedStages = new Set(), graphZoom = null, graphFullscreen = false, graphResizeObserver = null;
  let taskContent = null, taskSignature = '', taskExecutionHost = null, taskExecutionSignature = '';
  let previewContainer = null, previewControls = null, previewSignature = '';
  let versionsContainer = null, versionsList = null, versionsIdentities = null, versionInspection = null;
  let versionsSignature = '', identitiesSignature = '', inspectedRevision = '', inspectedUrl = '';
  const disclosures = new Map();
  let state = {projectId: '', lifecycle: null, events: [], interactionPhase: 'requirements'};
  const node = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text !== undefined && text !== null) element.textContent = String(text);
    if (className) element.className = className;
    return element;
  };
  function button(text, action, testId) {
    const element = node('button', text, 'lifecycle-button');
    element.type = 'button';
    if (testId) element.dataset.testid = testId;
    element.addEventListener('click', () => {
      if (!destroyed && !element.disabled && !element.hidden) return action();
    });
    return element;
  }
  const section = node('section', null, 'studio-lifecycle');
  section.setAttribute('aria-label', t('title'));
  const header = node('div', null, 'lifecycle-header');
  const heading = node('h2', t('title'));
  const status = node('span', '', 'lifecycle-status');
  status.setAttribute('aria-live', 'polite');
  const actions = node('div', null, 'lifecycle-actions');
  const start = button(t('start'), () => session.startDevelopment(), 'lifecycle-start');
  start.className += ' is-primary';
  const stop = button(t('stop'), () => session.stop(), 'lifecycle-stop');
  const refresh = button(t('refresh'), () => load(), 'lifecycle-refresh');
  const previewButton = actionsRoot && onOpenApp ? button(t('previewApp'), onOpenApp, 'lifecycle-preview-app') : null;
  const checkButton = actionsRoot && onOpenChecks ? button(t('viewChecks'), onOpenChecks, 'lifecycle-view-checks') : null;
  const conversationCheck = actionsRoot ? button(t('recheck'), () => session.recheck(), 'lifecycle-recheck') : null;
  const conversationDeliver = actionsRoot ? button(t('deliver'), () => session.deliver(), 'lifecycle-deliver') : null;
  const conversationDeploy = actionsRoot ? button(t('deploy'), () => session.deploy(), 'lifecycle-deploy') : null;
  const conversationOpen = actionsRoot ? node('a', t('openSystem'), 'lifecycle-button') : null;
  if (conversationOpen) {
    conversationOpen.dataset.testid = 'lifecycle-open-system';
    conversationOpen.setAttribute('target', '_blank');
    conversationOpen.setAttribute('rel', 'noopener noreferrer');
    conversationOpen.addEventListener('click', event => {
      if (!systemUrl() || conversationOpen.hidden || conversationOpen.getAttribute('href') !== systemUrl()) event.preventDefault();
    });
  }
  actions.append(...[previewButton,checkButton].filter(Boolean), start, stop, ...(actionsRoot ? [conversationCheck, conversationDeliver, conversationDeploy, conversationOpen] : [refresh]));
  header.append(heading, status);
  if (!actionsRoot) header.append(actions);
  const alert = node('p', '', 'lifecycle-alert');
  alert.setAttribute('role', 'alert');
  const conversationCard = actionsRoot ? node('section', null, 'lifecycle-conversation-actions') : null;
  const conversationStatus = actionsRoot ? node('p', '', 'lifecycle-conversation-status') : null;
  const deploymentStatus = actionsRoot ? node('p', '', 'lifecycle-conversation-status') : null;
  const deploymentReasons = actionsRoot ? node('details', null, 'lifecycle-conversation-details') : null;
  const deploymentReasonList = actionsRoot ? node('div') : null;
  const conversationErrorDetails = actionsRoot ? node('details', null, 'lifecycle-conversation-details') : null;
  const conversationErrorText = actionsRoot ? node('pre') : null;
  if (conversationCard) {
    conversationCard.setAttribute('aria-label', t('title'));
    conversationStatus.dataset.testid = 'lifecycle-conversation-status';
    conversationStatus.setAttribute('role', 'status');
    conversationStatus.setAttribute('aria-live', 'polite');
    deploymentStatus.dataset.testid = 'lifecycle-deployment-status';
    deploymentReasons.dataset.testid = 'lifecycle-deployment-details';
    deploymentReasons.append(node('summary', t('details')), deploymentReasonList);
    conversationErrorDetails.dataset.testid = 'lifecycle-conversation-error-details';
    conversationErrorDetails.append(node('summary', t('details')), conversationErrorText);
    conversationCard.append(conversationStatus, deploymentStatus, deploymentReasons, alert, conversationErrorDetails, actions);
    actionsRoot.replaceChildren(conversationCard);
  }
  const tabs = node('div', null, 'lifecycle-tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', t('title'));
  const tabNames = ['progress', 'tasks', 'execution', 'checks', 'versions', 'preview'].filter(name => views.includes(name));
  if (!tabNames.length) tabNames.push('tasks');
  if (!tabNames.includes(view)) view = tabNames[0];
  const tabButtons = new Map();
  for (const name of tabNames) {
    const tab = button(name==='progress'?(zh?'进度':'Progress'):t(name), () => setView(name), 'lifecycle-tab-' + name);
    tab.id = id + '-tab-' + name;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', id + '-pane');
    tab.addEventListener('keydown', event => {
      const index = tabNames.indexOf(view);
      const next = event.key === 'ArrowRight' ? (index + 1) % tabNames.length
        : event.key === 'ArrowLeft' ? (index + tabNames.length - 1) % tabNames.length
          : event.key === 'Home' ? 0 : event.key === 'End' ? tabNames.length - 1 : -1;
      if (next < 0) return;
      event.preventDefault();
      setView(tabNames[next]);
      tabButtons.get(tabNames[next]).focus();
    });
    tabButtons.set(name, tab);
    tabs.append(tab);
  }
  const body = node('div', null, 'lifecycle-body');
  body.id = id + '-pane';
  body.setAttribute('role', 'tabpanel');
  const inspectionStatus = node('div', null, 'lifecycle-inspection-status');
  inspectionStatus.hidden = true;
  section.append(header, ...(!actionsRoot ? [alert] : []), tabs, inspectionStatus, body);
  root.replaceChildren(section);
  const session = createProjectSession({...sessionOptions, api, onEvent, onError,
    onState: next => {
      if (destroyed) return;
      if (state.projectId !== next.projectId) {
        if(concise)view='progress';
        selectedRevision = ''; frame = null; frameIdentity = '';
        taskView = 'graph'; selectedNodeId = ''; graphControls = new Map();
        expandedStages = new Set(); graphZoom = null; graphFullscreen = false;
        taskContent = null; taskSignature = ''; taskExecutionHost = null; taskExecutionSignature = '';
        previewContainer = previewControls = null; previewSignature = '';
        versionsContainer = versionsList = versionsIdentities = versionInspection = null;
        versionsSignature = identitiesSignature = inspectedRevision = inspectedUrl = '';
        disclosures.clear();
        if (deploymentReasons) deploymentReasons.open = false;
        if (conversationErrorDetails) conversationErrorDetails.open = false;
      }
      state = next;
      render();
      onState?.(next);
    }});
  const empty = key => node('p', t(key), 'lifecycle-empty');
  const badge = (value, group = 'status') => {
    const element = node('span', term(group, value), 'lifecycle-badge');
    element.dataset.status = value || 'unknown';
    return element;
  };
  const muted = text => node('p', text, 'lifecycle-muted');
  function disclosure(key, title, initiallyOpen = false) {
    const element = node('details', null, 'lifecycle-detail');
    const projectId = state.projectId;
    element.dataset.inspectionKey = key;
    element.open = disclosures.get(key) ?? initiallyOpen;
    element.append(node('summary', title));
    element.addEventListener('toggle', () => {
      if (state.projectId === projectId && section.contains(element)) disclosures.set(key, element.open);
    });
    return element;
  }
  function row(title, details, statusValue) {
    const element = node('li', null, 'lifecycle-row');
    const summary = node('div', null, 'lifecycle-row-title');
    summary.append(node('strong', title));
    if (statusValue) summary.append(badge(statusValue));
    element.append(summary);
    if (details) element.append(muted(details));
    return element;
  }
  function reasons(parent, values) {
    if (!array(values).length) return;
    const list = node('ul', null, 'lifecycle-reasons');
    for (const reason of values) {
      const code = typeof reason === 'string' ? reason : reason.code || reason.id;
      const translated = term('reason', code);
      list.append(node('li', translated !== code ? translated : typeof reason === 'string' ? reason : reason.message || code));
    }
    parent.append(list);
  }
  function selectGraphNode(nodeId, focus = false) {
    selectedNodeId = nodeId;
    const development = (state.lifecycle ?? state.buildInspection)?.development;
    const graph = development?.taskPlan ?? development?.taskGraph;
    const entry = array(graph?.nodes).find(item => item.id === nodeId);
    if (graph?.schema === 'aisep-development-task-graph/2' && entry && !expandedStages.has(developmentTaskStage(entry.kind))) {
      expandedStages.add(developmentTaskStage(entry.kind)); graphZoom = null;
    }
    render();
    if (focus) graphControls.get(nodeId)?.focus();
  }
  function renderRequirementEvidence(rows, scope = 'all') {
    const section = disclosure('trace-' + scope, `${t('stepTrace')} · ${rows.length}`);
    section.classList.add('lifecycle-trace');
    section.dataset.testid = 'lifecycle-trace-' + scope;
    for (const row of rows) {
      const {basis, binding} = row;
      const step = disclosure(`step-${scope}-${row.scenarioId}-${row.stepId}`, `${row.stepId} · ${term('origin', basis.origin)}`);
      step.append(node('strong', t('sourceStep')));
      for (const link of array(basis.links)) step.append(node('blockquote', link.text), muted(`${link.clauseId} · ${link.obligationId}`));
      if (!basis.links?.length) step.append(muted(t('noStepData')));
      const expected = basis.expected;
      step.append(node('p', [t('stepExpectation'), basis.operationId, basis.actorRoles?.join(', ') || t('noRole'),
        expected ? term('outcome', expected.status) : t('noStepData'), expected?.worldUnchanged ? t('noChanges') : ''].filter(Boolean).join(' · ')));
      if (expected && Object.keys(expected).some(key => !['status','worldUnchanged'].includes(key))) {
        step.append(node('pre', JSON.stringify(expected, null, 2)));
      }
      const result = (key, value) => {
        const line = node('div', null, 'lifecycle-row-title');
        line.append(node('strong', t(key)), badge(value.status, 'verdict'));
        step.append(line);
        if (value.origin === 'external_frozen') step.append(muted([term('origin',value.origin),
          value.httpStatus ? `HTTP ${value.httpStatus}` : '', value.recordedAt].filter(Boolean).join(' · ')));
        if (value.previousStatus) step.append(muted(`${t('originalResult')} · ${term('verdict',value.previousStatus)}`));
        const observed = value.observation;
        if (observed) {
          step.append(node('p', [observed.actorRoles?.join(', ') || t('noRole'), term('outcome',observed.status),
            !observed.changedFields ? t('noStepData') : observed.changedFields.length ? `${t('changedFields')} · ${observed.changedFields.join(', ')}` : t('noChanges')].join(' · ')));
        }
        if (value.reasons?.length) step.append(muted(value.reasons.join(' · ')));
      };
      result('prototypeCheck', row.prototype);
      result('generatedCheck', row.generated);
      const tasks = disclosure(`trace-tasks-${scope}-${row.stepId}`, `${t('taskLinks')} · ${row.tasks.length}`);
      for (const task of row.tasks) {
        const link = button(task.id, () => { taskView = 'graph'; selectGraphNode(task.id, true); }, `trace-${scope}-${row.stepId}-${task.id}`);
        tasks.append(link, muted(task.artifactIds.join(' · ')));
      }
      step.append(tasks);
      result('externalCheck', row.external);
      const details = disclosure(`trace-bindings-${scope}-${row.stepId}`, [t('stepBinding'), binding.revision].filter(Boolean).join(' · '));
      details.append(node('pre', JSON.stringify({binding, trajectoryId:basis.trajectoryId, sourceStepId:basis.stepId,
        sourceHash:basis.sourceHash, derivedFields:row.derivedFields, prototype:row.prototype.observation,
        generated:row.generated.observation, external:row.external, checkId:row.generated.checkId, reportHash:row.generated.reportHash}, null, 2)));
      step.append(details);
      section.append(step);
    }
    return section;
  }
  function renderTaskGraph(graph, {pending = false, evidence = [], publication = null, hasRevision = false} = {}) {
    const wrap = node('div', null, 'lifecycle-task-graph');
    wrap.className += graphFullscreen ? ' is-expanded' : '';
    wrap.dataset.testid = 'lifecycle-graph-workspace';
    const nodes = array(graph.nodes), edges = array(graph.edges);
    const semantic = graph.schema === 'aisep-development-task-graph/2';
    if (!nodes.some(entry => entry.id === selectedNodeId)) selectedNodeId = semantic ? '' : nodes[0]?.id || '';
    const layout = layoutDevelopmentTaskGraph(graph, {expandedStages: semantic ? expandedStages : null});
    const graphWidth = layout.width, graphHeight = layout.height;
    const title = entry => layout.semantic ? entry.title || entry.id : term('graphNode', entry.kind);
    const shortTitle = entry => title(entry).replace(/^(?:Implement|Verify)\s+/u, '');
    const kinds = {input: 'Input', project: 'Project', methodology: 'Methodology', lifecycle: 'Lifecycle', templates: 'Templates',
      data: 'Data model', platform: 'Platform', action: 'Command', query: 'Query', assembly: 'Service assembly', integration: 'Integration',
      'application-assembly': 'Application', 'binding-check': 'Binding check', scenario: 'Scenario check', checks: 'Checks',
      'application-check': 'Application check', 'application-certificate': 'Certificate', publication: 'Publication', runtime: 'Runtime'};
    const toolbar = node('div', null, 'lifecycle-graph-toolbar');
    if (semantic) {
      const overview = button('Overview', () => { expandedStages = new Set(); graphZoom = null; clearGraphSelection(); }, 'lifecycle-graph-overview');
      overview.setAttribute('aria-pressed', String(expandedStages.size === 0));
      const expand = button('Expand all', () => { expandedStages = new Set(developmentTaskGroups(graph).map(group => group.id)); graphZoom = null; render(); }, 'lifecycle-graph-expand-all');
      toolbar.append(overview, expand);
    }
    const graphCount = node('span', `${nodes.length} tasks · ${edges.length} artifact dependencies`, 'lifecycle-graph-count');
    toolbar.append(graphCount);
    const scroll = node('div', null, 'lifecycle-graph-scroll');
    scroll.setAttribute('role', 'group'); scroll.setAttribute('aria-label', t('taskGraph'));
    scroll.tabIndex = -1;
    const spacer = node('div', null, 'lifecycle-graph-spacer');
    const canvas = node('div', null, 'lifecycle-graph-canvas');
    canvas.style.width = graphWidth + 'px';
    canvas.style.height = graphHeight + 'px';
    const svgNode = (tag, attributes = {}) => {
      const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
      return element;
    };
    const svg = svgNode('svg', {viewBox: `0 0 ${graphWidth} ${graphHeight}`, width: graphWidth, height: graphHeight, 'aria-hidden': 'true'});
    const markerId = id + '-dependency-arrow';
    const defs = svgNode('defs'), marker = svgNode('marker', {id: markerId, viewBox: '0 0 10 10',
      refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse'});
    marker.append(svgNode('path', {d: 'M 0 0 L 10 5 L 0 10 z'}));
    defs.append(marker); svg.append(defs);
    const positions = new Map(layout.positions.map(position => [position.id, position]));
    const projected = projectDevelopmentTaskConnections(graph, layout);
    const connectionNodes = [];
    const taskNodes = [];
    let hoveredNodeId = '', keyboardNodeId = '';
    const inspectorHost = node('div', null, 'lifecycle-graph-inspector-host');
    const inspectedDetails = new Map();
    let inspectedNodeId = '';
    graphCount.setAttribute('title', `${projected.connections.length} visible dependency connections. Expand phases for individual tasks. Hover or select a task to highlight its direct dependencies.`);
    for (const connection of projected.connections) {
      const source = positions.get(connection.source), target = positions.get(connection.target);
      const path = developmentTaskConnectionPath(source, target);
      const line = svgNode('path', {d: path, fill: 'none', 'marker-end': `url(#${markerId})`,
        'data-source': connection.source, 'data-target': connection.target, 'data-artifact-count': connection.edges.length});
      connectionNodes.push({line, connection});
      const description = svgNode('title');
      description.textContent = connection.edges.map(edge => `${edge.artifactId || edge.type || 'Dependency'}: ${edge.source} → ${edge.target}`).join('\n');
      line.append(description);
      svg.append(line);
    }
    canvas.append(svg);
    for (const column of layout.columns) {
      const heading = column.count > 1 ? button(`${column.label} ${column.collapsed ? '+' : '−'}`, () => {
        if (expandedStages.has(column.id)) { expandedStages.delete(column.id);
          if (developmentTaskStage(nodes.find(entry => entry.id === selectedNodeId)?.kind) === column.id) selectedNodeId = '';
        } else expandedStages.add(column.id);
        graphZoom = null; render();
      }, 'lifecycle-phase-toggle-' + column.id) : node('span', column.label || term('graphStage', column.id));
      heading.className += ' lifecycle-graph-column';
      if (column.count > 1) heading.setAttribute('aria-expanded', String(!column.collapsed));
      heading.style.left = column.x + 'px'; heading.style.width = column.width + 'px'; canvas.append(heading);
    }
    graphControls = new Map();
    const visibleNodes = layout.visibleNodes || nodes;
    visibleNodes.forEach((entry, position) => {
      const location = positions.get(entry.id);
      const phase = entry.kind === 'phase-group';
      const control = button('', () => {
        if (phase) { expandedStages.add(entry.stageId); graphZoom = null; render(); }
        else selectGraphNode(entry.id, true);
      }, 'lifecycle-node-' + entry.id);
      control.className = 'lifecycle-button lifecycle-task-node dsl-card';
      if (phase) control.className += ' is-phase';
      control.style.left = location.x + 'px';
      control.style.top = location.y + 'px';
      control.style.width = location.width + 'px';
      control.style.height = location.height + 'px';
      control.setAttribute('title', phase ? `${entry.title}: ${entry.memberIds.length} tasks. Expand phase.` : title(entry));
      control.setAttribute('aria-pressed', String(entry.id === selectedNodeId));
      control.setAttribute('aria-controls', id + '-node-details');
      if (phase) {
        control.setAttribute('aria-expanded', 'false');
        control.append(node('span', 'PHASE', 'lifecycle-node-kind'), node('strong', `${entry.memberIds.length} tasks`));
        const counts = node('span', null, 'lifecycle-phase-states');
        for (const [status, count] of Object.entries(entry.counts)) {
          const summary = badge(status); summary.textContent = `${count} ${term('status', status).toLowerCase()}`; counts.append(summary);
        }
        control.append(counts, node('span', 'Expand →', 'lifecycle-phase-expand'));
      } else {
        const tone = ['action', 'query'].includes(entry.kind) ? 'is-accent'
          : ['binding-check', 'scenario', 'checks', 'application-check', 'application-certificate'].includes(entry.kind) ? 'is-ok' : 'is-state';
        control.append(node('span', kinds[entry.kind] || 'Task', 'lifecycle-node-kind dsl-card-kind ' + tone),
          node('strong', shortTitle(entry), 'dsl-card-title'), badge(entry.status || 'pending'));
      }
      taskNodes.push({control, entry, location});
      control.addEventListener('pointerenter', () => { hoveredNodeId = entry.id; applyGraphFocus(); });
      control.addEventListener('pointerleave', () => { hoveredNodeId = ''; applyGraphFocus(); });
      control.addEventListener('focus', () => { keyboardNodeId = entry.id; applyGraphFocus(); });
      control.addEventListener('blur', () => { keyboardNodeId = ''; applyGraphFocus(); });
      control.addEventListener('keydown', event => {
        if (layout.semantic) {
          const nextId = navigateDevelopmentTaskGraph(layout, entry.id, event.key);
          if (nextId) { event.preventDefault(); selectGraphNode(nextId, true); }
          return;
        }
        const next = event.key === 'ArrowRight' ? Math.min(position + 1, nodes.length - 1)
          : event.key === 'ArrowLeft' ? Math.max(0, position - 1)
            : event.key === 'Home' ? 0 : event.key === 'End' ? nodes.length - 1 : -1;
        if (next < 0) return;
        event.preventDefault(); selectGraphNode(nodes[next].id, true);
      });
      graphControls.set(entry.id, control); canvas.append(control);
    });
    function applyGraphFocus() {
      const activeId = hoveredNodeId || keyboardNodeId || selectedNodeId;
      const active = new Set(positions.get(activeId)?.memberIds || (activeId ? [activeId] : []));
      const related = new Set([...active].flatMap(nodeId => developmentTaskNeighborhood(graph, nodeId).related));
      for (const {line, connection} of connectionNodes) {
        const connected = connection.edges.some(edge => active.has(edge.source) || active.has(edge.target));
        line.setAttribute('class', 'lifecycle-graph-edge' + (activeId ? connected ? ' is-connected' : ' is-dimmed' : ''));
      }
      for (const {control, entry, location} of taskNodes) {
        const members = location.memberIds || [entry.id];
        control.className = 'lifecycle-button lifecycle-task-node dsl-card' + (entry.kind === 'phase-group' ? ' is-phase' : '')
          + (activeId ? entry.id === activeId ? ' is-focus-target' : members.some(member => related.has(member)) ? ' is-neighbor' : ' is-dimmed' : '');
      }
      const inspected = nodes.find(entry => entry.id === activeId);
      const nextId = inspected?.id || '';
      if (nextId !== inspectedNodeId) {
        inspectedNodeId = nextId;
        if (inspected && !inspectedDetails.has(nextId)) inspectedDetails.set(nextId, renderNodeDetails(inspected));
        inspectorHost.replaceChildren(...(inspected ? [inspectedDetails.get(nextId)] : []));
      }
      const transient = nextId !== selectedNodeId;
      inspectorHost.className = 'lifecycle-graph-inspector-host' + (transient ? ' is-preview' : '');
      if (transient) inspectorHost.setAttribute('inert', '');
      else inspectorHost.removeAttribute('inert');
    }
    spacer.append(canvas); scroll.append(spacer);
    const zoomLabel = node('span', '100%', 'lifecycle-graph-zoom');
    let scale = graphZoom || 1;
    const applyScale = value => {
      scale = Math.max(.25, Math.min(1.75, value));
      canvas.style.transform = `scale(${scale})`;
      const availableWidth = Math.max(0, (scroll.clientWidth || 0) - 40);
      const availableHeight = Math.max(0, (scroll.clientHeight || 0) - 40);
      spacer.style.width = `${Math.max(graphWidth * scale, availableWidth)}px`;
      spacer.style.height = `${Math.max(graphHeight * scale, availableHeight)}px`;
      canvas.style.left = `${Math.max(0, (availableWidth - graphWidth * scale) / 2)}px`;
      canvas.style.top = `${Math.max(0, (availableHeight - graphHeight * scale) / 2)}px`;
      wrap.style.setProperty?.('--graph-toolbar-height', `${toolbar.offsetHeight || 54}px`);
      zoomLabel.textContent = `${Math.round(scale * 100)}%`;
    };
    const fit = exact => {
      if (!scroll.clientWidth || !scroll.clientHeight) return;
      applyScale(Math.min(1, Math.max(exact ? .25 : .78,
        Math.min((scroll.clientWidth - 40) / graphWidth, (scroll.clientHeight - 40) / graphHeight))));
    };
    const zoomOut = button('−', () => { graphZoom = Math.max(.25, scale - .1); applyScale(graphZoom); }, 'lifecycle-graph-zoom-out');
    zoomOut.setAttribute('aria-label', 'Zoom out');
    const zoomIn = button('+', () => { graphZoom = Math.min(1.75, scale + .1); applyScale(graphZoom); }, 'lifecycle-graph-zoom-in');
    zoomIn.setAttribute('aria-label', 'Zoom in');
    const fitButton = button('Fit', () => { fit(true); graphZoom = scale; }, 'lifecycle-graph-fit');
    fitButton.setAttribute('title', 'Fit graph to canvas');
    const fullscreen = button(graphFullscreen ? 'Exit full screen' : 'Full screen', () => {
      graphFullscreen = !graphFullscreen; graphZoom = null; render();
    }, 'lifecycle-graph-fullscreen');
    fullscreen.setAttribute('aria-pressed', String(graphFullscreen));
    toolbar.append(zoomOut, zoomLabel, zoomIn, fitButton, fullscreen);
    wrap.append(toolbar, scroll, inspectorHost);
    applyScale(scale);
    graphResizeObserver?.disconnect();
    if (typeof ResizeObserver === 'function') {
      graphResizeObserver = new ResizeObserver(() => { if (graphZoom === null) fit(false); else applyScale(graphZoom); });
      graphResizeObserver.observe(scroll);
    }
    function clearGraphSelection() {
      selectedNodeId = ''; hoveredNodeId = ''; keyboardNodeId = '';
      // Move focus before rendering so restoring the old task cannot reactivate it.
      scroll.focus({preventScroll: true}); applyGraphFocus(); render();
      taskContent?.querySelector('.lifecycle-graph-scroll')?.focus({preventScroll: true});
    }
    scroll.addEventListener('click', event => {
      if ([scroll, canvas, spacer].includes(event.target) || svg.contains(event.target)) clearGraphSelection();
    });
    wrap.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); graphFullscreen = false; clearGraphSelection(); }
    });
    if (selectedNodeId) wrap.className += ' has-inspector';
    function renderNodeDetails(selected) {
      const details = node('section', null, 'lifecycle-node-details');
      details.id = id + '-node-details'; details.dataset.testid = 'lifecycle-node-details';
      const heading = node('div', null, 'lifecycle-row-title');
      const close = button('×', clearGraphSelection, 'lifecycle-node-close');
      close.setAttribute('aria-label', 'Close task details');
      heading.append(node('h3', title(selected)), close);
      details.append(heading);
      details.append(badge(selected.status || 'pending'));
      if (selected.id === 'development.publication' && !pending) details.append(renderPublication(publication, 'node', hasRevision));
      const method = graph.planning?.methodology;
      if (method?.selected && ['methodology','action','query','data','scenario','publication'].includes(selected.kind)) {
        const rationale = disclosure('method-' + selected.id, t('publicationMethod'));
        rationale.append(node('strong', method.selected.label), muted(array(method.matchedSignals).join(' · ')));
        details.append(rationale);
      }
      const linked = evidence.filter(row => row.tasks.some(task => task.id === selected.id));
      if (linked.length) details.append(renderRequirementEvidence(linked, selected.id));
      for (const [label, matching, key] of [['predecessors', edges.filter(edge => edge.target === selected.id), 'source'],
        ['successors', edges.filter(edge => edge.source === selected.id), 'target']]) {
        const line = node('div', null, 'lifecycle-node-links');
        line.append(node('span', t(label)));
        const references = [...new Set(matching.map(edge => edge[key]))];
        for (const reference of references) {
          const target = nodes.find(entry => entry.id === reference);
          if (target) line.append(button(title(target), () => selectGraphNode(reference, true),
            'lifecycle-node-link-' + selected.id + '-' + reference));
        }
        if (!references.length) line.append(node('span', t('noDependencies'), 'lifecycle-muted'));
        details.append(line);
      }
      const bindings = node('details', null, 'lifecycle-detail');
      bindings.dataset.inspectionKey = 'bindings'; bindings.append(node('summary', 'Requirement and check bindings'));
      if (array(selected.taskIds).length) bindings.append(muted(t('taskBindings') + ' · ' + selected.taskIds.join(' · ')));
      if (array(selected.requirementObjectIds).length) bindings.append(muted(t('objects') + ' · ' + selected.requirementObjectIds.join(' · ')));
      if (array(selected.checkIds).length) bindings.append(muted(t('checkBindings') + ' · ' + selected.checkIds.join(' · ')));
      details.append(bindings);
      for (const [label, values] of [['inputs', array(selected.inputs)], ['outputs', array(selected.outputs)]]) {
        const group = node('details', null, 'lifecycle-node-artifacts lifecycle-detail');
        group.dataset.inspectionKey = label;
        group.append(node('summary', `${t(label)} · ${values.length}`));
        for (const artifact of values) {
          const producer = nodes.find(entry => entry.id === artifact.sourceNodeId);
          const output = array(producer?.outputs).find(value => value.id === artifact.artifactId);
          group.append(muted((artifact.declarationId || artifact.path || output?.path || artifact.artifactId || artifact.id) + ' · ' + artifact.type));
        }
        if (!values.length) group.append(muted(t('noDependencies')));
        details.append(group);
      }
      if (layout.semantic && !pending) {
        const observed = node('div', null, 'lifecycle-node-evidence');
        observed.append(node('strong', t('currentEvidence')));
        if (!array(selected.evidence).length) observed.append(muted(t('noTaskEvidence')));
        for (const receipt of array(selected.evidence)) {
          if (receipt.kind) observed.append(muted(term('evidenceKind', receipt.kind)));
          if (array(receipt.checkIds).length) observed.append(muted(receipt.checkIds.join(' · ')));
          for (const key of ['reportHash', 'manifestHash', 'contentHash', 'revision', 'buildHash']) {
            if (receipt[key]) observed.append(muted(t(key) + ' · ' + receipt[key]));
          }
          if (receipt.humanReviewSubmitted === false) observed.append(muted(t('humanReviewPending')));
          if (receipt.businessAcceptance === false) observed.append(muted(t('businessAcceptancePending')));
        }
        details.append(observed);
      }
      const source = node('details', null, 'lifecycle-detail');
      source.dataset.inspectionKey = 'source';
      const sourceSummary = node('summary', t('sourceIdentity'));
      sourceSummary.dataset.testid = 'lifecycle-source-summary'; source.append(sourceSummary);
      for (const key of ['baselineId', 'inputHash', 'specHash', 'releaseHash']) {
        if (graph.source?.[key]) source.append(muted(t(key) + ' · ' + graph.source[key]));
      }
      if (graph.graphHash) source.append(muted(t('graphHash') + ' · ' + graph.graphHash));
      if (selected.definitionHash) source.append(muted(t('definitionHash') + ' · ' + selected.definitionHash));
      for (const pin of array(selected.sourcePins)) source.append(muted(pin.id + ' · ' + pin.contentHash));
      for (const reference of array(selected.declarationRefs)) source.append(muted(reference.id + ' · ' + reference.contentHash));
      if (graph.planning?.[selected.kind]) {
        const metadata = node('pre', JSON.stringify(graph.planning[selected.kind], null, 2), 'lifecycle-planning-source');
        source.append(metadata);
      }
      details.append(source);
      return details;
    }
    applyGraphFocus();
    return wrap;
  }
  function renderPublication(publication, scope, hasRevision = false) {
    const {latest, published, previous} = publication ?? {};
    const key = 'publication-' + scope;
    const attemptName = record => [term('publication',record.status), record.revision, `${t('publicationAttempt')} ${record.attempt}`].filter(Boolean).join(' · ');
    const record = latest ?? published;
    const title = record ? attemptName(record) : t(hasRevision ? 'publicationNoRecord' : 'plannedOnly');
    const panel = disclosure(key, `${t('publicationGate')} · ${title}`, record?.status === 'blocked' || scope === 'node');
    panel.classList.add('lifecycle-trace', 'lifecycle-publication');
    panel.dataset.testid = key;
    panel.dataset.outcome = record?.status ?? 'pending';
    if (!record) {
      panel.append(muted(t(hasRevision ? 'publicationNoRecord' : 'publicationAwaiting')));
      return panel;
    }
    const renderRecord = (host, entry) => {
      const items = array(entry.predecessors);
      if (entry.status === 'blocked') host.append(node('p', t('publicationRepair')));
      if (entry.status === 'failed' && entry.revision) host.append(node('p', t('publicationAfter')));
      reasons(host, array(entry.reasons).slice(0,3));
      const score = node('div', null, 'lifecycle-publication-score');
      if (items.length) score.append(node('strong', `${items.filter(item => item.accepted).length}/${items.length} ${t('publicationAccepted')}`));
      for (const [label,field] of [['publicationPolicy','policy'],['publicationResources','resources'],['publicationChecks','gates']]) {
        if (typeof entry[field] !== 'boolean') continue;
        const line = node('span',t(label));
        line.append(badge(entry[field] ? 'pass' : 'fail'));
        score.append(line);
      }
      host.append(score);
      const groups = new Map();
      for (const item of items) {
        if (!groups.has(item.sourceNodeId)) groups.set(item.sourceNodeId, []);
        groups.get(item.sourceNodeId).push(item);
      }
      const prefix = `${key}-${entry.runId}-${entry.attempt}`;
      for (const [source, files] of groups) {
        const group = disclosure(`${prefix}-${source}`, `${source} · ${files.filter(item => item.accepted).length}/${files.length}`);
        for (const item of files) {
          const line = node('p',t(item.accepted ? 'publicationArtifact' : 'publicationNotAccepted') + ' · ');
          line.append(node('code',item.path));
          if (item.sha256) line.append(node('code', ' · ' + item.sha256.slice(0,12)));
          group.append(line);
        }
        host.append(group);
      }
      host.append(muted([entry.executor, t('publicationRun'), entry.runId, entry.buildHash?.slice(0,12)].filter(Boolean).join(' · ')));
      const details = disclosure(prefix + '-pins',t('publicationIdentity'));
      details.append(node('pre',JSON.stringify(entry,null,2)));
      host.append(details);
    };
    if (published && (published.runId !== record.runId || published.attempt !== record.attempt)) {
      panel.append(node('strong',`${t('currentPublication')} · ${published.revision} · ${published.buildHash.slice(0,12)}`));
    }
    renderRecord(panel,record);
    for (const entry of array(previous)) {
      const detail = disclosure(`${key}-previous-${entry.attempt}`,`${t('publicationEarlier')} · ${attemptName(entry)}`);
      renderRecord(detail,entry);
      panel.append(detail);
    }
    return panel;
  }
  function renderBuildDecisions(wrap, development) {
    const view = buildDecisions(development,locale);
    if (!view) return;
    const zh = locale === 'zh-CN';
    const panel = (key, title, open, outcome) => {
      const el = disclosure(key,title,open);
      el.classList.add('lifecycle-trace','lifecycle-publication');
      el.dataset.testid = key;
      if (outcome) el.dataset.outcome = outcome;
      wrap.append(el);
      return el;
    };
    if (view.method || development.changePlan) {
      const plan = panel('build-change-plan',view.title,Boolean(development.changePlan),development.changePlan?.kind);
      if (view.method) plan.append(muted(view.method));
      for (const line of view.work) plan.append(node('p',line));
      if (view.caveat) plan.append(muted(view.caveat));
      for (const [id,name] of [['changed',zh?'需重新核对':'Recheck'],['stable',zh?'定义未变':'Unchanged'],['removed',zh?'已移除':'Removed']]) {
        const entries = view.impact?.[id];
        if (!entries?.length) continue;
        const group = disclosure('change-'+id,`${name} · ${entries.length}`);
        for (const text of entries) group.append(muted(text));
        plan.append(group);
      }
    }
    if(view.executions.length){
      const receipt=panel('task-execution-receipts',zh?'实际执行记录':'Execution receipts',false);
      const items=node('ol',null,'lifecycle-list');
      for(const entry of view.executions){
        const item=row(entry.title,entry.executor);
        if(entry.reason)item.append(node('p',entry.reason,'lifecycle-reasons'));
        if(entry.input||entry.output){
          const pins=node('details');pins.append(node('summary',zh?'核对输入与结果':'Check input and result'));
          if(entry.input)pins.append(muted((zh?'输入 ':'Input ')+entry.input));
          if(entry.output)pins.append(muted((zh?'结果 ':'Output ')+entry.output));item.append(pins);
        }
        items.append(item);
      }
      receipt.append(items);
    }
    if (!view.attempts.length) return;
    const latest = view.attempts[0];
    const outcome = latest.unverified ? 'unverified' : latest.allowed ? 'admitted' : 'blocked';
    const dispatch = panel('build-application-dispatch',`${zh?'应用验证派发':'Application verification'} · ${latest.title}`,
      !latest.allowed || view.attempts.some(item=>item.unverified),outcome);
    dispatch.append(muted(zh?'这里只记录验证能否启动。验证结果和发布决定单独记录。':
      'Admission only permits checks to start. Results and publication are recorded separately.'));
    const list = node('ol',null,'lifecycle-list');
    for (const [index,attempt] of view.attempts.entries()) {
      const item = row(attempt.title);
      if (attempt.problem) item.append(node('p',attempt.problem,'lifecycle-reasons'));
      if (attempt.samples?.length) {
        const samples = disclosure('adapter-'+index,attempt.coverage);
        for (const sample of attempt.samples) samples.append(muted(sample));
        item.append(samples);
      } else if (attempt.coverage) item.append(muted(attempt.coverage));
      const score = node('div',null,'lifecycle-publication-score');
      for (const check of attempt.checks) {
        const line = node('span',check.name);
        line.append(badge(check.ok ? 'pass' : 'fail'));
        score.append(line);
      }
      if (attempt.checks.length) item.append(score);
      list.append(item);
    }
    dispatch.append(list);
  }
  function renderProgress(lifecycle){
    const tr=(cn,en)=>zh?cn:en;
    const current=currentProjectDeployment(lifecycle,state.projectId),url=systemUrl();
    const snap=progressSnapshot({...state,lifecycle,currentDeployment:current,url});
    const wrap=node('div',null,'build-progress');wrap.dataset.testid='build-progress';wrap.dataset.phase=snap.phase;
    const [title,description]=progressText(snap.phase,zh);
    const head=node('div',null,'progress-head'),time=node('span',null,'progress-time');
    const clock=ms=>[Math.floor(ms/60000),Math.floor(ms/1000)%60].map(n=>String(n).padStart(2,'0')).join(':');
    time.textContent=clock(snap.elapsed);
    if(snap.active&&Number.isFinite(snap.start)){
      tick=setInterval(()=>{time.textContent=clock(Math.max(0,Date.now()-snap.start));},1000);tick.unref?.();
    }
    const caption=node('h2',title);caption.setAttribute('role','status');head.append(caption);
    if(snap.elapsed||snap.active)head.append(time);
    const precheck=snap.phase==='deployFailed'&&['DEPLOYMENT_UPGRADE_PRECHECK_FAILED','DEPLOYMENT_OWNER_UNRESOLVED','DEPLOYMENT_LINK_UNRESOLVED','DEPLOYMENT_REHEARSAL_CHANGED_DATA','DEPLOYMENT_SOURCE_UPDATED','DEPLOYMENT_STOPPED_RECHECK_FAILED'].includes(snap.errorCode);
    if(precheck)caption.textContent=tr('新版未能启动','Update did not start');
    wrap.append(head,node('p',precheck?lifecycleError({code:snap.errorCode},zh?'zh-CN':'en'):description,'progress-copy'));
    const issue=['failed','deployFailed','stopped','blocked'].includes(snap.phase);
    const timeline=node('ol',null,'progress-stages');
    const steps=[
      [tr('整理工程计划','Plan the implementation'),snap.planned],
      [tr('生成界面和业务服务','Build the interface and service'),snap.built],
      [tr('验证业务规则和数据','Check behavior and storage'),snap.verified],
      [tr('发布可部署版本','Publish a deployable version'),snap.matching],
      [tr('启动本机应用','Start the local application'),snap.phase==='running']
    ];
    let pending=false;
    for(const [i,[name,done]] of steps.entries()){
      const stage=node('li');stage.dataset.state=done?'done':pending?'pending':issue?'failed':snap.active||['deploying','syncing'].includes(snap.phase)?'active':'next';
      const marker=node('span',done?'✓':String(i+1),'progress-dot');marker.setAttribute('aria-hidden','true');
      const label=node('span',name);stage.append(marker,label);
      let detail=done?tr('已完成','Done'):stage.dataset.state==='active'?tr('进行中','In progress'):stage.dataset.state==='failed'?tr('未完成','Incomplete'):tr('待处理','Pending');
      if(done&&i===1&&snap.local)detail=tr('按已确认规则生成','Compiled from approved rules');
      if(done&&i===2&&snap.observed)detail=tr(`${snap.completed} / ${snap.observed} 步通过`,`${snap.completed} / ${snap.observed} steps passed`);
      if(done&&i===3)detail=snap.revision;
      if(!done&&i===4&&snap.phase==='ready')detail=tr('可部署','Ready');
      stage.append(node('small',detail));timeline.append(stage);if(!done)pending=true;
    }
    wrap.append(timeline);
    if(snap.error&&issue&&!precheck){const detail=node('details',null,'progress-problem');detail.append(node('summary',tr('查看原因','View details')),node('p',lifecycleError({code:snap.errorCode,message:snap.error},zh?'zh-CN':'en')));wrap.append(detail);}
    const footer=node('div',null,'progress-controls'),permitted=lifecycle?.permittedActions??{};
    function add(text,fn,key,primary=true){const b=button(text,fn,'progress-'+key);if(primary)b.className+=' is-primary';b.disabled=!!(state.busy||state.loading||state.phaseReady===false);footer.append(b);}
    if(snap.phase==='running'){
      const link=node('a',tr('打开应用','Open app'),'lifecycle-button is-primary');link.target='_blank';link.rel='noopener noreferrer';link.href=url;link.dataset.testid='progress-open';footer.append(link);
    }else if(['ready','deployFailed'].includes(snap.phase)&&permitted.deploy){
      add(snap.phase==='deployFailed'?tr('重试部署','Retry deployment'):tr('部署应用','Deploy app'),async()=>{await session.deploy();if(!destroyed&&systemUrl())onOpenApp?.();},'deploy');
    }else if(snap.active&&permitted.stop)add(tr('停止生成','Stop build'),()=>session.stop(),'stop',false);
    else if(['failed','prepared','review','stopped'].includes(snap.phase)&&permitted.start&&state.interactionPhase!=='requirements')add(snap.phase==='prepared'?tr('开始生成','Build app'):tr('重新生成','Retry build'),()=>session.startDevelopment(),'start');
    if(issue||snap.phase==='published')add(tr('查看检查','View checks'),()=>setView('checks'),'details',false);
    if(permitted.recheck&&!snap.active&&snap.phase!=='running')add(tr('重新检查','Recheck'),()=>session.recheck(),'recheck',false);
    if(permitted.deliver&&!snap.accepted&&snap.phase==='running')add(tr('确认交付','Accept delivery'),()=>session.deliver(),'accept',false);
    const previousUrl=previousApplicationUrl(lifecycle,state.projectId);
    if(previousUrl&&!url&&snap.phase!=='deploying'){
      const link=node('a',tr('打开运行版','Open installed version')+' · '+lifecycle.deployment.previous.revision,'lifecycle-button');
      link.href=previousUrl;link.target='_blank';link.rel='noopener noreferrer';link.dataset.testid='progress-previous';footer.append(link);
    }
    wrap.append(footer);
    if(snap.matching)wrap.append(node('p',snap.accepted?tr('用户已确认交付','Delivery accepted'):tr('工程检查通过，业务验收仍待用户确认。','Engineering checks passed. Business acceptance is pending.'),'progress-foot'));
    return wrap;
  }

  function renderTasks(lifecycle) {
    const wrap = node('div');
    const pending = lifecycle.schema === 'aisep-build-inspection/1';
    const definition = lifecycle.development?.taskPlan ?? lifecycle.development?.taskGraph;
    const graph = pending && definition ? {...definition,
      nodes: array(definition.nodes).map(entry => ({...entry, status: 'pending', evidence: []}))} : definition;
    const semantic = graph?.schema === 'aisep-development-task-graph/2';
    const tasks = semantic ? array(graph.nodes) : array(lifecycle.development?.tasks)
      .map(entry => pending ? {...entry, status: 'pending'} : entry);
    if (!pending && tasks.length && lifecycle.development?.current !== true) wrap.append(badge('stale'));
    const hasGraph = ['aisep-development-task-graph/1', 'aisep-development-task-graph/2'].includes(graph?.schema) && array(graph.nodes).length && Array.isArray(graph.edges);
    if (hasGraph) {
      const views = node('div', null, 'lifecycle-task-views');
      views.setAttribute('role', 'group'); views.setAttribute('aria-label', t('tasks'));
      for (const [name, key] of [['graph', 'taskGraph'], ['list', 'taskList']]) {
        const control = button(t(key), () => { taskView = name; render(); }, 'lifecycle-task-' + name);
        control.setAttribute('aria-pressed', String(taskView === name)); views.append(control);
      }
      wrap.append(views);
    }
    const evidence = pending ? [] : array(lifecycle.development?.requirementEvidence);
    const publication = lifecycle.development?.publication, hasRevision = Boolean(lifecycle.preview?.revision);
    if (!pending && graph?.current) renderBuildDecisions(wrap,lifecycle.development);
    if (!pending && publication && graph?.current) wrap.append(renderPublication(publication, 'tasks', hasRevision));
    if (evidence.length) wrap.append(renderRequirementEvidence(evidence));
    if (hasGraph && taskView === 'graph') wrap.append(renderTaskGraph(graph, {pending, evidence, publication, hasRevision}));
    else if (!tasks.length) wrap.append(empty('noTasks'));
    else {
      const list = node('ol', null, 'lifecycle-list');
      for (const task of tasks) {
        const translated = term('task', task.kind);
        const item = row(semantic ? task.title || t('unknownTask') : translated !== task.kind ? translated : task.title || t('unknownTask'), semantic ? task.status : undefined);
        const references = array(task.requirementObjectIds);
        if (references.length || array(task.artifactPaths).length || task.status) {
          const details = node('details', null, 'lifecycle-detail');
          details.dataset.inspectionKey = 'task.' + task.id;
          const summary = node('summary', t('details'));
          summary.dataset.testid = 'lifecycle-task-summary-' + task.id; details.append(summary);
          if (task.status) details.append(muted(t(semantic ? 'observedState' : 'initialState') + ' · ' + term('status', task.status)));
          if (references.length) details.append(muted(t('objects') + ' · ' + references.join(' · ')));
          if (array(task.artifactPaths).length) details.append(muted(t('artifacts') + ' · ' + task.artifactPaths.join(' · ')));
          item.append(details);
        }
        list.append(item);
      }
      wrap.append(list);
    }
    const plan = pending ? null : lifecycle.development?.plan;
    if (plan) {
      const line = node('div', null, 'lifecycle-plan');
      line.append(node('span', t('plan')), badge(plan.status || 'missing'));
      wrap.append(line);
    }
    reasons(wrap, lifecycle.requirements?.blockers);
    if (array(lifecycle.development?.gaps).length) {
      const details = node('details', null, 'lifecycle-detail');
      details.dataset.inspectionKey = 'gaps';
      const summary = node('summary', t('gaps'));
      summary.dataset.testid = 'lifecycle-gaps-summary'; details.append(summary);
      reasons(details, lifecycle.development.gaps);
      wrap.append(details);
    }
    taskExecutionHost = node('div', null, 'lifecycle-run-records-host');
    taskExecutionSignature = '';
    wrap.append(taskExecutionHost);
    return wrap;
  }
  function renderExecution(lifecycle) {
    const wrap = node('section', null, 'lifecycle-run-records');
    wrap.setAttribute('aria-label', t('runRecords'));
    const execution = lifecycle.execution || {};
    if (execution.pendingQuestion) {
      const pending = node('div', null, 'lifecycle-pending');
      pending.append(node('strong', t('pendingQuestion')), muted(execution.pendingQuestion.question || execution.pendingQuestion.text || ''));
      wrap.append(pending);
    }
    const steps = array(execution.steps);
    // Keep only observable execution events here; model requests/responses may
    // contain private reasoning and have no role in a build diagnostic record.
    const events = array(state.events).filter(event => ['tool_result', 'run_finished'].includes(event.type));
    const runId = value => value?.runId || value?.run_id || '';
    const runs = new Map();
    for (const run of [execution.activeRun, execution.latestRun]) if (run?.id) runs.set(run.id, run);
    for (const entry of [...steps].reverse().concat([...events].reverse())) {
      const key = runId(entry);
      if (key && !runs.has(key)) runs.set(key, {id: key});
    }
    if (!runs.size && !steps.length && !events.length) {
      if (!execution.pendingQuestion) wrap.append(empty('noExecution'));
      return wrap;
    }
    wrap.append(node('h3', t('runRecords')));
    if (steps.some(step => !runId(step)) || events.some(event => !runId(event))) runs.set('', {id: ''});
    for (const run of runs.values()) {
      const runSteps = steps.filter(step => runId(step) === run.id);
      const runEvents = events.filter(event => runId(event) === run.id);
      const finished = runEvents.findLast(event => event.type === 'run_finished');
      const status = run.status || finished?.payload?.status || 'unknown';
      const failed = ['fail', 'failed', 'error', 'interrupted'].includes(status) ||
        runSteps.some(step => ['fail', 'failed', 'error', 'interrupted'].includes(step.status));
      const record = disclosure('run.' + run.id, t('run') + (run.id ? ' · ' + run.id : ''), failed);
      record.className += ' lifecycle-run-record';
      record.dataset.testid = 'lifecycle-run-' + (run.id || 'unassigned');
      record.dataset.status = status;
      record.querySelector('summary').append(badge(status));
      for (const key of ['startedAt', 'endedAt', 'developmentInputHash', 'inputHash']) {
        if (run[key]) record.append(muted(t(key) + ' · ' + run[key]));
      }
      const metadata = disclosure('run-metadata.' + run.id, t('runMetadata'));
      metadata.append(node('pre', JSON.stringify(run, null, 2), 'lifecycle-planning-source'));
      record.append(metadata);
      if (execution.activeRun?.id === run.id) record.append(muted(t('activeRun')));
      if (!runSteps.length) record.append(muted(t('noStepRecords')));
      const list = node('ol', null, 'lifecycle-list');
      for (const step of [...runSteps].reverse()) {
        const key = step.tool || step.kind;
        const translated = term('event', key);
        const item = row(translated !== key ? translated : step.title || key || step.id, term('phase', step.phase), step.status || 'unknown');
        if (step.summary) item.append(muted(step.summary));
        if (Number.isFinite(step.durationMs)) item.append(muted((step.durationMs / 1000).toFixed(1) + ' s'));
        if (array(step.artifacts).length) item.append(muted(step.artifacts.join(' · ')));
        list.append(item);
      }
      record.append(list);
      for (const event of runEvents) {
        const payload = event.payload || {};
        const diagnostic = payload.error || (payload.ok === false ? payload.summary || payload.message : '');
        if (diagnostic) record.append(muted(statusPresentation(typeof diagnostic === 'string' ? diagnostic : JSON.stringify(diagnostic)).summary));
        const original = disclosure('run-event.' + event.seq, t('originalRecord'));
        original.append(node('pre', JSON.stringify(event, null, 2), 'lifecycle-planning-source'));
        record.append(original);
      }
      wrap.append(record);
    }
    return wrap;
  }
  function renderChecks(lifecycle) {
    const wrap = node('div'), delivery = lifecycle.delivery || {};
    const summary = node('div', null, 'lifecycle-plan');
    summary.append(badge(delivery.confirmed === true ? 'verified' : delivery.status === 'verified' ? 'blocked' : delivery.status || 'missing'));
    if (!actionsRoot) {
      const check = button(t('recheck'), () => session.recheck(), 'lifecycle-recheck');
      const deliver = button(t('deliver'), () => session.deliver(), 'lifecycle-deliver');
      check.disabled = Boolean(state.busy || state.loading || state.phaseReady === false || lifecycle.permittedActions?.recheck !== true);
      deliver.disabled = Boolean(state.busy || state.loading || state.phaseReady === false || lifecycle.permittedActions?.deliver !== true);
      summary.append(check, deliver);
    }
    wrap.append(summary);
    if (lifecycle.development?.publication?.latest) wrap.append(renderPublication(lifecycle.development.publication, 'checks'));
    reasons(wrap, delivery.blockers);
    if (!array(delivery.blockers).length && delivery.freshness?.ok === false) reasons(wrap, delivery.freshness.reasons);
    const checks = array(delivery.checks);
    if (!checks.length) wrap.append(empty('noChecks'));
    else {
      const severity = entry => entry.ok === false || ['fail', 'failed', 'error'].includes(entry.level || entry.status) ? 'failed'
        : entry.ok === true || ['pass', 'ok', 'verified', 'completed'].includes(entry.level || entry.status) ? 'passed' : 'other';
      const appendChecks = (parent, values) => {
        const list = node('ul', null, 'lifecycle-list');
        for (const entry of values) {
          const message = displayCheckDiagnostic(entry.message, locale);
          const item = row(entry.label || entry.name || entry.id, message,
            entry.ok === false ? 'fail' : entry.level || entry.status || (entry.ok === true ? 'pass' : 'unknown'));
          item.dataset.checkId = entry.id;
          if (message !== String(entry.message ?? '')) {
            const original = node('details', null, 'lifecycle-detail');
            original.append(node('summary', t('originalRecord')), node('pre', JSON.stringify(entry, null, 2), 'lifecycle-planning-source'));
            item.append(original);
          }
          list.append(item);
        }
        parent.append(list);
      };
      const failures = checks.filter(entry => severity(entry) === 'failed');
      if (failures.length) {
        const failed = node('section', null, 'lifecycle-failed-checks');
        failed.append(node('h3', t('failedChecks') + ' · ' + failures.length));
        appendChecks(failed, failures); wrap.append(failed);
      }
      appendChecks(wrap, checks.filter(entry => severity(entry) === 'other'));
      const passed = checks.filter(entry => severity(entry) === 'passed');
      if (passed.length) {
        const details = disclosure('passed-checks', t('passedChecks') + ' · ' + passed.length);
        details.dataset.testid = 'lifecycle-passed-checks';
        appendChecks(details, passed); wrap.append(details);
      }
    }
    reasons(wrap, delivery.advisories);
    return wrap;
  }
  function renderVersions(lifecycle) {
    const preview = lifecycle.preview || {}, versions = array(preview.revisions);
    if (!versionsContainer) {
      versionsContainer = node('div', null, 'lifecycle-versions');
      versionsList = node('div');
      versionsIdentities = disclosure('version-identities', t('versionIdentities'));
      versionsIdentities.dataset.testid = 'lifecycle-version-identities';
      versionInspection = node('section', null, 'lifecycle-version-inspection');
      versionInspection.dataset.testid = 'lifecycle-version-inspection';
      versionsContainer.append(versionsList, versionsIdentities, versionInspection);
    }
    const snapshotUrl = version => {
      const url = safeProjectPreviewUrl(version?.url, state.projectId);
      return /^rev_\d+$/u.test(version?.revision || '') && url &&
        new URL(url, 'http://aisep.local').pathname.split('/')[3] === version.revision ? url : '';
    };
    const signature = JSON.stringify([versions, preview.revision, lifecycle.delivery?.history, selectedRevision]);
    if (signature !== versionsSignature) {
      versionsList.replaceChildren();
      if (!versions.length) versionsList.append(empty('noVersions'));
      const list = node('ol', null, 'lifecycle-list');
      for (const version of [...versions].reverse()) {
        const record = array(lifecycle.delivery?.history).find(item => item.revision === version.revision);
        const item = row(version.revision, version.createdAt || '');
        if (record?.verified) item.append(muted(t(record.current ? 'currentConfirmed' : 'historyConfirmed')));
        if (version.revision === preview.revision) item.append(muted(t('latestGenerated')));
        const url = snapshotUrl(version);
        if (url) {
          const versionProjectId = state.projectId, versionIdentity = JSON.stringify(version);
          const inspect = button(t('viewVersion'), () => {
            const current = array(state.lifecycle?.preview?.revisions).find(entry => entry.revision === version.revision);
            if (state.projectId !== versionProjectId || JSON.stringify(current) !== versionIdentity) return false;
            selectedRevision = version.revision; render();
            versionInspection.querySelector('h3')?.focus({preventScroll: true});
            versionInspection.scrollIntoView?.({block: 'nearest'});
          }, 'lifecycle-view-version-' + version.revision);
          inspect.setAttribute('aria-pressed', String(selectedRevision === version.revision));
          item.append(inspect);
        }
        list.append(item);
      }
      versionsList.append(list);
      versionsSignature = signature;
    }
    const working = lifecycle.requirements?.working;
    const deployment = lifecycle.deployment?.projectId === state.projectId ? lifecycle.deployment : null;
    const identitySignature = JSON.stringify([working, preview.revision, preview.buildHash, deployment]);
    if (identitySignature !== identitiesSignature) {
      versionsIdentities.replaceChildren(node('summary', t('versionIdentities')));
      if (working) {
        versionsIdentities.append(muted(t('workingRequirements') + ' · ' + working.revision));
        if (working.hash) versionsIdentities.append(muted(t('contentHash') + ' · ' + working.hash));
      }
      if (preview.revision) {
        versionsIdentities.append(muted(t('latestGenerated') + ' · ' + preview.revision));
        if (preview.buildHash) versionsIdentities.append(muted(t('buildHash') + ' · ' + preview.buildHash));
      }
      if (deployment) {
        versionsIdentities.append(muted(t('deployedSnapshot') + ' · ' + (deployment.revision || t('noDeployment')) + ' · ' + term('deploymentStatus', deployment.status)));
        if (deployment.buildHash) versionsIdentities.append(muted(t('buildHash') + ' · ' + deployment.buildHash));
      }
      identitiesSignature = identitySignature;
    }
    const selected = versions.find(version => version.revision === selectedRevision);
    const url = snapshotUrl(selected);
    const inspectionSignature = JSON.stringify(selected);
    if (!selected || !url) {
      versionInspection.hidden = true;
      versionInspection.replaceChildren();
      inspectedRevision = inspectedUrl = '';
    } else if (inspectionSignature !== inspectedRevision || url !== inspectedUrl) {
      const heading = node('h3', t('generatedSnapshot') + ' · ' + selected.revision);
      heading.tabIndex = -1;
      const metadata = disclosure('snapshot.' + selected.revision, t('snapshotDetails'));
      if (selected.buildHash) metadata.append(muted(t('buildHash') + ' · ' + selected.buildHash));
      if (Array.isArray(selected.files)) metadata.append(muted(t('snapshotFiles') + ' · ' + selected.files.length));
      const files = node('ul', null, 'lifecycle-list');
      for (const file of array(selected.files)) {
        const path = typeof file === 'string' ? file : file.path || file.name || file.id;
        const item = node('li', path);
        if (file && typeof file === 'object') {
          if (Number.isFinite(file.bytes)) item.append(muted(file.bytes + ' ' + t('bytes')));
          if (file.sha256) item.append(muted(file.sha256));
        }
        files.append(item);
      }
      metadata.append(files);
      const snapshot = node('iframe');
      snapshot.setAttribute('title', t('generatedSnapshot') + ' · ' + selected.revision);
      snapshot.setAttribute('sandbox', 'allow-scripts');
      snapshot.setAttribute('referrerpolicy', 'no-referrer');
      snapshot.setAttribute('src', url);
      versionInspection.replaceChildren(heading, metadata, snapshot);
      versionInspection.hidden = false;
      inspectedRevision = inspectionSignature; inspectedUrl = url;
    }
    return versionsContainer;
  }
  function renderPreview(lifecycle) {
    const preview = lifecycle.preview || {}, versions = array(preview.revisions);
    const selected = versions.find(version => version.revision === selectedRevision);
    const url = safeProjectPreviewUrl(selected?.url || preview.url, state.projectId);
    if (!url) return empty('noPreview');
    const identity = state.projectId + ':' + url;
    if (!frame || identity !== frameIdentity) {
      frame = node('iframe');
      frame.setAttribute('title', t('preview'));
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.setAttribute('referrerpolicy', 'no-referrer');
      frame.setAttribute('src', url);
      frameIdentity = identity;
      previewContainer = node('div', null, 'lifecycle-preview');
      previewControls = node('div');
      previewContainer.append(previewControls, frame);
      previewSignature = '';
    }
    const signature = JSON.stringify([versions.map(version => version.revision), selected?.revision || preview.revision]);
    if (signature !== previewSignature) {
      previewControls.replaceChildren();
      if (versions.length) {
        const selector = node('select');
        selector.setAttribute('aria-label', t('version'));
        for (const version of versions) {
          const option = node('option', version.revision);
          option.value = version.revision;
          selector.append(option);
        }
        selector.value = selected?.revision || preview.revision || versions.at(-1).revision;
        selector.addEventListener('change', () => { selectedRevision = selector.value; render(); });
        previewControls.append(selector);
      }
      previewSignature = signature;
    }
    return previewContainer;
  }
  function systemUrl() {
    const deployment = currentProjectDeployment(state.lifecycle, state.projectId);
    return !destroyed && !state.loading && !state.busy && state.phaseReady === true &&
      ['development', 'delivered'].includes(state.interactionPhase) && deployment?.status === 'running' &&
      state.lifecycle?.permittedActions?.openSystem === true ? safeProjectSystemUrl(deployment.url, locale, deployment) : '';
  }
  function render() {
    const lifecycle = state.lifecycle;
    clearInterval(tick);clearTimeout(waitTimer);
    if(concise&&lifecycle?.execution?.busy&&lifecycle.execution.busyProjectId&&lifecycle.execution.busyProjectId!==state.projectId&& !state.loading && !state.busy){
      const selected=state.projectId;
      waitTimer=setTimeout(()=>{if(!destroyed&&selected===state.projectId)void load();},5000);
      waitTimer.unref?.();
    }
    const pendingInspection = !lifecycle && state.buildInspection?.projectId === state.projectId
      ? state.buildInspection : null;
    const readError = state.error?.action === 'load' ? state.error
      : !lifecycle && !state.loading ? state.buildInspectionError : null;
    inspectionStatus.replaceChildren();
    if (pendingInspection) {
      const pending = node('p', zh?'正在核对本次工程状态':'Verification pending', 'lifecycle-muted');
      pending.dataset.testid = 'lifecycle-verification-pending';
      pending.setAttribute('role', 'status');
      inspectionStatus.append(pending);
    }
    if (readError) {
      const error = node('p', lifecycleError(readError, locale), 'lifecycle-alert');
      error.setAttribute('role', 'alert');
      const retry = button(zh?'重试':'Retry', () => load(), 'lifecycle-retry');
      retry.disabled = Boolean(state.loading || !state.projectId);
      inspectionStatus.append(error, retry);
    }
    inspectionStatus.hidden = !pendingInspection && !readError;
    alert.hidden = !state.error;
    const errorText = lifecycleError(state.error, locale);
    const shownError = conversationCard ? statusPresentation(errorText) : {summary: errorText, details: ''};
    alert.textContent = shownError.summary;
    if (conversationErrorDetails) {
      conversationErrorDetails.hidden = !shownError.details;
      conversationErrorText.textContent = shownError.details;
    }
    status.textContent = state.loading ? t('loading') : state.connection === 'reconnecting' ? t('reconnecting')
      : t(state.interactionPhase || 'requirements');
    section.setAttribute('aria-busy', String(Boolean(state.loading)));
    start.disabled = Boolean(state.busy || state.loading || state.phaseReady === false || state.interactionPhase === 'requirements' ||
      lifecycle?.permittedActions?.start !== true || lifecycle?.development?.current !== true);
    stop.hidden = lifecycle?.permittedActions?.stop !== true && state.busy !== 'stop';
    stop.disabled = Boolean(state.busy || state.loading || state.phaseReady === false || lifecycle?.permittedActions?.stop !== true);
    refresh.disabled = Boolean(state.loading || !state.projectId);
    if (conversationCard) {
      const engineering = ['development', 'delivered'].includes(state.interactionPhase);
      const unavailable = Boolean(state.busy || state.loading || state.phaseReady !== true || !engineering);
      start.hidden = !engineering || lifecycle?.permittedActions?.start !== true && state.busy !== 'start';
      stop.hidden = !engineering || lifecycle?.permittedActions?.stop !== true && state.busy !== 'stop';
      for (const [control, name] of [[conversationCheck, 'recheck'], [conversationDeliver, 'deliver']]) {
        control.hidden = !engineering || lifecycle?.permittedActions?.[name] !== true && state.busy !== name;
        control.disabled = unavailable || lifecycle?.permittedActions?.[name] !== true;
      }
      start.disabled ||= unavailable;
      stop.disabled ||= unavailable;
      const deployment = lifecycle?.deployment;
      const current = currentProjectDeployment(lifecycle, state.projectId);
      const deployable = ['ready', 'stopped', 'failed'].includes(current?.status);
      conversationDeploy.hidden = !engineering || deployment?.supported !== true ||
        lifecycle?.permittedActions?.deploy !== true && state.busy !== 'deploy';
      conversationDeploy.disabled = unavailable || !current || !deployable || lifecycle?.permittedActions?.deploy !== true;
      const url = systemUrl();
      const publication = lifecycle?.development?.publication;
      const previewUrl = publishedPreview(lifecycle,state.projectId);
      if (previewButton) previewButton.hidden = !engineering || !previewUrl || Boolean(url);
      if (checkButton) checkButton.hidden = !engineering || !publication?.latest;
      conversationOpen.hidden = !url;
      conversationOpen.setAttribute('aria-disabled', String(!url));
      conversationOpen.tabIndex = url ? 0 : -1;
      if (url) conversationOpen.setAttribute('href', url);
      else conversationOpen.removeAttribute('href');
      deploymentStatus.hidden = !engineering || (deployment?.supported === false && Boolean(previewUrl)) || deployment?.schema !== 'aisep-project-deployment/1' || deployment.projectId !== state.projectId;
      deploymentStatus.textContent = deploymentStatus.hidden ? '' :
        term('deploymentStatus', state.busy === 'deploy' ? 'starting' : deployment.status);
      deploymentReasonList.replaceChildren();
      const blockedDeployment = !deploymentStatus.hidden && ['failed', 'stale', 'unavailable'].includes(deployment.status)
        && array(deployment.reasons).length > 0;
      deploymentReasons.hidden = !blockedDeployment;
      if (blockedDeployment) reasons(deploymentReasonList, deployment.reasons);
      const busyAction = {start: 'start', stop: 'stop', recheck: 'recheck', deliver: 'deliver', deploy: 'deploy'}[state.busy];
      const activeRun = lifecycle?.execution?.activeRun;
      conversationStatus.textContent = state.loading ? t('loading') : state.connection === 'reconnecting' ? t('reconnecting')
        : state.busy ? `${t(busyAction || 'run')}…`
          : activeRun ? term('status', typeof activeRun === 'object' ? activeRun.status || 'running' : 'running') : '';
      if (engineering && !conversationStatus.textContent && publication?.latest) {
        const latest = publication.latest;
        conversationStatus.textContent = [term('publication',latest.status), latest.revision, `${t('publicationAttempt')} ${latest.attempt}`].filter(Boolean).join(' · ');
      }
      conversationStatus.hidden = !conversationStatus.textContent;
      conversationCard.hidden = !state.projectId || !engineering && !state.error && conversationStatus.hidden;
      if(concise){
        const overview=view==='progress';
        if(overview){
          for(const control of [previewButton,checkButton,start,conversationOpen,conversationDeploy,conversationStatus,deploymentStatus,stop,conversationCheck,conversationDeliver,deploymentReasons])if(control)control.hidden=true;
          conversationCard.hidden=!state.error;
        }
      }
      conversationCard.setAttribute('aria-busy', String(Boolean(state.loading || state.busy)));
    }
    for (const [name, tab] of tabButtons) {
      tab.setAttribute('aria-selected', String(name === view));
      tab.tabIndex = name === view ? 0 : -1;
    }
    body.setAttribute('aria-labelledby', id + '-tab-' + view);
    if(concise){
      header.hidden=true;
      const notes=actionsRoot?.closest?.('#studio-pane-build')?.querySelector('#studio-engineering-events');
      if(notes)notes.hidden=view!=='tasks';
    }
    if(view==='progress'&&(state.observedRun||lifecycle||pendingInspection)){
      body.replaceChildren(renderProgress(lifecycle));return;
    }
    const source = view === 'tasks' ? lifecycle ?? pendingInspection : lifecycle;
    if (!source) {
      body.replaceChildren(...(readError && !state.loading ? [] : [empty(state.projectId ? 'loading' : 'noProject')]));
      return;
    }
    const renderers = {tasks: renderTasks, execution: renderExecution, checks: renderChecks, versions: renderVersions, preview: renderPreview};
    const inspectingTasks = view === 'tasks' && taskContent && body.children[0] === taskContent;
    const previousScroll = inspectingTasks ? taskContent.querySelector('.lifecycle-graph-scroll') : null;
    const inspection = inspectingTasks ? {left: previousScroll?.scrollLeft ?? 0, top: previousScroll?.scrollTop ?? 0,
      bodyTop: body.scrollTop ?? 0,
      focus: taskContent.contains(document.activeElement) ? document.activeElement?.dataset.testid : null,
      expanded: new Map(Array.from(taskContent.querySelectorAll('details')).map(detail => [detail.dataset.inspectionKey, detail.open]))} : null;
    let content;
    if (view === 'tasks') {
      const signature = () => JSON.stringify([source.schema, state.projectId, taskView, selectedNodeId, [...expandedStages], graphFullscreen,
        source.development, source.requirements?.blockers]);
      if (!taskContent || taskSignature !== signature()) {
        taskContent = renderTasks(source);
        taskSignature = signature();
      }
      content = taskContent;
      const executionSignature = lifecycle ? JSON.stringify([lifecycle.execution,
        state.events.filter(event => ['tool_result', 'run_finished'].includes(event.type))]) : 'pending';
      if (taskExecutionHost && executionSignature !== taskExecutionSignature) {
        taskExecutionHost.replaceChildren(...(lifecycle ? [renderExecution(lifecycle)] : []));
        taskExecutionSignature = executionSignature;
      }
    } else content = renderers[view](lifecycle);
    // Do not detach a live iframe when only status or version choices changed.
    if (body.children[0] !== content) {
      body.replaceChildren(content);
      if (view === 'tasks' && !inspection) {
        const scroll = content.querySelector('.lifecycle-graph-scroll');
        if (scroll?.dataset.initialTaskX !== undefined) scroll.scrollLeft = Math.max(0,
          Number(scroll.dataset.initialTaskX) - Math.max(24, (scroll.clientWidth || 0) / 2 - 104));
      }
      if (view === 'tasks' && inspection) {
        for (const detail of content.querySelectorAll('details')) {
          if (inspection.expanded.has(detail.dataset.inspectionKey)) detail.open = inspection.expanded.get(detail.dataset.inspectionKey);
        }
        const scroll = content.querySelector('.lifecycle-graph-scroll');
        if (scroll) { scroll.scrollLeft = inspection.left; scroll.scrollTop = inspection.top; }
        body.scrollTop = inspection.bodyTop;
        if (inspection.focus) [...content.querySelectorAll('button'), ...content.querySelectorAll('summary')]
          .find(control => control.dataset.testid === inspection.focus)?.focus({preventScroll: true});
      }
    }
  }
  function setView(name) { if (destroyed || !tabNames.includes(name)) return; view = name; render(); }
  function showEvidence({scenarioId,stepId}) {
    if (destroyed || !tabNames.includes('tasks')) return;
    const key = `step-all-${scenarioId}-${stepId}`;
    setView('tasks');
    // Returning from App can reuse the existing task pane, including its closed disclosures.
    const trace = body.querySelector('[data-inspection-key="trace-all"]');
    const step = trace && [...trace.querySelectorAll('details')].find(item => item.dataset.inspectionKey === key);
    if (!step) return;
    trace.open = step.open = true;
    step.querySelector('summary')?.focus({preventScroll:true});
    step.scrollIntoView({block:'start'});
  }
  function load() {
    const project = typeof getProject === 'function' ? getProject() : state.projectId;
    return project !== state.projectId ? session.setProject(project) : session.load();
  }
  function destroy() { if (destroyed) return; destroyed = true; clearInterval(tick);clearTimeout(waitTimer); graphResizeObserver?.disconnect(); session.destroy(); root.replaceChildren(); actionsRoot?.replaceChildren(); }
  render();
  return {...session, load, destroy, setView, showEvidence, session};
}
