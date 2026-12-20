import {createHandoffView} from './handoff-view.js';
import {createPulseView} from './pulse-view.js';
import {createStripView} from './strip-view.js';
import {createSharingView} from './sharing-view.js';
import {createWorkOrderView} from './work-order-view.js';
import {createScheduleView} from './schedule-view.js';
import {createRosterView} from './roster-view.js';
import {createMatrixView} from './matrix-view.js';
import {taskReviewPanel} from './task-review.js';
import {createFlowView} from './flow-view.js';
import {createTransferView} from './transfer-view.js';
import {createReviewFormView} from './review-form-view.js';
import {createMeterView} from './meter-view.js';
import {createPathView} from './path-view.js';
import {createGeometryView} from './geometry-view.js';
import {createFulfillmentView} from './fulfillment-view.js';
import {createRegisterView} from './register-view.js';
import {createOccupancyView} from './occupancy-view.js';
import {createPlacementView} from './placement-view.js';
import {createOrdersView} from './orders-view.js';
import {createCustodyView} from './custody-view.js';
import {createCycleView} from './cycle-view.js';
import {createWorksheetView} from './worksheet-view.js';
import {createNestingView} from './nesting-view.js';
import {createReviewView} from './review-view.js';
import {createStockView} from './stock-view.js';
import {createLedgerView} from './ledger-view.js';
import {createProportionView} from './proportion-view.js';
import {createSheetView} from './sheet-view.js';
import {createMediaView} from './media-view.js';
import {createAllocationView} from './allocation-view.js';
import {listVisual} from './collection-visual.js';
import {workTime} from '../shared/conversation-content.js?v=20261216work';
import {createTimerView} from './session-timer.js';
import {createAudioView} from './audio-prototype.js';
import {createLinkedView} from './linked-records.js?v=20261219surface';
import {participantName,populateParticipants,trialCaption,renderFlowCheck} from './trial-caption.js';
// Business pages are presentation projections of the current DSL trial service.
import {studioTrialExplanation, studioTrialOrigin} from './workspace-state.js?v=20261123english';
import {workingUnderstanding} from './understanding.js?v=20261125live2';
import {createTranslator} from '../shared/i18n.js?v=20261128plain2';
import {prototypeLabel, prototypeOperationLabel, prototypeApplicationTitle, prototypeListColumns, prototypeRecordGroups,
  prototypeElementReference, prototypeLocatorToken, createPrototypeSelection, createPrototypeRecordLocators, prototypeTabToken} from './prototype-presentation.js?v=20261217trial';
import {createActivityView} from './activity-prototype.js?v=20261215activity';
import {createRecordBoard} from './record-board.js?v=20261215linked';
import {createPrototypeFields} from './prototype-fields.js?v=20261215linked';
import {collectionMatches,createCollectionView} from './collection-prototype.js?v=20261219personal';
import {effectiveRoles, publicTrial, trialRoleChoices, trialRoleName, trialRoleRequest, serverSuppliedInput} from '../shared/trial-roles.js';

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function show(value) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function operationKey(operation) {
  return `${operation.kind}:${operation.id}`;
}

export function mountBusinessPrototype({root, project, view, title, api, previewKey, onLoadError, onVisualReady, onReference, onTrialChanged, getScenarios, deferScenarios=false, collection, onSelection, initialBoard, initialForm, translation = createTranslator()}) {
  const t = translation;
  const tr = (cn,en) => t.locale==='zh-CN'?cn:en;
  const unit = value => t.term('unit', value) || '';
  const fieldLabel = field => [trialCaption(prototypeLabel(field),t) || field.id, unit(field.unit)].filter(Boolean).join(' · ');
  const valueText = value => typeof value === 'boolean' ? t.term('boolean', String(value))
    : typeof value === 'string' ? show(t.term('businessValue', value)) : show(value);
  const base = '/api/projects/' + encodeURIComponent(project) + '/requirement-space/trials';
  const working = view?.workingDraft;
  const understanding = workingUnderstanding(view);
  let alive = true;
  let readSequence = 0;
  let queuedTarget = null;
  let locateSequence = 0;
  let activePost = null;
  const recordLocators = createPrototypeRecordLocators();
  const stateMatches = data => Boolean(data?.working && data.working.revision === working?.revision && data.working.hash === working?.hash);
  const state = {
    data: null,
    loading: true,
    busy: false,
    pendingIdentity: null,
    error: '',
    trialReset: null,
    selected: null, drafts: new Map(), ledgerQuery: '', lastQuery: null, selectedRow: null, scenarioId: '', showOperations: null, scenarios: [],
    activePage: 'records', search: '', statusFilter: '', detailTab: 'Overview', highlightElement: null,
    autoQueryAttempts: new Set(),
  };
  const feedbackElements = new Map();
  const feedbackNodes = new Map();
  const selection = createPrototypeSelection({root, resolve: id => feedbackElements.get(id), onSelect: reference => onReference?.(reference),
    onChange: active => {
      if(active){
        editors.get('pulse')?.stop();clearHighlight();registerVisibleControls();
      }
      for(const item of root.querySelectorAll('[data-reference-key][data-prototype-element]:not(button)')){
        if(active)item.tabIndex=0;else item.removeAttribute('tabindex');
      }
      const hint=root.querySelector('.trial-pick-hint');
      if(hint)hint.hidden=!active;
      const toggle = root.querySelector('.studio-bp-select-element');
      toggle?.setAttribute('aria-pressed', String(active));
      if (toggle) toggle.textContent = active ? tr('取消选择','Cancel selection') : tr('选择元素','Select element');
      if(!active)toggle?.focus({preventScroll:true});
    }});

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (label, cls, handler) => {
    const node = el('button', 'btn ' + (cls || 'ghost small'), label);
    node.type = 'button';
    if (handler) node.addEventListener('click', handler);
    return node;
  };
  const chip = (label, tone) => el('span', 'studio-bp-chip' + (tone ? ' is-' + tone : ''), label);
  const typedFields = data => createPrototypeFields({el, button, fieldLabel, valueText, locale:t.locale,
    booleanLabel: value => t.term('boolean', String(value)), enums: asArray(data?.enums)});
  const appearancePrefixes = {'action.appearance.record': 'proposal', 'action.review.submit': 'review', 'action.review.adjudicate': 'adjudication'};
  function inputPresentation(operation, field) {
    const prefix = appearancePrefixes[operation.id];
    // Explicit presentation binding to the authored Galaxy definition. The
    // native action guard still owns accepted values; no finding is inferred.
    if (view?.space?.id !== 'space.llm.galaxy-appearance' || !prefix ||
      !['screen', 'glass', 'housing', 'bend', 'buttonsAndLens'].some(area => field.id === `${prefix}.${area}`) ||
      (field.valueType?.kind ?? field.type) !== 'text' || asArray(field.options).length) return field;
    return {...field, options: ['no-visible-defect', 'visible-defect', 'unknown'].map(value => ({value, label: valueText(value)}))};
  }

  const formKey=`aisep.form:${project}:${working?.hash}`+(previewKey?':'+previewKey:'');
  let detailed=false,focusWindow=null;
  function openCollection() {
    if(focusWindow||!alive)return;
    const dialog=el('dialog','studio-focus');dialog.setAttribute('aria-label',collection.title);
    const bar=el('header','studio-focus-bar');
    const close=button(tr('返回工作台','Back to Studio'),'ghost small',()=>dialog.close());
    bar.append(close,el('span','',tr('试用数据保存在当前项目','Trial records stay in this project')));
    const content=el('div','studio-focus-surface');
    dialog.append(bar,content);document.body.append(dialog);
    focusWindow={dialog,content};
    dialog.addEventListener('close',()=>{
      focusWindow=null;dialog.remove();
      if(alive){render();root.querySelector('[data-testid="collection-focus"]')?.focus();}
    },{once:true});
    render();dialog.showModal();
  }
  const activityView=createActivityView({el,tr,locale:t.locale,formKey,
    submit:(actionId,input,accept)=>post({kind:'command',actionId,input},accept),
    readCurrent:async()=>{const data=await api(base);return stateMatches(data)?data.activity:null;},
    redraw:()=>{if(alive)void load();}});
  const timerView=createTimerView({el,tr,button,submit:(actionId,input,accepted)=>post({kind:'command',roleId:state.data.roleId,actionId,input},accepted)});
  const audioView=view?.interactions?.audio&&createAudioView({binding:view.interactions.audio,el,button,tr,canRun,redraw:render,
    submit:(actionId,input,accept)=>post({kind:'command',roleId:state.data.roleId,actionId,input},accept)});
  const collectionView=collection && createCollectionView({plan:collection,locale:t.locale,el,selectable,redraw:render,formKey,initial:initialForm,
    refresh:()=>post({kind:'query',queryId:'query.collection.list',input:{}}),
    submit:(op,input,accepted)=>post({kind:'command',actionId:`action.collection.${op}`,
      ...(Array.isArray(input)?{batch:input}:{input})},accepted)});
  const collectionAvailable=data=>collectionView && collectionMatches(collection,data) &&
    data.commands.every(cmd=>canRun(data,cmd)) && canRun(data,data.queries[0]) && data.mode!=='persona';
  const visual=view?.trialView && collection && listVisual({project,plan:collection,trialView:view.trialView,tr,
    readPending:basis=>api(base.replace(/trials$/,'conversation')+'?workspaceView='+encodeURIComponent(basis)),
    isCurrent:()=>alive && !state.pendingIdentity && !state.busy && stateMatches(state.data) &&
      state.data.roleId==='role.owner' && collectionAvailable(state.data)});
  const boardView=createRecordBoard({el,button,t,tr,roleName,canRun,typedFields,root,redraw:render,initial:initialBoard,
    storageKey:`aisep.record:${project}:${working?.revision}:${working?.hash}`,
    submit:(actionId,input)=>post({kind:'command',roleId:state.data.roleId,actionId,input}),
    loadExamples:()=>post({kind:'examples'}),
    switchRole:roleId=>requestIdentity({kind:'role',roleId})});
  const nativeView=(build,name)=>build({tr,el,button,clearError:()=>{state.error='';},previewKey,project,basis:working?.hash,isCurrent:data=>alive&&state.data===data&&stateMatches(data),redraw:render,actorName:(id,n)=>participantName(state.data,id,n,t),storageKey:`aisep.${name}:${project}`,
    submit:(command,accepted)=>post({kind:'command',roleId:state.data.roleId,...command},accepted)});
  // Editors are initialized on demand and are reset together with the trial.
  let reviewPanel;
  const editors=new Map();
  const nativeEditors=[
    ['pulse',createPulseView,'pulse'],
    ['flow',createFlowView,'flow'],
    ['transfer',createTransferView,'transfer'],
    ['reviewForm',createReviewFormView,'reviewForm'],
    ['meter',createMeterView,'meter'],
    ['workOrder',createWorkOrderView,'workOrder'],
    ['strip',createStripView,'strip'],
    ['sharing',createSharingView,'sharing'],
    ['schedule',createScheduleView,'schedule'],
    ['roster',createRosterView,'roster'],
    ['matrix',createMatrixView,'matrix'],
    ['path',createPathView,'path'],
    ['fulfillment',createFulfillmentView,'fulfillment'],
    ['register',createRegisterView,'register'],
    ['occupancy',createOccupancyView,'occupancy'],
    ['placement',createPlacementView,'placement'],
    ['orders',createOrdersView,'serviceOrders'],
    ['handoff',createHandoffView,'handoff'],
    ['custody',createCustodyView,'custody'],
    ['cycles',createCycleView,'claim','observations'],
    ['worksheet',createWorksheetView,'worksheet'],['nesting',createNestingView,'nest'],
    ['review',createReviewView,'editions','blindScore','stockFlow','partsLoan','pairedNotes','sequenceFlow','sharedDraft'],['stock',createStockView,'assemble','split'],
    ['ledger',createLedgerView,'elapsed','standings','sequence'],['quantity',createProportionView,'scale','apportion'],
  ];
  const sheetView=createSheetView({tr,el,button,redraw:render,storageKey:'aisep.sheets:'+project,
    submit:(batch,accepted)=>post({kind:'command',roleId:state.data.roleId,actionId:'action.interaction.line',batch},accepted)});
  const mediaView=createMediaView({tr,el,button,redraw:render,storageKey:'aisep.pictures:'+project,
    submit:(name,input,accepted)=>post({kind:'command',roleId:state.data.roleId,actionId:'action.interaction.'+name,input},accepted)});
  const allocationView=createAllocationView({tr,el,button,redraw:render,storageKey:formKey+':allocation',
    submit:(name,input,accepted)=>post({kind:'command',roleId:state.data.roleId,actionId:'action.allocation.'+name,input},accepted)});
  const custom=view?.linkedDisplay?.visualPlan;
  let drawing=null,viewPoll=null,visibleHost=null,visibleRows=null;
  const clearDrawing=()=>{drawing?.clear();drawing=null;clearTimeout(viewPoll);visibleHost=null;visibleRows=null;};
  const showVisual=custom&&((host,rows)=>{
    clearDrawing();visibleHost=host;visibleRows=rows;
    const display=view.linkedDisplay;
    const current=()=>alive&&host===visibleHost&&rows===visibleRows&&!state.pendingIdentity&&!state.busy&&stateMatches(state.data)&&state.data?.roleId===custom.roleId;
    if(display.trialView?.pending){
      const elapsed=display.trialView.elapsedMs;
      const time=Number.isFinite(elapsed)?` · ${workTime(elapsed,t.locale,true)}`:'';
      host.textContent=tr(`正在绘制自定义视图${time}，可以先试用下方的记录。`,`Designing your view${time}. Try the records below while it loads.`);
      viewPoll=setTimeout(async()=>{
        if(!current())return;
        try{
          const next=await api(base.replace(/trials$/,'conversation')+'?workspaceView='+encodeURIComponent(display.basis));
          if(current())display.trialView=next;
        }catch{if(current())display.trialView={ok:false};}
        if(current())showVisual(host,rows);
      },1600);return;
    }
    if(!rows.every(r=>custom.fields.every(f=>r[f.id]!=null))){host.textContent=tr('当前数据无法完整绘制此视图。','Some view fields are unavailable.');return;}
    drawing=listVisual({project,plan:custom,trialView:display.trialView,tr,isCurrent:current});
    const mounted=drawing;
    void mounted.show(host,rows).then(ok=>{
      if(!current()||mounted!==drawing)return;
      const elapsed=display.trialView?.elapsedMs;
      if(ok&&Number.isFinite(elapsed)&&elapsed>=1000){
        const time=workTime(elapsed,t.locale);
        host.append(el('small','lr-drawing-time',tr(`自定义视图单独生成，用时 ${time}`,`View generated separately in ${time}`)));
      }
      onVisualReady?.(ok);
    });
  });
  const linkedView=createLinkedView({el,button,t,tr,root,selectable,displayRule:view?.linkedDisplay,showVisual,redraw:render,typedFields,canRun,storageKey:formKey+':linked',
    clearError:()=>{state.error='';},readDetail:params=>api(base+'?'+new URLSearchParams(params)),
    submit:(actionId,input,accepted)=>post({kind:'command',roleId:state.data.roleId,actionId,input},accepted)});
  root.classList.add('studio-bp');
  render();

  async function loadScenarios() {
    if(!deferScenarios)return;
    deferScenarios=false;
    const scenarios=await getScenarios?.().catch(()=>[]);
    if(!alive)return;
    state.scenarios=asArray(scenarios);
    if(detailed)render();
  }

  async function load() {
    const sequence = ++readSequence;
    state.loading = true;
    state.trialReset = null;
    render();
    try {
      const [data, scenarios] = await Promise.all([api(base), deferScenarios?null:getScenarios?.().catch(() => [])]);
      if (!alive || sequence !== readSequence) return;
      if (!stateMatches(data)) throw new Error(tr('工作版本已变更，请刷新后重试。','The working version changed. Refresh before trying again.'));
      state.data = data;
      if(scenarios)state.scenarios = asArray(scenarios);
      if(!collectionAvailable(data))void loadScenarios();
      onTrialChanged?.(data);
      state.error = '';
      if (state.lastQuery && state.lastQuery.revision !== undefined && state.lastQuery.revision !== state.data.revision) state.lastQuery = null;
      if (!state.ledgerQuery) state.ledgerQuery = (asArray(state.data.queries)[0] || {}).id || '';
      if (!asArray(data.queries).some(query => !asArray(query.inputs).length)) state.activePage = 'task';
      ensureSelection(true);
    } catch (error) {
      if (!alive || sequence !== readSequence) return;
      onLoadError?.(error);
      state.error = error?.message || tr('加载原型失败。','Unable to load the prototype.');
      state.trialReset = error?.code === 'TRIAL_CONTINUATION_INCOMPATIBLE' && stateMatches(error.trialReset)
        ? error.trialReset : null;
      state.data = null;
    } finally {
      if (!alive || sequence !== readSequence) return;
      state.loading = false;
      render();
      if (queuedTarget) {
        const {target, done} = queuedTarget;
        queuedTarget = null;
        const result = target.presentation || target.elementId ? focusElement(target, done) : focusOperation(target, done);
        if (result !== null) done(result);
      }
      void autoLoadRecords();
    }
  }

  function operations(data) {
    return [
      ...asArray(data && data.commands).map(item => ({...item, kind: 'command'})),
      ...asArray(data && data.queries).map(item => ({...item, kind: 'query'})),
    ];
  }

  function ensureSelection(preferAny) {
    if (!state.data) return;
    const list = operations(state.data);
    if (state.selected && list.some(item => operationKey(item) === state.selected)) return;
    if (preferAny) {
      const first = list.find(item => item.kind === 'command') || list[0];
      state.selected = first ? operationKey(first) : null;
      return;
    }
    const acting = effectiveRoles(state.data);
    const allowed = list.find(item => item.kind === 'command'
      && (!asArray(item.allowedRoles).length || asArray(item.allowedRoles).some(role => acting.includes(role))));
    const first = allowed || list.find(item => item.kind === 'command') || list[0];
    state.selected = first ? operationKey(first) : null;
  }

  function selected(data) {
    return operations(data).find(item => operationKey(item) === state.selected) || null;
  }

  function personaName(data) {
    const persona = asObject(data && data.persona);
    return t.narrative(persona.label) || persona.personaId || 'No trial identity selected';
  }

  function roleName(data, id) {
    if(data.mode==='role')return participantName(data,id,id===data.roleId?data.participant??1:1,t);
    return trialRoleName(asArray(data?.roles).find(role => role.id === id) ?? {id}, t) || '—';
  }

  function matchingLast(data, operation) {
    const last = data.last;
    if (!last || last.operationId !== operation.id) return null;
    if (last.kind) return last.kind === operation.kind ? last : null;
    const matches = operations(data).filter(item => item.id === operation.id);
    return matches.length === 1 && matches[0].kind === operation.kind ? last : null;
  }

  function selectOperation(operation) {
    state.selected = operationKey(operation);
    state.activePage = 'task';
    if (operation.kind === 'query' && state.ledgerQuery !== operation.id) {
      state.ledgerQuery = operation.id;
      state.selectedRow = null;
    }
    state.error = '';
  }

  function referenceOperation(operation, quote) {
    if (!onReference) return;
    const specificationHash = understanding?.basis?.specificationHash;
    onReference({projectId: project, workingRevision: working.revision, workingHash: working.hash,
      ...(specificationHash ? {specificationHash} : {}), objectId: operation.id,
      objectKind: operation.kind === 'query' ? 'query' : 'action',
      [operation.kind === 'query' ? 'queryId' : 'actionId']: operation.id, quote});
  }

  function selectable(node, id, label, operation = null, kind = 'region', page = null) {
    const pageId = page || (state.activePage === 'task' ? `task.${selected(state.data)?.id || 'operations'}` : `records.${state.ledgerQuery || 'all'}`);
    node.dataset.prototypeElement = id;
    node.dataset.feedbackLabel = label;
    feedbackElements.set(id, prototypeElementReference({projectId: project, working, specificationHash: understanding?.basis?.specificationHash,
      operation, pageId, elementId: id, label, kind}));
    feedbackNodes.set(id, node);
    if (state.highlightElement === id) node.dataset.feedbackLocated = 'true';
    return node;
  }

  function clearHighlight(){
    state.highlightElement=null;
    for(const n of root.querySelectorAll('[data-feedback-located]'))delete n.dataset.feedbackLocated;
  }
  // Dedicated views keep their own controls. Bind visible controls lazily, only
  // while choosing or resolving a reference. Never read an editor's value.
  function registerVisibleControls(){
    const data=state.data;
    if(!data||detailed||noAccess(data))return;
    const operationFor=node=>{
      const name=node.closest('[data-op-id],[data-operation]');
      const action=data.commands.find(c=>c.id===(name?.dataset.opId||name?.dataset.operation));
      return action && canRun(data,action)?{...action,kind:'command'}:null;
    };
    const pageId='surface.'+prototypeLocatorToken(data.surface?.plan.kind||root.lastElementChild?.className||'view');
    const items=new Map();
    for(const node of root.querySelectorAll('button,input,select,textarea,summary,a[href],[role="button"],h2,h3,[data-record],[data-row-key],[data-reference-key]')){
      if(node.closest('.studio-bp-host,[hidden],[inert]')||node.disabled||node.type==='hidden'||node.dataset.prototypeElement)continue;
      const parent=node.closest('[data-prototype-element]');
      if(parent && !parent.dataset.prototypeElement.startsWith('surface.page.') && parent.dataset.prototypeElement!==root.querySelector('.lr-app')?.dataset.prototypeElement)continue;
      const field=node.matches('input,select,textarea');
      const caption=(node.getAttribute('aria-label')||(field?(node.labels?.[0]?.firstChild?.textContent||node.placeholder||node.name):node.textContent)||node.title||'').trim().replace(/\s+/gu,' ').slice(0,95);
      if(!caption)continue;
      const row=node.closest('[data-record],[data-row-key],[data-id]');
      const key=row?.dataset.record??row?.dataset.rowKey??row?.dataset.id;
      const op=operationFor(node);
      const id='surface.'+prototypeLocatorToken(JSON.stringify([pageId,key,op?.id,node.tagName,node.dataset.referenceKey||node.name||node.dataset.testid||node.id||caption]));
      items.set(id,items.has(id)?null:{node,caption,op,kind:field?'field':node.matches('button,summary,a')?'action':'text'});
    }
    for(const [id,item] of items)if(item){
      selectable(item.node,id,item.caption,item.op,item.kind,pageId);
      if(selection.active&&item.kind==='text'&&item.node.dataset.referenceKey)item.node.tabIndex=0;
    }
    for(const child of root.children)if(!child.matches('.studio-bp-host,[hidden],.studio-bp-application') && !child.dataset.prototypeElement){
      const label=child.getAttribute('aria-label')||child.querySelector('h1,h2,h3')?.textContent||title||tr('原型页面','Prototype page');
      selectable(child,'surface.page.'+prototypeLocatorToken(child.className),String(label).slice(0,150),null,'page',pageId);
    }
  }

  function operationLabel(operation) { return trialCaption(prototypeOperationLabel(operation),t); }

  function currentQuery(data = state.data) {
    return asArray(data?.queries).find(query => query.id === state.ledgerQuery) || asArray(data?.queries)[0] || null;
  }

  function queryRows(data, query) {
    if (!query) return null;
    const matching = matchingLast(data, {...query, kind: 'query'});
    if (matching && Array.isArray(matching.rows)) return matching.rows;
    return state.lastQuery?.queryId === query.id && state.lastQuery.revision === data.revision ? state.lastQuery.rows : null;
  }

  function canRun(data, operation) {
    const roles = asArray(operation.allowedRoles);
    const acting = effectiveRoles(data);
    return !roles.length || acting.some(role => roles.includes(role));
  }

  function roleHint(data, operation) {
    const roles = asArray(operation.allowedRoles).map(id => roleName(data, id));
    return roles.length ? roles.join(' / ') : (t.locale === 'zh-CN' ? '不限角色' : 'Any role');
  }

  function renderLoading() {
    const box = el('div', 'studio-bp-skeleton');
    box.append(el('div', 'studio-bp-skeleton-top'));
    for (const item of [1, 2, 3]) box.append(el('div', 'studio-bp-skeleton-row'));
    return box;
  }

  function renderError() {
    const box = el('div', 'studio-bp-empty');
    box.append(el('strong', '', tr('暂时无法试用原型。','The business prototype is unavailable.')));
    box.append(el('p', 'studio-muted', state.error || tr('请重试。','Please try again.')));
    const reset = state.trialReset;
    const retry = button(tr('重试','Retry'), reset ? 'ghost small' : 'primary small', () => void load());
    retry.disabled = state.busy;
    if (reset) {
      box.append(el('p', 'studio-muted', tr('新试用将使用此版本的初始数据。旧记录仍保留在原版本。','A new trial uses this version’s initial data. Earlier trial activity stays with its original version.')));
      const restart = button(tr('开始新试用','Start new trial'), 'primary small', () => void startNewTrial(reset));
      restart.disabled = state.busy;
      box.append(restart);
    }
    box.append(retry);
    return box;
  }

  async function startNewTrial(reset) {
    if (state.busy || !stateMatches(reset)) return;
    state.busy = true;
    render();
    try {
      const next = await api(base, {method: 'POST', body: {
        kind: 'reset', requestId: crypto.randomUUID(), version: reset.version,
        expectedRevision: reset.revision, expectedWorkingRevision: reset.working.revision, expectedWorkingHash: reset.working.hash,
      }});
      if (!alive) return;
      if (!stateMatches(next)) throw new Error(tr('工作版本已变更，请刷新后重试。','The working version changed. Refresh before trying again.'));
      state.drafts.clear();
      state.lastQuery = null;
      state.selected = null;
      state.selectedRow = null;
    } catch (error) {
      if (alive) state.error = error?.message || tr('无法开始新试用。','Unable to start a new trial.');
      return;
    } finally {
      state.busy = false;
      if (alive) render();
    }
    await load();
  }

  function noAccess(data){
    return data.mode==='role' && data.roles.length>0 && ![...data.commands,...data.queries].some(op=>canRun(data,op));
  }
  function render() {
    visual?.clear();clearDrawing();
    editors.get('pulse')?.dispose();
    sheetView.detach();
    activityView.stop();
    if(onSelection)queueMicrotask(()=>{if(alive)onSelection();});
    if (!alive) return;
    timerView.stop();
    root.replaceChildren();
    feedbackElements.clear();
    feedbackNodes.clear();
    root.setAttribute('aria-busy', String(state.loading || state.busy));
    if (state.loading) {
      root.append(renderLoading());
      return;
    }
    if (!state.data) {
      root.append(renderError());
      return;
    }
    const data = state.data;
    if(!previewKey||data.surface?.plan.kind==='flow'||noAccess(data)||data.linkedRecords&&(data.roles.length>1||data.participants?.length))root.append(renderTop(data));
    if(noAccess(data)){
      const panel=el('section','lr-app trial-no-access');panel.dataset.testid='trial-no-access';
      const blank=el('div','lr-empty');
      blank.append(el('strong','',tr('当前身份没有可用的业务','No operations for this user')),
        el('p','',tr('请在上方切换试用身份，查看对应的记录和操作。','Switch trial users above to view their records and actions.')));
      if(state.error)blank.append(el('p','lr-issue',state.error));
      panel.append(blank);panel.tabIndex=0;
      selectable(panel,'surface.no-access',blank.firstElementChild.textContent,null,'region','surface.no-access');
      root.append(panel);return;
    }
    if(selection.active)queueMicrotask(()=>{if(alive&&selection.active)registerVisibleControls();});
    if(!detailed&&['grid','interval','clip'].includes(data.surface?.plan.kind)){root.append(allocationView.render(data,state.busy,state.error));return;}
    if(!detailed&&['markup','compare'].includes(data.surface?.plan.kind)){root.append(mediaView.render(data,state.busy,state.error));return;}
    if(!detailed&&data.surface){
      const editor=nativeEditors.find(([, ,...kinds])=>kinds.includes(data.surface.plan.kind));
      if(editor){
        const [name,create]=editor;
        // Route and profile editors share the project's path drafts. The plain
        // path measurement module also runs outside the Studio HTTP server.
        const geometric=name==='path' && data.surface.plan.mode;
        const key=geometric?'geometry':name;
        if(!editors.has(key))editors.set(key,nativeView(geometric?createGeometryView:create,name));
        root.append(editors.get(key).render(data,state.busy,state.error));
        if(data.flowCheck?.status==='failed'||data.flowCheck?.business?.some(r=>r.status==='conflict')){
          const block=renderFlowCheck(data,{el,t,tr,open:id=>focusOperation({kind:data.commands.some(a=>a.id===id)?'action':'query',id})});
          if(block){
            root.append(block);
            if(name==='flow'&&!previewKey){reviewPanel??=taskReviewPanel({api,base,working,el,tr});reviewPanel.attach(block);}
          }
        }
        return;
      }
    }
    if(!detailed&&['reconcile','merge','cards'].includes(data.surface?.plan.kind)){root.append(sheetView.render(data,state.busy,state.error));return;}
    allocationView.stop();
    const interactions=view?.interactions;
    const audio=!detailed&&audioView?.render(data,state.busy,state.error);
    if(interactions&&!detailed){
      const missing=[...interactions.gaps,...interactions.bound.filter(e=>e.kind==='play.audio'?!audio:!collectionAvailable(data))];
      if(missing.length){
        const quotes=missing.map(x=>`「${x.quote}」`).join(' · ');
        const note=el('p','studio-bp-hint',tr(`当前原型还不能试 ${quotes}，需求已保留。`,`Not available for this trial yet · ${quotes}. The request is retained.`));
        note.setAttribute('role','status');note.dataset.testid='interaction-gap';root.append(note);
      }
    }
    const check=data.flowCheck;
    if(check && (check.status==='failed' || check.business?.some(r=>r.status==='conflict') || detailed)){
      const block=renderFlowCheck(data,{el,t,tr,open:id=>focusOperation({kind:data.commands.some(a=>a.id===id)?'action':'query',id})});
      if(block)root.append(block);
    }
    if(audio){root.append(audio);return;}
    if(data.timer&&!detailed){root.append(timerView.render(data.timer,state.busy,state.error));return;}
    if(!detailed && data.linkedRecords){
      root.append(linkedView.render(data,state.busy,state.error));
      return;
    }
    if(!detailed && data.activity){
      root.append(activityView.render({activity:data.activity,busy:state.busy,error:state.error}));
      return;
    }
    if(!detailed && data.recordBoard) {
      root.append(boardView.render({data,busy:state.busy,pending:state.pendingIdentity,error:state.error}));
      boardView.revealSelection();
      return;
    }
    if(!detailed && collectionAvailable(data)) {
      const surface=collectionView.render({data,visual,rows:queryRows(data,data.queries[0]),busy:state.busy,error:state.error});
      if(focusWindow)focusWindow.content.replaceChildren(surface);
      else root.append(surface);
      return;
    }
    const app = selectable(el('div', 'studio-bp-application'), 'application.shell', 'Application layout', null, 'page', 'application');
    app.append(renderNavigation(data));
    const main = el('main', 'studio-bp-main');
    main.setAttribute('aria-label', 'Business application');
    if (state.pendingIdentity) {
      main.append(el('p', 'studio-bp-hint', 'Switching user…'));
    } else if (state.activePage === 'task') {
      const back = button('← Back to records', 'ghost small', () => { state.activePage = 'records'; render(); });
      main.append(back);
      const context = renderRecordContext(data);
      if (context) main.append(context);
      main.append(renderOperation(data));
    } else if (state.activePage === 'activity') {
      main.append(el('h2', 'studio-bp-page-title', tr('操作历史','Activity')), renderAside(data));
    } else {
      const query = currentQuery(data);
      const record = queryRows(data, query)?.[state.selectedRow];
      main.append(record ? renderRecordDetail(data, query, record) : renderLedger(data));
    }
    app.append(main);
    root.append(app);
    if (state.busy) root.append(el('div', 'studio-bp-busy', state.pendingIdentity ? 'Switching user…' : 'Running…'));
  }

  let downloading = false;
  async function downloadCollection(event,includeRecords=false) {
    if (downloading || state.busy) return;
    downloading = true;
    const trigger = event.currentTarget;
    trigger.disabled = true;
    trigger.closest('[popover]')?.hidePopover();
    try {
      const result = await api(base.replace(/trials$/u, 'collection-export'), {method:'POST',
        body:{working:{revision:working.revision,hash:working.hash},locale:t.locale,
          ...(includeRecords?{includeRecords:true,worldHash:state.data.worldHash}:{})}});
      if (!alive || !stateMatches(result)) return;
      const link = document.createElement('a');
      const file = collection.title.replace(/[\\/:*?"<>|\u0000-\u001f]/gu,'-').slice(0,80);
      link.download = `${file || 'AISEP'}-r${working.revision}${includeRecords?'-'+tr('含记录','with-records'):''}.html`;
      link.href = URL.createObjectURL(new Blob([result.html], {type:'text/html;charset=utf-8'}));
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch (error) {
      if (alive) {state.error = error.code==='COLLECTION_RECORDS_STALE'
        ?tr('记录已更新，请先刷新记录再下载。','Records changed. Refresh the list before downloading.')
        :error.message || tr('下载失败，请重试。','Download failed. Please retry.');render();}
    } finally {
      downloading = false;
      if (alive) {
        for(const current of root.querySelectorAll('[data-download]'))current.disabled=state.busy;
      }
    }
  }

  function exportOptions(data) {
    const count=queryRows(data,data.queries[0])?.length??0;
    const label=tr('下载离线原型','Download prototype');
    function action(text,includeRecords) {
      const item=button(text,'ghost small',event=>downloadCollection(event,includeRecords));
      item.dataset.testid=includeRecords?'collection-with-records':'collection-download';
      item.dataset.download='';item.disabled=downloading||state.busy;
      return item;
    }
    const blank=action(count?tr('下载空白原型','Download empty prototype'):label,false);
    blank.title=tr('单文件 HTML，不含试用记录。','A single HTML file without trial records.');
    if(!count)return blank;
    const group=el('div','studio-download');
    const trigger=button(label,'ghost small studio-download-menu');
    trigger.dataset.testid='collection-export-menu';
    trigger.disabled=downloading||state.busy;trigger.dataset.download='';
    const menu=el('div','studio-download-options');menu.popover='auto';
    const copy=action(tr(`带全部 ${count} 条记录下载`,`Include all ${count} ${count===1?'record':'records'}`),true);
    menu.append(blank,el('small','',tr('不含试用记录。','Share the prototype without trial records.')),copy,
      el('small','',tr('含筛选外的记录。收到文件的人能看到这些数据。','Includes filtered-out records. Anyone with the file can read them.')));
    trigger.popoverTargetElement=menu;
    menu.addEventListener('beforetoggle',event=>{
      if(event.newState!=='open')return;
      const box=trigger.getBoundingClientRect();
      menu.style.right=Math.max(10,innerWidth-box.right)+'px';
      menu.style.top=Math.min(box.bottom+6,Math.max(8,innerHeight-214))+'px';
    });
    group.append(trigger,menu);return group;
  }

  function renderTop(data) {
    const top = el('section', 'studio-bp-host');
    top.setAttribute('aria-label', tr('原型工具','Prototype tools'));
    const heading = el('div', 'studio-bp-heading');
    const brand = el('div', 'studio-bp-brand');
    const copy = el('div', 'studio-bp-brandcopy');
    const compact=!detailed;
    copy.append(el('span','studio-bp-host-label',compact
      ? data.surface?.plan.kind==='pulse'&&!data.surface.plan.save?tr('本页试用，不保存组合','Local playback · No saved patterns'):tr('试用数据仅保存在此项目','Trial data stays in this project')
      : `${tr('试用','Prototype · Working')} r${working.revision}`));
    brand.append(copy);
    heading.append(brand);
    const actions = el('div', 'studio-bp-top-actions');
    const roleLabel = el('label', 'studio-bp-role');
    if (data.mode === 'persona') {
      roleLabel.append(el('span', '', tr('预览身份','Preview user')));
      const select = el('select');
      select.setAttribute('aria-label', tr('预览身份','Preview user'));
      const personaId = state.pendingIdentity?.personaId ?? data.personaId;
      for (const persona of asArray(data.personas)) {
        select.append(new Option(t.narrative(persona.label) || persona.personaId, persona.personaId, false, persona.personaId === personaId));
      }
      select.value = personaId ?? '';
      select.addEventListener('change', () => {
        requestIdentity({kind: 'persona', personaId: select.value});
      });
      roleLabel.append(select);
    } else {
      const label = data.participants ? tr('试用身份','Trial user') : tr('试用角色','Trial role');
      roleLabel.append(el('span', '', label));
      const select = el('select');
      select.setAttribute('aria-label', label);
      if(data.participants){
        populateParticipants(select,data,state.pendingIdentity,t,requestIdentity);
      }else{
        for (const role of trialRoleChoices(data, state.pendingIdentity)) {
          const text=participantName(data,role.id,1,t);
          select.append(new Option(text, role.id ?? '', false, role.selected));
        }
        select.addEventListener('change', () => requestIdentity(trialRoleRequest(select.value)));
      }
      roleLabel.append(select);
    }
    if(previewKey){
      top.classList.add('is-compact','rb-toolbar','tf-trial-switch');actions.append(roleLabel);top.append(actions);return top;
    }
    const collectionReady=collectionAvailable(data);
    const tools=el('div','studio-menu studio-prototype-tools');
    top.classList.add('is-compact','rb-toolbar');
    const select=roleLabel.querySelector('select');
    if(data.mode==='persona'||data.roles.length||data.participants?.length){
      if(select.options.length===1){
        const fixed=el('strong','trial-fixed-role',select.options[0].text);fixed.tabIndex=-1;
        roleLabel.classList.add('trial-single-role');roleLabel.append(fixed);select.hidden=true;
      }
      actions.append(roleLabel);
    }
    const choose=button(selection.active?tr('取消选择','Cancel selection'):tr('选择元素','Select element'),'ghost small studio-bp-select-element',()=>selection.setActive(!selection.active));
    choose.setAttribute('aria-pressed',String(selection.active));choose.disabled=!onReference||state.busy;
    actions.append(choose);
    if(detailed)actions.append(button(tr('返回原型','Back to prototype'),'ghost small',()=>{detailed=false;clearHighlight();render();}));
    if(!noAccess(data)){
      if(collectionReady) actions.append(exportOptions(data));
      const trigger=button(tr('试用选项','Trial options'),'ghost small studio-trial-options');
      trigger.dataset.testid='trial-options';
      tools.popover='auto'; trigger.popoverTargetElement=tools;
      tools.addEventListener('beforetoggle',event=>{
        if(event.newState!=='open')return;
        const box=trigger.getBoundingClientRect();
        tools.style.right=Math.max(10,innerWidth-box.right)+'px';
        tools.style.top=Math.max(8,Math.min(box.bottom+5,innerHeight-260))+'px';
      });
      tools.addEventListener('click',event=>{if(event.target.closest('button') && tools.matches(':popover-open'))tools.hidePopover();});
      actions.append(trigger,tools);
    }
    if(collectionReady && compact){
      const focus=button(tr('全屏试用','Focus mode'),'ghost small',openCollection);
      focus.dataset.testid='collection-focus';tools.append(focus);
    }
    if(!noAccess(data) && data.mode==='role' && data.roles.length && !publicTrial(data) && (data.linkedRecords||data.recordBoard)){
      const test=button(tr('检查未分配身份','Check unassigned access'),'ghost small',()=>requestIdentity({kind:'role',roleId:null,...(data.participants?{participant:1}:{})}));
      test.dataset.testid='inspect-unassigned';test.disabled=state.busy;tools.append(test);
    }
    if(!detailed && !noAccess(data) && (data.surface || collectionReady || data.recordBoard || data.activity)){
      const inspect=button(tr('查看全部操作','Inspect actions'),'ghost small studio-inspect',()=>{
        if(selection.active)selection.setActive(false);
        detailed=true;state.activePage='records';state.selectedRow=null;render();void autoLoadRecords();
        void loadScenarios();
      });
      inspect.dataset.testid='record-inspect';inspect.disabled=state.busy;tools.append(inspect);
    }
    if(!noAccess(data))tools.append(button(tr('重置试用数据','Reset trial data'), 'ghost small', () => {
      if(state.busy)return;
      // A handoff scopes history to the active role, but reset affects every role.
      const prompt=data.recordBoard || data.participants || data.linkedRecords || data.roles?.length>1 ? tr('恢复初始数据并清空本版所有角色的试用记录？','Restore initial data and clear trial records for all roles in this version?')
        : data.history?.some(item=>item.kind==='command' && item.status==='allowed')
          ? tr('清空这个版本的试用记录？','Clear the trial records for this version?') : null;
      if(!prompt || window.confirm(prompt))void post({kind:'reset'});
    }));
    const hint=el('span','trial-pick-hint',tr('点选要讨论的内容，按 Esc 退出','Pick an item to discuss · Esc to exit'));
    hint.hidden=!selection.active;hint.setAttribute('role','status');
    top.append(heading, actions,hint);
    return top;
  }

  function renderNavigation(data) {
    const nav = el('nav', 'studio-bp-business-nav');
    nav.setAttribute('aria-label', tr('业务导航','Business navigation'));
    const brand = selectable(el('div', 'studio-bp-business-brand'), 'application.brand', tr('应用名称','Application name'), null, 'text', 'application');
    const appTitle = prototypeApplicationTitle(title, data);
    brand.append(el('span', 'studio-bp-business-mark', appTitle.charAt(0)), el('strong', '', appTitle));
    nav.append(brand);
    if (appTitle === 'Galaxy') nav.append(el('p', 'studio-bp-business-subtitle', 'Phone Inspection'));
    const queries = asArray(data.queries);
    const records = el('div', 'studio-bp-business-navgroup');
    for (const query of queries) {
      const item = button(operationLabel(query), 'ghost studio-bp-business-navitem' + (state.activePage === 'records' && state.ledgerQuery === query.id ? ' is-active' : ''), () => {
        state.ledgerQuery = query.id; state.activePage = 'records'; state.selectedRow = null; state.search = ''; state.statusFilter = ''; render();
        state.autoQueryAttempts.clear();
        void autoLoadRecords();
      });
      item.setAttribute('aria-current', state.activePage === 'records' && state.ledgerQuery === query.id ? 'page' : 'false');
      records.append(selectable(item, `nav.query.${query.id}`, operationLabel(query), {...query, kind: 'query'}, 'navigation', `records.${query.id}`));
    }
    nav.append(records);
    const commands = asArray(data.commands);
    if (commands.length) {
      nav.append(el('span', 'studio-bp-business-navlabel', tr('任务','Tasks')));
      const tasks = el('div', 'studio-bp-business-navgroup');
      for (const command of commands) {
        const operation = {...command, kind: 'command'};
        const active = state.activePage === 'task' && state.selected === operationKey(operation);
        const item = button(operationLabel(command), 'ghost studio-bp-business-navitem' + (active ? ' is-active' : ''), () => {
          selectOperation(operation); seedRecordInputs(operation); render();
        });
        item.dataset.opId = command.id;
        item.dataset.opKind = 'command';
        tasks.append(selectable(item, `nav.action.${command.id}`, operationLabel(command), operation, 'navigation', `task.${command.id}`));
      }
      nav.append(tasks);
    }
    const foot = el('div', 'studio-bp-business-navfoot');
    foot.append(button(tr('操作历史','Activity'), 'ghost studio-bp-business-navitem' + (state.activePage === 'activity' ? ' is-active' : ''), () => { state.activePage = 'activity'; render(); }));
    foot.append(el('strong', '', data.mode === 'persona' ? personaName(data) : roleName(data, data.roleId)));
    nav.append(foot);
    return nav;
  }

  function seedRecordInputs(operation) {
    const query = currentQuery();
    const record = queryRows(state.data, query)?.[state.selectedRow];
    if (!record || query?.id !== 'query.device.board') return;
    const key = JSON.stringify([state.data.personaId ?? state.data.roleId ?? null, state.data.participant, operationKey(operation)]);
    const draft = state.drafts.get(key) || {};
    for (const field of asArray(operation.inputs)) {
      // Explicit Galaxy presentation binding; no guessing from arbitrary field labels.
      if (['review.device', 'review2.device', 'decide.device', 'evidence.device', 'deliver.device'].includes(field.id)) draft[field.id] = record.deviceId;
    }
    state.drafts.set(key, draft);
  }

  function renderRecordContext(data) {
    const query = currentQuery(data);
    const record = queryRows(data, query)?.[state.selectedRow];
    if (!record) return null;
    const box = el('div', 'studio-bp-record-context');
    const id = record.deviceId ?? Object.values(record)[0];
    box.append(el('strong', '', valueText(id)));
    if (record.batchId) box.append(el('span', '', `Batch ${record.batchId}`));
    if (record.stage) box.append(chip(valueText(record.stage), 'info'));
    return box;
  }

  function recordActions(data, target, page = null) {
    const row = el('div', 'studio-bp-record-actions');
    for (const command of asArray(data.commands).filter(command => canRun(data, command))) {
      const operation = {...command, kind: 'command'};
      row.append(button(operationLabel(command), 'ghost small', () => { selectOperation(operation); seedRecordInputs(operation); render(); }));
    }
    return selectable(row, `${target}.actions`, 'Available actions', null, 'region', page);
  }

  function renderRecordDetail(data, query, record) {
    const fields = typedFields(data);
    const groups = prototypeRecordGroups(query);
    const names = ['Overview', ...groups.filter(group => group.label !== 'Device').map(group => group.label)];
    if (!names.includes(state.detailTab)) state.detailTab = 'Overview';
    const page = recordLocators.page(query, record, state.detailTab);
    const section = selectable(el('section', 'studio-bp-device-detail studio-bp-row-detail'), `${page}.page`, `${operationLabel(query)} record details`, {...query, kind: 'query'}, 'page', page);
    section.tabIndex = -1;
    section.append(button(`← ${operationLabel(query)}`, 'ghost small', () => { state.selectedRow = null; state.detailTab = 'Overview'; render(); }));
    const heading = el('div', 'studio-bp-page-head');
    const copy = el('div');
    copy.append(el('p', 'studio-bp-breadcrumb', tr('记录详情','Record details')), el('h2', 'studio-bp-page-title', valueText(record.deviceId ?? Object.values(record)[0])));
    if (record.batchId) copy.append(el('p', 'studio-bp-page-subtitle', `Batch ${record.batchId}`));
    heading.append(copy);
    if (record.stage) heading.append(chip(valueText(record.stage), 'info'));
    section.append(heading, recordActions(data, page, page));
    const tabs = el('div', 'studio-bp-detail-tabs');
    tabs.setAttribute('role', 'tablist');
    for (const name of names) {
      const tab = button(name, 'ghost small' + (name === state.detailTab ? ' is-active' : ''), () => { state.detailTab = name; render(); });
      tab.setAttribute('role', 'tab'); tab.setAttribute('aria-selected', String(name === state.detailTab));
      tabs.append(selectable(tab, `${page}.tab.${prototypeTabToken(name)}`, name, {...query, kind: 'query'}, 'navigation', page));
    }
    section.append(tabs);
    const body = el('div', 'studio-bp-detail-sections');
    const visible = state.detailTab === 'Overview' ? groups : groups.filter(group => group.label === state.detailTab);
    for (const group of visible) {
      const block = selectable(el('section', 'studio-bp-detail-group'), `${page}.group.${prototypeTabToken(group.label)}`, group.label, {...query, kind: 'query'}, 'region', page);
      block.append(el('h3', '', group.label));
      const values = el('dl', 'studio-bp-detail-values');
      for (const column of group.columns) {
        const value = el('dd'); value.append(fields.readValue(column, record[column.id]));
        if (['record', 'list'].includes(column.valueType?.kind ?? column.type)) {
          const name = el('dt', 'studio-bp-structured-value-label', fieldLabel(column));
          value.className = 'studio-bp-structured-value'; values.append(name, value);
        } else values.append(el('dt', '', fieldLabel(column)), value);
      }
      block.append(values); body.append(block);
    }
    section.append(body);
    return section;
  }

  function renderScenarios(data) {
    const scenarios = state.scenarios.length ? state.scenarios : asArray(view?.scenarios).filter(item => item.available !== false);
    const panel = el('section', 'studio-bp-scenario');
    if (!scenarios.length) return panel;
    const scenario = scenarios.find(item => item.id === state.scenarioId) || scenarios[0];
    state.scenarioId = scenario.id;
    const picker = el('label', 'studio-bp-scenario-picker');
    picker.append(el('span', '', state.scenarios.length ? tr('使用场景','Usage scenario') : tr('检查场景','Check scenario')));
    const select = el('select');
    for (const item of scenarios) select.append(new Option(t.narrative(item.name || item.title) || item.id, item.id, false, item.id === scenario.id));
    select.addEventListener('change', () => {
      state.scenarioId = select.value;
      render();
      root.querySelector('.studio-bp-scenario select')?.focus();
    });
    picker.append(select);
    panel.append(picker);
    const description = scenario.description || scenario.subtitle;
    if (description && !description.includes(scenario.name || scenario.title)) panel.append(el('p', 'studio-bp-hint', t.narrative(description)));
    const candidate = asArray(scenario.candidates).find(item => item.id === data.candidateId) || asArray(scenario.candidates)[0];
    const available = new Map(operations(data).map(item => [operationKey(item), item]));
    const steps = el('ol', 'studio-bp-scenario-steps');
    const seen = new Set();
    const timeline = asArray(scenario.steps).length ? scenario.steps : asArray(candidate?.steps);
    const actorIds = new Set();
    for (const step of timeline) {
      const targets = [step.actionId && `command:${step.actionId}`, step.queryId && `query:${step.queryId}`,
        ...Object.keys(asObject(step.queries)).map(id => `query:${id}`)].filter(key => available.has(key));
      for (const key of new Set(targets)) {
        if (!state.scenarios.length && seen.has(key)) continue;
        seen.add(key);
        const item = available.get(key);
        for (const role of asArray(item.allowedRoles)) actorIds.add(role);
        const control = button(t.narrative(item.id === (step.actionId || step.queryId) && step.label || item.name) || item.id, 'ghost small', () => {
          selectOperation(item);
          render();
          const operation = root.querySelector('.studio-bp-operation');
          operation?.scrollIntoView({block: 'nearest'});
          operation?.querySelector('input, button')?.focus();
        });
        const entry = el('li');
        entry.append(control);
        const status = step.expect?.status || step.status;
        if (item.id === (step.actionId || step.queryId) && ['denied', 'rejected', 'blocked'].includes(status)) {
          entry.append(chip(step.expect ? tr('预期拒绝','Expected denial') : tr('检查未通过','Check denied'), 'warn'));
        }
        steps.append(entry);
      }
    }
    const queryId = candidate?.summary?.query?.id;
    const overviewQuery = available.get(`query:${queryId}`);
    if (overviewQuery && !seen.has(operationKey(overviewQuery))) {
      const entry = el('li');
      entry.append(button(overviewQuery.name || tr('查看结果','View result'), 'ghost small', () => {
        selectOperation(overviewQuery);
        render();
        root.querySelector('.studio-bp-operation')?.scrollIntoView({block: 'nearest'});
      }));
      steps.append(entry);
    }
    if (steps.childElementCount) panel.append(steps);
    const roles = [...(state.scenarios.length ? actorIds : asArray(scenario.roleChoices))].map(id => roleName(data, id));
    if (roles.length) panel.append(el('p', 'studio-bp-hint', 'Roles: ' + roles.join(', ')));
    return panel;
  }

  function renderOperationMenu(data) {
    const menu = el('details', 'studio-bp-operation-menu');
    menu.open = state.showOperations || state.showOperations === null && !state.scenarios.length && !asArray(view?.scenarios).some(scenario => scenario.available !== false);
    menu.addEventListener('toggle', () => { if (menu.isConnected) state.showOperations = menu.open; });
    menu.append(el('summary', '', tr('所有操作','All operations')), renderTabs(data));
    return menu;
  }

  function renderTabs(data) {
    const tabs = el('section', 'studio-bp-tabs');
    tabs.append(tabGroup(data, 'Operations', asArray(data.commands), 'command'));
    tabs.append(tabGroup(data, tr('查询与记录','Queries and records'), asArray(data.queries), 'query'));
    return tabs;
  }

  function tabGroup(data, label, items, kind) {
    const group = el('div', 'studio-bp-tabgroup');
    group.append(el('span', 'studio-bp-tablabel', label));
    const row = el('div', 'studio-bp-tabrow');
    for (const item of items) {
      const active = state.selected === operationKey({...item, kind});
      const node = el('button', 'studio-bp-tab' + (active ? ' is-active' : ''));
      node.type = 'button';
      node.title = kind === 'query' ? 'Read-only records' : roleHint(data, item);
      node.dataset.opId = item.id;
      node.dataset.opKind = kind;
      node.append(el('span', 'studio-bp-tabname', t.narrative(item.name)));
      node.addEventListener('click', () => { selectOperation({...item, kind}); render(); });
      row.append(node);
    }
    group.append(row);
    return group;
  }

  function renderOperation(data) {
    const operation = selected(data);
    const card = el('section', 'studio-bp-card studio-bp-operation');
    if (!operation) {
      card.append(el('h3', '', tr('业务原型','Business prototype')), el('p', 'studio-muted', tr('当前工作版没有可用的操作或查询。','The current working candidate has no bound commands or queries.')));
      return card;
    }
    const kind = operation.kind;
    selectable(card, `task.${operation.id}`, operationLabel(operation), operation, 'page', `task.${operation.id}`);
    const allowed = canRun(data, operation);
    const head = el('div', 'studio-bp-card-head');
    const copy = el('div', 'studio-bp-op-copy');
    copy.append(el('h2', 'studio-bp-page-title', operationLabel(operation)));
    if (operationLabel(operation) !== t.narrative(operation.name)) copy.append(el('p', '', t.narrative(operation.name)));
    head.append(copy);
    const badges = el('div', 'studio-bp-op-badges');
    if (!allowed) badges.append(chip(tr('角色受限','Role restricted'), 'warn'));
    head.append(badges);
    card.append(head);

    const form = el('form', 'studio-bp-form');
    const fields = asArray(operation.inputs);
    const key = operationKey(operation);
    const draftKey = JSON.stringify([data.personaId ?? data.roleId ?? null, data.participant, key]);
    const drafts = state.drafts.get(draftKey) || {};
    const initial = asObject(asObject(data.inputs)[operation.id]);
    const values = {...initial, ...drafts};
    state.drafts.set(draftKey, values);
    const isBound = serverSuppliedInput(data,kind);
    const controls = typedFields(data);
    let localError = '';
    if (fields.length) {
      const grid = el('div', 'studio-bp-fields');
      for (const field of fields) {
        const label = isBound(field) ? el('div', 'studio-bp-field')
          : controls.editor(inputPresentation(operation, field), values[field.id], value => { values[field.id] = value; });
        selectable(label, `task.${operation.id}.field.${field.id}`, `${operationLabel(operation)} › ${fieldLabel(field)}`, operation, 'field', `task.${operation.id}`);
        if (isBound(field)) {
          label.append(el('span', '', fieldLabel(field)), el('small', 'studio-muted', t.locale === 'zh-CN' ? '由服务提供' : 'Supplied by the server'));
          grid.append(label);
          continue;
        }
        grid.append(label);
      }
      form.append(grid);
    } else {
      form.append(el('p', 'studio-bp-hint', kind === 'query' ? tr('此查询无需输入参数。','This query has no input parameters.') : tr('此操作无需输入参数。','This command has no input parameters.')));
    }
    const actionRow = el('div', 'studio-bp-form-actions');
    const submit = el('button', 'btn primary', kind === 'query' ? tr('查看记录','View records') : operationLabel(operation));
    selectable(submit, `task.${operation.id}.submit`, `${operationLabel(operation)} › ${kind === 'query' ? tr('查看记录','View records') : tr('提交','Submit')}`, operation, 'button', `task.${operation.id}`);
    submit.type = 'submit';
    submit.disabled = state.busy;
    actionRow.append(submit);
    const formError = el('p', 'studio-bp-inline-error');
    formError.id = `prototype-error-${operation.id}`;
    formError.hidden = true;
    formError.setAttribute('role', 'alert');
    form.append(actionRow, formError);
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (state.busy) return;
      const input = {};
      for (const field of fields.filter(field => !isBound(field))) {
        try { input[field.id] = controls.inputValue(field, values[field.id]); }
        catch (error) { localError = error.message; controls.markError(error.fieldPath, formError.id); break; }
      }
      formError.textContent = localError;
      formError.hidden = !localError;
      if (localError) { localError = ''; return; }
      void post({
        kind,
        [kind === 'command' ? 'actionId' : 'queryId']: operation.id,
        roleId: data.roleId,
        input,
      });
    });
    card.append(form);
    if (!allowed) {
      const warning = el('div', 'studio-bp-role-warning');
      const acting = data.mode === 'persona' ? personaName(data) : roleName(data, data.roleId);
      warning.append(el('span', '', `The current trial identity "${acting}" is not authorized to run this operation.`));
      const target = asArray(operation.allowedRoles)[0];
      if (target && data.mode !== 'persona') {
        warning.append(button(tr('切换为','Switch to ') + roleName(data, target), 'ghost small', () => {
          if (!state.busy) void post({kind: 'role', roleId: target});
        }));
      }
      card.append(warning);
    }
    const last = matchingLast(data, operation);
    if (last && kind === 'command') card.append(renderResult(last, operation));
    if (state.error) {
      const error = el('div', 'studio-bp-inline-error', state.error);
      error.setAttribute('role', 'alert');
      card.append(error);
    }
    return card;
  }

  function renderResult(last, operation) {
    const status = last.status || 'unknown';
    const box = el('div', 'studio-bp-result is-' + status);
    const head = el('div', 'studio-bp-result-head');
    head.append(el('span', 'studio-bp-result-dot'));
    head.append(el('strong', '', (t.narrative(last.label) || t.ui('prototype.result')) + ' · ' + t.term('result', status)));
    if (last.rows) head.append(el('span', 'studio-bp-result-count', asArray(last.rows).length + tr(' 行',' rows')));
    box.append(head);
    const notices = asArray(last.notices);
    for (const message of notices.length ? notices.map(t.narrative) : asArray(last.reasonCodes).map(code => t.term('reason', code))) {
      box.append(el('p', 'studio-bp-result-message', typeof message === 'string' ? message : JSON.stringify(message)));
    }
    const explanation = studioTrialExplanation(last.reasonCodes);
    if (explanation) box.append(el('p', 'studio-bp-result-message', explanation));
    if (last.before && last.after && operation.kind === 'command') {
      box.append(el('p', 'studio-bp-result-message', last.before === last.after ? tr('试用数据未变化。','The sandbox data is unchanged.') : tr('已更新试用数据。','The sandbox data was updated.')));
    }
    return box;
  }

  function renderLedger(data) {
    const card = el('section', 'studio-bp-card studio-bp-ledger');
    const query = currentQuery(data);
    if (!query) {
      card.append(el('h2', 'studio-bp-page-title', tr('记录','Records')), el('p', 'studio-muted', tr('当前工作版尚未定义记录查询。','No record query is defined for this working version.')), recordActions(data, 'records'));
      return card;
    }
    const operation = {...query, kind: 'query'};
    selectable(card, `records.${query.id}`, operationLabel(query), operation, 'page', `records.${query.id}`);
    const head = el('div', 'studio-bp-card-head');
    const copy = el('div', 'studio-bp-op-copy');
    copy.append(el('p', 'studio-bp-breadcrumb', prototypeApplicationTitle(title, data)), el('h2', 'studio-bp-page-title', operationLabel(query)));
    copy.append(el('p', 'studio-bp-page-subtitle', query.id === 'query.device.board' ? 'Inspection records and review status' : t.narrative(query.name)));
    head.append(copy);
    const controls = el('div', 'studio-bp-ledger-controls');
    const run = button(tr('刷新','Refresh'), 'ghost small', () => queryLedger(query.id));
    run.disabled = state.busy;
    selectable(run, `records.${query.id}.refresh`, `${operationLabel(query)} › Refresh`, operation, 'button');
    controls.append(run);
    const create = asArray(data.commands).find(command => canRun(data, command) && /^(?:register|create|add)\b/i.test(command.name));
    if (create) {
      const control = button(operationLabel(create), 'primary small', () => { selectOperation({...create, kind: 'command'}); render(); });
      controls.append(selectable(control, `records.${query.id}.create`, operationLabel(create), {...create, kind: 'command'}, 'button'));
    }
    head.append(controls);
    card.append(head);
    const matching = query && matchingLast(data, {...query, kind: 'query'});
    if (matching && matching.status !== 'allowed') card.append(renderResult(matching, operation));
    if (state.error) card.append(el('p', 'studio-bp-inline-error', state.error));
    if (!canRun(data, query)) {
      const empty = el('div', 'studio-bp-ledger-empty');
      empty.append(el('span', 'studio-bp-empty-symbol', '⌑'), el('strong', '', tr('当前角色无权查看记录','Records are restricted for this role')),
        el('p', 'studio-muted', `The current role is ${data.mode === 'persona' ? personaName(data) : roleName(data, data.roleId)}. A permitted role is required to view these records.`));
      card.append(empty);
      return card;
    }
    const allRows = queryRows(data, query);
    if (!allRows) {
      const empty = el('div', 'studio-bp-ledger-empty');
      empty.append(el('span', 'studio-bp-empty-symbol', '▤'), el('strong', '', tr('加载当前记录','Load current records')),
        el('p', 'studio-muted', tr('查看当前角色有权访问的记录。','View records available to the current role.')),
        button(tr('查看记录','View records'), 'primary small', () => queryLedger(query.id)));
      card.append(empty);
      return card;
    }
    const filters = el('div', 'studio-bp-list-filters');
    const search = el('input', 'studio-bp-search');
    search.type = 'search'; search.placeholder = tr('搜索记录','Search records'); search.value = state.search;
    search.setAttribute('aria-label', tr('搜索记录','Search records'));
    const statusColumn = asArray(query.columns).find(column => ['stage', 'status', 'state'].includes(column.id));
    const filter = el('select', 'studio-bp-status-filter');
    filter.setAttribute('aria-label', tr('按状态筛选','Filter by status'));
    filter.append(new Option(tr('全部状态','All statuses'), ''));
    if (statusColumn) for (const value of [...new Set(allRows.map(row => row[statusColumn.id]).filter(Boolean))]) filter.append(new Option(valueText(value), value));
    filter.value = state.statusFilter;
    // Filtering updates the existing rows, preserving focus and caret while typing.
    let applyFilters = () => {};
    search.addEventListener('input', () => { state.search = search.value; applyFilters(); });
    filter.addEventListener('change', () => { state.statusFilter = filter.value; applyFilters(); });
    filters.append(selectable(search, `records.${query.id}.search`, tr('搜索记录','Search records'), operation, 'field'));
    if (statusColumn) filters.append(selectable(filter, `records.${query.id}.status-filter`, tr('状态筛选','Status filter'), operation, 'field'));
    card.append(filters);
    const columns = prototypeListColumns(query);
    const fields = typedFields(data);
    const table = el('table', 'studio-bp-table');
    const thead = table.createTHead();
    const header = thead.insertRow();
    for (const column of columns) {
      const th = selectable(el('th', '', fieldLabel(column)), `records.${query.id}.column.${column.id}`, `${operationLabel(query)} › ${fieldLabel(column)}`, operation, 'column');
      th.scope = 'col';
      header.append(th);
    }
    header.append(el('th', '', ''));
    const tbody = table.createTBody();
    const rowNodes = [];
    if (!allRows.length) {
      const row = tbody.insertRow();
      const cell = row.insertCell();
      cell.colSpan = Math.max(1, columns.length + 1);
      cell.className = 'studio-bp-table-empty';
      cell.textContent = tr('暂无记录。','No records yet.');
    }
    for (const [index, row] of allRows.entries()) {
      const tableRow = tbody.insertRow();
      for (const column of columns) {
        const cell = tableRow.insertCell();
        if (column.id === statusColumn?.id && !['record', 'list'].includes(column.valueType?.kind ?? column.type)) cell.append(chip(valueText(row[column.id]), 'info'));
        else {
          const value = fields.compactValue(column, row[column.id]);
          const preview = el('span','studio-bp-cell-preview',value);
          if (typeof value === 'string' && value.length > 12) preview.title = value;
          cell.append(preview);
        }
      }
      const open = button(tr('打开','Open'), 'ghost small', () => {
        state.selectedRow = index;
        state.detailTab = 'Overview';
        render();
        root.querySelector('.studio-bp-row-detail')?.focus();
      });
      open.setAttribute('aria-label', tr(`查看第 ${index+1} 条记录`,`View record ${index + 1}`));
      tableRow.insertCell().append(open);
      rowNodes.push({tr:tableRow, row});
    }
    const noResults = el('p', 'studio-bp-no-results', tr('没有匹配的记录，请调整搜索或筛选条件。','No matching records. Change the search or status filter.'));
    noResults.hidden = true;
    const scroll = el('div', 'studio-bp-table-scroll');
    scroll.append(table);
    card.append(scroll, noResults);
    const foot = el('div', 'studio-bp-table-foot');
    const count = el('span', '', `${allRows.length} records`);
    foot.append(count, el('span', '', tr('当前角色可见','Current role access')));
    applyFilters = () => {
      let visible = 0;
      for (const {tr, row} of rowNodes) {
        tr.hidden = Boolean(state.statusFilter && row[statusColumn?.id] !== state.statusFilter)
          || !Object.values(row).some(value => String(value ?? '').toLowerCase().includes(state.search.toLowerCase()));
        if (!tr.hidden) visible++;
      }
      count.textContent = tr(`显示 ${visible} 条，共 ${allRows.length} 条`,`${visible} of ${allRows.length} records`);
      noResults.hidden = !allRows.length || visible > 0;
    };
    applyFilters();
    card.append(foot);
    return card;
  }

  function renderAside(data) {
    const aside = el('aside', 'studio-bp-side');
    const role = el('section', 'studio-bp-card studio-bp-rolecard');
    role.append(el('p', 'studio-bp-side-label', data.mode === 'persona' ? tr('预览身份','Preview user') : tr('当前角色','Current role')));
    role.append(el('strong', '', data.mode === 'persona' ? personaName(data) : roleName(data, data.roleId)));
    const allowed = operations(data).filter(item => canRun(data, item)).length;
    role.append(el('p', 'studio-bp-hint', tr(`当前角色可执行 ${allowed} 项操作。`,`${allowed} operations are permitted for the current role.`)));
    aside.append(role);

    const facts = asArray(data.facts);
    if (facts.length) {
      const status = el('section', 'studio-bp-card');
      const values = el('dl', 'studio-business-rules');
      for (const field of facts) {
        const label = [t.narrative(field.entityName), fieldLabel(field)].filter(Boolean).join(' · ');
        values.append(el('dt', '', label), el('dd', '', valueText(field.value)));
      }
      status.append(el('h3', 'studio-bp-side-label', tr('当前业务状态','Current business state')), values);
      aside.append(status);
    }

    const history = el('details', 'studio-bp-card studio-bp-records');
    const historyHead = el('summary', 'studio-bp-side-head');
    const entries = asArray(data.history);
    const origin = studioTrialOrigin(data);
    historyHead.append(el('h3', '', tr('操作历史','Activity')));
    historyHead.append(chip(origin ? tr('含旧版记录','Includes earlier activity') : String(entries.length)));
    history.append(historyHead);
    if (origin) history.append(el('p', 'studio-bp-hint', tr('当前试用延续了之前的记录，请按版本核对。',`Trial continues from ${origin}. Check the revision for each action.`)));
    if (!entries.length) {
      history.append(el('p', 'studio-bp-hint', tr('尚无试用记录。','No trial activity yet.')));
    } else {
      const list = el('ol', 'studio-bp-history');
      for (const entry of entries.slice(-6).reverse()) {
        const item = el('li');
        item.append(el('span', 'studio-bp-history-dot is-' + (entry.status || 'unknown')));
        const copy = el('div');
        copy.append(el('strong', '', entry.label || tr('操作','Operation')));
        copy.append(el('small', '', [t.term('result',entry.status),entry.workingRevision?`r${entry.workingRevision}`:''].filter(Boolean).join(' · ')));
        item.append(copy);
        list.append(item);
      }
      history.append(list);
    }
    aside.append(history);
    return aside;
  }

  async function queryLedger(id) {
    const query = asArray(state.data.queries).find(item => item.id === id);
    if (!query || state.busy) return;
    selectOperation({...query, kind: 'query'});
    render();
    if (asArray(query.inputs).length) {
      const form = root.querySelector('.studio-bp-operation');
      form?.scrollIntoView({block: 'nearest'});
      form?.querySelector('input, select, button')?.focus();
      return;
    }
    state.activePage = 'records';
    await post({kind: 'query', queryId: query.id, roleId: state.data.roleId, input: {}});
  }

  async function autoLoadRecords() {
    if(!detailed && (state.data?.surface || state.data?.recordBoard || state.data?.activity || state.data?.linkedRecords))return;
    if (!alive || state.loading || state.busy || state.activePage !== 'records' || !state.data) return;
    const query = currentQuery();
    if (!query || asArray(query.inputs).length || !canRun(state.data, query) || queryRows(state.data, query)) return;
    const identity = state.data.mode === 'persona' ? state.data.personaId : state.data.roleId;
    const key = JSON.stringify([state.data.version, identity, state.data.contextHash ?? null, query.id, state.data.revision]);
    // One attempt per entry basis. A failed automatic read is retried only by Refresh or a new entry/version.
    if (state.autoQueryAttempts.has(key)) return;
    state.autoQueryAttempts.add(key);
    await post({kind: 'query', queryId: query.id, roleId: state.data.roleId, input: {}});
  }

  function requestIdentity(payload) {
    if (!alive || !state.data) return;
    state.pendingIdentity = payload;
    if(selection.active)selection.setActive(false);
    clearHighlight();detailed=false;
    state.selectedRow = null;
    locateSequence++;
    if (state.busy) render();
    else void post(payload);
  }

  async function post(payload, onAccepted) {
    if (state.busy || !state.data) return;
    let finishPost;
    const pending = {kind: payload.kind, queryId: payload.queryId, finished: new Promise(resolve => { finishPost = resolve; })};
    activePost = pending;
    state.busy = true;
    state.error = '';
    render();
    try {
      const body = {
        ...payload,
        version: state.data.version,
        ...(state.data.surface || state.data.timer || state.data.recordBoard || state.data.activity || state.data.linkedRecords || state.data.participants ? {working:{revision:working.revision,hash:working.hash}} : {}),
        ...(state.data.participants && ['command','query'].includes(payload.kind)?{participant:state.data.participant}:{}),
        expectedRevision: state.data.revision,
        requestId: crypto.randomUUID(),
        ...(state.data.mode === 'persona' && state.data.contextHash && ['command', 'query'].includes(payload.kind)
          ? {contextHash: state.data.contextHash} : {}),
      };
      const next = await api(base, {method: 'POST', body});
      if (!alive) return;
      if (!stateMatches(next)) throw new Error(tr('工作版本已变更，请刷新后重试。','The working version changed. Refresh before trying again.'));
      boardView.changed(state.data,next,payload);
      state.data = next;
      onTrialChanged?.(next);
      if(onAccepted) {
        if(next.last?.status==='allowed')onAccepted(next);
        else if(next.surface?.plan.kind==='handoff'&&next.last?.status==='denied')state.error=editors.get('handoff').declined(next,payload.input);
        else if(next.surface?.plan.kind==='flow'&&next.last?.reasonCodes?.includes('FLOW_DECISION_TAKEN')){
          const key=next.surface.plan.uniqueOn.join(tr('、',', '));
          state.error=tr(`确认冲突。相同的${key}已被确认，原记录未变。请换一组条件再试。`,`Already confirmed for the same ${key}. Nothing changed. Choose a different combination.`);
        }
        else if(next.last?.reasonCodes?.includes('GRID_COLOR_UNAVAILABLE'))state.error=tr('当前图案没有这个颜色。请在右侧选色或添加新颜色。','Choose a color on this grid or add one to the palette.');
        else if(next.last?.batch?.failedRow)state.error=tr(`第 ${next.last.batch.failedRow} 条未通过检查，整批未写入。`,`Record ${next.last.batch.failedRow} failed. No rows were saved.`);
        else if(next.businessRules?.some(r=>r.kind==='window'&&r.actionId===payload.actionId&&
          (payload.input[`input.${r.actionId}.windowEnd`]-payload.input[`input.${r.actionId}.windowStart`]>=r.minutes||
           payload.input[`input.${r.actionId}.windowEnd`]<payload.input[`input.${r.actionId}.windowStart`])))
          state.error=next.businessRules.some(r=>r.actionId===payload.actionId&&r.kind==='deduct')?
            tr('操作时间超出有效时段，未扣减库存，也未新增应收。请检查两个时间。','Outside the valid time window. Stock and charges are unchanged. Check both times.'):
            tr('操作时间超出有效时段。记录未变，请检查起始和操作时间。','Outside the valid time window. No records changed. Check both times.');
        else if(next.linkedRecords?.tables.some(table=>table.capacity&&table.related.find(c=>c.queryId===table.capacity.child)?.create.some(c=>c.actionId===payload.actionId)&&table.capacity.rows.some(row=>{
          const link=table.links.find(l=>l.actionId===payload.actionId);
          if(row.key!==payload.input?.[link?.inputId])return false;
          const amount=table.capacity.sum?payload.input[link.inputId.split('.')[0]+'.'+table.capacity.sum]:1;
          return row.used+amount>row.limit;
        })))state.error=tr('这次登记会超过上限，未写入。已保留输入，请核对数量或选择其他记录。','This would exceed the limit. Nothing was saved. Check the quantity or choose a different record.');
        else if(next.businessRules?.some(r=>r.kind==='otherAuthor'&&r.actionId===payload.actionId))state.error=tr('这次操作未通过。请选其他人发布的内容后重试，原记录未变。','No changes were made. Try selecting another author’s entry.');
        else if(next.businessRules?.some(r=>r.kind==='handoff'&&r.actionId===payload.actionId)){
          const rule=next.businessRules.find(r=>r.kind==='handoff'&&r.actionId===payload.actionId);
          const table=next.linkedRecords?.tables.find(t=>t.queryId===rule.queryId);
          const link=table?.links.find(l=>l.actionId===payload.actionId);
          const row=link&&table.rows.find(r=>r[table.key]===payload.input[link.inputId]);
          const missing=rule.requirements.filter(f=>row?.[f.id]===false).map(f=>trialCaption(f.name,t));
          state.error=missing.length?tr(`还需满足「${missing.join('、')}」。记录未变。`,`Still required · ${missing.join(', ')}. No changes saved.`):tr('本次操作未通过，记录未变。','No changes were made.');
        }
        else if(typeof next.last?.notices?.[0]==='string'&&next.last.notices[0].trim())state.error=next.last.notices[0].trim();
        else if(next.linkedRecords)state.error=tr('记录未更改。请返回查看当前状态和办理条件，再选择可用操作。','Nothing changed. Go back and check the record status and available actions.');
        else state.error=tr('这次操作未通过业务规则，记录未更改。','The operation was rejected. No records changed.');
      }
      if (payload.kind === 'reset') {
        allocationView.reset();
        mediaView.reset();
        sheetView.reset();
        for(const view of editors.values())view.reset();
        linkedView.reset();
        audioView?.reset();
        collectionView?.reset();
        activityView.reset();
        state.drafts.clear();
        state.lastQuery = null;
        state.selected = null;
      }
      if (['role', 'persona', 'reset'].includes(payload.kind)) {
        state.selected = null;
        state.lastQuery = null;
        state.selectedRow = null;
        state.search='';state.statusFilter='';
        if (asArray(next.queries).length) state.activePage = 'records';
      }
      if (payload.kind === 'query') {
        state.activePage = 'records';
        state.selectedRow = null;
        state.lastQuery = null;
        state.ledgerQuery = payload.queryId;
        const last = next.last;
        if (last && Array.isArray(last.rows)) {
          state.lastQuery = {queryId: payload.queryId, rows: last.rows, revision: next.revision};
        }
      }
      ensureSelection(false);
    } catch (error) {
      if (!alive) return;
      state.error = error && error.message ? error.message : tr('操作失败。','The operation failed.');
      if (['TRIAL_STALE', 'TRIAL_ROLE_STALE', 'TRIAL_ROLE_MODE_RETIRED', 'TRIAL_CONTEXT_STALE', 'TRIAL_PERSONA_UNKNOWN'].includes(error?.code)) {
        try {
          const current = await api(base);
          if (!alive || !stateMatches(current)) return;
          if(['flow','register'].includes(current.surface?.plan.kind)){
            const sending=payload.kind==='command'&&current.surface.plan.layout==='thread'&&['action.interaction.create','action.interaction.post'].includes(payload.actionId);
            const changed=current.roleId!==state.data.roleId||current.participant!==state.data.participant;
            const previous=roleName(state.data,state.data.roleId);
            if(payload.kind!=='command')state.error=tr('试用进度已更新，请核对当前身份后重试。','Trial progress changed. Check the selected user and try again.');
            else if(sending)state.error=changed?
              tr(`试用身份已变，消息未发送。切回${previous}可继续编辑。`,`The trial user changed. Your message was not sent. Switch back to ${previous} to continue editing.`):
              tr('会话已更新，消息未发送。草稿已保留，请核对后重试。','This conversation changed. Your message was not sent. Review your saved draft and try again.');
            else state.error=changed?
              tr(`试用身份已变，这次操作未保存。请切回${previous}，核对记录后重试。`,`The trial user changed. Nothing was saved. Switch back to ${previous} and check the record before retrying.`):
              tr('记录已更新，这次操作未保存。请核对最新内容后重试。','Records changed. Nothing was saved. Review the updated records before retrying.');
          }
          if(current.surface?.plan.kind==='placement')state.error=tr('位置已被其他人修改。这次移动未保存，已刷新，请重新选择。','Another person changed the layout. Your move was not saved. Review the refreshed layout and try again.');
          if(current.recordBoard) {
            boardView.changed(state.data,current,{kind:'refresh'});
            state.error=tr('记录已更新，请核对当前单据后重试。','Records were refreshed. Review the selected record before retrying.');
          }
          state.data = current;
          const requested = state.pendingIdentity;
          if (requested && !(current.mode === 'persona'
            ? requested.kind === 'persona' && asArray(current.personas).some(persona => persona.personaId === requested.personaId)
            : requested.kind === 'role' && trialRoleChoices(current).some(role => role.id === requested.roleId))) {
            state.pendingIdentity = null;
          }
          state.lastQuery = null;
          state.selected = null;
          onTrialChanged?.(current);
          state.selectedRow = null;
          ensureSelection(false);
        } catch { /* keep the error visible */ }
      }
    } finally {
      state.busy = false;
      finishPost();
      if (activePost === pending) activePost = null;
      if (!alive) return;
      if (state.pendingIdentity === payload) state.pendingIdentity = null;
      // Finish the current request first: the next identity change must use its
      // server revision. Coalesce repeated choices instead of dropping them.
      if (state.pendingIdentity) {
        void post(state.pendingIdentity);
        return;
      }
      render();
      if(['role','persona'].includes(payload.kind))root.querySelector('.studio-bp-role :is(select:not([hidden]),.trial-fixed-role)')?.focus({preventScroll:true});
      else if(!detailed && state.data.recordBoard)boardView.focusNext();
      if(!detailed && state.data.linkedRecords && payload.kind==='command'){
        const note=root.querySelector('.lr-feedback:not([hidden])');
        if(note){note.tabIndex=-1;note.focus({preventScroll:true});note.scrollIntoView({block:'nearest'});}
      }
      if (['role', 'persona', 'reset'].includes(payload.kind)) void autoLoadRecords();
      if(onAccepted && !detailed && collectionAvailable(state.data)) {
        const error=state.error;
        await autoLoadRecords();
        if(error&&alive&&!state.error){state.error=error;render();}
      }
      if (alive && payload.kind === 'query') {
        window.setTimeout(() => {
          if (!alive) return;
          const ledger = root.querySelector('.studio-bp-ledger');
          if (ledger) ledger.scrollIntoView({block: 'nearest', behavior: 'smooth'});
        }, 30);
      }
    }
  }

  void load();

  function focusOperation(target, done) {
    if (!target || typeof target.id !== 'string' || !['action', 'query'].includes(target.kind)) return false;
    locateSequence++;
    if (state.loading && done) {
      queuedTarget?.done(false);
      queuedTarget = {target, done};
      return null;
    }
    const kind = target.kind === 'action' ? 'command' : 'query';
    const operation = operations(state.data).find(item => item.id === target.id && item.kind === kind);
    if (!operation) return false;
    detailed=true;
    if (target.scenarioId && state.scenarios.some(scenario => scenario.id === target.scenarioId)) state.scenarioId = target.scenarioId;
    selectOperation(operation);
    render();
    const panel = root.querySelector('.studio-bp-operation');
    panel?.scrollIntoView({block: 'nearest'});
    if (panel) {
      panel.tabIndex = -1;
      panel.focus({preventScroll: true});
    }
    return true;
  }

  function focusElement(target, done) {
    const presentation = target?.presentation || target;
    const validLocator = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,239}$/.test(value);
    if (!alive || !presentation || !validLocator(presentation.elementId) || !validLocator(presentation.pageId)
      || target.projectId && target.projectId !== project
      || target.workingHash && target.workingHash !== working.hash
      || target.workingRevision !== undefined && target.workingRevision !== working.revision) return false;
    const sequence = ++locateSequence;
    if (state.loading && done) { queuedTarget?.done(false); queuedTarget = {target, done}; return null; }
    if (!state.data) return false;
    const pageId = presentation.pageId || '';
    if(state.pendingIdentity || noAccess(state.data) && pageId!=='surface.no-access')return false;
    if(selection.active)selection.setActive(false);
    clearHighlight();
    if(pageId.startsWith('linked.')){
      if(state.busy||!linkedView.locate(state.data,presentation))return false;
      detailed=false;
    }else if(pageId.startsWith('surface.')){
      if(pageId==='surface.collection'){
        if(state.busy||!collectionAvailable(state.data))return false;
        if(detailed){detailed=false;render();}
      }
      detailed=false;
      if(!feedbackNodes.get(presentation.elementId)?.isConnected)registerVisibleControls();
      const node=feedbackNodes.get(presentation.elementId);
      if(!node?.isConnected)return false;
      return revealElement(node);
    }else if (pageId.startsWith('detail.')) {
      const detail = recordLocators.resolve(pageId, asArray(state.data.queries), query => queryRows(state.data, query));
      if (!detail || !canRun(state.data, detail.query) || !presentation.elementId.startsWith(`${pageId}.`)) return false;
      if (detail.index === null) {
        if (!done || asArray(detail.query.inputs).length || state.busy && !(activePost?.kind === 'query' && activePost.queryId === detail.query.id)) return false;
        const identity = JSON.stringify([state.data.version, state.data.mode, state.data.personaId, state.data.roleId, state.data.participant, state.data.contextHash]);
        const request = state.busy ? activePost.finished : post({kind: 'query', queryId: detail.query.id, roleId: state.data.roleId, input: {}});
        void Promise.resolve(request).then(() => {
          if (!alive) return;
          const stillCurrent = sequence === locateSequence && identity === JSON.stringify([state.data.version, state.data.mode, state.data.personaId, state.data.roleId, state.data.participant, state.data.contextHash]);
          done(stillCurrent ? focusElement(target) : false);
        });
        return null;
      }
      state.ledgerQuery = detail.query.id;
      state.activePage = 'records';
      state.selectedRow = detail.index;
      state.detailTab = detail.tab;
    } else if (pageId.startsWith('task.')) {
      const id = pageId.slice(5);
      const operation = operations(state.data).find(item => item.id === id);
      if (!operation) return false;
      selectOperation(operation);
    } else if (pageId.startsWith('records.')) {
      const id = pageId.slice(8);
      if (!asArray(state.data?.queries).some(query => query.id === id)) return false;
      state.ledgerQuery = id;
      state.activePage = 'records';
      state.selectedRow = null;
    } else if (pageId !== 'application') {
      return false;
    }
    if(!pageId.startsWith('linked.'))detailed=true;
    state.highlightElement = presentation.elementId;
    render();
    const node = feedbackNodes.get(presentation.elementId);
    if (!node) {clearHighlight();return false;}
    return revealElement(node);
  }
  function revealElement(node){
    node.dataset.feedbackLocated='true';
    const focus=node.querySelector('input,select,textarea')??node;
    if(!focus.matches('input,select,textarea,button,a[href]'))focus.tabIndex=-1;
    node.scrollIntoView?.({block:'nearest'});
    focus.focus?.({preventScroll:true});
    return true;
  }

  return {
    focusOperation,
    focusElement,
    locateRule(target){
      if(!alive||detailed||state.busy||state.pendingIdentity||!stateMatches(state.data)||noAccess(state.data))return false;
      const match=[...root.querySelectorAll('[data-trial-rule]')].filter(n=>n.dataset.trialRule===target&&n.getClientRects().length);
      if(match.length!==1)return false;
      const [node]=match;
      if(target.startsWith('rules.action.')){
        if(node.disabled)return false;
        node.focus({preventScroll:true});
      }
      node.scrollIntoView({block:'nearest',inline:'nearest'});
      node.animate([{outline:'3px solid #008977',outlineOffset:'3px'},{outline:'3px solid transparent',outlineOffset:'3px'}],
        {duration:1700,easing:matchMedia('(prefers-reduced-motion: reduce)').matches?'steps(1,end)':'ease-in'});
      return true;
    },
    loadScenarios,
    hasCollection:()=>Boolean(state.data && collectionAvailable(state.data)),
    recordFlow:()=>boardView.summary(state.data),
    boardForm:()=>boardView.snapshot(state.data),
    explainSelection:()=>boardView.explainSelection(state.data),
    feedbackContext(){
      const data=state.data;
      if(!data || detailed || state.pendingIdentity || state.busy || !stateMatches(data))return null;
      let ref=linkedView.feedbackContext(data)??boardView.feedbackContext(data);
      if(!ref && collectionAvailable(data)){
        const id=collectionView.snapshot().edit;
        const caption=id!=null&&collectionView.captionFor(queryRows(data,data.queries[0])??[],id);
        if(caption)ref={objectKind:'action',objectId:'action.collection.edit',quote:tr(`编辑记录 · ${caption}`,`Edit record · ${caption}`)};
      }
      return ref?{...ref,projectId:project,workingHash:working.hash,workingRevision:working.revision}:null;
    },
    collectionRows:()=>state.data && collectionAvailable(state.data) ? queryRows(state.data,state.data.queries[0]) : null,
    preserveForm:options=>state.data?.surface?.plan.kind==='pulse'?options?.keepFilters!==false&&editors.get('pulse')?.preserve():state.data?.activity?activityView.save():state.data?.recordBoard?boardView.preserve(state.data):collectionView?.preserveForm(options),
    collectionForm:()=>collectionView?.snapshot(),
    destroy() {
      visual?.clear();clearDrawing();
      timerView.stop();
      activityView.stop();
      linkedView.invalidate();
      allocationView.unload();
      mediaView.unload();
      sheetView.unload();
      for(const editor of editors.values())editor.dispose?.();
      reviewPanel?.dispose();
      alive = false;
      audioView?.reset();
      readSequence++;
      locateSequence++;
      queuedTarget = null;
      focusWindow?.dialog.remove();focusWindow=null;
      selection.destroy();
      root.replaceChildren();
      root.classList.remove('studio-bp');
    },
  };
}
