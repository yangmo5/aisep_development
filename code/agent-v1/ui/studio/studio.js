import { reviewKernelExport } from './kernel-export.js';
import { relatedRules } from './kernel-locate.js';
import { mountKernelTrial } from './kernel-trial.js';
import { renderKernelSummary, understanding, kernelReply, recordLabel } from './kernel-understanding.js';
import {publicationQuestion} from '../shared/publication.js';
import {trialCaption} from './trial-caption.js';
import {previewWorkspace,savedComparison} from './workspace-preview.js';
import {displayRequest,isWorkingCopyChange} from '../shared/linked-display.js';
import {parseOptionalColumn} from '../shared/optional-column.js';
import {collectionRuleRequest} from '../shared/collection-rules.js';
import {viewChange} from '../shared/collection-view.js';
import {openCollectionReview} from './collection-visual.js';
// Conversation and the central canvas share one current project and working version.
import {boundaryPreview} from '../space/clarification-card.js?v=20261216library';
import {mountRequirementsConversation} from '../space/conversation.js?v=20261217trial';
import {createTranslator} from '../shared/i18n.js?v=20261215card';
import {initialLanguage, mountLanguage} from './language.js?v=20261215three';
import {parseApprovalRequest,approvalAmount,sameUnit} from '../shared/approval-request.js';
import {openApprovalReview} from './approval-review.js?v=20261215process';
import {parseRate} from '../shared/rate-column.js';
import {openRateReview} from './rate-review.js';
import {parseTextLimit} from '../shared/text-limit-request.js';
import {openTextRuleReview} from './text-rule-review.js?v=20261214direct';
import {mountBusinessPrototype} from './business-prototype.js?v=20261217trial';
import {mountPrototypeTrials} from '../space/prototype-trials.js?v=20261215linked';
import {mountRequirementsRelease} from '../space/requirements-release.js?v=20261215three';
import {mountKnowledgePanel} from '../space/knowledge-panel.js?v=20261216library';
import {openTemplateMaintenance} from './template-maintenance.js?v=20261214library';
import {openRagSearch} from './rag-search.js?v=20261214library';
import {mountRequirementDependencies} from '../space/dependency-panel.js?v=20261121v';
import {mountDslView} from '../space/dsl-view.js?v=20261125document3';
import {mountProjectSummary} from './project-summary.js';
import {trialGuide,projectUnderstanding,linkedReviewSummary} from './trial-guide.js';
import {workingUnderstanding} from './understanding.js?v=20261125live2';
import {mountUnderstandingDocument, authoredStoryChanges} from './understanding-document.js?v=20261215three';
import {desktopActions,desktopPanel} from './desktop.js';
import {mountProjectLifecycle, safeProjectSystemUrl, previousApplicationUrl, publishedPreview, applicationEvidence} from './lifecycle.js?v=20261217desktop';
import {lifecycleTerm,lifecycleError} from './lifecycle-labels.js?v=20261215three';
import {mountWorkspaceLayout} from './workspace-layout.js?v=20261215three';
import {mountProjectSidebar} from './project-sidebar.js?v=20261128plain1';
import {displayProjectTitle, projectOpening} from '../shared/project-title.js?v=20261216opening';
import {currentProjectDeployment} from '../shared/project-session.js?v=20261214direct';
import {prepareRequirementImages} from '../shared/requirements-images.js';
import {loadConversationDraft, saveConversationDraft} from '../shared/conversation-drafts.js';
import {renderImagePreview, openImageAnnotationEditor} from '../design-preview/image-annotations.js';
import {statusPresentation} from '../shared/conversation-content.js';
import {mountLocalApplicationView} from './local-application.js?v=20261126appconnection2';

const SALES_CASE_PROFILE = 'profile.sales';
const DEMO_PROJECT_ID = 'p_20261118_b4bfe1';
const PROJECT_KEY = 'aisep.studio.project';
import {canvasNavigation, studioRoute, sameStudioWorking, currentStudioRelease, projectStudioTasks, studioTrialStatus} from './workspace-state.js?v=20261215three';

const locale = initialLanguage();
const tr = (cn, en) => locale === 'zh-CN' ? cn : en;
const state = {
  translation: createTranslator(null, locale),
  projects: [], projectId: '', projectContext: 0, loadContext: 0,
  previewRevision: '', legacyRevision: '', legacyRevisions: [], legacyLoading: false,
  view: null, releases: null, currentRelease: null, turns: [], loading: false, viewError: '', caseSelection: null, caseWrite: null, caseRevision: 0,
  tab: 'prototype', review: false, detail: '', detailTask: null, comparison: null,
  knowledgeInitial: 'catalog',
  knowledgeQuery: '', knowledgeSource: '', starting: false, modelLabel: '',
  status: {tone: '', text: tr('正在加载项目…','Loading project…')},
};
const refs = {};
let conversation;
let currentChoice=null;
let pendingProjectLoad = null;
let canvas;
let kernelHost;
let releaseSession;
let selectedTask;
let understandingView;
let understandingMount;
let workflowView;
let reviewReturnFocus;
let detailReturnFocus;
let detailSession;
let projectKnowledgeRead;
let projectKnowledgeUsage;
let lifecycle;
let projectFlow = null;
let applicationView;
let deferredProjectLoad = null;
let workspaceLayout;
let projectSidebar;
let startupDraft = {text: '', images: [], descriptions: {}};
/* ---------------- DOM 与工具 ---------------- */

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'text') node.textContent = String(value);
    else if (key === 'class') node.className = String(value);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'on') for (const [event, handler] of Object.entries(value)) node.addEventListener(event, handler);
    else if (key === 'value') node.value = value;
    else if (key === 'disabled' || key === 'hidden' || key === 'checked' || key === 'selected' || key === 'open') node[key] = Boolean(value);
    else node.setAttribute(key, String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function clear(node) {
  if (!node) return node;
  node.replaceChildren();
  return node;
}

function asArray(value) { return Array.isArray(value) ? value : []; }
function asObject(value) { return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
function shortHash(value) { return typeof value === 'string' && value ? value.slice(0, 8) : ''; }
function chip(text, tone = '') {
  return el('span', {class: 'studio-chip' + (tone ? ' is-' + tone : ''), text: String(text)});
}

function when(iso) {
  try { return new Date(iso).toLocaleString('en-GB', {month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'}); }
  catch { return ''; }
}

function readStored(key) { try { return localStorage.getItem(key) || ''; } catch { return ''; } }
function store(key, value) { try { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key); } catch { /* ignore */ } }

class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function apiJson(url, options = {}) {
  const init = {method: options.method || 'GET', headers: {accept: 'application/json'}};
  if (options.signal) init.signal = options.signal;
  if (options.body !== undefined && options.body !== null) {
    init.headers['content-type'] = 'application/json';
    if (/\/requirement-space(?:\/conversation)?$/u.test(url)) init.headers['x-aisep-dsl-narrative'] = 'en';
    init.body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
  }
  const response = await fetch(url, init);
  const raw = await response.text();
  let data = null;
  if (raw) { try { data = JSON.parse(raw); } catch { data = null; } }
  if (!response.ok) {
    const message = (data && (data.message || data.error)) || raw || ('HTTP ' + response.status);
    const error = new ApiError(message, response.status, (data && data.error) || '');
    if (data?.orchestrationAvailable === true) error.orchestrationAvailable = true;
    if (Array.isArray(data?.diagnostics)) error.diagnostics = data.diagnostics;
    if (data?.trialReset) error.trialReset = data.trialReset;
    throw error;
  }
  return data;
}

function spaceBase(project) {
  return '/api/projects/' + encodeURIComponent(project) + '/requirement-space';
}

function setStatus(tone, text) {
  state.status = {tone: tone || '', text: String(text || '')};
  renderStatus();
}

function applyTheme() {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  document.documentElement.style.colorScheme = theme;
}

async function boot() {
  bindStatic();
  applicationView = mountLocalApplicationView({root: refs.app, api: apiJson, locale, onFallback: ({reset}) => {
    if (reset) appSignature = '';
    renderNativeApp();
    void hydrateDeferredProject();
  }});
  applyTheme();
  workspaceLayout = mountWorkspaceLayout({root: refs.layout, left: refs.leftPane, canvas: refs.canvasPane,locale,
    toggles: {left: refs.toggleChat, right: refs.toggleCanvas}, storage: localStorage});
  projectSidebar = mountProjectSidebar({root: refs.sidebar, api: apiJson, getProjects: () => state.projects, locale,displayTitle:studioTitle,
    getProject: () => state.projectId, onSelect: id => {closeCompactSidebar();void selectProject(id);}, onNew: ()=>{closeCompactSidebar();goLanding();},
    onKnowledge: trigger => openSharedKnowledge(trigger),
    onChanged: project => { const existing = state.projects.find(item => item.id === project.id); if(existing)Object.assign(existing,project,{titleSource:'user',titleZh:null}); renderProjectSelect(); renderTopbar(); },
    onArchiveCurrent: goLanding});
  mountChat();
  lifecycle = mountProjectLifecycle({root: refs.buildContent, actionsRoot: refs.engineeringActions, views: ['progress', 'tasks', 'checks', 'versions'], locale,api: apiJson, getProject: () => state.projectId,
    sessionOptions:{shouldInspectBuild:()=>state.tab==='build'},
    onOpenApp: () => setTab('app'),
    onOpenChecks: () => { setTab('build'); lifecycle.setView('checks'); },
    onState: snapshot => {
      if (snapshot.projectId !== state.projectId) return;
      const wasDiscussing = canDiscussRequirements();
      projectFlow = snapshot;
      if (state.view?.textRangeReview && wasDiscussing !== canDiscussRequirements()) renderUnderstanding();
      conversation?.setEngineeringEvents(snapshot.events,snapshot.lifecycle?.execution);
      refs.iterate.hidden = !(snapshot.lifecycle||snapshot.previewSource) || snapshot.interactionPhase === 'requirements';
      refs.iterate.disabled = !canIterate(snapshot);
      canvas?.rulePreview?.syncBuild?.();
      restoreTrialCopy(canvas);
      renderWorkspaceTasks();
      renderApp();
      refs.chat.dataset.phase = snapshot.interactionPhase;
      updateComposerHint(snapshot.interactionPhase);
      syncWorkspace();
    }});
  void loadModelLabel();
  try { startupDraft = await loadConversationDraft('__landing__') || startupDraft; }
  catch { setStatus('error', tr('首页草稿加载失败，请重试。','The starting draft could not be loaded. Try again.')); }
  try {
    await loadProjects();
  } catch (error) {
    setStatus('error', error.message);
  }
  const params = new URLSearchParams(window.location.search);
  const requested = params.get('project') || readStored(PROJECT_KEY);
  const project = state.projects.some(item => item.id === requested) ? requested : '';
  if (project) await selectProject(project, {initial: true});
  else { render(); focusStart(); }
}

async function loadProjects() {
  const payload = await apiJson('/api/projects');
  state.projects = asArray(payload && payload.projects)
    .map(project => ({id: project.id, title: project.title || project.id, titleSource:project.titleSource,titleZh:project.titleZh,updatedAt: project.updatedAt || '', previewRevision: project.previewRevision || ''}))
    .sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)));
  renderProjectSelect();
}

async function loadModelLabel() {
  try {
    const health = await apiJson('/api/health');
    const selection = health?.defaultModelSelection;
    if (!selection?.model) throw new Error('no model selection');
    const name = String(selection.model).replace(/^deepseek-/, '').replace(/-/g, ' ');
    const effort = selection.reasoningEffort ? String(selection.reasoningEffort) : '';
    state.modelLabel = [name.replace(/\b\w/g, letter => letter.toUpperCase()), effort ? effort[0].toUpperCase() + effort.slice(1) : ''].filter(Boolean).join(' · ');
  } catch {
    state.modelLabel = '';
  }
  renderComposerConfig();
}

function renderComposerConfig() {
  if (!refs.composerConfig) return;
  refs.composerConfig.textContent = state.modelLabel;
  refs.composerConfig.hidden = !state.modelLabel;
}

function studioTitle(project){
  if(!project)return '';
  const value=project.title||project.id;
  if(locale!=='zh-CN'||!['prototype','provider'].includes(project.titleSource))return value;
  return project.titleZh||trialCaption(value,project.id===state.projectId?state.translation:{locale});
}
function renderProjectSelect() {
  if (!refs.projectSelect) return;
  const current = state.projectId;
  const options = [new Option('Select or create a project', '')];
  for (const project of state.projects) {
    const suffix = project.id === DEMO_PROJECT_ID && !(project.title || '').includes('真实案例') ? ' (Case study)' : '';
    const generated = project.previewRevision ? ' · Generated prototype' : '';
    options.push(new Option(studioTitle(project) + suffix + generated, project.id));
  }
  refs.projectSelect.replaceChildren(...options);
  refs.projectSelect.value = current;
  projectSidebar?.render();
}

async function selectProject(projectId, options = {}) {
  if (!projectId || (state.projectId === projectId && !options.initial)) return;
  const context = ++state.projectContext;
  // Legacy use/edit/project links now share the same workspace.
  workspaceLayout?.showCompact(options.skipConversationLoad?'left':'right');
  deferredProjectLoad = null;
  const keepComposer = options.keepComposer === true;
  closeDetail({restoreFocus: false, route: false});
  projectKnowledgeRead = null;
  projectKnowledgeUsage = null;
  destroyCanvas();
  destroyRelease();
  Object.assign(state, {
    projectId, status: {tone: '', text: ''}, view: null, translation: createTranslator(null, locale), releases: null, currentRelease: null, turns: [], loading: true,
    viewError: '', caseSelection: null, caseWrite: null, caseRevision: 0, knowledgeInitial: 'catalog',
    knowledgeQuery: '', knowledgeSource: '', legacyRevisions: [], legacyLoading: false,
    comparison: null, detailTask: null,
    ...(options.initial ? studioRoute(new URLSearchParams(window.location.search))
      : {tab: options.tab || 'prototype', review: false, detail: ''}),
  });
  selectedTask = null;
  understandingView = null;
  workflowView = null;
  clear(refs.requirementTasks);clear(refs.sourceTasks);
  reviewReturnFocus = null;
  state.previewRevision = state.projects.find(item => item.id === projectId)?.previewRevision || '';
  state.legacyRevision = state.previewRevision;
  store(PROJECT_KEY, projectId);
  conversation.resetProject({keepComposer});
  projectFlow = null;
  if (state.tab === 'app' && applicationView) void lifecycle?.setProject('');
  updateUrl();
  render();
  if (state.tab === 'app' && applicationView) {
    // Opening a delivered application must not replay the full engineering audit.
    // Keep history readable and defer editable requirements/Build until requested.
    deferredProjectLoad = {projectId, context, options, promise: null};
    state.loading = false;
    setStatus('', '');
    renderVisibility();
    if (!options.skipConversationLoad) {
      try { await conversation.load(); }
      catch (error) { if (context === state.projectContext) setStatus('error', error.message); }
    }
    return;
  }
  await hydrateProject(projectId, context, options);
}

async function hydrateProject(projectId, context, options = {}) {
  if (projectId !== state.projectId || context !== state.projectContext) return;
  void lifecycle?.setProject(projectId);
  await loadProjectData();
  if (context !== state.projectContext) return;
  if (!options.skipConversationLoad) {
    try { await conversation.load(); }
    catch (error) { if (context === state.projectContext) setStatus('error', error.message); }
  }
  if (context !== state.projectContext) return;
  if (state.previewRevision) void loadLegacyRevisions();
}

function hydrateDeferredProject() {
  const request = deferredProjectLoad;
  if (!request || request.projectId !== state.projectId || request.context !== state.projectContext) return;
  if (!request.promise) {
    request.promise = Promise.resolve().then(() => hydrateProject(request.projectId, request.context, request.options)).catch(error => {
      if (request.projectId === state.projectId && request.context === state.projectContext) setStatus('error', error.message);
    }).finally(() => { if (deferredProjectLoad === request) deferredProjectLoad = null; });
  }
  return request.promise;
}

function projectUsageMaterials() {
  return asArray(state.turns).flatMap(turn => asArray(turn.materials).map(material => ({
    name: String(material.name || 'Knowledge material'), requestId: turn.requestId,
    status: turn.status === 'intake-clarification' ? 'intake-clarification' : 'provided',
  })));
}

async function loadProjectKnowledgeUsage({force = false} = {}) {
  const project = state.projectId, context = state.projectContext, working = state.view?.workingDraft;
  if (!project || !working?.hash) return;
  const key = `${project}:${context}:${working.revision}:${working.hash}:${state.view?.space?.revision ?? ''}`;
  if (!force && projectKnowledgeRead?.key === key) return projectKnowledgeRead.promise;
  const request = {key, project, context, working: {...working}, promise: null};
  projectKnowledgeRead = request;
  projectKnowledgeUsage = {status: 'loading', working: request.working};
  const current = () => projectKnowledgeRead === request && project === state.projectId && context === state.projectContext
    && sameStudioWorking(working, state.view?.workingDraft);
  request.promise = (async () => {
    try {
      const data = await apiJson(spaceBase(project) + '/knowledge');
      if (!current()) return;
      projectKnowledgeUsage = sameStudioWorking(working, data.baseline)
        ? {status: 'ready', working: request.working, pins: asArray(data.pins), participation: data.participation}
        : {status: 'unavailable', working: request.working};
    } catch {
      if (!current()) return;
      projectKnowledgeUsage = {status: 'failed', working: request.working};
    }
    if (current()) renderUnderstanding();
  })();
  return request.promise;
}

async function loadLegacyRevisions() {
  const context = state.projectContext;
  if (!state.previewRevision || state.legacyLoading) return;
  state.legacyLoading = true;
  try {
    const data = await apiJson('/api/projects/' + encodeURIComponent(state.projectId) + '/revisions');
    if (context !== state.projectContext) return;
    state.legacyRevisions = asArray(data?.revisions);
  } catch {
    if (context !== state.projectContext) return;
    state.legacyRevisions = [];
  } finally {
    if (context === state.projectContext) {
      state.legacyLoading = false;
      updateLegacyVersionControls();
    }
  }
}

function loadProjectData({silent = false, refreshReview = false, fresh = false} = {}) {
  const project = state.projectId;
  if (!project) return Promise.resolve();
  const previous = pendingProjectLoad;
  if (previous?.project === project && previous.projectContext === state.projectContext) {
    previous.refreshReview ||= refreshReview;
    // Joining an in-flight load must not leave a loading notice behind when that
    // request already finished its own success path.
    if (!silent) setStatus('', tr('正在加载项目…','Loading project…'));
    if (fresh) { previous.version++; ++state.loadContext; }
    return previous.promise.then(() => {
      if (state.projectId === project && state.status.text === tr('正在加载项目…','Loading project…') && !pendingProjectLoad) setStatus('', '');
    });
  }
  const request = {project, projectContext: state.projectContext, silent, refreshReview, version: 0, promise: null};
  pendingProjectLoad = request;
  request.promise = (async () => {
    while (request.project === state.projectId && request.projectContext === state.projectContext) {
      const version = request.version;
      await readProjectData(request);
      if (version === request.version) return;
    }
  })().finally(() => {
    if (pendingProjectLoad === request) pendingProjectLoad = null;
    if (state.status.text === tr('正在加载项目…','Loading project…') && !state.loading) setStatus('', '');
  });
  return request.promise;
}

async function readProjectData(request) {
  const {project, projectContext} = request;
  const context = ++state.loadContext;
  const current = () => context === state.loadContext && project === state.projectId && projectContext === state.projectContext;
  if (!request.silent) {
    state.loading = true;
    setStatus('', tr('正在加载项目…','Loading project…'));
  }
  const base = spaceBase(project);
  const caseRevision = state.caseRevision;
  const item = state.projects.find(entry => entry.id === project);
  const previousName = item?.title;
  try {
    const [work, release, chat, caseInfo, translations] = await Promise.allSettled([
      apiJson(base + '/workbench'), apiJson(base + '/releases'), apiJson(base + '/conversation'), apiJson(base + '/case'),
      locale === 'zh-CN' ? apiJson(base + '/dsl-translations?locale=' + locale) : null,
    ]);
    if (!current()) return;
    if (work.status === 'rejected' && work.reason?.status !== 404) throw work.reason;
    state.view = work.value || null;
    if (state.view?.kernel) state.review = false;
    if (translations.status === 'fulfilled') state.translation = createTranslator(translations.value, locale);
    if (chat.status === 'fulfilled') {
      const name = chat.value?.prototypeTitle;
      if (name && item && item.title === previousName && name !== previousName) {
        item.title = name;item.titleSource='prototype';delete item.titleZh;
        renderProjectSelect();
      }
      state.turns = asArray(chat.value?.turns);
      conversation?.setTurns(state.turns);
    } else conversation?.refreshTranslations();
    state.releases = release.value || null;
    if (state.releases) state.currentRelease = null;
    if (!state.caseWrite && caseRevision === state.caseRevision && caseInfo.status === 'fulfilled') {
      state.caseSelection = caseInfo.value?.case ?? null;
    }
    if (state.comparison && state.turns.some(turn => turn.status === 'adopted' && turn.result?.candidateId === state.comparison.requestId)) closeCandidate();
    state.viewError = '';
    state.loading = false;
    if (!request.silent) {
      if (state.view) setStatus('', '');
      else if (state.turns.some(turn => turn.status === 'blocked')) setStatus('warn', tr('需求中有待处理的问题。','Requirements need attention.'));
      else setStatus('', '');
    }
    if(state.tab==='understanding' && !state.review)void loadProjectKnowledgeUsage({force:true});
    render();
    await syncReleaseContext(request.refreshReview);
  } catch (error) {
    if (!current()) return;
    state.loading = false;
    state.viewError = error.message;
    setStatus('error', error.message);
    render();
  }
}

function updateUrl() {
  const url = new URL(window.location.href);
  for (const key of ['project', 'stage', 'dock', 'view', 'tab', 'review', 'detail', 'mode']) url.searchParams.delete(key);
  if (state.projectId) {
    url.searchParams.set('project', state.projectId);
    if (state.tab !== 'prototype') url.searchParams.set('tab', state.tab);
    if (state.review) url.searchParams.set('review', 'scope');
  }
  if (state.detail && state.detail !== 'task') url.searchParams.set('detail', state.detail);
  window.history.replaceState(null, '', url);
}

function focusStart() {
  (refs.landing.querySelector('textarea') || refs.chat.querySelector('textarea[name="message"]'))?.focus();
}

function focusChat() {
  refs.chat.querySelector('textarea[name="message"]')?.focus();
}

function currentReference(reference) {
  if (kernelHost) return reference === kernelHost.reference?.();
  const working = state.view?.workingDraft;
  const expectedSpecification = workingUnderstanding(state.view)?.basis?.specificationHash;
  return Boolean(working && reference?.projectId === state.projectId && reference.workingHash === working.hash
    && reference.workingRevision === working.revision
    && (!reference.specificationHash || !expectedSpecification || reference.specificationHash === expectedSpecification));
}

function addReference(reference) {
  if (!reference || !state.view?.workingDraft) return;
  if (!currentReference(reference)) {
    setStatus('warn', tr('这次选择属于其他项目或旧版本，请在当前原型中重新选择。','This selection is from a different project or an earlier version. Select it again in the current prototype.'));
    return;
  }
  revealConversation();
  conversation.setReference({...reference,
    quote: (reference.quote || reference.presentation?.label || reference.objectId || 'Selected page').slice(0, 900)},
  {intent: 'feedback'});
  focusChat();
}

function locateReference(reference) {
  if (!currentReference(reference)) {
    setStatus('warn',tr('原型已更新，请在当前版本重新选择。','The prototype has changed. Select the element again.'));
    return false;
  }
  if(canvas?.rulePreview){setTab('prototype');return false;}
  if (reference.presentation) {
    if (refs.canvasPane.hidden) refs.toggleCanvas.click();
    setTab('prototype');
    closeCandidate();
    const identity = canvas;
    const done = located => {
      if (canvas !== identity || !currentReference(reference)) return;
      if(!located)setStatus('info',tr('当前身份或页面找不到此对象。请切回原身份，或在原型中重新选择。','This item is unavailable. Return to the original user or select it again in the prototype.'));
      else setStatus('','');
    };
    const located = identity?.prototype?.focusElement?.(reference, done);
    if (located !== null) done(Boolean(located));
    return located === null || Boolean(located);
  }
  const kind = reference.actionId ? 'action' : reference.queryId ? 'query' : reference.objectKind;
  const id = reference.actionId || reference.queryId || reference.objectId;
  if (kind === 'action' || kind === 'query') return locateUnderstanding({kind, id, scenarioId: reference.scenarioId});
  const identity = canvas;
  setTab('dsl');
  void mountDsl().then(() => {
    if (canvas !== identity || !currentReference(reference)) return;
    const card = [...refs.dsl.querySelectorAll('[data-object-id]')].find(node => node.dataset.objectId === id);
    if (card) {
      card.click();
      refs.dsl.querySelector('.dsl-inspector h2')?.focus();
    } else setStatus('info', 'This item is no longer shown in the current DSL view.');
  });
  return true;
}

function editableTextFields(){
  return (state.view?.collection?.fields??canvas?.trial?.recordBoard?.textFields??[]).filter(f=>f.kind==='text');
}
function displayChoice(choice) {
  currentChoice=choice?.projectId===state.projectId?choice:null;
  const insight=refs.choicePreview;
  const visible=!state.view?.kernel && currentChoice?.optionId && (currentChoice.feedback || currentChoice.questionId!=='approval-equality');
  insight.hidden=!visible;
  if(visible){
    const value=currentChoice.custom||currentChoice.impact;
    const title=currentChoice.impact?tr('选择预览 · 尚未提交','Choice preview · Not submitted'):tr('待分析 · 尚未提交','Needs analysis · Not submitted');
    insight.replaceChildren(el('strong',{text:title}),el('span',{text:value||currentChoice.title}));
  }else insight.replaceChildren();
  if(!state.view?.workingDraft && !state.previewRevision && canvas?.project===state.projectId)renderNoSpace();
}
function mountChat() {
  refs.choicePreview=el('aside',{class:'studio-choice-preview',hidden:true,'aria-live':'polite','data-testid':'choice-preview'});
  refs.returnToCard=button(tr('有问题待回答 · 返回对话','Questions waiting · Show conversation'),()=>{
    if(refs.leftPane.hidden)refs.toggleChat.click();
    const card=refs.chat.querySelector('[data-clarification]');
    const current=card?.querySelector('fieldset:not([hidden])')??card;
    (current?.querySelector('textarea:not([hidden]),input:checked')??current?.querySelector('input,button:not([hidden])'))?.focus();
    card?.scrollIntoView({block:'nearest'});
  },{testId:'show-clarification'});
  refs.returnToCard.classList.add('studio-return-to-card');refs.returnToCard.hidden=true;
  refs.prototype.before(refs.returnToCard,refs.choicePreview);
  refs.summary=mountProjectSummary({recheck:recheckRules,readVersion:(project,id)=>apiJson(spaceBase(project)+'/business-versions/'+encodeURIComponent(id)),log:refs.chat.querySelector('#hci-conversation-log'),el,tr,locate:locateTrialRule});
  conversation = mountRequirementsConversation({
    root: refs.chat,
    getProject: () => state.projectId,
    getAppliedFeedback: () => state.view?.appliedFeedback??[],
    getWorkingHash: () => (state.view && state.view.workingDraft ? state.view.workingDraft.hash : ''),
    getTranslation: () => state.translation,
    getWorking: () => (state.view && state.view.workingDraft ? state.view.workingDraft : null),
    createProject: createProjectFromChat,
    refreshWorkbench: refreshFromChat,
    onSubmissionComplete: completeChatSubmission,
    canvas: {actions:refs.turnActions, notes:refs.turnNotes, events:refs.engineeringEvents, traces:refs.turnTraces,
      reply:turn => kernelReply(turn, state.view?.kernel, tr),
      recordLabel:ref => {
        const kernel=state.view?.kernel;
        if (!kernel) return;
        const source=kernel.history?.find(v=>v.number===ref.revision) ?? kernel.current;
        return recordLabel(ref, locale === 'zh-CN',source?.labels);
      },
      onUpdate: () => syncPending(), onTranscript:syncProjectSummary, onDecision: () => showPending(), onChoice:displayChoice},
    currentTrialReference:()=>kernelHost ? kernelHost.reference?.() : !canvas?.rulePreview&&state.tab==='prototype' && !state.review && !state.comparison ? canvas?.prototype?.feedbackContext?.():null,
    explainSelection:()=>canvas?.prototype?.explainSelection?.(),
    localQuestion:text=>{
      const trial=canvas?.trial;
      if(!trial||trial.mode!=='role'||state.comparison||canvas.rulePreview)return null;
      const prior=trial.businessCheck?.publication,root=trial.queries.find(q=>q.id==='query.work.q0');
      const q=publicationQuestion(text,prior);
      if(!q||!root?.name.includes(q.item??'')||q.id==='publish-time'&&(prior||trial.roles.length!==1))return null;
      return q;
    },
    readyForSurface:async()=>{
      const project=state.projectId;
      await hydrateDeferredProject();
      const end=performance.now()+5000;
      while(project===state.projectId&&performance.now()<end&&(!canDiscussRequirements()||!canvas?.trial?.surface))await new Promise(resolve=>setTimeout(resolve,60));
    },
    previewLimit:(text,onApplied,context,onUnrepresented,explicit=false,reply)=>{
      if(!canvas||!canDiscussRequirements()||explicit&&state.comparison)return false;
      const request=displayRequest(text,canvas.trial);
      if(projectFlow?.previewSource&&!isWorkingCopyChange(request))return false;
      // An incidental record selection must not change how we interpret a
      // complete, unambiguous project rule. Explicit feedback stays in scope.
      const transaction=request==='repeat'?canvas.trial.businessRules.find(r=>r.kind==='handoff'):
        request==='transaction' && canvas.trial.businessRules.find(r=>r.kind==='charge');
      if(explicit){
        const table=canvas.trial?.linkedRecords?.tables.find(q=>q.queryId===context.objectId);
        if(!transaction || context.objectId!==transaction.actionId &&
          ![...(table?.create??[]),...(table?.links??[])].some(link=>link.actionId===transaction.actionId))return false;
      }
      if(canvas.trial?.recordBoard?.approval){
        const change=parseApprovalRequest(text);
        if(change && !sameUnit(canvas.trial.recordBoard.approval,change))return false;
        if(change || /^(?:请)?(?:修改|调整|改一下)?(?:审批门槛|审批起点|审批阈值|change the approval threshold)[。.!]?$/iu.test(text.trim())){
          reviewApproval(canvas,change,onApplied,context);return true;
        }
      }
      const surface=!context&&Boolean(canvas.trial?.surface);
      const previewable=isWorkingCopyChange(request);
      const matches=!context||request==='activity'||request==='composable'||context.objectId==='query.work.q0'||/^action\.work\.add[0-4]$/.test(context.objectId)||
        transaction && (explicit||context.presentation?.pageId?.startsWith('linked.')||transaction.actionId===context.objectId);
      if(previewable&&matches&&!state.comparison){
        setTab('prototype');openRuleCopy(canvas,text,onApplied,onUnrepresented);return true;
      }
      const linked=!context&&!previewable&&request;
      const collectionRules=!context&&canvas.prototype?.hasCollection()&&!parseOptionalColumn(text,state.view?.collection)&&collectionRuleRequest(text,state.view?.collection);
      if(surface||linked||collectionRules||(!context && state.view?.collection && canvas.prototype?.hasCollection() &&
        (viewChange(text)||parseOptionalColumn(text,state.view.collection)))){
        const identity=canvas,{revision,hash}=canvas.working;
        const kind=surface?'surface-change':linked?'linked-display':collectionRules?'collection-rules':viewChange(text)?'collection-view':'optional-column';
        openCollectionReview({el,button,tr,onUnrepresented,reply,onQuestions:card=>conversation.openSurfaceCard(card),api:apiJson,url:spaceBase(identity.project)+'/'+kind,kind,
          working:{revision,hash},project:identity.project,text,plan:surface?identity.trial.surface.plan:state.view.collection,rows:identity.prototype.collectionRows()??[],
          isCurrent:()=>canvas===identity&&state.projectId===identity.project,onApplied:ruleApplied(identity,onApplied)});
        return true;
      }
      if(!context&&parseRate(text,state.view?.collection)){
        const {revision,hash}=canvas.working;
        openRateReview({el,button,tr,api:apiJson,url:spaceBase(canvas.project)+'/rate-column',working:{revision,hash},text,
          onApplied:ruleApplied(canvas,onApplied)});return true;
      }
      const suggestion=parseTextLimit(text,editableTextFields());
      if(!suggestion)return false;
      reviewTextRule(canvas,null,suggestion,onApplied);return true;
    },
    getCaseProfileId: async () => {
      if (state.caseWrite) await state.caseWrite;
      return state.caseSelection?.profileId ?? null;
    },
    onLocateReference: locateReference,
    isCurrentReference: currentReference,
    api: apiJson,
    getInteractionPhase: () => projectFlow?.interactionPhase || 'unknown',
    isInteractionReady: () => Boolean((projectFlow?.lifecycle || projectFlow?.previewSource) && projectFlow.phaseReady !== false),
    previewOnly:()=>Boolean(projectFlow?.previewSource),
    sendEngineering: fields => lifecycle?.sendEngineering(fields),
    answerEngineering: (id, answer) => lifecycle?.answerQuestion(id, answer),
  });
  refs.chat.addEventListener('requirements-candidate', event => {
    const turn = event.detail || {};
    showCandidate(turn);
  });
  refs.chat.addEventListener('focusin', () => { void hydrateDeferredProject(); });
}

async function createProjectFromChat() {
  const textarea = refs.chat.querySelector('textarea[name="message"]');
  const raw = textarea ? textarea.value : '';
  const context = state.projectContext;
  const payload = await apiJson('/api/projects', {method: 'POST', body: projectOpening(raw)});
  if (context !== state.projectContext) throw new Error('The project changed.');
  const project = payload.project;
  state.projects.unshift({id: project.id, title: project.title || project.id, titleSource:project.titleSource,titleZh:project.titleZh,updatedAt: project.updatedAt || ''});
  renderProjectSelect();
  await selectProject(project.id, {skipConversationLoad: true, keepComposer: true});
  await lifecycle?.load();
  if (state.projectId !== project.id) throw new Error('The project changed.');
  return project.id;
}

async function refreshFromChat() {
  const project = state.projectId, context = state.projectContext;
  await loadProjectData({fresh: true});
  if (project !== state.projectId || context !== state.projectContext) return;
  await (lifecycle?.session || lifecycle)?.load({fresh: true});
}

async function completeChatSubmission({projectId, workbenchRefreshed}) {
  if (projectId !== state.projectId || workbenchRefreshed) return;
  await loadProjectData({silent: true, fresh: true});
}

async function createProjectWithRequirement(text, profileId = null, evidence = {}) {
  const cleaned = String(text || '');
  if (!cleaned.trim()) { setStatus('warn', 'Enter a business requirement first.'); focusStart(); return; }
  if (state.starting) return;
  state.starting = true;
  let startingProject;
  const context = state.projectContext;
  setStatus('', tr('正在创建项目并准备需求…','Creating project and preparing requirements…'));
  try {
    const payload = await apiJson('/api/projects', {method: 'POST', body: projectOpening(cleaned)});
    if (context !== state.projectContext) return;
    const project = payload.project;
    state.projects.unshift({id: project.id, title: project.title || project.id, titleSource:project.titleSource,titleZh:project.titleZh,updatedAt: project.updatedAt || ''});
    renderProjectSelect();
    startingProject=project.id;
    await selectProject(project.id, {skipConversationLoad: true});
    if (state.projectId !== project.id) return;
    const selectedContext = state.projectContext;
    const composer = refs.chat?.querySelector('textarea[name="message"]');
    if (composer) composer.value = cleaned;
    conversation.setImages(evidence.images || [], evidence.descriptions || {});
    if (profileId && !await selectCase(profileId)) return;
    if (state.projectId !== project.id) return;
    focusChat();
    const prepared = await prepareRequirementImages(evidence.images || [], evidence.descriptions || {});
    await lifecycle?.load();
    if (state.projectId !== project.id || selectedContext !== state.projectContext) return;
    const accepted = await conversation.submit({text: cleaned, topic: 'Project overview', intent: 'requirements', materials: [], quickPrototype: evidence.quick !== false, ...prepared});
    if (accepted && state.projectId === project.id && selectedContext === state.projectContext) {
      if(state.view?.workingDraft)workspaceLayout?.showCompact('right');
      startupDraft = {text: '', images: [], descriptions: {}};
      await saveConversationDraft('__landing__', startupDraft);
    }
  } catch (error) {
    if (startingProject && startingProject === state.projectId) setStatus('error', error.message);
    else if (!startingProject && context === state.projectContext) {
      const reason = error.message === 'Failed to fetch'
        ? tr('无法连接到 Studio，请检查服务后重试。','Could not reach Studio. Check the service and retry.')
        : error.message;
      setStatus('error', reason);
      focusStart();
    }
  } finally {
    state.starting = false;
    if(startingProject===state.projectId){
      syncWorkspace();
      if(!state.view?.workingDraft){revealConversation();focusChat();}
    }
  }
}

function button(text, action, options = {}) {
  return el('button', {type: 'button', class: 'btn small ' + (options.primary ? 'primary' : 'ghost'),
    disabled: options.disabled, 'data-testid': options.testId, text, on: {click: action}});
}

const CANVAS_TABS = Object.freeze(['prototype', 'understanding', 'dsl', 'build', 'app']);
const LEGACY_CANVAS_TABS = Object.freeze({development: 'build'});

function canvasTabFor(tab) {
  const legacy = LEGACY_CANVAS_TABS[tab];
  if (legacy) return legacy;
  return CANVAS_TABS.includes(tab) ? tab : 'prototype';
}

function render() {
  const hasProject = Boolean(state.projectId);
  refs.layout.hidden = !hasProject;
  refs.landing.hidden = hasProject;
  renderTopbar();
  syncWorkspace();
  renderWorkspaceTasks();
  projectSidebar?.render();
  if (!hasProject && !refs.landing.firstChild) renderLanding();
  renderStatus();
  if (!hasProject) return;
  syncCanvas();
  conversation.syncWorking();
  renderUnderstanding();
  renderVisibility();
  renderApp();
  workspaceLayout?.refresh();
}

// All actions that affect a specification stay with that specification.
// A new question can arrive before the first working version exists.
function syncPending() {
  if(refs.returnToCard)refs.returnToCard.hidden=!refs.chat.querySelector('[data-clarification]');
  const hasProposal=Boolean(refs.turnActions.querySelector('[data-pending-application]'));
  if (refs.otherProposals.hidden === hasProposal) {
    refs.otherProposals.hidden = !hasProposal;
    refs.reviewOptions.open = !hasProposal;
  }
  const pending = refs.turnActions.childElementCount > 0 || !refs.requirementTasks.hidden;
  const beforePrototype = !state.view?.workingDraft && !state.previewRevision;
  refs.pending.hidden = !pending || !(state.review || state.tab === 'understanding' || (beforePrototype && state.tab === 'prototype'));
  const tab = refs.tabs.find(item=>item.dataset.tab==='understanding');
  tab.toggleAttribute('data-pending',pending && refs.pending.hidden);
  refs.more.toggleAttribute('data-pending',pending&&refs.pending.hidden&&tab.hidden);
  tab.setAttribute('aria-label', tab.textContent + (pending ? tr('，有待处理事项',', pending decisions') : ''));
}

function showPending() {
  if(!refs.turnActions.childElementCount) return;
  if(!state.review) setTab(state.view?.workingDraft ? 'understanding' : 'prototype');
  syncPending();
  refs.pending.scrollIntoView({block:'nearest'});
}

function locateTrialRule(project,working,target){
  if(project!==state.projectId||canvas?.project!==project||canvas.context!==state.projectContext||
    !sameStudioWorking(canvas.working,working)||canvas.rulePreview||state.comparison||state.review||state.loading){
    setStatus('info',tr('请回到当前原型后再定位。','Return to the current prototype first.'));return;
  }
  if(refs.prototype.hidden||refs.canvasPane.hidden)setTab('prototype');
  if(!canvas.prototype?.locateRule(target))setStatus('info',target.startsWith('rules.action.')
    ?tr('请先回到原型的首个列表。已填写的内容会保留。','Return to the first list in the prototype. Your draft is unchanged.')
    :tr('当前页面没有可定位的内容。','This item is unavailable on the current page.'));
}

async function recheckRules(project,working,subjectKey){
  const identity=canvas;
  const current=()=>identity===canvas&&identity?.project===project&&state.projectId===project&&state.projectContext===identity.context&&
    !identity.rulePreview&&!state.comparison&&!state.loading&&sameStudioWorking(working,identity.working)&&identity.trial?.businessCheck?.subjectKey===subjectKey;
  if(!current())return;
  const {businessCheck}=await apiJson(spaceBase(project)+'/trials?checks=business',{
    method:'POST',body:{working:{hash:working.hash,revision:working.revision},subjectKey}});
  if(!current()||businessCheck?.subjectKey!==subjectKey)return;
  // Update only the evidence for this specification. Leave any simultaneous
  // role switch, open editor, focused field and the live data intact.
  identity.trial.businessCheck=businessCheck;
  syncProjectSummary();
}

function markReferencedRules() {
  const kernel=state.view?.kernel;
  const panel=refs.chat.querySelector('[data-kernel-current]');
  if (!kernel?.current || !panel || panel.dataset.kernelCurrent!==kernel.session) return;
  const ref=kernelHost?.session===kernel.session && kernelHost.reference?.();
  const actor=kernel.actors.find(a=>a.id===ref?.actor);
  const related=actor ? relatedRules(kernel,actor.id,ref.entity) : [];
  for (const button of panel.querySelectorAll('[data-kernel-locate]')) {
    const hit=related.includes(button.dataset.kernelLocate) && actor.roles.includes(button.dataset.kernelLocateRole);
    button.parentElement.toggleAttribute('data-kernel-related',hit);
  }
}

function syncProjectSummary(){
  if (state.view?.kernel) {
    const translate = document.querySelector('#studio-language option[value=translate-zh]');
    if (translate) {
      translate.text = '补译项目用语为中文（缺词时使用 AI）';
      translate.hidden = !state.view.kernel.current;
      translate.disabled = Boolean(state.loading || state.view.kernel.preview || state.review);
    }
    const session=state.view.kernel.session;
    renderKernelSummary(refs.chat.querySelector('#hci-conversation-log'), state.view.kernel, tr, ref=>{
      if (kernelHost?.session===session) kernelHost.locate?.(ref);
    });
    markReferencedRules();
    return;
  }
  const current=canvas?.project===state.projectId&&canvas?.context===state.projectContext?canvas:null;
  const fork=current?.rulePreview;
  const comparing=current&&state.comparison&&current.comparisonId===(state.comparison.result?.comparisonId||state.comparison.requestId);
  const preview=Boolean(comparing||fork?.working);
  const translate=document.querySelector('#studio-language option[value=translate-zh]');
  if(translate){translate.text='翻译此项目为中文（缺词时使用 AI）';translate.hidden=!current?.trial;translate.disabled=Boolean(state.loading||comparing||fork||state.review);}
  const trial=comparing?current.proposalTrial:fork?.working?fork.trial:current?.trial;
  const working=comparing?current.proposalTrial?.working:fork?.working??state.view?.workingDraft;
  const choices=preview?[]:conversation?.currentChoices(state.projectId,working);
  refs.summary?.render({project:state.projectId,trial,working,translator:state.translation,preview,choices,versions:current?.trial?.businessVersions,changedFrom:current?.trial,collection:state.view?.collection});
}
function syncWorkspace() {
  syncProjectSummary();
  refs.toggleChat.hidden = refs.toggleCanvas.hidden = refs.refresh.hidden = !state.projectId;
  refs.approval.hidden = !canvas?.trial?.recordBoard?.approval;
  refs.shortcut.hidden = !editableTextFields().length;
  refs.shortcuts.hidden = Boolean(projectFlow?.previewSource) || !canDiscussRequirements() || (refs.shortcut.hidden && refs.approval.hidden);
  document.querySelector('.studio-skip').href=state.projectId?'#hci-conversation':'#studio-landing';
  conversation?.syncTrialReference();
  updateComposerHint(projectFlow?.interactionPhase);
}

function updateComposerHint(phase) {
  refs.chat.querySelector('textarea[name="message"]').placeholder = phase === 'requirements'
    ? tr('说说你的想法…','What would you like to change?') : projectFlow?.previewSource
      ? tr('点「新一轮需求」可先试改动…','Choose New iteration to preview changes…') : tr('给 AISEP 发消息…','Message AISEP…');
}

function renderTopbar() {
  refs.projectSelect.value = state.projectId;
  const project = state.projects.find(item => item.id === state.projectId);
  if (refs.chatProject) {
    const title = studioTitle(project) || state.projectId || 'Project';
    refs.chatProject.textContent = displayProjectTitle(title);
    refs.chatProject.title = title;
  }
  updateComposerHint(projectFlow?.interactionPhase);
  if(refs.reviewOpen.dataset.destination==='review')refs.reviewOpen.disabled=state.view?.kernel ? !canExportKernel() : !canDiscussRequirements();
  refs.reviewOpen.setAttribute('aria-expanded', String(Boolean(state.view && state.review)));
}

function renderStatus() {
  if (!refs.status) return;
  const shown = statusPresentation(state.status.text);
  if (!state.projectId) {
    const line = refs.landing.querySelector('.studio-start-actions [role=status]');
    if (line) line.textContent = state.status.tone || state.starting ? shown.summary : '';
    return;
  }
  refs.status.textContent = shown.summary;
  let details = refs.status.parentElement.querySelector('.studio-workspace-status-details');
  if (!details) {
    details = el('details', {class: 'studio-workspace-status-details'});
    refs.status.after(details);
  }
  details.hidden = !shown.details;
  details.replaceChildren(...(shown.details ? [el('summary', {text: tr('错误详情','Error details')}), el('pre', {text: shown.details})] : []));
  if (refs.statusBar) {
    refs.statusBar.dataset.tone = state.status.tone || '';
    refs.statusBar.hidden = !state.status.text;
  }
  const working = state.view?.workingDraft;
  const release = findRelease();
  if (refs.canvasState) refs.canvasState.textContent = working
    ? (release ? tr('需求已确认','Requirements confirmed') : tr('需求草稿','Requirement draft'))
    : (state.previewRevision ? tr('早期原型','Earlier prototype') : '');
  if (refs.trialStatus) refs.trialStatus.textContent = studioTrialStatus(state.view, canvas?.trial,locale);
}

function findRelease() {
  return currentStudioRelease(state.view, state.currentRelease ? {versions: [state.currentRelease]} : state.releases);
}

function classicUrl(view, target, action) {
  if (!state.projectId) return '/ui/space/workbench.html';
  const params = new URLSearchParams({project: state.projectId, view});
  if (target) params.set('target', target);
  if (action) params.set('action', action);
  return '/ui/space/workbench.html?' + params;
}

function canIterate(flow){
  return Boolean(flow&&(flow.lifecycle||flow.previewSource)&&flow.phaseReady!==false&&!flow.loading&&!flow.busy&&
    (!flow.lifecycle?.execution?.activeRun||flow.previewSource));
}
function restoreTrialCopy(identity){
  if(!identity?.trial||identity.checkedCopy||identity.rulePreview||state.comparison||state.review||!canDiscussRequirements())return;
  identity.checkedCopy=true;
  const saved=savedComparison(identity);if(saved)openRuleCopy(identity,saved.text,null,null,saved);
}
function openRuleCopy(identity,text,onApplied,analyze,saved){
  const building=()=>{
    const pin=projectFlow?.previewSource;
    if(pin?.syncing)return projectFlow.error?.action==='load'?'retry':'sync';
    if(pin)return pin.version||true;
    if(projectFlow?.busy==='deploy'||projectFlow?.lifecycle?.execution?.verifying)return 'processing';
    return projectFlow?.lifecycle?.execution?.activeRun?true:null;
  };
  void previewWorkspace({identity,text,saved,building,reload:()=>lifecycle?.load(),kind:saved?.data.rule.kind??displayRequest(text,identity.trial),api:apiJson,url:spaceBase(identity.project),el,button,tr,chat:conversation,
    view:state.view,host:refs.prototype,translation:state.translation,current:()=>canvas===identity&&identity.project===state.projectId,
    mount:mountBusinessPrototype,refresh:ruleApplied(identity,onApplied),analyze,report:(message,tone='error')=>setStatus(tone,message),
    update:(reset=false)=>{syncNavigation();syncProjectSummary();conversation?.syncTrialReference();if(reset)refs.canvasContent.scrollTop=0;}});
}
function destroyCanvas() {
  if (kernelHost) {
    kernelHost.destroy?.();
    kernelHost = null;
    clear(refs.prototype); clear(refs.dsl); clear(refs.understanding);
  }
  if (!canvas) return;
  canvas.rulePreview?.close('leave');
  for (const instance of [canvas.prototype, canvas.dsl, canvas.candidate]) instance?.destroy?.();
  canvas = null;
  for (const node of [refs.prototype, refs.dsl]) clear(node);
}

function syncCanvas() {
  const kernel = state.view?.kernel;
  if (kernel) {
    if (kernelHost?.session === kernel.session) return;
    destroyCanvas();
    const project = state.projectId;
    kernelHost = { session: kernel.session, ...mountKernelTrial({ root:refs.prototype, kernel, tr, project,
      base:spaceBase(project), api:apiJson, onReference:() => { conversation.syncTrialReference(); markReferencedRules(); },
      refresh(view) {
        if (state.projectId !== project || state.view?.kernel?.session !== kernel.session) return;
        state.view = view;
        conversation.setTurns(state.turns);
        render();
        refs.chat.querySelector('[data-kernel-current]')?.scrollIntoView({block:'nearest'});
      },
    }) };
    return;
  }
  const working = state.view?.workingDraft || null;
  if (canvas?.project === state.projectId && (sameStudioWorking(canvas.working, working) || !canvas.working && !working)) {
    if (!working && !state.previewRevision) renderNoSpace();
    return;
  }
  const carry=canvas?.project===state.projectId && canvas?.ruleRevision===working?.revision;
  const initialForm=carry?canvas?.prototype?.collectionForm?.():null;
  const initialBoard=carry?canvas?.prototype?.boardForm?.():null;
  if(initialBoard)initialBoard.revision++;
  destroyCanvas();
  const identity = {project: state.projectId, context: state.projectContext, working, scroll: new Map()};
  canvas = identity;
  if (!working) {
    if (state.previewRevision) renderLegacyHost();
    else renderNoSpace();
    return;
  }
  const view = state.view;
  const project = identity.project;
  const meta = state.projects.find(item => item.id === project);
  identity.prototypeHost = el('div', {class: 'studio-prototype', id: 'studio-prototype', 'data-testid': 'studio-prototype'});
  identity.candidateHost = el('section', {class: 'studio-candidate', hidden: true});
  refs.prototype.append(identity.prototypeHost, identity.candidateHost);
  identity.prototype = mountBusinessPrototype({root: identity.prototypeHost, project, view, title: studioTitle(meta), translation: state.translation,
    collection: view.collection,initialForm,initialBoard,deferScenarios:!!view.collection,
    onSelection:()=>{if(canvas===identity)conversation?.syncTrialReference();},
    onReference: reference => { if (canvas === identity) addReference(reference); },
    getScenarios: async () => {
      const dsl = await readCanvasDsl(identity);
      return sameStudioWorking(working, dsl?.working) ? asArray(dsl.scenarios) : [];
    },
    api: apiJson, onTrialChanged: trial => {
      if (canvas !== identity) return;
      const first=!identity.trial;
      if(!first && ['roleId','participant','personaId'].some(key=>identity.trial[key]!==trial[key]))conversation?.changeTrialUser();
      identity.trial = trial;
      if(first)restoreTrialCopy(identity);
      syncWorkspace();
      if (state.review) void syncReleaseContext(false);
      renderStatus();
      renderUnderstanding();
    }});
  if (state.comparison) mountCandidate(identity);
}

function renderNoSpace() {
  const choice=currentChoice;
  if(!state.loading&&!state.viewError&&choice?.projectId===state.projectId && choice?.questionId==='approval-equality'){
    const boundary=boundaryPreview(choice.source,state.translation);
    if(boundary){
      const selected=choice.optionId;
      const summary=({review:tr('需要审批','Requires approval'),direct:tr('免审','Skip approval'),__other__:tr('待分析','Needs analysis')})[selected];
      const item=(index,caption)=>el('div',{class:index===1?'is-unresolved':''},el('strong',{text:boundary.amounts[index]}),el('span',{text:caption}));
      const custom=selected==='__other__';
      const message=custom?tr('这条补充需要提交后再分析。','Your custom rule needs analysis after submission.'):
        summary?tr('这是当前选择的预览，提交后可以在原型里试一笔。','Preview only. Submit your answer to try it in the prototype.'):
          tr('低于和高于门槛的流程已明确，请在对话中补充等于门槛时的规则。','Choose what happens exactly at the threshold in the conversation.');
      refs.prototype.replaceChildren(el('section',{class:'studio-boundary','data-testid':'approval-gap','aria-live':'polite'},
        el('h2',{text:summary?tr('审批规则预览','Approval preview'):tr('还差一条审批规则','One routing decision remains')}),
        el('p',{text:message}),el('div',{class:'studio-boundary-grid'},item(0,boundary.lower),item(1,summary??tr('待选择','Your choice')),item(2,boundary.higher)),
        custom&&choice.custom?el('p',{class:'studio-custom-rule',text:choice.custom}):null));
      return;
    }
  }
  if(!state.loading&&!state.viewError&&choice?.projectId===state.projectId && !choice.feedback){
    refs.prototype.replaceChildren(el('div',{class:'studio-empty'},el('strong',{text:tr('等你补充需求','Waiting for your input')}),
      el('p',{text:tr('在对话中提交回答后，系统会根据你的选择继续准备原型。','Submit your answers in the conversation to continue preparing the prototype.')})));
    return;
  }
  const title = state.loading ? tr('正在加载项目…','Loading project…') : state.viewError ? tr('项目加载失败','Project could not be loaded') : tr('正在准备原型','Waiting for a working draft');
  const description = state.loading ? '' : state.viewError || tr('需求整理完成后，你可以在这里直接试用。','Your prototype will appear here after we clarify the requirements.');
  refs.prototype.replaceChildren(el('div', {class: 'studio-empty'}, el('strong', {text: title}), el('p', {text: description})));
}

function renderLegacyHost(force = false) {
  if (!canvas || !state.previewRevision) return;
  if (!force && canvas.legacy && canvas.legacyRevision === state.legacyRevision) return;
  canvas.legacy = renderLegacyPrototype();
  canvas.legacyRevision = state.legacyRevision;
  if (!canvas.working) refs.prototype.replaceChildren(canvas.legacy);
  else if (state.detail === 'legacy') refs.detailHost.replaceChildren(canvas.legacy);
}

function updateLegacyVersionControls() {
  const legacy = canvas?.legacy;
  if (!legacy) return;
  const controls = legacy.querySelector('.studio-legacy-controls');
  if (!controls) return;
  const fresh = renderLegacyPrototype().querySelector('.studio-legacy-controls');
  if (fresh) controls.replaceWith(fresh);
}

function setTab(tab) {
  workspaceLayout?.showCompact('right');
  const next = canvasTabFor(tab);
  if (refs.canvasPane.hidden) refs.toggleCanvas.click();
  if (!state.view && next === 'dsl' && !deferredProjectLoad) return;
  rememberCanvasScroll();
  state.tab = next;
  state.review = false;
  reviewReturnFocus = null;
  if(next==='build')void lifecycle?.inspectBuild?.();
  updateUrl();
  renderVisibility();
  if (next !== 'app') void hydrateDeferredProject();
  else renderApp();
}

function rememberCanvasScroll() {
  if (!canvas || !canvas.visiblePane) return;
  canvas.scroll.set(canvas.visiblePane, refs.canvasContent.scrollTop);
}

function syncNavigation() {
  const discuss = canDiscussRequirements();
  const tab = state.view || deferredProjectLoad || ['app','build','understanding'].includes(state.tab) ? canvasTabFor(state.tab) : 'prototype';
  const nav = canvasNavigation({tab,review:state.review},discuss,projectFlow?.interactionPhase);
  const active = nav.pane;
  const review = active === 'review';
  const panes = {prototype:refs.prototype,understanding:refs.understandingPane,dsl:refs.dsl,build:refs.build,app:refs.app,review:refs.releasePanel};
  for(const [name,pane] of Object.entries(panes)) pane.hidden = name !== active;
  const flow=projectFlow?.projectId===state.projectId?projectFlow.lifecycle:null;
  const deployed=flow&&currentProjectDeployment(flow,state.projectId);
  const url=deployed&&flow.permittedActions?.openSystem&&flow.deployment?.status==='running'?safeProjectSystemUrl(flow.deployment.url,locale,deployed):'';
  const canDeploy=deployed&&flow.permittedActions?.deploy;
  const recheck=flow&&state.releases?.versions?.some(v=>v.needsReview)&&!findRelease()&&
    !flow.execution?.activeRun&&!projectFlow.busy&&projectFlow.phaseReady!==false&&!canDeploy;
  const building=Boolean(projectFlow?.previewSource)||!recheck&&flow&&['development','verification'].includes(projectFlow.interactionPhase);
  const idle=!canvas?.rulePreview&&!state.comparison&&!review&&['prototype','understanding'].includes(active);
  const previous=previousApplicationUrl(flow,state.projectId);
  const installed=url||previous;
  refs.appEntry.hidden=!idle||!installed;
  if(installed)refs.appEntry.href=installed;else refs.appEntry.removeAttribute('href');
  refs.appEntry.textContent=previous&&!url?tr('打开运行版','Open installed version')+' · '+flow.deployment.previous.revision:tr('打开应用','Open app');
  refs.reviewOpen.hidden = !idle||!!url||(!discuss&&!canDeploy&&!building&&!recheck);
  refs.reviewOpen.dataset.destination=canDeploy?'app':building?'build':recheck?'recheck':'review';
  refs.reviewOpen.textContent=canDeploy?tr('部署应用','Deploy app'):building?tr('查看生成进度','View progress'):recheck?tr('重新核对','Review again'):previous?tr('生成新版','Build new version'):tr('生成应用','Generate app');
  refs.reviewOpen.disabled = !discuss&&!canDeploy&&!building&&!recheck;
  refs.reviewOpen.setAttribute('aria-expanded',String(review));
  refs.reviewClose.hidden = !review;
  document.querySelector('#studio-tab-understanding').textContent=review?tr('生成应用','Generate app'):tr('规则详情','Rule details');
  refs.reviewClose.textContent = tab==='prototype' ? tr('返回原型','Back to prototype') : tr('返回','Back');
  for(const button of refs.tabs) {
    const name = button.dataset.tab;
    button.hidden = !nav.tabs.includes(name);
    button.disabled = name==='dsl' && !state.view && !deferredProjectLoad;
    button.setAttribute('aria-selected',String(nav.selected===name));
    button.tabIndex = nav.selected===name ? 0 : -1;
    if(name==='understanding')button.setAttribute('aria-controls',review?'studio-release-panel':'studio-pane-understanding');
    const option=refs.views.querySelector(`[data-view="${name}"]`);
    if(option) {option.hidden = !nav.more.includes(name);option.disabled=button.disabled;}
  }
  refs.more.hidden = !nav.more.length;
  syncPending();
  if (state.view?.kernel) {
    refs.reviewOpen.hidden = active !== 'prototype';
    refs.reviewOpen.dataset.destination = 'review';
    refs.reviewOpen.disabled = !canExportKernel();
    refs.reviewOpen.title = state.view.kernel.preview ? tr('请先采用或放弃预览','Adopt or discard the preview first') :
      state.view.kernel.current ? tr('审阅当前版本','Review current version') : tr('请先生成工作版','Create a working version first');
    refs.iterate.hidden = true;
  } else {
    refs.reviewOpen.removeAttribute('title');
    if(review) mountRelease();
  }
  return active;
}

function renderVisibility() {
  syncWorkspace();
  const active=syncNavigation();
  const changed = canvas && canvas.visiblePane !== active;
  if (active === 'dsl') void mountDsl();
  if (active === 'understanding') renderUnderstanding();
  if (state.detail) {
    openDetailDialog();
    renderDetail();
  }
  if (changed) {
    canvas.visiblePane = active;
    refs.canvasContent.scrollTop = canvas.scroll.get(active) || 0;
  }
}

function readCanvasDsl(identity) {
  if (!identity.dslRead) {
    identity.dslRead = apiJson(spaceBase(identity.project) + '/dsl').catch(error => {
      identity.dslRead = null;
      throw error;
    });
  }
  return identity.dslRead;
}

async function mountDsl() {
  const kernel = state.view?.kernel;
  if (kernel) {
    const spec = kernel.preview ?? kernel.current;
    refs.dsl.replaceChildren(el('pre', {text:spec ? JSON.stringify(spec.contract, null, 2) : tr('等待需求确认','Waiting for requirements')}));
    return;
  }
  const identity = canvas;
  if (!identity?.working || identity.dsl) return;
  if (identity.dslLoading) return identity.dslLoading;
  identity.dslLoading = renderDsl(identity);
  return identity.dslLoading;
}

async function renderDsl(identity) {
  // Keep the current graph in place while a fresh space is being read.  A
  // working-version refresh can otherwise clear the whole canvas for a frame,
  // which looks like the DSL is shaking when a release or candidate is
  // adopted.  The loading message is only used when there is no graph yet.
  if (!identity.dsl) refs.dsl.replaceChildren(el('p', {class: 'studio-empty', text: 'Loading DSL…'}));
  const base = spaceBase(identity.project);
  try {
    const view = await readCanvasDsl(identity);
    if (canvas !== identity) return;
    if (view?.working && !sameStudioWorking(view.working, identity.working)) {
      if (identity.dslStaleReload) return;
      identity.dslStaleReload = true;
      identity.dslRead = null;
      await loadProjectData({silent: true, fresh: true});
      return;
    }
    if (!view || view.available === false) {
      refs.dsl.replaceChildren(el('p', {class: 'studio-empty', text: 'No DSL is available for the current working version.'}));
      identity.dsl = {};
      return;
    }
    const host = el('div');
    const materials = projectUsageMaterials();
    refs.dsl.replaceChildren(host);
    identity.dsl = mountDslView({root: host, view, translation: state.translation, knowledge: {
      sourceIds: [...new Set(materials.flatMap(material => asArray(material.sourceIds)))],
      names: [...new Set(materials.map(material => material.name))],
    }, getHead: () => apiJson(base + '/dsl?head=1'),
    onRefresh: () => { if (canvas === identity) void loadProjectData({silent: true, fresh: true}); }});
  } catch (error) {
    if (canvas !== identity) return;
    refs.dsl.replaceChildren(el('div', {class: 'studio-empty'}, el('p', {text: error.message}), button(tr('重新加载 DSL','Reload DSL'), () => void mountDsl())));
  } finally {
    identity.dslLoading = null;
  }
}

function canExportKernel() {
  const kernel = state.view?.kernel;
  return Boolean(kernel?.current && !kernel.preview && state.view.workingDraft && !state.loading);
}

function openReview(trigger) {
  if (state.view?.kernel) {
    if (!canExportKernel()) return;
    const {kernel, workingDraft} = state.view, project = state.projectId;
    return reviewKernelExport({ kernel, hash:workingDraft.hash, tr, trigger,
      confirm: body => apiJson(spaceBase(project)+'/kernel', {method:'POST', body}),
      active: () => project === state.projectId && kernel.session === state.view?.kernel?.session && canExportKernel() });
  }
  if (canvas?.rulePreview){setTab('prototype');return;}
  if (!canDiscussRequirements()||projectFlow?.previewSource) return;
  if (!state.review) reviewReturnFocus = trigger || document.activeElement;
  rememberCanvasScroll();
  state.review = true;
  if(releaseSession)void syncReleaseContext(false);
  updateUrl();
  renderTopbar();
  renderVisibility();
  workspaceLayout?.showCompact('right');
  refs.releaseTitle.focus({preventScroll:true});
  refs.canvasContent.scrollTop = 0;
}

function closeReview(restoreFocus = true) {
  state.review = false;
  updateUrl();
  renderTopbar();
  renderVisibility();
  if (restoreFocus) (reviewReturnFocus?.isConnected ? reviewReturnFocus : refs.reviewOpen).focus();
  reviewReturnFocus = null;
}

function canDiscussRequirements() {
  return Boolean(state.projectId && state.view?.workingDraft && !state.loading && projectFlow?.projectId === state.projectId &&
    (projectFlow.lifecycle||projectFlow.previewSource) && projectFlow.phaseReady !== false && projectFlow.interactionPhase === 'requirements' && !projectFlow.busy);
}

function revealConversation() {
  if (refs.leftPane?.hidden) refs.toggleChat?.click();
}

async function releaseApi(session, url, options) {
  if (releaseSession !== session || session.project !== state.projectId || session.context !== state.projectContext) {
    throw new Error('The project changed. Confirm again in the current conversation.');
  }
  if (options?.method && options.method !== 'GET') {
    if (!canDiscussRequirements()) throw new Error('Confirm requirements in the requirements discussion.');
    const working = state.view?.workingDraft, body = options.body;
    if (body && (body.workingRevision !== undefined && body.workingRevision !== working?.revision ||
      body.workingHash !== undefined && body.workingHash !== working?.hash)) throw new Error('The working version changed. Review it again.');
  }
  return apiJson(url, options);
}

function destroyRelease() {
  releaseSession?.instance?.destroy?.();
  releaseSession = null;
  clear(refs.releaseHost);
}

function releaseHostContext() {
  const view = state.view;
  if (!view?.workingDraft) return null;
  const trial=canvas?.project===state.projectId&&canvas.context===state.projectContext&&sameStudioWorking(canvas.trial?.working,view.workingDraft)?canvas.trial:null;
  const businessVersion=trial?.businessVersions?.at(-1)?.id;
  // Reuse the live business wording. Prototype check results do not certify the app.
  const understanding=businessVersion&&state.translation?projectUnderstanding(trial,view.workingDraft,state.translation):null;
  const visibility=understanding?.rows.filter(row=>['publication','publication.direct','publication.reviewed'].includes(row.key));
  const linkedReview=linkedReviewSummary(trial,view.workingDraft,state.translation??{locale});
  return {project: state.projectId, working: view.workingDraft,businessVersion,visibility,linkedReview,
    guide: canvas?.project===state.projectId?trialGuide(canvas.trial,view.workingDraft,locale):null,
    collection: canvas?.prototype?.hasCollection() && sameStudioWorking(canvas.working, view.workingDraft) ? view.collection : null,
    practices: canvas?.project === state.projectId && sameStudioWorking(canvas.trial?.working, view.workingDraft) ? canvas.trial?.practices : [],
    activity: canvas?.project === state.projectId && sameStudioWorking(canvas.trial?.working, view.workingDraft) ? canvas.trial?.activity : null,
    recordFlow: canvas?.project === state.projectId && sameStudioWorking(canvas.trial?.working, view.workingDraft)
      ? canvas.prototype?.recordFlow?.() : null,
    capabilityLabels: Object.fromEntries(asArray(view.capabilities).map(item => [item.id, item.name || item.title || item.id])),
    activeDecisions: asArray(view.decisions).filter(item => item.status === 'adopted' && item.current?.label),
  };
}

function syncReleaseContext(force) {
  const session = releaseSession;
  const context = releaseHostContext();
  if (!session || !context || context.project !== session.project) return;
  const key = JSON.stringify(context);
  if (!force && session.key === key) return;
  session.key = key;
  return session.instance?.refresh?.(context);
}

function mountRelease() {
  if (!canvas?.working || releaseSession) return;
  const context = releaseHostContext();
  const session = {project: canvas.project, context: state.projectContext, key: JSON.stringify(context)};
  releaseSession = session;
  const root = el('div', {class: 'studio-release', 'data-testid': 'studio-release'});
  refs.releaseHost.replaceChildren(root);
  session.instance = mountRequirementsRelease({root, project: session.project, locale, api: (url, options) => releaseApi(session, url, options), context,
    onReviewGap({text,working}){
      if(releaseSession!==session||session.context!==state.projectContext||!canDiscussRequirements()||
        !sameStudioWorking(working,state.view?.workingDraft)||!conversation.appendReviewDraft(text))return false;
      closeReview(false);setTab('prototype');revealConversation();focusChat();return true;
    },
    async onPrepareApplication({projectId, working, request}) {
      if (!canDiscussRequirements()) throw new Error('Prepare the application in the requirements discussion.');
      if (releaseSession !== session || session.context !== state.projectContext || projectId !== state.projectId ||
          !sameStudioWorking(working, state.view?.workingDraft)) throw new Error('The working requirements changed. Refresh this review.');
      const submitted = await conversation.submit(request);
      if (submitted && releaseSession === session && request.environmentContract?.fromPrototype) {
        const proposal=[...refs.turnActions.querySelectorAll('[data-local-app-proposal]')].find(item=>item.dataset.localAppProposal===request.requestId);
        if (proposal) proposal.scrollIntoView({block:'start',behavior:'instant'});
      }
      if (!submitted && releaseSession === session) throw new Error('The application proposal could not be submitted. Check the conversation record.');
      return submitted;
    },
    async onAdopted(receipt) {
      if (releaseSession !== session || session.context !== state.projectContext || receipt.projectId !== state.projectId || !sameStudioWorking(receipt.working, state.view?.workingDraft)) return;
      closeReview(false);
      setTab('development');
      await lifecycle?.handleAdopted({start: true});
    },
    onRestored() {
      // The release refresh waits for restore-work to finish.
      if (releaseSession === session) void loadProjectData({fresh: true});
    },
    onWorkingChanged(working) {
      if (releaseSession !== session || !working) return;
      if (sameStudioWorking(working, state.view?.workingDraft)) return;
      void loadProjectData({silent: true, fresh: true});
    },
    onReleaseChanged(working, release) {
      if (releaseSession !== session || !sameStudioWorking(working, state.view?.workingDraft)) return;
      // The first read can expand the card after the empty panel has been focused.
      if (state.review && document.activeElement === refs.releaseTitle) {
        refs.canvasContent.scrollTop = 0;
      }
      state.currentRelease = release;
      if (release && state.releases && !currentStudioRelease(state.view, state.releases)) {
        state.releases = {...state.releases, versions: [...asArray(state.releases.versions), release]};
      }
      renderStatus();
      renderUnderstanding();
    },
  }) || {};
}

function showCandidate(turn) {
  if (!turn || !canvas?.working) return;
  state.comparison = turn;
  setTab('prototype');
  mountCandidate(canvas);
  canvas.candidateHost.querySelector('h2')?.focus();
}

function closeCandidate() {
  state.comparison = null;
  if (canvas?.prototypeHost) canvas.prototypeHost.hidden = Boolean(canvas.rulePreview);
  if (canvas?.candidateHost) canvas.candidateHost.hidden = true;
  syncNavigation();syncProjectSummary();
}

function mountCandidate(identity) {
  const turn = state.comparison;
  if (!turn) return;
  const id = turn.result?.comparisonId || turn.requestId;
  identity.prototypeHost.hidden = true;
  identity.candidateHost.hidden = false;
  if (identity.comparisonId === id){syncProjectSummary();return;}
  identity.proposalTrial=null;
  identity.candidate?.destroy?.();
  identity.comparisonId = id;
  syncProjectSummary();
  const trial = el('div');
  const preview = turn.result?.preview;
  const generation = turn.result?.generation || preview?.generation;
  const impact = turn.result?.impact;
  const stale = impact?.working && !sameStudioWorking(impact.working, identity.working) || generation && ((generation.workingHash && generation.workingHash !== identity.working.hash)
    || (generation.workingRevision != null && generation.workingRevision !== identity.working.revision));
  const comparisonDiff = asArray(preview?.diff);
  const diffBlock = comparisonDiff.length
    ? el('div', {}, el('p', {text: tr(`这次拟修改 ${comparisonDiff.length} 项。`,`${comparisonDiff.length} proposed ${comparisonDiff.length === 1 ? 'change' : 'changes'} to the current requirements.`)}),
      el('details', {class: 'studio-candidate-diff'}, el('summary', {text: `${tr('变更明细','What will change')} · ${comparisonDiff.length}`}),
        ...comparisonDiff.map(change => el('p', {text: state.translation.narrative(change.summary || change.label || change.path) || tr('修改内容','Changed object')}))))
    : null;
  const children = [
    el('header', {class: 'studio-panel-heading'},
      el('h2', {text: tr('修改预览','Proposed changes'), tabindex: '-1'}), button(tr('返回当前原型','Back to current prototype'), () => {
        closeCandidate();
        refs.tabs[0].focus();
      })),
    el('p', {class:'studio-muted',text:tr('本次修改尚未采用。','These changes have not yet been applied.')}),
    impact?.target ? el('p', {text: `${tr('涉及','Affects')} · ${trialCaption(impact.target.label || impact.target.objectId,state.translation)}`}) : null,
    diffBlock,
    el('p', {class: 'studio-muted', text: stale ? tr('这是早期版本的修改，仅供查看。','This proposal is for an earlier version. You can still view its changes.') : tr('试用后，回到修改方案决定是否采用。','Try it, then return to the proposal to decide.')}),
    button(tr('回到修改方案','Review proposal'), () => { closeCandidate(); showPending(); }),
    trial,
  ].filter(Boolean);
  identity.candidateHost.replaceChildren(...children);
  identity.candidate = mountPrototypeTrials({root: trial, project: identity.project, comparison: id, translation:state.translation, onTrialChanged:(trial,side)=>{
    if(side==='new'&&canvas===identity&&identity.comparisonId===id){identity.proposalTrial=trial;syncProjectSummary();}
  },api: (url, options) => {
    if (canvas !== identity || identity.comparisonId !== id) return Promise.reject(new Error('The candidate trial changed.'));
    return apiJson(url, options);
  },
    onReference: () => setStatus('info', tr('请在当前原型中选择要修改的内容。','Select an element in the current prototype to request another change.'))});
}

function ruleApplied(identity,clearSubmitted) {
  return async (result,submitted)=>{
    if(canvas!==identity)return;
    if(submitted)clearSubmitted?.();
    identity.ruleRevision=result.revision;
    try {
      await refreshFromChat();
      if(state.projectId!==identity.project)return;
      if(state.view?.workingDraft?.revision!==result.revision)throw new Error(tr('已采用，请刷新查看工作版。','Applied. Refresh to see the current version.'));
      setStatus('info',tr('修改已采用。','Change applied.'));
    } catch(error) {setStatus('error',error.message);}
  };
}

function reviewApproval(identity,suggestion,clearSubmitted,context) {
  const rule=identity?.trial?.recordBoard?.approval;
  if(!rule || canvas!==identity || !canDiscussRequirements())return;
  const {revision,hash}=identity.working;
  openApprovalReview({el,button,tr,api:apiJson,url:spaceBase(identity.project)+'/approval-rule',working:{revision,hash},
    rule,suggestion,context,onApplied:ruleApplied(identity,clearSubmitted)});
}

function reviewTextRule(identity,row,suggestion,clearSubmitted) {
  if(!identity || canvas!==identity || !canDiscussRequirements()) {
    setStatus('warn',tr('请在需求讨论阶段修改规则。','Edit rules during requirements discussion.'));return;
  }
  const {revision,hash}=identity.working;
  openTextRuleReview({el,button,locale,api:apiJson,url:spaceBase(identity.project)+'/text-rule',working:{revision,hash},
    records:identity.trial?.recordBoard?.rows??identity.prototype?.collectionRows(),fields:editableTextFields(),row,suggestion,
    onApplied:ruleApplied(identity,clearSubmitted)});
}

function renderUnderstanding() {
  const view = state.view;
  if(state.tab!=='understanding' || state.review)return;
  const project = state.projects.find(item => item.id === state.projectId);
  if (view?.kernel) {
    const { preview, current, history } = view.kernel;
    refs.understanding.replaceChildren(...(current ? [understanding(preview ?? current, tr, preview ? current : history.at(-1), !!preview)] : []));
    return;
  }
  if (view?.workingDraft) void loadProjectKnowledgeUsage();
  const usage = projectKnowledgeUsage && sameStudioWorking(projectKnowledgeUsage.working, view?.workingDraft)
    ? {...projectKnowledgeUsage, materials: projectUsageMaterials()}
    : {status: view?.workingDraft ? 'loading' : 'unavailable'};
  const activity = canvas?.project===state.projectId && sameStudioWorking(canvas.trial?.working,view?.workingDraft)
    ? canvas.trial.activity : null;
  const suggested = activity ? [
    [activity.measure?.quick,'quick',tr('快捷记录量','Quick entry')],
    [activity.measure?.goal,'goal',tr('每日目标','Daily goal')],
    [activity.measure?.days,'days',tr('历史天数','History window')],
    [activity.reminder?.minutes,'minutes',tr('提醒间隔','Reminder interval')],
  ].filter(([value,key])=>value!=null && !activity.basis?.[key]).map(([, ,label])=>label) : [];
  const guide=canvas?.project===state.projectId?trialGuide(canvas.trial,view?.workingDraft,locale):null;
  const context = {suggested, guide, projectTitle: project?.title || '', pendingCandidate: Boolean(state.comparison), knowledgeUsage: usage,
    canDraftFeedback: canDiscussRequirements(),
    authoredChanges: authoredStoryChanges(state.turns)};
  const key = JSON.stringify([view?.workingDraft, view?.understanding ?? null, view?.textRangeReview, state.loading, state.viewError,
    context]);
  if (understandingView === key) return;
  understandingView = key;
  const host = refs.understanding;
  if (!host) return;
  if (understandingMount) understandingMount.update(view, context);
  else understandingMount = mountUnderstandingDocument({root: host, view, translation: state.translation,
    context, onLocate: locateUnderstanding, onPreviewRule:row=>reviewTextRule(canvas,row), onRequestReview: suggestion => {
      if (!canDiscussRequirements() || !currentReference(suggestion.reference) ||
          suggestion.reference.specificationHash !== state.view?.textRangeReview?.specificationHash) return;
      revealConversation();
      conversation.appendFeedbackDraft(suggestion);
    }});
}

let appSignature = '';

const DEPLOYMENT_STATE_LABELS = Object.freeze({
  ready: 'Ready to deploy', prepared: 'Prepared', starting: 'Starting', running: 'Running', stopped: 'Stopped',
  failed: 'Failed', stale: 'Stale', unavailable: 'Unavailable', missing: 'Not deployed',
});

// Local runtime connectivity is independent of expensive lifecycle reads. Source
// changes invalidate the link; neither view starts or certifies a deployment.
function renderApp() {
  const current = projectFlow?.projectId === state.projectId ? projectFlow.lifecycle : null;
  const deployment = currentProjectDeployment(current, state.projectId);
  const preferDeployment = deployment?.scope === 'source_generated_application' || Boolean(previousApplicationUrl(current,state.projectId));
  if (applicationView) applicationView.update({projectId: state.projectId, preferDeployment, sourceIdentity: JSON.stringify([
    state.view?.workingDraft?.hash ?? null, state.view?.space?.revision ?? null,
    current?.development?.inputHash ?? null, current?.development?.packageIdentity ?? null,
    current?.preview?.revision ?? null, current?.preview?.buildHash ?? null,
  ])});
  else renderNativeApp();
}

function inputComparisonPanel(report,zh) {
  const text = (cn,en) => zh ? cn : en;
  const layers = {prototype:text('原型','Prototype'),generated:text('生成服务','Service'),application:text('应用','App')};
  const names = zh ? {empty:'空文本',whitespace:'仅空白',min:'下限',max:'上限',over:'超出 1 个字符',
    'trimmed-max':'上限加首尾空白','astral-max':'上限含表情','combining-over':'组合字符超限'} :
    {empty:'Empty',whitespace:'Only spaces',min:'Minimum',max:'Maximum',over:'One over',
      'trimmed-max':'Padded maximum','astral-max':'Maximum with emoji','combining-over':'Combining mark over limit'};
  const outcome = status => lifecycleTerm('outcome',status,locale);
  const panel = el('section',{class:'app-comparison','data-testid':'studio-input-comparison'},
    el('h3',{text:text(`输入边界对照 · ${report.total} 组`,`Input boundaries · ${report.total} cases`)}),
    el('p',{class:'app-meta',text:`${report.actor} · ${new Date(report.recordedAt).toLocaleString(locale)}`}),
    el('p',{class:'app-meta',text:text('同一构建的历史实测。各端按自己的初始数据核对结果和状态，样本不计入用户确认。',
      'Recorded for this build. Each layer was checked against its own starting data. Samples do not count as user approval.')}),
    el('div',{class:'app-comparison-totals'},Object.entries(layers).map(([key,label])=>el('span',{},label+' ',
      el('strong',{dataset:{status:report.passed[key]===report.total?'passed':'failed'},text:`${report.passed[key]}/${report.total}`})))));
  const headings = [text('输入','Input'),text('预期','Expected'),layers.prototype,layers.generated,text('应用与数据','App and data')];
  for (const [field,rows] of Object.entries(Object.groupBy(report.rows,row=>row.field))) {
    const passed = rows.filter(row=>Object.values(row.ok).every(Boolean)).length;
    const body = el('tbody');
    for (const row of rows) {
      const cell = (layer,label) => el('td',{dataset:{status:row.ok[layer]?'passed':'failed'},
        text:row.ok[layer] ? label : `${label} · ${text('不符','Mismatch')}`});
      const change = row.stateChanged ? text('已变','Changed') : text('未变','Unchanged');
      body.append(el('tr',{},el('th',{scope:'row',text:Object.hasOwn(names,row.id)?names[row.id]:row.id}),
        el('td',{text:outcome(row.expected)+' '+row.expectedHttp}),cell('prototype',outcome(row.prototype)),
        cell('generated',outcome(row.generated)),cell('application',`${row.http} · ${change}`)));
    }
    panel.append(el('details',{open:passed!==rows.length,dataset:{inputField:field}},
      el('summary',{},`${field} · ${[...new Set(rows.map(row=>row.clause))].join(', ')} · ${passed}/${rows.length} ${text('一致','matched')}`),
      el('table',{'aria-label':field},el('thead',{},el('tr',{},headings.map(label=>el('th',{scope:'col',text:label})))),body)));
  }
  panel.append(el('details',{},el('summary',{text:text('核对实测来源','Observation source')}),
    el('p',{class:'app-meta',text:`${text('冻结用例','Frozen cases')} · ${report.caseHash}`}),
    el('p',{class:'app-meta',text:`${text('实测回执','Receipt')} · ${report.reportHash}`})));
  return panel;
}

function runningApplication({current, evidence, checks, zh}) {
  const text = (cn, en) => zh ? cn : en;
  const actions=desktopActions(current,state.projectId,locale);
  const heading=studioTitle(state.projects.find(item=>item.id===state.projectId));
  const panel = el('section', {class:'app-runtime', 'data-testid':'studio-running-app'},
    el('h2',{text:heading||text('当前运行版本','Running version')}),
    el('p',{class:'app-meta',text:text('已在本机运行','Running locally')+' · '+current.url}));
  if(actions)panel.append(desktopPanel({actions,el,zh}));
  const details = el('dl', {class:'app-runtime-details'});
  const field = (label,value) => details.append(el('dt',{text:label}),el('dd',{text:value}));
  field(text('本地地址','Local address'),current.url);
  field(text('构建摘要','Build hash'),current.buildHash);
  if (evidence) {
    field(text('构建记录','Build run'),`${evidence.runId} · ${text('尝试','Attempt')} ${evidence.attempt}`);
    if (evidence.total) field(text('发布输入','Publication inputs'),`${evidence.accepted} / ${evidence.total} ${text('已接受','accepted')}`);
    field(text('交付确认','Delivery'),evidence.confirmed ? text('已确认','Confirmed') : text('待确认','Pending confirmation'));
  }
  const technical=el('details',{class:'app-technical'},el('summary',{text:text('版本与检查记录','Build and check records')}),details);
  panel.append(technical);
  technical.append(el('div',{class:'app-runtime-actions'},el('h3',{text:text('独立应用实测','Independent app tests')}),checks));
  if (!evidence?.steps.length) technical.append(el('p',{class:'app-meta',text:text('这个构建暂无可关联的独立实测。','No independent observations are linked to this build.')}));
  for (const step of evidence?.steps ?? []) {
    const obs = step.observation;
    const note = [obs?.actorRoles?.join(', '),step.httpStatus && `HTTP ${step.httpStatus}`,
      lifecycleTerm('outcome',obs?.status,locale),obs?.beforeHash && obs.beforeHash === obs.afterHash && text('状态未变','State unchanged')].filter(Boolean);
    technical.append(el('div',{class:'app-runtime-step'},
      el('div',{},el('strong',{text:step.operation}),el('p',{text:note.join(' · ')}),
        step.recordedAt && el('time',{datetime:step.recordedAt,text:new Date(step.recordedAt).toLocaleString(locale)})),
      el('span',{dataset:{status:step.status},text:lifecycleTerm('verdict',step.status,locale)}),
      el('button',{type:'button',class:'btn small','data-testid':'studio-open-evidence',text:text('查看需求','View requirement'),
        on:{click:()=>{setTab('build');lifecycle.showEvidence(step);}}})));
  }
  if (evidence?.inputComparison) technical.append(inputComparisonPanel(evidence.inputComparison,zh));
  return panel;
}

function renderNativeApp() {
  const host = refs.app;
  if (!host) return;
  const project = state.projectId;
  const view = projectFlow?.projectId === project ? projectFlow.lifecycle : null;
  const deployment = view?.deployment ?? null;
  const status = deployment?.schema === 'aisep-project-deployment/1' ? deployment.status || 'missing' : 'missing';
  const current = view ? currentProjectDeployment(view, project) : null;
  const permitted = view?.permittedActions?.openSystem === true;
  const zh = locale === 'zh-CN';
  const busy = Boolean(projectFlow?.busy || projectFlow?.loading || projectFlow?.phaseReady === false);
  const canDeploy = current && view.permittedActions?.deploy === true;
  const preview = publishedPreview(view, project);
  const blocked = view?.development?.publication?.latest?.status === 'blocked';
  const url = permitted && current && status === 'running' ? safeProjectSystemUrl(deployment?.url, locale, current) : '';
  const evidence = url || (canDeploy && status==='stopped') ? applicationEvidence(view,project) : null;
  const signature = JSON.stringify([project, status, url, preview, blocked, evidence, current?.buildHash, Boolean(view), Boolean(canDeploy), canDeploy && busy,
    deployment?.revision ?? '', deployment?.reasons ?? [],
    current ? 'current' : 'not-current', projectFlow?.interactionPhase ?? '', state.view?.workingDraft ?? null]);
  if (signature === appSignature) return;
  appSignature = signature;
  clear(host);
  if (!project) return;
  const statusLabels = zh ? {ready:'可部署',prepared:'已准备',starting:'正在启动',running:'已运行',stopped:'已停止',
    failed:'部署失败',stale:'部署已失效',unavailable:'暂不可部署',missing:'未部署'} : DEPLOYMENT_STATE_LABELS;
  const previewOnly = preview && !url && ['missing','unavailable'].includes(status);
  const head = el('div', {class: 'app-hostbar'},
    el('strong', {text: zh ? '应用' : 'Application'}),
    el('span', {class: 'app-state', dataset: {status:previewOnly ? 'preview' : status},
      text:previewOnly ? (zh ? '预览可用，尚未部署' : 'Preview available · not deployed') : statusLabels[status] ?? status}),
    deployment?.revision ? el('span', {class: 'app-meta', text: `${zh ? '版本' : 'Revision'} ${deployment.revision}`}) : null,
    canDeploy ? el('button', {class: 'btn small primary', type: 'button', disabled: busy, 'data-testid': 'studio-deploy-app',
      text: status==='failed'?tr('重试部署','Retry deployment'):tr('部署','Deploy'), on: {click: () => lifecycle.deploy()}}) : null,
    url ? el('a', {class: 'btn small primary', href: url, target: '_blank', rel: 'noopener noreferrer', 'data-testid': 'studio-open-app', text: zh ? '打开应用' : 'Open app'}) : null,
  );
  host.append(head);
  if (!view) {
    host.append(el('div', {class: 'app-empty'},
      el('strong', {text: zh ? '尚未读取到项目的开发状态' : 'The engineering lifecycle is not available for this project yet.'}),
      el('p', {class: 'doc-muted', text: zh ? '采用需求后，在这里查看通过检查的构建或打开已部署的应用。' : 'The deployed application appears here after the adopted requirements are built, checked and deployed.'})));
    return;
  }
  const showChecks = () => { setTab('build'); lifecycle.setView('checks'); };
  const checks = el('button', {type:'button', class:'btn small', text:zh ? '查看检查' : 'View checks',
    'data-testid':'studio-view-checks', on:{click:showChecks}});
  if (blocked) host.append(el('p', {class:'app-meta', text:zh ? '最近一次发布被拦截，未创建新版本。' : 'The last attempt was blocked before publication.'}));
  if (url) {
    host.append(runningApplication({current,evidence,checks,zh}));
    return;
  }
  if (canDeploy && current.scope==='source_generated_application') {
    const old=previousApplicationUrl(view,project);
    const title=studioTitle(state.projects.find(item=>item.id===project));
    const box=el('section',{class:'app-runtime'},el('h2',{text:title}),
      el('p',{text:old&&status==='failed'?tr('仍可打开原来的应用，继续使用原账号和数据。','You can still open the installed version with your existing accounts and data.'):old?tr('新版已通过工程检查。部署时会短暂停机，备份原数据库后切换版本。','The new build passed engineering checks. Deployment briefly stops the application, backs up data and switches versions.'):
        status==='stopped'?tr('重新启动后，继续使用此前的账号和本机数据。','Restart with the existing local accounts and data.'):
        status==='failed'?tr('上次启动未完成。检查失败原因后，可在此重试部署。','Startup failed. Check the reason and retry deployment here.'):
          tr('部署后在这台电脑上运行。正式应用使用独立数据库，原型试用记录不会带入。','Deploy on this computer with an independent database. Prototype records stay separate.')}));
    if(old)box.append(el('a',{class:'btn small',href:old,target:'_blank',rel:'noopener noreferrer',text:tr('打开运行版','Open installed version')+' · '+view.deployment.previous.revision}));
    if(status==='failed')for(const item of deployment.reasons??[])box.append(el('p',{class:'app-meta',text:lifecycleError(item,locale)||item.code}));
    box.append(checks);host.append(box);return;
  }
  if (preview) {
    if (evidence?.inputComparison) host.append(inputComparisonPanel(evidence.inputComparison,zh));
    host.append(el('div', {class:'app-hostbar app-preview-bar'},
      el('strong', {text:(zh ? '交互预览' : 'Interactive preview') + ' · ' + view.preview.revision}),
      el('span',{class:'app-meta',text:zh ? '此预览只加载已发布的前端文件。' : 'This preview loads only the published front end.'}), checks));
    host.append(el('iframe', {class:'app-published-preview',sandbox:'allow-scripts',referrerpolicy:'no-referrer',
      title:zh ? '当前发布版预览' : 'Published preview', 'data-testid':'studio-published-preview',loading:'lazy',src:preview}));
    return;
  }
  if (blocked) head.append(checks);
  const reasons = asArray(deployment?.reasons).map(reason => {
    const code = typeof reason === 'string' ? reason : reason?.code;
    const translated = lifecycleTerm('reason',code,locale);
    return translated && translated !== code ? translated : reason?.message || code;
  }).filter(Boolean);
  host.append(el('div', {class: 'app-empty'},
    el('strong', {text: zh ? `应用${statusLabels[status] ?? status}` : status === 'missing' ? 'No deployed application is available.' : `The deployed application is ${(DEPLOYMENT_STATE_LABELS[status] ?? status).toLowerCase()}.`}),
    el('p', {class: 'doc-muted', text: projectFlow?.interactionPhase === 'requirements'
      ? (zh ? '先在原型中试用业务流程，再核对需求。选择「确认并生成应用」后才会开始开发。' : 'Try the prototype and review the workflow. Choose “Confirm and build app” when you’re ready to start development.')
      : (zh ? '在「工程」中查看进度、部署应用或确认交付。' : 'Open Build to see progress, deploy or confirm delivery.')}),
    reasons.length ? el('ul', {class: 'app-reasons'}, ...reasons.map(reason => el('li', {text: reason}))) : null));
}

function renderWorkspaceTasks() {
  const discuss = canDiscussRequirements();
  if (projectFlow?.interactionPhase && projectFlow.interactionPhase !== 'requirements' && state.review) {
    state.review = false;
    updateUrl();
  }
  syncNavigation();
  const tasks = projectStudioTasks(state.view, state.releases, state.turns)
    .filter(task => ['source', 'decision'].includes(task.route));
  const key = JSON.stringify([state.projectId, state.projectContext, state.view?.workingDraft, state.view?.space?.revision, discuss,
    tasks.map(({action, target, reason}) => [action, target, reason])]);
  const sources=tasks.filter(task=>task.route==='source');
  const choices=tasks.filter(task=>task.route!=='source');
  refs.requirementTasks.hidden=!discuss || !choices.length;
  refs.sourceTasks.hidden=!discuss || !sources.length;
  syncPending();
  if (key === workflowView) return;
  workflowView = key;
  const oldForm = panelTaskForm();
  const focusedField = oldForm?.contains(document.activeElement) ? document.activeElement : null;
  const wasOpen=refs.sourceTasks.querySelector('details')?.open;
  clear(refs.requirementTasks);clear(refs.sourceTasks);
  if (!discuss || !tasks.length) { selectedTask = null; return; }
  if(sources.length){
    const queue=el('details',{class:'studio-task-queue',open:wasOpen,dataset:{testid:'source-interpretations'}},
      el('summary',{text:tr(`原文与解释 · ${sources.length} 条`,`Sources and interpretations · ${sources.length}`)}));
    const list=el('ol',{class:'studio-source-rows'});
    sources.forEach((task,index)=>{
      const {source,understanding}=sourceWording(task);
      const control=taskControl(task);
      control.textContent=source || understanding || tr(`第 ${index+1} 条原文`,`Source ${index+1}`);
      control.title=control.textContent;
      list.append(el('li',{},control));
    });
    queue.append(list);refs.sourceTasks.append(queue);
  }
  // Pending candidates already have preview and adoption controls in their turn.
  if(choices.length){
    const box=el('section',{class:'studio-business-choices'},el('strong',{text:tr('需要你决定','Your decision')}));
    for(const task of choices){
      const decision=asArray(state.view.decisions).find(item=>item.id===task.target || item.holeId===task.target);
      box.append(taskControl({...task,title:decision?.title || task.title}));
    }
    refs.requirementTasks.append(box);
  }
  if (retainTaskForm(oldForm, tasks)) {
    placeTaskForm(oldForm,selectedTask);
    focusedField?.focus({preventScroll: true});
  } else selectedTask = null;
}

function placeTaskForm(pane,task){
  if(task.route==='source'){
    const target=[...refs.sourceTasks.querySelectorAll('li > button')].find(n=>n.dataset.testid===`studio-task-source-${task.target}`);
    if(target){target.after(pane);return;}
  }
  refs.requirementTasks.append(pane);
}

function retainTaskForm(pane, tasks) {
  if (!canDiscussRequirements() || !pane || pane.dataset.busy || pane.dataset.project !== state.projectId ||
    pane.dataset.context !== String(state.projectContext) || pane.dataset.working !== state.view.workingDraft.hash ||
    !selectedTask || !tasks.some(item => item.action === selectedTask.action && item.target === selectedTask.target)) return false;
  // The semantic hash covers source interpretations and policy options. Audit-only revisions can advance CAS while retaining these inputs.
  pane.dataset.spaceRevision = String(state.view.space?.revision);
  return true;
}

function caseReferenceBar() {
  const current = state.caseSelection;
  const disabled = Boolean(state.loading || state.caseWrite);
  const bar = el('div', {class: 'studio-case-reference', dataset: {testid: 'studio-case-reference'}});
  if (state.caseWrite) bar.append(el('span', {class: 'studio-muted', text: 'Saving case reference…'}));
  else if (current?.profileId) {
    bar.append(el('strong', {text: current.label || current.profileId}),
      el('span', {class: 'studio-muted', text: 'Case reference · Recorded separately from user sources'}),
      button('Clear', () => void selectCase(null), {testId: 'studio-case-clear', disabled}));
  } else {
    bar.append(button('Use the Odoo sales and inventory reference', () => void selectCase(SALES_CASE_PROFILE),
      {testId: 'studio-case-select', disabled}));
  }
  return bar;
}

async function selectCase(profileId) {
  if (!state.projectId || state.loading || state.caseWrite) return false;
  const {projectId, projectContext} = state;
  const isCurrent = () => projectId === state.projectId && projectContext === state.projectContext;
  const pending = apiJson(spaceBase(projectId) + '/case', {method: 'POST', body: {profileId}}).then(payload => {
    if (!isCurrent()) return false;
    if ((payload.case?.profileId ?? null) !== profileId) throw new Error('The case reference was not saved. Select it again.');
    state.caseSelection = payload.case ?? null;
    setStatus('info', payload.case ? `Case reference bound: ${payload.case.label || payload.case.profileId}.` : 'Case reference cleared.');
    return true;
  });
  state.caseRevision++;
  state.caseWrite = pending;
  renderUnderstanding();
  try { return await pending; }
  catch (error) {
    if (isCurrent()) setStatus('error', error.message);
    return false;
  } finally {
    if (isCurrent()) {
      state.caseWrite = null;
      state.caseRevision++;
      renderUnderstanding();
    }
  }
}

function locateUnderstanding(target, basis = null) {
  if (!target || typeof target.id !== 'string' || !['action', 'query'].includes(target.kind)) return false;
  if (basis && (basis.projectId !== state.projectId || !sameStudioWorking(basis.working, state.view?.workingDraft))) {
    setStatus('warn', 'This business step belongs to an earlier working version. Select it again in the current version.');
    return false;
  }
  if (state.comparison) closeCandidate();
  setTab('prototype');
  const identity = canvas;
  const done = focused => {
    if (canvas !== identity) return;
    setStatus(focused ? 'info' : 'warn', focused ? 'Located the referenced business operation.' : 'This operation is unavailable in the current prototype.');
  };
  const focused = identity?.prototype ? identity.prototype.focusOperation(target, done) : false;
  if (focused !== null) done(focused);
  return focused !== false;
}
function panelTaskForm() {
  return refs.requirementTasks?.querySelector('#studio-task-form') ?? refs.sourceTasks?.querySelector('#studio-task-form');
}

function taskControl(task, featured = false) {
  const control = button(task.title || 'View task details', event => openTask(task, event.currentTarget), {
    primary: featured, testId: `studio-task-${task.route}-${task.target}`,
  });
  control.title = task.reason || task.title;
  control.dataset.taskKey = JSON.stringify([task.action, task.target, featured]);
  return control;
}

function openTask(task, trigger) {
  if (!canDiscussRequirements()) return;
  if (task.route === 'release') { openReview(trigger); return; }
  if (task.route === 'candidate') { showCandidate(task.turn); return; }
  if (task.route === 'engineering') { showDetail('task', {task}); return; }
  const current = panelTaskForm();
  if (current && selectedTask?.action === task.action && selectedTask?.target === task.target) {
    current.querySelector('h3')?.focus();
    return;
  }
  current?.remove();
  selectedTask = task;
  const pane = el('section', {class: 'studio-task-form', id: 'studio-task-form', 'data-target': task.target,
    'data-working': state.view.workingDraft.hash, 'data-project': state.projectId, 'data-context': String(state.projectContext),
    'data-space-revision': String(state.view.space?.revision)});
  const heading = el('h3', {text: task.route==='source'?tr('核对原文解释','Check interpretation'):task.title, tabindex: '-1'});
  pane.append(el('div', {class: 'studio-panel-heading'}, heading, button(tr('收起','Collapse'), () => {
    selectedTask = null;
    pane.remove();
    trigger?.focus();
  })));
  if (task.route === 'source') renderSourceForm(pane, task);
  else renderPolicyForm(pane, task);
  placeTaskForm(pane,task);
  heading.focus();
}

function sourceWording(task) {
  const requirement = asArray(state.view.requirements).find(item => item.id === task.requirementId);
  const releaseSource = sameStudioWorking(state.view.workingDraft, state.releases?.working)
    ? asArray(state.releases.sourceObligations).find(item => item.id === task.target) : null;
  const source = asArray(requirement?.sourceRefs).map(item => item.text).filter(Boolean).join('\n') || releaseSource?.source;
  const understanding = requirement?.interpretation?.text || releaseSource?.text;
  return {source,understanding};
}

function renderSourceForm(pane,task) {
  const {source,understanding}=sourceWording(task);
  const note = el('textarea', {rows: '2', maxlength: '300', placeholder: tr('选填','Optional'), 'data-testid': 'studio-source-note'});
  pane.append(el('dl', {class: 'studio-readback-values'},
    el('dt', {text: tr('原文','Original source')}), el('dd', {text: source || tr('待澄清','To be clarified')}),
    el('dt', {text: tr('当前理解','Our understanding')}), el('dd', {text: understanding || tr('待澄清','To be clarified')})),
    el('p', {class: 'studio-muted', text: tr('这里仅核对原意，需求范围另行确认。','Does this capture what you meant? This confirms the wording; requirements are confirmed separately.')}),
    source ? button(tr('定位原消息','Find original message'), () => { if (!conversation.focusSource(source)) setStatus('info', tr('原文已在上方显示。','The original source is shown above.')); }) : null,
    el('label', {class: 'studio-task-field'}, tr('备注','Review note'), note),
    el('div', {class: 'studio-inline-actions'},
      button(tr('理解正确','This is correct'), () => void submitTask(pane, 'review-source', {obligationId: task.target, decision: 'confirmed', note: note.value.trim()}), {primary: true}),
      button(tr('稍后核对','Review later'), () => void submitTask(pane, 'review-source', {obligationId: task.target, decision: 'deferred', note: note.value.trim()}))));
  const edit = el('details', {class: 'studio-task-edit'}, el('summary', {text: tr('修正表述','Correct the wording')}));
  const revised = el('textarea', {rows: '3', maxlength: '300', 'data-testid': 'studio-interpretation-edit'});
  const correction = el('textarea', {rows: '2', maxlength: '300', 'data-testid': 'studio-interpretation-correction'});
  revised.value = understanding || '';
  edit.append(el('label', {class: 'studio-task-field'}, tr('修正后的英文表述','What it should say in English'), revised),
    el('label', {class: 'studio-task-field'}, tr('原文修正（选填）','Source correction (optional)'), correction),
    button(tr('保存并重新核对','Save and review again'), () => {
      const text = revised.value.trim();
      if (!text) { revised.focus(); setStatus('warn', tr('请输入修正后的英文表述。','Enter the corrected wording in English.')); return; }
      void submitTask(pane, 'update-interpretation', {obligationId: task.target, text, note: correction.value});
    }));
  pane.append(edit);
}

function renderPolicyForm(pane, task) {
  const decision = asArray(state.view.decisions).find(item => item.id === task.target || item.holeId === task.target);
  const options = asArray(decision?.options);
  if (!options.length) {
    pane.append(el('p', {text: 'There are no choices available for this version. View the details to see why.'}),
      button('View details', () => showDetail('task', {task})));
    return;
  }
  const heading=pane.querySelector('h3');
  if(decision.question)heading.textContent=decision.question;
  heading.id='studio-policy-question';
  const selection = el('fieldset', {class: 'studio-policy-options','aria-labelledby':heading.id});
  const save = el('button', {type: 'button', class: 'btn primary small', disabled: true, 'data-testid': 'studio-policy-save', text: tr('采用这一选项','Use this choice')});
  let choice;
  for (const option of options) {
    const radio = el('input', {type: 'radio', name: 'studio-policy-option'});
    radio.addEventListener('change', () => { choice = option; save.disabled = false; });
    selection.append(el('label', {}, radio, el('span', {}, el('strong', {text: option.label || JSON.stringify(option.value)}),
      option.consequence ? el('small', {text: option.consequence}) : null)));
  }
  const related = asArray(decision.relatedRequirementIds).map(id => asArray(state.view.requirements).find(item => item.id === id)?.title).filter(Boolean);
  save.addEventListener('click', () => {
    if (!choice) return;
    void submitTask(pane, 'confirm', {holeId: decision.holeId || decision.id, value: choice.value, note: 'Business policy adopted in Studio'});
  });
  pane.append(selection, el('div', {class: 'studio-inline-actions'}, save, button(tr('稍后决定','Decide later'), () => {
      selectedTask = null;
      pane.remove();
      refs.requirementTasks.querySelector('button')?.focus();
    })));
  if(related.length)pane.append(el('details',{class:'studio-task-edit'},
    el('summary',{text:tr('涉及需求','Related requirements')}),
    el('ul',{},...related.map(text=>el('li',{text})))));
}

async function submitTask(pane, action, fields) {
  const identity = canvas;
  if (!canDiscussRequirements() || !identity?.working || pane.dataset.busy ||
    pane.dataset.project !== state.projectId || pane.dataset.context !== String(state.projectContext) ||
    pane.dataset.working !== state.view.workingDraft.hash ||
    pane.dataset.spaceRevision !== undefined && pane.dataset.spaceRevision !== String(state.view.space?.revision)) return;
  pane.dataset.busy = 'true';
  const controls = [...pane.querySelectorAll('button, input, textarea')].filter(item => !item.disabled);
  for (const control of controls) control.disabled = true;
  try {
    await apiJson(spaceBase(identity.project), {method: 'POST', body: {action, ...fields, expectedRevision: state.view.space.revision}});
    if (canvas !== identity) return;
    if (selectedTask?.target === pane.dataset.target) selectedTask = null;
    pane.remove();
    await loadProjectData({silent: true, refreshReview: true, fresh: true});
    if (state.projectId === identity.project && state.projectContext === identity.context) setStatus('ok', tr('已保存。','Saved.'));
  } catch (error) {
    if (canvas !== identity) return;
    setStatus('error', error.status === 409 ? 'The working version changed. Refresh and review again.' : error.message);
  } finally {
    delete pane.dataset.busy;
    for (const control of controls) control.disabled = false;
  }
}

function openSharedKnowledge(trigger) {
  state.knowledgeInitial = 'catalog';
  state.knowledgeQuery = '';
  state.knowledgeSource = '';
  showDetail('knowledge', {returnFocus: trigger});
}

function isCurrentDetail(identity) {
  return Boolean(identity && detailSession === identity && identity.project === state.projectId && identity.context === state.projectContext);
}

function openDetailDialog() {
  if (!refs.details.open) refs.details.showModal();
}

function closeDetail({restoreFocus = true, route = true} = {}) {
  const identity = detailSession;
  const trigger = detailReturnFocus;
  detailSession = null;
  detailReturnFocus = null;
  state.detail = '';
  state.detailTask = null;
  identity?.nested?.close?.();
  identity?.detailInstance?.destroy?.();
  if (refs.detailHost) clear(refs.detailHost);
  if (refs.details?.open) refs.details.close();
  if (route) {updateUrl();syncWorkspace();}
  if (restoreFocus) {
    const fallback = refs.sidebar?.querySelector('[data-action="knowledge"]');
    (trigger?.isConnected ? trigger : fallback || refs.sidebarToggle)?.focus();
  }
}

function showDetail(detail, {task = null, force = false, returnFocus = null} = {}) {
  if (state.review) closeReview(false);
  if (detail !== 'knowledge' && (!state.projectId || !state.view && !state.previewRevision)) return;
  state.detail = detail;
  state.detailTask = task;
  if (returnFocus) detailReturnFocus = returnFocus;
  refs.detailTitle.textContent = detail === 'knowledge' ? tr('知识库','Knowledge') : tr('任务详情','Task details');
  refs.detailProject.textContent = detail === 'knowledge' ? tr('共享资料库','Shared library') : state.projects.find(project => project.id === state.projectId)?.title || state.projectId;
  openDetailDialog();
  updateUrl();
  renderDetail(force);
  refs.detailClose.focus();
}

function renderDetail(force = false) {
  if (!refs.details.open || !state.projectId && state.detail !== 'knowledge') return;
  if (!isCurrentDetail(detailSession)) detailSession = {project: state.projectId, context: state.projectContext, working: state.view?.workingDraft || null};
  const identity = detailSession;
  const detail = state.detail || 'overview';
  const key = `${detail}:${state.detailTask?.action || ''}:${state.detailTask?.target || ''}`;
  if (!force && identity.detailKey === key) return;
  identity.detailKey = key;
  identity.detailInstance?.destroy?.();
  refs.detailTitle.textContent = detail === 'knowledge' ? tr('知识库','Knowledge') : tr('任务详情','Task details');
  refs.detailProject.textContent = detail === 'knowledge' ? tr('共享资料库','Shared library') : state.projects.find(project => project.id === identity.project)?.title || identity.project;
  const root = el('div', {class: detail === 'knowledge' ? 'studio-library' : ''});
  refs.detailHost.replaceChildren(root);
  if (detail === 'requirements') root.append(renderRequirementsList());
  if (detail === 'legacy' && state.previewRevision) {
    if (!identity.legacy) identity.legacy = renderLegacyPrototype();
    if (identity.working) root.append(identity.legacy);
  }
  if (detail === 'task' && state.detailTask) renderEngineeringTask(root, state.detailTask);
  if (detail === 'deps') void loadDependencies(root, identity);
  if (detail === 'knowledge') {
    const tools = el('details', {class: 'studio-library-tools'}, el('summary', {text: tr('检索与维护','Library tools')}),
      el('div', {class: 'studio-inline-actions'}, button(tr('检索模板条款','Search clauses'), openRag), button(tr('管理模板','Manage templates'), () => maintainTemplates())));
    root.append(tools);
    const panel = el('div');
    root.append(panel);
    identity.detailInstance = mountKnowledgePanel({root: panel, locale, project: null, api: apiJson,
      initialView: state.knowledgeInitial, initialQuery: state.knowledgeQuery, initialSource: state.knowledgeSource,
      forceInitial: false, onIntroduce: identity.project ? material => { if (isCurrentDetail(identity) && panel.isConnected) introduceKnowledge(material); } : null,
      onEditTemplate: source => { if (isCurrentDetail(identity)) maintainTemplates(source.id); },
    });
  }
}

async function loadDependencies(root, identity) {
  root.append(el('p', {text: 'Loading impact index…'}));
  try {
    const result = await apiJson(spaceBase(identity.project) + '/dependencies');
    if (!isCurrentDetail(identity) || !root.isConnected) return;
    root.replaceChildren();
    if (!sameStudioWorking(identity.working, result?.working)) {
      root.append(el('p', {text: 'The working version of this impact index changed. Refresh the project.'}));
      return;
    }
    mountRequirementDependencies({root, title: 'Impact index', index: result.dependencyIndex, selection: {objectId: ''}});
  } catch (error) {
    if (isCurrentDetail(identity) && root.isConnected) root.replaceChildren(el('p', {text: error.message}));
  }
}

function renderEngineeringTask(root, task) {
  const view = state.view;
  const requirement = asArray(view.requirements).find(item => item.id === task.requirementId);
  const target = [...asArray(view.relations), ...asArray(view.observationContracts), ...asArray(view.readiness?.stages)].find(item => item.id === task.target);
  const viewName = task.action === 'open-change-preview' ? 'handoff' : 'spec';
  root.append(el('section', {class: 'studio-card', 'data-target': task.target},
    el('h3', {text: task.title || 'Task details'}),
    el('p', {text: task.reason || 'Open the classic workbench to handle this task.'}),
    el('p', {class: 'studio-muted', text: task.owner === 'system' ? 'Owner: System or engineer' : 'Owner: Project member'}),
    el('code', {text: task.target}), requirement ? el('p', {text: requirement.title}) : null,
    ...[...asArray(task.blockedBy), ...asArray(target?.diagnostics), ...asArray(target?.blockers)].map(item => el('p', {text: item.message || item.code || item})),
    el('a', {class: 'btn ghost small', href: classicUrl(viewName, task.target, task.action), target: '_blank', rel: 'noopener', text: 'Open in classic workbench'})));
}

function bindStatic() {
  const ids = {
    projectSelect: 'studio-project-select', reviewOpen: 'studio-review-open', appEntry:'studio-app-entry',
    settings:'studio-settings', more:'studio-more', views:'studio-views', shortcuts:'studio-rule-tools', pending:'studio-pending',
    buildContent:'studio-build-content', engineeringEvents:'studio-engineering-events', turnActions:'studio-turn-actions', turnNotes:'studio-turn-notes', turnTraces:'studio-turn-traces',
    refresh: 'studio-refresh', status: 'studio-status',
    layout: 'studio-layout', canvasContent: 'studio-canvas-content', landing: 'studio-landing', understanding: 'studio-understanding', chat: 'hci-conversation',
    prototype: 'studio-pane-prototype', dsl: 'studio-pane-dsl', trialStatus: 'studio-trial-status',
    understandingPane: 'studio-pane-understanding', build: 'studio-pane-build', app: 'studio-pane-app',
    canvasState: 'studio-canvas-state', chatProject: 'studio-chat-project', composerConfig: 'studio-composer-config',
    iterate: 'studio-new-iteration',
    requirementTasks: 'studio-requirement-tasks', sourceTasks:'studio-source-tasks', engineeringActions: 'studio-engineering-actions',
    sidebar: 'studio-project-sidebar', sidebarToggle: 'studio-sidebar-toggle', leftPane: 'studio-conversation-pane', canvasPane: 'studio-canvas',
    toggleChat: 'studio-toggle-chat', toggleCanvas: 'studio-toggle-canvas',
    reviewOptions:'studio-review-options', otherProposals:'studio-other-proposals', releasePanel: 'studio-release-panel', releaseTitle: 'studio-release-title', releaseHost: 'studio-release-host',
    reviewClose: 'studio-review-close', details: 'studio-knowledge-library', detailHost: 'studio-detail-host',
    detailTitle: 'studio-materials-title', detailProject: 'studio-materials-project', detailClose: 'studio-materials-close',
  };
  for (const [name, id] of Object.entries(ids)) refs[name] = document.getElementById(id);
  refs.statusBar = refs.status;
  refs.shortcut=button(tr('修改字数上限','Change text limits'),()=>reviewTextRule(canvas),{testId:'tool-limit'});
  refs.approval=button(tr('修改审批门槛','Change approval threshold'),()=>reviewApproval(canvas),{testId:'tool-approval'});
  refs.shortcuts.append(refs.shortcut,refs.approval);
  let switchingLanguage=false;
  window.addEventListener('pagehide',()=>{
    if(switchingLanguage)return;
    try {canvas?.prototype?.preserveForm({keepFilters:false});} catch { /* Storage disabled. */ }
  });
  refs.tabs = [...document.querySelectorAll('.studio-canvas-tabs [role="tab"]')];
  mountLanguage({locale,onTranslate:async()=>{
    const kernel=state.view?.kernel;
    const active=kernel ? {project:state.projectId,trial:kernel.current,working:kernel.working,rulePreview:kernel.preview} : canvas;
    const stillHere=()=>kernel ? state.view?.kernel===kernel && state.projectId===active.project : canvas===active;
    if(!active?.trial||active.rulePreview||state.comparison||state.review||conversation?.isSubmitting()||document.querySelector('.studio-bp[aria-busy=true]'))throw new Error('请在当前操作完成后翻译项目。');
    const {revision,hash}=active.working;
    setStatus('','正在检查项目用语，缺失的译文将由 AI 补充…');
    let result;
    try{result=await apiJson(spaceBase(active.project)+'/dsl-translations',{method:'POST',body:{working:{revision,hash}}});}
    catch(error){
      if(!stillHere())return;
      throw new Error(error.code==='TRANSLATION_STALE'?'项目已变化，请刷新后重试。':error.code==='TRANSLATION_BUSY'?'已有翻译正在进行，请稍后再试。':'翻译未完成，原文和输入已保留。可在语言菜单中重试。');
    }
    if(!stillHere())return;
    if(result.added){
      const updated=createTranslator(result.resource,locale);
      const project=state.projects.find(p=>p.id===active.project);
      if(project&&['prototype','provider'].includes(project.titleSource))project.titleZh=updated.narrative(project.title);
      state.translation=updated;
      if(kernel){
        const view=await apiJson(spaceBase(active.project)+'/workbench');
        if(!stillHere() || view.kernel?.session!==kernel.session)return;
        state.view=view;
        kernelHost?.refreshLabels?.(view.kernel.current.labels);
        renderProjectSelect();render();
      }else if(!active.rulePreview&&!state.comparison&&!state.review){
        active.prototype?.preserveForm?.();destroyCanvas();conversation?.refreshTranslations();render();
      }
    }
    setStatus('success',result.added?`已补译 ${result.added} 条项目用语。${kernel?'':'切换到 English 可查看原文。'}`:'当前没有缺失的项目译文，本次未调用 AI。');
  },beforeSwitch:async()=>{
    if (state.starting || conversation?.isSubmitting?.() || document.querySelector('.studio-bp[aria-busy=true]')) {
      throw new Error(tr('正在保存，请稍后再切换语言。','Please wait for the current operation to finish.'));
    }
    if(state.projectId) await conversation?.flushDraft();
    else if(startupDraft) await saveConversationDraft('__landing__',startupDraft);
    canvas?.prototype?.preserveForm?.();
    switchingLanguage=true;
  },onError:message=>{switchingLanguage=false;setStatus('error',message);}});
  for (const tab of refs.tabs.slice(1)) {
    const item=el('button',{type:'button', text:tab.textContent, dataset:{view:tab.dataset.tab}});
    item.addEventListener('click',()=>{
      refs.views.hidePopover();
      setTab(tab.dataset.tab);
      tab.focus();
    });
    refs.views.append(item);
  }
  refs.views.addEventListener('beforetoggle', event=>{
    if(event.newState!=='open')return;
    const box=refs.more.getBoundingClientRect();
    refs.views.style.top=`${box.bottom+4}px`;
    refs.views.style.left=`${Math.max(8,Math.min(box.left,innerWidth-190))}px`;
  });
  refs.settings.addEventListener('click',event=>{
    if(event.target.closest('button'))refs.settings.hidePopover();
  });
  renderComposerConfig();
  const narrow = window.matchMedia('(max-width: 960px)');
  function setSidebar(hidden) {
    refs.sidebar.hidden = hidden;
    refs.sidebarToggle.setAttribute('aria-expanded', String(!refs.sidebar.hidden));
    refs.sidebarToggle.setAttribute('aria-label', refs.sidebar.hidden ? tr('显示项目列表','Show projects') : tr('隐藏项目列表','Hide projects'));
    workspaceLayout?.refresh();
  }
  const restoreSidebar=()=>setSidebar(narrow.matches || readStored('aisep.studio.sidebar-hidden')==='true');
  restoreSidebar();
  narrow.addEventListener('change',restoreSidebar);
  refs.sidebarToggle.addEventListener('click', () => {
    setSidebar(!refs.sidebar.hidden);
    if(!narrow.matches)store('aisep.studio.sidebar-hidden',String(refs.sidebar.hidden));
  });
  document.addEventListener('pointerdown', event=>{
    if(!event.target.closest('.studio-rail'))closeCompactSidebar();
  });
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape' && !event.isComposing && !event.defaultPrevented && !document.querySelector('dialog[open],:popover-open')){
      if(narrow.matches&&!refs.sidebar.hidden)closeCompactSidebar();
    }
  });
  refs.projectSelect.addEventListener('change', () => {
    if (refs.projectSelect.value) void selectProject(refs.projectSelect.value);
    else goLanding();
  });
  refs.iterate.addEventListener('click', () => {
    if (!canIterate(projectFlow)) return;
    lifecycle?.setInteractionPhase('requirements');
    setTab('prototype');
    focusChat();
  });
  refs.reviewOpen.addEventListener('click',()=>{
    const dest=refs.reviewOpen.dataset.destination;
    if(dest==='app'||dest==='build'){setTab(dest);return;}
    if(dest==='recheck'&&!canDiscussRequirements()){
      if(!projectFlow?.lifecycle||projectFlow.busy||projectFlow.phaseReady===false||projectFlow.lifecycle.execution?.activeRun)return;
      lifecycle?.setInteractionPhase('requirements');
    }
    openReview(refs.reviewOpen);
  });
  refs.reviewClose.addEventListener('click', () => closeReview());
  refs.refresh.addEventListener('click', () => {
    if (deferredProjectLoad) void hydrateDeferredProject();
    else if (state.projectId) { void loadProjectData({refreshReview: true}); void lifecycle?.load(); }
    else focusStart();
  });
  refs.detailClose.textContent=tr('关闭','Close');
  refs.detailClose.addEventListener('click', () => closeDetail());
  refs.details.addEventListener('cancel', event => { event.preventDefault(); closeDetail(); });
  refs.details.addEventListener('close', () => { if (!refs.details.open && state.detail) closeDetail(); });
  for (const tab of refs.tabs) {
    tab.addEventListener('click', () => setTab(tab.dataset.tab));
    tab.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const visible = refs.tabs.filter(item=>!item.hidden && !item.disabled);
      const index = visible.indexOf(tab);
      const target = event.key === 'Home' ? visible[0] : event.key === 'End' ? visible.at(-1)
        : visible[(index + (event.key === 'ArrowRight' ? 1 : visible.length - 1)) % visible.length];
      if (!target.disabled) { setTab(target.dataset.tab); target.focus(); }
    });
  }
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing && state.review && refs.canvasPane.contains(document.activeElement) && !document.querySelector('dialog[open],:popover-open')) closeReview();
  });
}

function closeCompactSidebar() {
  if(window.matchMedia('(max-width: 960px)').matches && !refs.sidebar.hidden)refs.sidebarToggle.click();
}

function goLanding() {
  if (!state.projectId) { focusStart(); return; }
  ++state.projectContext;
  deferredProjectLoad = null;
  ++state.loadContext;
  closeDetail({restoreFocus: false, route: false});
  projectKnowledgeRead = null;
  projectKnowledgeUsage = null;
  destroyCanvas();
  destroyRelease();
  Object.assign(state, {projectId: '', view: null, releases: null, currentRelease: null, turns: [], review: false, tab:'prototype',
    detail: '', previewRevision: '', comparison: null, caseSelection: null, caseWrite: null, caseRevision: 0, status: {tone: '', text: ''}});
  store(PROJECT_KEY, '');
  projectFlow = null;
  void lifecycle?.setProject('');
  applicationView?.update({projectId: ''});
  conversation.resetProject({keepComposer: false});
  clear(refs.landing);
  updateUrl();
  render();
  focusStart();
}

function renderLanding() {
  const hero = el('section', {class: 'studio-hero', 'data-testid': 'studio-landing'});
  const draft = startupDraft && typeof startupDraft === 'object' ? startupDraft : {};
  let images = Array.isArray(draft.images) ? structuredClone(draft.images) : [];
  const descriptions = asObject(draft.descriptions);
  const textarea = el('textarea', {name: 'prompt', rows: '4', maxlength: '20000', 'data-testid': 'studio-start-input', placeholder: tr('简单说说想做什么，或者从下面的例子开始…','Describe your idea or start with an example below…'), 'aria-label': tr('软件需求','Requirement'), value: typeof draft.text === 'string' ? draft.text : ''});
  const quick=el('select',{class:'studio-start-mode','aria-label':tr('需求分析方式','Requirements analysis mode')},
    el('option',{value:'auto',text:tr('智能选择','Auto')}),el('option',{value:'full',text:tr('完整需求分析','Full analysis')}));
  if(draft.quick===false)quick.value='full';
  const imageList = el('div', {class: 'studio-image-drafts'});
  const upload = el('input', {type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', multiple: true, 'aria-label': tr('上传图片','Upload images')});
  const uploadLabel = el('label', {class: 'studio-upload', 'aria-label': 'Attach images', title: 'Attach images'}, upload);
  const errorLine = el('span', {role: 'status', class: 'studio-muted'});
  const save = () => {
    startupDraft = {text: textarea.value, quick:quick.value==='auto', images: structuredClone(images), descriptions: {...descriptions}};
    void saveConversationDraft('__landing__', startupDraft).catch(() => { errorLine.textContent = tr('草稿暂未保存，当前输入仍保留在页面上。','The draft could not be saved. Your current input is retained.'); });
  };
  const renderImages = () => {
    imageList.replaceChildren();
    for (const item of images) {
      const description = el('textarea', {rows: '2', maxlength: '4000', placeholder: tr('需要注意或修改图片中的哪些内容？','What should we notice or change in this image?'), 'aria-label': item.name + ' requirement description', value: descriptions[item.id] || ''});
      description.addEventListener('input', () => { descriptions[item.id] = description.value; save(); });
      imageList.append(el('div', {class: 'studio-image-draft'}, renderImagePreview(item, {onOpen: () => openImageAnnotationEditor({item,
        onSave: updated => { images = images.map(image => image.id === item.id ? updated : image); renderImages(); save(); }})}),
        button('Remove', () => { images = images.filter(image => image.id !== item.id); delete descriptions[item.id]; renderImages(); save(); }), description));
    }
  };
  upload.addEventListener('change', async () => {
    try {
      for (const file of Array.from(upload.files || [])) {
        if (images.length >= 4 || file.size > 5 * 1024 * 1024) throw new Error(tr('最多添加 4 张图片，每张不超过 5 MB。','Attach up to 4 images, each no larger than 5 MB.'));
        const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
        images.push({id: 'image.' + crypto.randomUUID(), name: file.name, type: file.type, dataUrl, annotations: [], note: ''});
      }
      renderImages(); save();
    } catch (error) { errorLine.textContent = error.message; }
    upload.value = '';
  });
  textarea.addEventListener('input', () => {
    if (!state.starting) errorLine.textContent = '';
    save();
  });
  quick.addEventListener('change',save);
  textarea.addEventListener('keydown',event=>{
    if(!event.isComposing && event.key==='Enter' && (event.ctrlKey||event.metaKey)){event.preventDefault();form.requestSubmit();}
  });
  uploadLabel.title=tr('添加图片','Attach images');uploadLabel.setAttribute('aria-label',uploadLabel.title);
  renderImages();
  const form = el('form', {class: 'studio-start-form', 'data-testid': 'studio-start-form'},
    textarea, imageList,
    el('div', {class: 'studio-start-actions'},
      uploadLabel, el('details',{class:'studio-start-options',open:quick.value==='full'},el('summary',{},tr('选项','Options')),quick), errorLine,
      el('button', {type: 'submit', class: 'btn primary', 'data-testid': 'studio-start-submit', text: tr('开始设计原型','Start prototyping')}),
    ),
  );
  form.addEventListener('submit', event => {
    event.preventDefault();
    save();
    if(!textarea.value.trim()){errorLine.textContent=tr('先写下你的需求','Enter your requirements');textarea.focus();return;}
    void createProjectWithRequirement(textarea.value, null, {quick:quick.value==='auto',images: structuredClone(images), descriptions: {...descriptions}});
  });
  const examples=[
    ['approval',tr('费用报销','Expenses'),tr('跨角色审批，核对月报','Review, pay and check totals'),
      tr('我想做一个公司的费用报销系统。员工可以提交报销申请，填写金额、用途和日期。金额达到1000元需要主管审批，低于1000元直接进入待付款。财务负责付款，驳回时必须填写原因。需要能查看每个月的报销统计。',
        'Build an expense reimbursement app. Employees submit an amount in CNY, a purpose and a date. Amounts at or above 1000 CNY require Supervisor approval, lower amounts go directly to pending payment. Finance pays. Rejection requires a reason. Show monthly totals by date.')],
    ['board',tr('选题看板','Editorial board'),tr('拖动卡片，跟进进度','Move cards between stages'),
      tr('做个选题看板，卡片记录标题、栏目（文章、播客、视频）和可选的截稿日期。支持在灵感、制作中、已发布三列之间拖动，能搜索、编辑和删除卡片。',
         'Build a kanban board for story ideas. Each card has a title, format (Article, Podcast, Video) and optional due date. Drag between Ideas, In production and Published. Support search, edit and delete.')],
    ['calc',tr('项目报价器','Quote calculator'),tr('实时试算，对比方案','Compare prices as you type'),
      tr('做个印刷报价器，输入项目名、单价（元）、份数（正整数）、装订费（元）。实时计算报价 = 单价 × 份数 + 装订费。可以保存、搜索、修改、删除报价。',
         'Build a quote calculator. Enter a project name, unit price in yuan, quantity (positive integer) and setup fee in yuan. Calculate total = unit price × quantity + setup fee. Save, search, edit and delete quotes.')],
    ['list',tr('待办清单','Task list'),'',
      tr('做一个待办清单，任务标题必填，最多 40 个字。支持添加、勾选完成、恢复、编辑和删除，可以按状态筛选和搜索。','Make a task list with required titles up to 40 characters, add, edit, complete, reopen, delete, filter and search.')],
    ['checkout',tr('设备借还','Equipment checkout'),'',tr('做一个设备借用管理系统。管理员登记设备名称、编号和可用数量，员工选择设备，填写借用人和数量后提交。管理员确认借出时才扣可用数量，库存不足不能借出。管理员确认归还后加回数量，不能重复归还。两种角色都能查借用单和设备余量。',
      'Make an equipment checkout system. Managers register equipment by name, ID and available quantity. Employees choose equipment and request a quantity with the borrower name. Managers deduct stock only at issue and deny insufficient stock. Managers restore the quantity on return, with no duplicate returns. Both roles can view every loan and equipment availability.')],
    ['repair',tr('园区报修','Repair desk'),'',tr('做个园区报修工具。住户填写房号、报修日期和问题描述提交工单。维修员接单后才能完工，完工时必须填写处理说明。住户可以确认解决，也能填写返修原因退回到已接单状态让维修员再处理。双方能看全部工单。',
      'Residents submit a repair request with room, date and problem description. Technicians must accept the request before marking it complete with mandatory work notes. Residents may confirm resolution or return a completed repair with a reason for rework. Returns go back to accepted. Both roles can see all tickets.')],
    ['receiving',tr('采购收货','Receiving'),'',tr('采购员按组织、采购单号、物料和批准数量登记已批准的采购订单行。收货员登记收货回执，按订单行收货。待检数量和已放行数量合计不得超订，待检不增加可用库存。相同组织和回执号重发同一收货，返回第一次的结果，不再增加数量。质检员对一行收货一次性填写放行数量和拒收数量，两者之和必须等于收货量。已拒收部分释放采购占用，只有放行的数量加入可用库存。重复质检不再入库。三种角色都能查订单、收货记录、采购累计和库存。',
      'Purchasers register approved order lines by organization, order number, item and approved quantity. Receivers record receipts by line. Pending plus released quantity cannot exceed the approved quantity. Pending items do not increase available inventory. Resending identical data with the same organization and receipt ID must return the initial result without changing totals. Inspectors inspect a receipt once, splitting all units into released and rejected. Rejected units free purchase capacity. Only released units increase available stock. All roles can view all orders, receipts, purchase totals and stock.')],
    ['loans',tr('借用登记','Loan log'),'',tr('做个器材借用登记簿，记录器材、借用人、借出日期和可选备注，能标记归还，筛选未归还并搜索。','Log equipment, borrower, loan date and optional notes. Mark returns, filter outstanding items and search.')],
    ['expenses',tr('支出记录','Expenses'),'',tr('做个个人支出记录工具，登记日期、用途和正数金额，按元输入，精确到分。可以修改、删除、搜索，合计当前结果。','Record expenses with date, description and positive amount to two decimal places. Allow editing, deletion, search and a filtered total.')],
  ];
  const samples=el('div',{class:'studio-samples'});
  const extra=el('details',{class:'studio-extra-examples'},el('summary',{},tr('更多示例','More examples')));
  for(const [id,name,detail,description] of examples) {
    const use=()=>{
      if(textarea.value.trim()&&textarea.value!==textarea.dataset.sample)textarea.setRangeText(description,textarea.selectionStart,textarea.selectionEnd,'end');
      else textarea.value=description;
      textarea.dataset.sample=description;save();textarea.focus();
    };
    const attrs={type:'button','data-example':id,title:description,on:{click:use}};
    if(!detail){extra.append(el('button',attrs,name));continue;}
    samples.append(el('button',attrs,name));
  }
  const keyboard=el('kbd',{class:'studio-keyboard',text:navigator.platform.includes('Mac')?'⌘ ↵':'Ctrl ↵','aria-hidden':'true'});
  form.querySelector('[type=submit]').append(keyboard);
  hero.append(el('h2',{class:'studio-brand-text studio-landing-brand',text:tr('你想做什么软件？','What would you like to build?')}),
    el('p',{class:'studio-intro',text:tr('先用原型试一遍业务流程，确认后再生成应用。','Try the workflow in a prototype first. Build the app once you’ve confirmed it.')}),form,
    el('div',{class:'studio-examples'},samples,extra));
  refs.landing.replaceChildren(hero);
}


function renderGeneratedGallery(projects) {
  const section = el('section', {class: 'studio-generated', 'data-testid': 'studio-generated'});
  section.append(el('div', {class: 'studio-generated-head'},
    el('h2', {text: 'Generated prototypes (RIL-C)'}),
    el('p', {class: 'studio-muted', text: 'Earlier RIL-C applications from November 2026, retained in the data directory.'}),
  ));
  const grid = el('div', {class: 'studio-generated-grid'});
  for (const project of projects) {
    const card = el('button', {type: 'button', class: 'studio-generated-card'},
      el('strong', {text: project.title || project.id}),
      el('span', {text: (project.updatedAt ? when(project.updatedAt) + ' · ' : '') + project.previewRevision + ' · Generated UI'}),
    );
    card.addEventListener('click', () => void selectProject(project.id, {}));
    grid.append(card);
  }
  section.append(grid);
  return section;
}

function renderDemoCard(demo) {
  const card = el('section', {class: 'studio-demo-card', 'data-testid': 'studio-demo'},
    el('h2', {text: 'Case study: ERP sales, inventory, shipping and receivables'}),
    el('p', {text: 'A requirements case with 13 conversation rounds, 10 working versions and independent verification.'}),
    el('div', {class: 'studio-demo-facts'},
      chip('Sales, warehouse and readback'),
    ),
    el('div', {class: 'studio-demo-actions'},
      el('button', {type: 'button', class: 'btn primary small', 'data-testid': 'studio-open-demo', text: 'Open case'}),
      el('button', {type: 'button', class: 'btn ghost small', 'data-testid': 'studio-open-demo-dsl', text: 'Open DSL'}),
    ),
  );
  const [open, openDsl] = card.querySelectorAll('button');
  open.addEventListener('click', () => void selectProject(demo.id));
  openDsl.addEventListener('click', () => void selectProject(demo.id, {tab: 'dsl'}));
  return card;
}

function renderLegacyPrototype() {
  const project = state.projectId;
  const preview = state.previewRevision;
  const revision = state.legacyRevision || preview;
  const src = '/p/' + encodeURIComponent(project) + '/' + encodeURIComponent(revision) + '/index.html';
  const revisions = asArray(state.legacyRevisions);
  const card = el('section', {class: 'studio-card studio-legacy', 'data-testid': 'studio-legacy-prototype'});
  const head = el('div', {class: 'studio-legacy-head'});
  head.append(el('div', {},
    el('h3', {text: 'Generated prototype'}),
    el('p', {class: 'studio-muted', text: 'An earlier RIL-C interactive application. Data is held in browser memory and resets on refresh.'}),
  ));
  const controls = el('div', {class: 'studio-legacy-controls'});
  if (revisions.length) {
    const select = el('select', {'aria-label': 'Prototype version'});
    for (const item of revisions.slice().reverse()) {
      select.append(new Option(item.revision + (item.createdAt ? ' · ' + when(item.createdAt) : ''), item.revision));
    }
    select.value = revision;
    select.addEventListener('change', () => { state.legacyRevision = select.value; renderLegacyHost(); });
    controls.append(select);
  } else {
    controls.append(chip('Version ' + revision + (state.legacyLoading ? ' · Loading' : '')));
  }
  controls.append(
    el('a', {class: 'btn ghost small', href: src, target: '_blank', rel: 'noopener', text: 'Open in new window'}),
  );
  const refresh = el('button', {type: 'button', class: 'btn ghost small', text: 'Refresh'});
  refresh.addEventListener('click', () => { renderLegacyHost(true); });
  controls.append(refresh);
  head.append(controls);
  card.append(head);
  card.append(el('iframe', {class: 'studio-legacy-frame', src, sandbox: 'allow-scripts allow-forms', title: 'Generated prototype', loading: 'lazy'}));
  card.append(el('p', {class: 'studio-legacy-note', text: state.view
    ? 'This earlier application is separate from the current requirements.'
    : 'This project has no requirements workspace. You can still use its generated application.'}));
  return card;
}

function axisLabel(map, value) {
  return map[value] || value || '';
}

function renderRequirementsList() {
  const wrap = el('div', {class: 'studio-req-list', 'data-testid': 'studio-requirements'});
  const requirements = asArray(state.view && state.view.requirements);
  const materials = projectUsageMaterials();
  const knowledgeClauseIds = new Set(materials.flatMap(material => asArray(material.clauseIds)));
  const knowledgeNames = [...new Set(materials.map(material => material.name))];
  const head = el('div', {class: 'studio-req-head'});
  head.append(el('p', {class: 'studio-muted', text: requirements.length ? requirements.length + ' requirements in the current version.' : 'No requirements yet.'}));
  const filter = el('input', {type: 'search', class: 'studio-req-filter', placeholder: 'Filter requirements', 'aria-label': 'Filter requirements'});
  head.append(filter);
  wrap.append(head);
  if (!requirements.length) {
    wrap.append(el('div', {class: 'studio-empty'}, el('strong', {text: 'No requirements yet'}), el('p', {class: 'studio-muted', text: 'Complete a requirements conversation first.'})));
    return wrap;
  }
  const list = el('div', {class: 'studio-req-items'});
  const implementation = {passed: 'Implementation passed', failed: 'Counterexample found', stale: 'Evidence stale', missing: 'Missing', pending: 'Awaiting checks'};
  const decision = {adopted: 'Adopted', undecided: 'Undecided', deferred: 'Deferred', replaced: 'Replaced'};
  const explanation = {pending: 'Awaiting review', confirmed: 'Confirmed', conflict: 'Conflict', 'needs-recheck': 'Review again'};
  for (const requirement of requirements) {
    const article = el('article', {class: 'studio-req'});
    const title = state.translation.narrative(requirement.title) || requirement.businessText || requirement.statement || requirement.id;
    article.append(el('strong', {text: title}));
    if (requirement.statement && requirement.statement !== title) {
      const detail = el('details', {class: 'studio-req-detail'}, el('summary', {text: 'Show original source'}));
      detail.append(el('p', {class: 'studio-req-statement', text: requirement.statement}));
      article.append(detail);
    }
    const chips = el('div', {class: 'studio-req-chips'});
    if (requirement.kind) chips.append(chip(requirement.kind));
    const sources = asArray(requirement.sourceRefs);
    if (sources.length) chips.append(chip('Sources ' + sources.length));
    const knowledgeBacked = sources.some(ref => knowledgeClauseIds.has(ref.clauseId));
    if (knowledgeBacked) {
      const templateBacked = knowledgeNames.some(name => String(name).startsWith('模板规范'));
      const badge = chip(templateBacked ? 'Template standard' : 'Knowledge material');
      badge.title = knowledgeNames.length ? knowledgeNames.join('、') : 'Knowledge material included';
      chips.append(badge);
    }
    const axes = asObject(requirement.axes);
    if (axes.implementation) chips.append(chip(axisLabel(implementation, axes.implementation)));
    if (axes.decision) chips.append(chip(axisLabel(decision, axes.decision)));
    if (axes.explanation) chips.append(chip(axisLabel(explanation, axes.explanation)));
    article.append(chips);
    const refs = asArray(requirement.ruleRefs);
    if (refs.length) article.append(el('p', {class: 'studio-req-refs', text: refs.slice(0, 4).map(ref => ref.label || ref.id).join(' · ')}));
    article.dataset.search = (title + ' ' + (requirement.statement || '') + ' ' + requirement.id).toLowerCase();
    list.append(article);
  }
  filter.addEventListener('input', () => {
    const term = filter.value.trim().toLowerCase();
    for (const item of list.children) item.hidden = Boolean(term) && !item.dataset.search.includes(term);
  });
  wrap.append(list);
  return wrap;
}

function attachKnowledgeMaterial(name, text, prompt, knowledgeSelection = null) {
  if (!conversation || !text) return false;
  if (!conversation.addMaterial({name, text, ...(knowledgeSelection ? {knowledgeSelection} : {})})) return false;
  closeDetail({restoreFocus: false});
  revealConversation();
  setStatus('', '');
  const context = state.projectContext;
  window.setTimeout(() => {
    if (context !== state.projectContext) return;
    const textarea = refs.chat ? refs.chat.querySelector('textarea[name="message"]') : null;
    if (textarea && !textarea.value.trim()) {
      textarea.value = prompt || 'Use this material to fill in any missing details. Keep the choices we have already agreed and show where the new details come from.';
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    }
  }, 80);
  return true;
}

function introduceKnowledge(payload) {
  if (!payload || !payload.text) return;
  if(payload.clauseId) {
    const {id,version,hash,clauseId,text}=payload;
    return attachKnowledgeMaterial(`reference-${clauseId.replace(/[^a-zA-Z0-9._-]+/g,'-').slice(0,135)}.md`,text,
      tr('请仅用所选条款补充未指定的细节，保留已有决定。','Use this clause to fill gaps only. Preserve existing decisions.'),
      {schema:'aisep-template-selection/1',sourceId:id,snapshot:{id,version,hash},excerptIds:[clauseId]});
  }
  const safeTitle = String(payload.title || 'Source').replace(/[\\/:*?"<>|]/g, '-').slice(0, 60);
  attachKnowledgeMaterial('knowledge-' + safeTitle + '.md', payload.text,
    tr('请用所选资料补充未指定的细节，保留已有决定并注明来源。','Use this material to fill in missing details. Preserve existing decisions and cite the sources.'),
    payload.provenance?.snapshot && Array.isArray(payload.provenance?.excerpts) ? {
      schema: 'aisep-knowledge-selection/1', sourceId: payload.id, snapshot: payload.provenance.snapshot,
      excerptIds: payload.provenance.excerpts.map(item => item.id),
    } : null);
}

function openRag() {
  const identity = detailSession;
  const handle = openRagSearch({api: apiJson, locale, onApply: identity?.project ? material => {
    if (isCurrentDetail(identity)) return introduceKnowledge(material);
  } : null});
  if (isCurrentDetail(identity)) identity.nested = handle;
}

function maintainTemplates(initialId = '') {
  const identity = detailSession;
  const handle = openTemplateMaintenance({
    api: apiJson,
    initialId,
    onChanged: () => { if (isCurrentDetail(identity)) void identity.detailInstance?.refresh?.(); },
  });
  if (isCurrentDetail(identity)) identity.nested = handle;
}


if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => void boot());
else void boot();
