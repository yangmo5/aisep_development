import {renderDslReview, renderJson, objectKindLabel} from '/ui/space/dsl-review.js';
import {el, button, mountTrial} from './prototype.js';

const $ = selector => document.querySelector(selector);
const main = $('#main-body');
const drawer = $('#drawer');
const drawerContent = el('div');
const drawerTools = el('div', 'drawer-extras');
drawer.append(drawerContent, drawerTools);
const composer = $('#request-text');
const dialog = $('#details-dialog');
const messages = $('#messages');
const historyNav = $('#conversation-history-nav');
const historyEarlier = $('#history-earlier');
const historyLatest = $('#history-latest');
const historyLater = $('#history-later');
const historyPageSize = 12;
const status = $('#work-status');
const stateLabel = {created: '首版已生成', clarification: '等待澄清', candidate: '候选待审', adopted: '已采用', nochange: 'DSL 未变化',
  failed: '检查失败', repaired: '修复已检查', discarded: '已放弃', 'knowledge-review': '知识迁移候选', confirmed: '已确认', restored: '已恢复'};
let projectId = null;
let data = null;
let catalog = null;
let view = {};
let review = null;
let reference = null;
let referenceIntent = null;
let busy = null;
let uncertain = null;
let projectGeneration = 0;
let reviewGeneration = 0;
let mainGeneration = 0;
const frames = new Map();
const fitDialog = () => { if (!dialog.open) dialog.showModal(); };
const context = () => ({projectId, generation: projectGeneration});
const current = token => token.projectId === projectId && token.generation === projectGeneration;
const storageKey = () => `aisep-evolution-review:${projectId}`;
const info = (text, tone = '') => {
  status.hidden = !text;
  status.textContent = text ?? '';
  status.dataset.tone = tone;
};

async function request(url, body) {
  const response = await fetch(url, body === undefined ? undefined : {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.message ?? '请求失败。'), {code: result.code, status: response.status, diagnostics: result.diagnostics});
  return result;
}
function api(tail = '', id = projectId) {return `/api/evolution/${encodeURIComponent(id)}${tail}`;}
function storeView(patch) {
  view = {...view, ...patch};
  try {localStorage.setItem(storageKey(), JSON.stringify(view));} catch { /* Storage is optional. */ }
}
function loadView() {
  try {return JSON.parse(localStorage.getItem(storageKey())) ?? {};}
  catch {return {};}
}
function setView(patch) {storeView(patch); paintChrome(); paintMain(); paintDrawer();}
function setChat(open) {
  storeView({chatClosed: !open});
  $('#workspace').classList.toggle('chat-closed', !open);
  $('#chat').hidden = !open;
  $('#open-chat').hidden = open;
}
function openDialog(title, children) {
  $('#dialog-title').textContent = title;
  $('#dialog-content').replaceChildren(...children);
  fitDialog();
}
function details(title, value) {
  const wrap = el('details', 'json-details');
  wrap.append(el('summary', '', title));
  wrap.addEventListener('toggle', () => {
    if (wrap.open && !wrap.querySelector('pre')) wrap.append(renderJson(value));
  });
  return wrap;
}
function renderDiagnostics(values = []) {
  const list = el('ul', 'diagnostics');
  for (const item of values) {
    const li = el('li');
    li.append(el('code', '', item.code ?? 'CHECK'), el('span', '', item.message ?? item.detail ?? item.targetId ?? item.id ?? ''),
      ...(item.path ? [el('code', 'muted', item.path)] : []));
    list.append(li);
  }
  return list;
}
function error(problem) {
  info(problem.message, 'error');
  if (problem.diagnostics?.length) openDialog('操作诊断', [renderDiagnostics(problem.diagnostics)]);
}
function frame(params = {}) {
  const query = new URLSearchParams(params);
  const url = api(`/snapshot?${query}`);
  const key = `${url}:${params.round ?? params.revision ?? data?.working?.hash}`;
  if (!frames.has(key)) {
    if (frames.size >= 16) frames.delete(frames.keys().next().value);
    frames.set(key, request(url).catch(issue => {frames.delete(key); throw issue;}));
  }
  return frames.get(key);
}

async function selectProject(id) {
  if (!id) return;
  ++projectGeneration;
  ++reviewGeneration;
  projectId = id;
  data = null;
  review = null;
  reference = null;
  referenceIntent = null;
  uncertain = null;
  busy = null;
  view = loadView();
  composer.value = '';
  updateReference();
  if (dialog.open) dialog.close();
  main.replaceChildren(el('p', 'muted', '正在加载演示…'));
  drawer.hidden = true;
  messages.replaceChildren();
  historyNav.hidden = true;
  $('#guide').replaceChildren();
  info('');
  const route = new URL(location.href);
  route.searchParams.set('project', id);
  history.replaceState(null, '', route);
  const token = context();
  try {
    const next = await request(api());
    if (!current(token)) return;
    data = next;
    paint();
    if (view.roundId && data.rounds.some(round => round.id === view.roundId)) await openRound(view.roundId, {keep: true});
  } catch (issue) {if (current(token)) error(issue);}
}

function paintProjects() {
  const picker = $('#projects');
  const active = catalog?.projects.find(project => project.projectId === data.projectId);
  if (active) active.releases = data.releases.length;
  const options = (catalog?.projects ?? []).map(project => {
    const label = new Intl.DateTimeFormat('zh-CN', {month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'}).format(new Date(project.createdAt));
    const option = el('option', '', `${label} · ${project.projectId.slice(-4)}${project.releases ? ' · 已确认' : ''}`);
    option.value = project.projectId;
    return option;
  });
  picker.replaceChildren(...options);
  picker.value = projectId;
}
async function newProject() {
  const token = context();
  try {
    $('#new-project').disabled = true;
    const fresh = await request('/api/evolution', {});
    if (!current(token)) return;
    catalog.projects.unshift({projectId: fresh.projectId, createdAt: fresh.createdAt, releases: fresh.releases.length});
    await selectProject(fresh.projectId);
  } catch (issue) {if (current(token)) error(issue);}
  finally {$('#new-project').disabled = false;}
}
function paintChrome() {
  if (!data) return;
  $('#header-version').textContent = data.working ? `工作版 r${data.working.revision}${data.currentRelease ? ' · 本期已确认' : ''}` : '等待首条需求';
  $('#header-version').title = data.working?.hash ?? '';
  $('#mode').textContent = data.mode;
  $('#prototype-tab').setAttribute('aria-pressed', String(view.main !== 'dsl'));
  $('#dsl-tab').setAttribute('aria-pressed', String(view.main === 'dsl'));
  $('#dsl-tab').disabled = !data.working;
  const entry = $('#review-entry');
  entry.hidden = !data.rounds.length || (view.drawer !== false && Boolean(review));
  entry.textContent = review ? `本轮修改 · ${review.change.units.length} 项` : '查看本轮修改';
  $('#release-entry').hidden = !data.working;
  $('#release-entry').classList.toggle('soft', data.guide.key === 'scope');
  $('#send').disabled = Boolean(busy);
  setChat(!view.chatClosed);
  paintProjects();
}
function fill(text = data?.guide?.text) {
  if (!text) return;
  setChat(true);
  composer.value = text;
  composer.focus();
  composer.setSelectionRange(text.length, text.length);
}
function paintGuide() {
  const {guide} = data;
  const pending = data.rounds.findLast(round => round.status === 'candidate' && round.baseline?.hash === data.working?.hash
    && round.baseline?.revision === data.working?.revision);
  const row = el('div', 'guide-row');
  const words = el('div');
  const label = data.currentRelease ? '本期已确认' : `第 ${guide.round} 轮 · ${guide.title}`;
  words.append(el('strong', '', label), el('p', '', data.currentRelease ? '可以回看任何一轮，或开启新演示。'
    : pending ? '在主区查看 DSL 或试用候选，再决定是否采用。' : guide.key === 'scope' ? '运行检查并核对范围、权限和决定。'
      : guide.key === 'partial' ? '先用销售接单 10 件，再用仓库试发 6 件。' : guide.key === 'start' ? '从一句自然语言需求生成首版销售原型。'
        : guide.key === 'scenarios' ? '先保存独立预期，再执行已采用的场景。' : '可使用建议文本，也可提问或引用具体对象。'));
  const action = pending ? button('审阅候选', () => openRound(pending.id), {className: 'soft'}) : guide.key === 'scope' ?
    button(data.currentRelease ? '查看确认包' : '打开本期规格', paintRelease, {className: 'soft'}) : button('填入示例', () => fill(), {className: 'soft'});
  row.append(words, action);
  const extras = el('details', 'guide-extras');
  extras.append(el('summary', '', '演示脚本与检查分支'));
  const list = el('ol', 'guide-steps');
  for (const step of data.guideSteps) {
    const item = el('li');
    item.append(button(step.title, () => fill(step.text), {className: 'link-button'}));
    list.append(item);
  }
  const last = el('li');
  last.append(button('确认本期需求', paintRelease, {className: 'link-button'}));
  list.append(last);
  extras.append(list);
  if (data.working) {
    extras.append(button('演示检查失败', () => mutate('failure'), {disabled: Boolean(busy)}),
      button('评审知识升级', () => mutate('knowledge'), {disabled: !data.knowledge || Boolean(busy)}));
  }
  if ($('#guide').querySelector('details')?.open) extras.open = true;
  $('#guide').replaceChildren(row, extras);
}
function paintMessages() {
  const nearBottom = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 80;
  const top = messages.scrollTop;
  const contents = [];
  if (!data.rounds.length) {
    const empty = el('div', 'empty-chat');
    empty.append(el('p', '', '从一个目标开始。首版的业务范围和暂定规则会随原型给出。'));
    contents.push(empty);
  }
  const pageEndIndex = view.historyPageEnd ? data.rounds.findIndex(round => round.id === view.historyPageEnd) : -1;
  const end = pageEndIndex < 0 ? data.rounds.length : pageEndIndex + 1;
  const start = Math.max(0, end - historyPageSize);
  historyNav.hidden = data.rounds.length <= historyPageSize;
  historyEarlier.disabled = start === 0;
  historyLatest.disabled = historyLater.disabled = end === data.rounds.length;
  $('#history-range').textContent = end ? `${start + 1}–${end} / ${data.rounds.length}` : '';
  historyEarlier.onclick = () => showHistory(start);
  historyLater.onclick = () => showHistory(end + historyPageSize);
  historyLatest.onclick = () => showHistory(data.rounds.length);
  for (const round of data.rounds.slice(start, end)) {
    const turn = el('article', 'turn');
    turn.dataset.round = round.id;
    const meta = el('div', 'turn-meta');
    meta.append(el('span', '', round.number ? `第 ${round.number} 轮` : round.title), el('span', '', stateLabel[round.status] ?? round.status));
    const ask = el('p', 'user-message', round.text);
    const reply = el('div', 'assistant-message');
    if (round.reference) reply.append(el('p', 'message-ref', `引用 · ${round.reference.label ?? round.reference.key}${round.reference.unresolved ? '（历史位置无法定位）' : ` · r${round.reference.revision}`}`));
    reply.append(el('p', '', round.answer));
    const stale = round.status === 'candidate' && (round.baseline?.hash !== data.working?.hash || round.baseline?.revision !== data.working?.revision);
    if (stale) reply.append(el('p', 'notice-inline', '候选已过期，可回看原差异。'));
    const links = el('div', 'turn-actions');
    links.append(button(round.status === 'confirmed' ? '查看确认回执' : '查看本轮修改', () => openRound(round.id), {className: 'link-button'}));
    if (round.status === 'clarification') {
      const sourceId = round.sources[0]?.id;
      const linked = data.rounds.findLast(item => item.key === 'contact' && item.sources?.some(source => source.id === sourceId));
      if (linked) links.append(button('定位关联修改', () => openRound(linked.id, {sourceId}), {className: 'link-button'}));
    }
    if (round.knowledgePin) links.append(button('知识依据', () => openDialog('固定工程知识', [el('p', '', `${round.knowledgePin.id} · ${round.knowledgePin.version}`),
      renderJson(round.knowledgePin), ...(round.status === 'clarification' ? [el('p', '', catalog.knowledge.rule.explanation), details('规则与检查引用', catalog.knowledge.rule)] : [])]), {className: 'link-button'}));
    reply.append(links);
    turn.append(meta, ask, reply);
    contents.push(turn);
  }
  messages.replaceChildren(...contents);
  messages.scrollTop = nearBottom ? messages.scrollHeight : top;
}
function showHistory(end) {
  const focused = document.activeElement;
  storeView({historyPageEnd: end < data.rounds.length ? data.rounds[end - 1]?.id : null});
  paintMessages();
  messages.scrollTop = view.historyPageEnd ? 0 : messages.scrollHeight;
  if (focused?.disabled) {
    const replacement = [historyEarlier, historyLater].find(button => !button.disabled);
    replacement?.focus({preventScroll: true});
  }
}
function snapshotParams(roundId, side) {return roundId ? {round: roundId, side} : {};}
function attach(frame, unit, selection, {intent = 'change', round: roundId = null, side = 'after'} = {}) {
  reference = {key: unit.key, revision: frame.working.revision, snapshotHash: frame.snapshotHash, roundId, side, selection};
  referenceIntent = intent;
  setChat(true);
  updateReference(unit.label || unit.id);
  if (intent === 'explain') fill(`请解释「${unit.label || unit.id}」。`);
  else composer.focus();
  if (dialog.open) dialog.close();
}
function updateReference(label) {
  const root = $('#reference');
  root.hidden = !reference;
  if (reference) root.replaceChildren(el('span', '', `${referenceIntent === 'explain' ? '解释' : '修改'} · ${label ?? reference.key} · r${reference.revision}`),
    button('清除', () => {reference = null; referenceIntent = null; updateReference();}, {className: 'link-button'}));
}
function trialSection(root, label, target) {
  const token = context();
  const query = target.comparison ? `?${new URLSearchParams(target)}` : '';
  const endpoint = api(`/trial${query}`);
  mountTrial(root, {label, target, project: projectId, cacheScope: target.comparison ? '' : data.working.revision,
    get: () => request(endpoint), post: (_, body) => request(endpoint, body),
    onObject: async (id, target) => {
      const side = target.side === 'old' ? 'before' : 'after';
      const result = await frame(snapshotParams(target.comparison, side)).catch(error);
      if (!result || !current(token)) return;
      const object = result.objects.find(item => item.id === id && item.kind === 'action');
      if (object) attach(result, object, '', {round: target.comparison, side});
    }, onStatus: message => {if (current(token)) info(message, 'error');}});
}
function paintIntro() {
  const intro = el('section', 'intro');
  const lead = el('div', 'intro-copy');
  lead.append(el('p', 'eyebrow', '销售履约'), el('h1', '', '从一句业务需求开始'),
    el('p', '', '提出需求，试用原型，再通过对话明确发货和应收规则。每轮修改都能回到同一份 DSL 和可执行场景。'));
  const line = el('ol', 'business-flow');
  for (const name of ['销售接单', '实物库存', '登记发货', '应收明细']) line.append(el('li', '', name));
  const starter = el('div', 'starter');
  starter.append(el('blockquote', '', data.guideSteps[0].text), button('填入需求', () => fill(data.guideSteps[0].text), {className: 'primary'}));
  intro.append(lead, line, starter);
  main.replaceChildren(intro);
}
function paintPrototype() {
  const split = view.comparison && data.rounds.find(round => round.id === view.comparison);
  const header = el('header', 'hero-compact');
  const text = el('div');
  text.append(el('h1', '', split ? '旧新原型对照' : '销售履约原型'), el('p', 'muted', split ? split.title : '接单、补货、发货与财务应收明细'));
  header.append(text);
  if (split) header.append(button('返回工作版', () => setView({comparison: null, main: 'prototype'})));
  else if (data.open.some(hole => hole.id === 'hole.shipment.partial')) header.append(el('span', 'tag warm', 'AI 暂定 · 整单发货'));
  const grid = el('div', split ? 'prototype-grid comparing' : 'prototype-grid');
  const sides = split ? [['旧版', {comparison: split.id, side: 'old'}], ['候选版', {comparison: split.id, side: 'new'}]] : [['工作版', {}]];
  for (const [label] of sides) grid.append(el('section', 'trial', '原型准备中…'));
  main.replaceChildren(header, grid);
  for (const [index, [label, target]] of sides.entries()) trialSection(grid.children[index], label, target);
}
function jsonFile(name, content) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(content, null, 2) + '\n'], {type: 'application/json'}));
  const link = el('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function browserFor(frameResult, params = {}) {
  const wrap = el('div', 'dsl-browser');
  const index = el('aside', 'object-index');
  const select = el('select');
  select.setAttribute('aria-label', 'DSL 对象类型');
  const list = el('div', 'object-list');
  const detail = el('section', 'object-detail');
  let selected = frameResult.objects.find(item => item.key === view.objectKey) ?? frameResult.objects.find(item => item.kind === 'action');
  let filter = selected?.kind ?? 'action';
  const groups = [...new Set(frameResult.objects.map(item => item.kind))];
  for (const kind of groups) {const option = el('option', '', objectKindLabel[kind] ?? kind); option.value = kind; select.append(option);}
  select.value = filter;
  function show() {
    const options = frameResult.objects.filter(object => object.kind === filter);
    list.replaceChildren(...options.map(object => {
      const pick = button(object.label || object.id, () => {selected = object; storeView({objectKey: object.key}); show();});
      pick.setAttribute('aria-pressed', String(object.key === selected?.key));
      pick.title = object.id;
      return pick;
    }));
    if (!selected) return;
    const head = el('div', 'section-line');
    const identity = el('div');
    identity.append(el('h2', '', selected.label || selected.id), el('code', 'muted', selected.id));
    const actions = el('div', 'inline-actions');
    for (const [label, intent] of [['解释', 'explain'], ['提出修改', 'change']]) {
      let selectedText = '';
      const action = button(label, () => attach(frameResult, selected, selectedText || document.getSelection()?.toString() || '', {intent, ...params}));
      action.addEventListener('pointerdown', () => {selectedText = document.getSelection()?.toString() ?? '';});
      actions.append(action);
    }
    head.append(identity, actions);
    const pointer = el('p', 'pointer-line', `${selected.location?.document ?? 'space'}${selected.location?.path ?? ''}`);
    detail.replaceChildren(head, pointer, renderJson(selected.object));
  }
  select.addEventListener('change', () => {filter = select.value; selected = frameResult.objects.find(item => item.kind === filter); show();});
  index.append(select, list);
  wrap.append(index, detail);
  show();
  return wrap;
}
async function paintDsl(generation) {
  const params = view.document ?? {};
  main.replaceChildren(el('p', 'muted', '正在读取固定 DSL…'));
  const token = context();
  try {
    const result = await frame(params);
    if (!current(token) || generation !== mainGeneration || !result) return;
    const title = el('header', 'hero-compact');
    const text = el('div');
    const label = params.round ? (params.side === 'before' ? '历史基线 DSL' : '历史候选 DSL') : params.revision ? '历史工作版 DSL' : '工作版 DSL';
    text.append(el('h1', '', label), el('p', 'muted', `r${result.working.revision} · ${result.specIdentity?.specHash.slice(0, 16) ?? '未通过编译'}`));
    const actions = el('div', 'inline-actions');
    if (params.round || params.revision) actions.append(button('回到当前 DSL', () => setView({document: null})));
    actions.append(button('完整 JSON', () => openDialog('完整快照', [details('Space · 类型化需求空间', result.space),
      ...(result.specification ? [details('Specification · 确定执行规格', result.specification)] : []), details('内容身份', {snapshotHash: result.snapshotHash, specification: result.specIdentity}),
      button('下载快照', () => jsonFile(`rdl-r${result.working.revision}.json`, {space: result.space, specification: result.specification, specificationIdentity: result.specIdentity}))])));
    title.append(text, actions);
    main.replaceChildren(title, browserFor(result, params));
  } catch (issue) {if (generation === mainGeneration && current(token)) error(issue);}
}
function paintMain() {
  const generation = ++mainGeneration;
  if (!data) return;
  main.hidden = Boolean(view.expanded && view.drawer !== false && review);
  if (main.hidden) return;
  if (!data.working) paintIntro();
  else if (view.main === 'dsl') paintDsl(generation);
  else paintPrototype();
}

function showSnapshot(params, unit) {
  setView({main: 'dsl', document: params, objectKey: unit.key, expanded: false});
}
function roundExplanation(item, stale) {
  if (stale) return '候选基于旧工作版。历史差异与试用仍可查看。';
  if (item.status === 'adopted') return `已采用为工作版 r${item.receipt.working.revision}。${item.answer}`;
  if (item.status === 'created') return '从空基线形成首版。单仓、单商品、整单和首版权限属于暂定方案。';
  return item.answer;
}
function paintDrawer() {
  drawer.hidden = !review || view.drawer === false;
  if (drawer.hidden) return;
  drawer.classList.toggle('expanded', Boolean(view.expanded));
  const item = data.rounds.find(round => round.id === review.round.id) ?? review.round;
  const local = view.reviewState ?? {};
  const stale = item.status === 'candidate' && (item.baseline?.hash !== data.working?.hash || item.baseline?.revision !== data.working?.revision);
  const canAdopt = item.status === 'candidate' && !stale;
  const showingReceipt = Boolean(local.receipt && review.adoption);
  const chosenChange = showingReceipt ? review.adoption : review.change;
  const snapshotFor = side => showingReceipt
    ? (side === 'before' ? snapshotParams(item.id, 'after') : {revision: item.receipt.working.revision})
    : snapshotParams(item.id, side);
  const generation = reviewGeneration;
  renderDslReview(drawerContent, {change: chosenChange, title: showingReceipt ? '采用时记录的决定' : item.title,
    summary: roundExplanation(item, stale), state: {...local, expanded: view.expanded}, pending: Boolean(busy),
    onState: next => {storeView({reviewState: next}); paintDrawer();},
    onCompare: review.canCompare ? () => setView({main: 'prototype', comparison: item.id, expanded: false}) : null,
    onAdopt: canAdopt ? () => mutate('adopt', {roundId: item.id}) : null,
    onDiscard: canAdopt ? () => mutate('discard', {roundId: item.id}) : null,
    onExpand: () => setView({expanded: !view.expanded}),
    onClose: () => {
      setView({expanded: false, drawer: false});
      $('#review-entry').focus();
    },
    onFull: (side, _location, unit) => showSnapshot(snapshotFor(side), unit),
    onReference: async (unit, side, selection) => {
      const token = context();
      const params = snapshotFor(side);
      try {
        const result = await frame(params);
        if (result && current(token) && generation === reviewGeneration) attach(result, unit, selection, params);
      } catch (issue) {if (current(token) && generation === reviewGeneration) error(issue);}
    },
    onRelated: async linked => {
      const token = context();
      const params = snapshotFor('after');
      const result = await frame(params).catch(issue => {if (current(token) && generation === reviewGeneration) error(issue);});
      if (!result || !current(token) || generation !== reviewGeneration) return;
      if (linked.kind === 'scenario') {
        const scenario = result.specification?.scenarios.find(scenario => scenario.id === linked.id);
        if (scenario) return paintScenario(scenario, sameSpec(result.specIdentity, data.check?.specification) ? data.check : null);
      }
      const object = result.objects.find(object => object.id === linked.id && object.kind === linked.kind);
      if (object) showSnapshot(params, object);
    },
    emptyText: item.status === 'confirmed' ? '确认固定本期包。本轮工作 DSL 保持。' : '本轮 DSL 未变化。',
  });
  const tools = el('div', 'drawer-extras');
  if (item.reference) tools.append(button('查看原引用', () => openDialog('固定对象引用', [el('p', '', review.referenceLocation === 'historical-only' ?
    '按历史快照保留。当前工作版无法映射该稳定 ID。' : '原对象引用随版本固定。'), renderJson(item.reference)])));
  if (review.adoption) tools.append(button(local.receipt ? '返回候选差异' : '查看采用回执与决定', () => {
    storeView({reviewState: {...local, receipt: !local.receipt, key: null, path: null, sourceId: 'all'}});
    paintDrawer();
  }));
  if (review.diagnostics.length) tools.append(button('检查诊断', () => openDialog('候选检查诊断', [renderDiagnostics(review.diagnostics)])));
  if (item.status === 'failed' && item.key === 'failure') tools.append(button('运行修复', () => mutate('repair', {roundId: item.id}), {className: 'primary', disabled: Boolean(busy)}));
  if (review.migration) tools.append(button('三方比较与重检', () => paintMigration(review.migration)));
  if (item.attempts?.length) tools.append(button('尝试记录', () => openDialog('编译与修复尝试', [renderJson(item.attempts),
    ...item.attempts.filter(attempt => attempt.recheck).map(attempt => button('读取修复后检查', () => showCheck(attempt.recheck)))])));
  if (item.status === 'confirmed') tools.append(button('确认回执与下载', paintRelease));
  if (item.status === 'adopted' && item.receipt.working.revision < data.working.revision) tools.append(button('以此规格建立新修订', () => {
    openDialog('恢复历史规格', [el('p', '', `以 r${item.receipt.working.revision} 为内容建立新的工作修订，并开启该修订的试用世界。`),
      button('恢复为新工作修订', async () => {dialog.close(); await mutate('restore', {revision: item.receipt.working.revision});}, {className: 'primary'})]);
  }));
  if (item.status === 'created' && item.candidate.revision < data.working.revision) tools.append(button('恢复首版为新修订', () => {
    openDialog('恢复首版', [el('p', '', '从首版规格建立新的工作修订，并开启该修订的试用世界。'),
      button('恢复为新工作修订', async () => {dialog.close(); await mutate('restore', {revision: 1});}, {className: 'primary'})]);
  }));
  drawerTools.replaceChildren(...tools.children);
  drawerTools.hidden = !drawerTools.children.length;
}
async function openRound(id, {keep = false, auto = false, sourceId} = {}) {
  const token = context();
  const generation = ++reviewGeneration;
  if (!keep) storeView({roundId: id, drawer: true, expanded: false, reviewState: {sourceId}});
  try {
    const next = await request(api(`/rounds/${id}`));
    if (!current(token) || generation !== reviewGeneration) return;
    review = next;
    paintChrome();
    if (keep && view.expanded) paintMain();
    paintDrawer();
    if (!auto && !keep && innerWidth <= 840) drawer.scrollIntoView({block: 'nearest'});
  } catch (issue) {if (current(token) && generation === reviewGeneration) error(issue);}
}
const sameSpec = (left, right) => Boolean(left?.specHash) && left.specHash === right?.specHash;
const shortHash = hash => hash ? hash.slice(0, 12) : '—';
const download = release => {
  const link = el('a', 'download-link', '下载完整需求包');
  link.href = api(`/packages/${release.id}`);
  link.download = `${release.id}.json`;
  return link;
};
function paintRelease() {
  if (!data?.working) return;
  const {currentRelease, decided, open, cases, check, guide} = data;
  const head = el('div', 'release-overview');
  head.append(el('p', 'eyebrow', `工作版 r${data.working.revision}`), el('h3', '', currentRelease ? '本期规格已固定' : '审阅本期销售切片'), el('p', '', data.scope));
  const scope = el('div', 'release-grid');
  const decisions = el('section', 'release-area');
  decisions.append(el('h3', '', '决定与暂定项'));
  for (const item of decided) decisions.append(el('p', '', item.note));
  for (const item of open) decisions.append(el('p', 'notice-inline', `待决定 · ${item.title}`));
  if (!open.length) decisions.append(el('p', 'muted', '首版单商品、单仓库与整数件数由本期范围一并确认。'));
  const access = el('section', 'release-area');
  access.append(el('h3', '', '查询权限'), el('p', '', `订单、发货 · 销售、仓库${guide.key !== 'scope' ? '（当前规则）' : ''}`), el('p', '', '应收 · 财务'));
  scope.append(decisions, access);
  const scenarioList = el('section', 'release-area');
  const title = el('div', 'section-line');
  title.append(el('h3', '', `验收场景 · ${cases.length} 项`));
  if (cases.length) title.append(button('运行场景', async () => {await mutate('verify');}, {className: 'soft', disabled: Boolean(busy)}));
  scenarioList.append(title);
  if (!cases.length) scenarioList.append(el('p', 'muted', '随第 5 轮保存本期场景与预期。'));
  else {
    scenarioList.append(el('p', check?.passed ? 'success' : 'muted', check ? `${check.passed ? '场景通过' : '检查未通过'} · ${check.count} 项 · ${shortHash(check.specification.specHash)}` : '预期已保存 · 待执行'));
    const list = el('div', 'scenario-list');
    for (const scenario of cases) {
      const row = el('div', 'scenario-row');
      row.append(el('span', '', scenario.name), button('预期与实际', () => paintScenario(scenario, check)));
      list.append(row);
    }
    scenarioList.append(list);
    if (check) scenarioList.append(button('查看完整执行报告', () => showCheck(check), {className: 'link-button'}));
  }
  const limits = el('section', 'release-area');
  limits.append(el('h3', '', '知识与后续验证'), el('p', '', data.knowledge ? `固定知识 · ${data.knowledge.pin.id} ${data.knowledge.pin.version} · 回放 ${data.knowledge.verification.scenarioRuns} 次` : '随场景轮采用固定知识。'),
    el('p', 'muted', '生产持久化、真实并发、性能和会计集成待实际系统验证。'));
  const actions = el('section', 'release-area');
  if (currentRelease) {
    actions.append(el('h3', '', '已确认的需求包'), el('code', 'hash-line', currentRelease.id), el('code', 'hash-line', currentRelease.hash), download(currentRelease));
  } else {
    const reviewInput = el('input');
    const confirmation = button('确认本期需求', async () => {await mutate('confirm', {authorized: true});}, {className: 'primary', disabled: true});
    const label = el('label', 'check-label');
    reviewInput.type = 'checkbox';
    reviewInput.disabled = !check?.passed || guide.key !== 'scope' || Boolean(busy);
    label.append(reviewInput, el('span', '', '我已审阅当前范围、原话映射、权限和验收预期。'));
    reviewInput.addEventListener('change', () => {confirmation.disabled = !reviewInput.checked;});
    actions.append(details('来源与语义映射', null));
    const sourceDetails = actions.lastChild;
    sourceDetails.addEventListener('toggle', async () => {
      if (!sourceDetails.open || sourceDetails.querySelector('.source-inspection')) return;
      const token = context();
      const result = await frame().catch(error);
      if (!result?.specification || !current(token)) return;
      sourceDetails.querySelector('pre')?.remove();
      const inspection = el('div', 'source-inspection');
      for (const source of result.space.sources.filter(source => source.kind === 'user_stated')) inspection.append(el('p', '', source.text));
      inspection.append(details('类型化语义计划', result.specification.semanticPlans));
      sourceDetails.append(inspection);
    });
    actions.append(label, confirmation);
  }
  const versions = el('div', 'historical-releases');
  for (const release of data.releases.filter(release => release.id !== currentRelease?.id)) {
    const item = el('div', 'historical-release');
    item.append(el('span', '', `历史确认 · r${release.working.revision}`), download(release));
    versions.append(item);
  }
  openDialog('本期规格', [head, scope, scenarioList, limits, actions, ...(versions.children.length ? [versions] : [])]);
}
async function showCheck(check) {
  const token = context();
  try {
    const evidence = await request(api(`/checks/${check.id}`));
    if (!current(token)) return;
    openDialog('场景执行报告', [el('p', '', `${check.label} · ${check.passed ? '通过' : '未通过'} · ${check.count} 项`),
      el('code', 'hash-line', check.specification.specHash), details('原始结果与断言', evidence.report),
      button('下载执行报告', () => jsonFile(`${check.id}.json`, evidence))]);
  } catch (issue) {if (current(token)) error(issue);}
}
async function paintScenario(scenario, check) {
  const token = context();
  const expected = el('div', 'scenario-half');
  expected.append(el('h3', '', '已保存预期'), details('初态、输入、角色与预期 JSON', scenario));
  const actual = el('div', 'scenario-half');
  actual.append(el('h3', '', '实际执行'), el('p', 'muted', check ? '正在读取对应执行证据…' : '该场景待执行。'));
  const pair = el('div', 'scenario-compare');
  pair.append(expected, actual);
  openDialog(scenario.name, [el('code', 'hash-line', scenario.id), pair, button('返回本期规格', paintRelease)]);
  if (!check) return;
  try {
    const report = await request(api(`/checks/${check.id}`));
    if (!current(token) || !actual.isConnected) return;
    const result = report.report.scenarios.find(item => item.id === scenario.id);
    actual.replaceChildren(el('h3', '', '实际执行'), ...(result ? [el('p', '', result.steps.every(step => step.assertions.every(item => item.passed)) ? '断言全部通过' : '有断言未通过'),
      ...result.steps.map(step => el('p', 'muted', `${step.id} · ${step.status} · ${step.assertions.filter(item => item.passed).length}/${step.assertions.length} 断言`)),
      details('实际结果与断言 JSON', result), el('code', 'hash-line', check.specification.specHash)] : [el('p', 'muted', '这次执行未涵盖该历史场景。')]));
  } catch (issue) {if (current(token) && actual.isConnected) actual.append(el('p', 'notice-inline', issue.message));}
}
function paintMigration(migration) {
  const three = el('div', 'migration-grid');
  for (const [title, value] of [['旧知识', migration.oldPin], ['新知识', migration.newPin], ['项目决定', migration.effectiveDecisions]]) {
    const box = el('section', 'release-area');
    box.append(el('h3', '', title), renderJson(value));
    three.append(box);
  }
  openDialog('知识三方比较', [three, el('p', 'notice-inline', '历史连续性和跨记录关联回读需要补充项目证据。升级候选等待处理，当前知识版本保持。'),
    details('计算得到的贡献变化与未解决义务', {impact: migration.impact, residual: migration.residual, status: migration.status}),
    button(`查看重检 · ${migration.recheck.passed ? '通过' : '失败'} · ${migration.recheck.count} 个已有场景`, () => showCheck(migration.recheck))]);
}

function paint({preserveMain = false} = {}) {
  if (!data) return;
  paintChrome(); paintGuide(); paintMessages();
  if (!preserveMain) paintMain();
  paintDrawer();
}
const workProgress = {send: '正在解释离线来源、组合并校验规格…', adopt: '正在检查基线并保存采用回执…', verify: '正在隔离执行已保存的场景…',
  confirm: '正在核对当前场景并固定完整需求包…', knowledge: '正在比较两个固定知识版本并重检…', repair: '正在修复并重新编译…'};
async function mutate(action, params = {}, replay = null) {
  if (!data || busy) return;
  const token = context();
  const generation = reviewGeneration;
  const renderedView = mainGeneration;
  const working = data.working;
  const body = replay ?? {action, projectId, requestId: crypto.randomUUID(), working, ...params};
  busy = body.requestId;
  uncertain = null;
  info(workProgress[action] ?? '正在保存…');
  paintChrome(); paintGuide(); paintDrawer();
  if (['verify', 'confirm'].includes(action) && dialog.open) paintRelease();
  try {
    const response = await request(api('/change'), body);
    if (!current(token) || response.state.projectId !== projectId || busy !== body.requestId) return;
    data = response.state;
    const {outcome} = response;
    if (action === 'send' && composer.value.trim() === body.text) {
      composer.value = '';
      reference = null;
      referenceIntent = null;
      updateReference();
    }
    busy = null;
    const readingSameView = generation === reviewGeneration && renderedView === mainGeneration;
    if (readingSameView && ['restore', 'adopt'].includes(action)) {
      storeView({comparison: null, main: 'prototype', document: null});
    }
    if (action === 'send' && !composer.value.trim() && generation === reviewGeneration) storeView({historyPageEnd: null});
    paint({preserveMain: !readingSameView && (Boolean(view.document) || Boolean(view.comparison))});
    if (outcome.round && readingSameView && (action !== 'send' || !composer.value.trim())) {
      await openRound(outcome.round.id, {auto: true});
    } else if (review && outcome.round?.id === review.round.id) await openRound(review.round.id, {keep: true});
    if (!current(token) || busy) return;
    info(outcome.check ? (outcome.check.passed ? `检查通过 · ${outcome.check.count} 个场景` : '检查有失败项。') :
      outcome.release ? '本期规格已确认，可以下载。' : outcome.round ? (stateLabel[outcome.round.status] ?? '') : '已保存。');
    if (['verify', 'confirm'].includes(action) && dialog.open) paintRelease();
  } catch (issue) {
    if (!current(token) || busy !== body.requestId) return;
    if (!issue.status) uncertain = body;
    if (issue.status === 409) {
      const recovered = await request(api('', token.projectId)).catch(() => null);
      if (!current(token) || busy !== body.requestId) return;
      if (recovered?.projectId === projectId) {
        data = recovered;
        paint({preserveMain: Boolean(view.document) || Boolean(view.comparison)});
      }
      if (review) await openRound(review.round.id, {keep: true});
      if (!current(token) || busy !== body.requestId) return;
    }
    busy = null;
    paintChrome(); paintGuide(); paintDrawer();
    error(issue);
    if (uncertain) status.append(' ', button('重试同一请求', () => mutate(uncertain.action, {}, uncertain)));
  } finally {if (current(token) && busy === body.requestId) {busy = null; paintChrome();}}
}

$('#new-project').addEventListener('click', newProject);
$('#projects').addEventListener('change', event => selectProject(event.target.value));
$('#prototype-tab').addEventListener('click', () => setView({main: 'prototype', expanded: false}));
$('#dsl-tab').addEventListener('click', () => setView({main: 'dsl', document: null, expanded: false}));
$('#open-chat').addEventListener('click', () => {setChat(true); composer.focus();});
$('#close-chat').addEventListener('click', () => {setChat(false); $('#open-chat').focus();});
$('#release-entry').addEventListener('click', paintRelease);
$('#review-entry').addEventListener('click', () => {
  const target = view.roundId ?? data?.rounds.at(-1)?.id;
  if (target) {storeView({drawer: true}); openRound(target, {keep: true});}
});
$('#chat-form').addEventListener('submit', event => {
  event.preventDefault();
  const text = composer.value.trim();
  if (text) mutate('send', {text, intent: referenceIntent ?? 'change', ...(reference ? {reference} : {})});
});
composer.addEventListener('keydown', event => {if (event.key === 'Enter' && event.ctrlKey) {event.preventDefault(); $('#chat-form').requestSubmit();}});

request('/api/evolution').then(async result => {
  catalog = result;
  const selected = new URLSearchParams(location.search).get('project');
  if (catalog.projects.some(project => project.projectId === selected)) await selectProject(selected);
  else if (catalog.projects.length) await selectProject(catalog.projects[0].projectId);
  else await newProject();
}).catch(error);
