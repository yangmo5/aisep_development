import { trialLocator } from './kernel-locate.js';
import { trialDrafts } from './kernel-drafts.js';
import { label, recordLabel } from './kernel-understanding.js';
import { term as displayTerm } from '../shared/kernel-vocabulary.js';

const inFlightCommands = new Set();
const node = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (cls) el.className = cls;
  return el;
};
function control(id, text, click) {
  const button = node('button', text, 'btn small ghost');
  button.type = 'button';
  button.dataset.testid = `kernel-${id}`;
  button.addEventListener('click', click);
  return button;
}

export function trialIdentity(name, id, zh) {
  const suffix=id.match(/-(\d+)$/u)?.[1];
  if (!suffix) return name;
  if (/^(?:你|您|我|自己|本人|你们|我们|you|me|i|myself)$/iu.test(name)) {
    const role=label(id.slice(0,-suffix.length-1),zh);
    const title=/^(?:you|me|i|myself|user)$/iu.test(role) ? (zh ? '用户' : 'User') : role;
    return `${title} ${suffix}`;
  }
  return name+(zh && suffix==='1' ? '甲' : zh && suffix==='2' ? '乙' : ` ${suffix}`);
}

function queryActorAliases(contract, id, rows, actorNames) {
  if (!actorNames?.size || !Array.isArray(rows)) return;
  const query = contract.queries.find(query => query.id === id);
  if (!query) return;
  const entity = contract.entities.find(entity => entity.id === query.entity);
  const fields = query.fields.filter(field => field === '_createdBy' ||
    entity?.fields.some(spec => spec.id === field && spec.type === 'actor'));
  if (!fields.length) return;
  const entries = [];
  for (const row of rows) {
    if (!Number.isSafeInteger(row._id) || row._id < 1) continue;
    for (const field of fields) {
      if (!Object.hasOwn(row, field) || typeof row[field] !== 'string') continue;
      const value = row[field], name = actorNames.get(value);
      if (name && name !== value) entries.push({ id:row._id, field, value, name });
    }
  }
  return { entity:query.entity, entries };
}

export function mountKernelTrial({ root, kernel, base, tr, api, refresh, onReference, project, actorNames, onPicking, onResetClose, deferFrame = false, onFrameState }) {
  const { session, actors, current, preview, formDraftScope } = kernel;
  const host = node('section', null, 'kernel-host');
  root.replaceChildren(host);
  if (!current) {
    const tools = node('div', null, 'kernel-tools');
    const choice = node('select');
    choice.add(new Option(tr('未准备就绪','Not ready')));
    const pick = control('select', tr('选择元素','Select element'), () => {});
    const reset = control('reset', tr('重置试用数据','Reset trial data'), () => {});
    choice.disabled = pick.disabled = reset.disabled = true;
    tools.append(node('span', tr('试用身份','Try as')), choice, pick, reset);
    host.append(tools, node('p', tr('确认需求后，原型会显示在这里。','Your prototype will appear here once the requirements are clear.'), 'kernel-empty'));
    return {};
  }
  const zh = tr(true,false), stored = `aisep.kernel.actor.${project}`;
  const drafts = trialDrafts(project,kernel,sessionStorage);
  const { contract } = preview ?? current;
  let labels = (preview ?? current).labels;
  // Match a visible row to an actual successful read from this iframe. Keep
  // only parameters, never a second copy of the business records.
  const filtered=new Map(contract.queries.filter(q=>q.input?.length).map(q=>[q.id,q.entity]));
  const readFor=new Map();
  const term = (group, id) => displayTerm(labels,group,id,zh,displayTerm(current.labels,group,id,zh,label(id,zh)));
  const titleFor = id => {
    const role = id.replace(/-\d+$/u,'');
    return trialIdentity(term('roles',role),id,zh);
  };
  const tools = node('div', null, 'kernel-tools');
  const actor = node('select');
  actor.dataset.testid = 'kernel-actor';
  actor.setAttribute('aria-label', tr('试用身份','Trial identity'));
  for (const { id } of actors) actor.add(new Option(titleFor(id), id));
  const prior = sessionStorage.getItem(stored);
  if (actors.some(a => a.id === prior)) actor.value = prior;
  const notice = node('p', '', 'kernel-notice');
  notice.setAttribute('role', 'status');
  let frame, reference, picking = false, destroyed = false, pending = false;
  const locator = trialLocator({kernel, tr, term, actor:()=>actor.value,
    send:data=>frame.contentWindow.postMessage(data,'*'), say:text=>{notice.textContent=text;}});
  const request = (method, payload) => api(base + '/kernel', { method: 'POST', body: { ...payload, method, session, actor: actor.value } });
  function setReference(value) { reference = value; onReference(); }
  function toggle(active) {
    picking = active;
    onPicking?.(active);
    if (active) locator.cancel();
    select.setAttribute('aria-pressed', String(active));
    select.textContent = active ? tr('取消选择','Cancel selection') : tr('选择元素','Select element');
    notice.textContent = active ? tr('点选一条记录或用 Tab 和回车引用，按 Esc 取消。','Click a record or press Tab and Enter to quote it. Esc cancels.') : '';
    frame?.contentWindow?.postMessage({ type:'aisep:pick', active }, '*');
  }
  function load() {
    if (destroyed) return;
    onFrameState?.('loading');
    locator.reset();
    toggle(false);
    setReference(null);
    readFor.clear();
    frame?.remove();
    frame = node('iframe');
    frame.dataset.kernelFrame = session;
    frame.title = tr('试用原型','Trial prototype');
    frame.sandbox = 'allow-scripts';
    frame.src = base + '/kernel-frame?session=' + encodeURIComponent(session);
    host.append(frame);
  }
  function restoreDrafts(source, owner) {
    source.postMessage({type:'aisep:restore',entries:drafts.entries(owner)},'*');
  }
  async function receive(event) {
    if (destroyed || event.origin !== 'null' || !frame || event.source !== frame.contentWindow) return;
    const { type, seq, method, entity, id, input } = event.data ?? {};
    const source = event.source;
    const active = () => !destroyed && source === frame.contentWindow;
    const owner = actor.value;
    if (type === 'aisep:form-ready') {
      const input = drafts.pending(owner).filter(id=>!inFlightCommands.has(id)).slice(0,128);
      if (formDraftScope && input.length) {
        try {
          const {committed} = await request('draftReceipts',{input,formDraftScope});
          drafts.reconcile(owner,input,committed);
        } catch { /* Keep unconfirmed fields in tab storage until their receipts can be checked. */ }
      }
      if (!active()) return;
      restoreDrafts(source,owner);
      locator.ready();
      onFrameState?.('ready');
      return;
    }
    if (type === 'aisep:located') return locator.result(event.data);
    if (type === 'aisep:edit') {
      const {key,entry} = event.data;
      drafts.edit(owner,key,entry === undefined ? undefined : {...entry,editId:undefined});
      return;
    }
    if (type === 'aisep:picked' && picking) {
      toggle(false);
      if (!entity) return;
      try {
        const read=readFor.get(`${entity}:${id}`);
        const ref = await request('select', { entity, id, ...(read && {read}) });
        if (active()) setReference({ ...ref, quote: recordLabel(ref, zh, labels) });
      } catch (e) { if (active()) notice.textContent = e.message; }
      return;
    }
    if (type !== 'aisep:request' || !Number.isSafeInteger(seq) || !['caps','query','command'].includes(method)) return;
    const respond = result => { if (active()) source.postMessage({ type:'aisep:response', seq, ...result }, '*'); };
    if (method === 'command' && picking) return respond({ code:'PICKING' });
    const requestId = crypto.randomUUID();
    const isCommand = method === 'command';
    const finish = isCommand && drafts.submit(owner,id,input,formDraftScope ? requestId : undefined);
    if (isCommand) inFlightCommands.add(requestId);
    try {
      const value = await request(method, { id, input, requestId, ...(isCommand && formDraftScope && {formDraftScope}) });
      if (active() && method==='query' && value.status==='ok' && filtered.has(id)) {
        const read={query:id,input};
        for(const row of value.rows) if(Number.isSafeInteger(row._id)) readFor.set(`${filtered.get(id)}:${row._id}`,read);
      }
      if (finish) {
        const ok = value.status === 'ok';
        const keys = finish(ok);
        if (ok && active()) {
          setReference(null);
          source.postMessage({type:'aisep:forget',keys},'*');
        } else if (!ok && !active() && !destroyed && owner === actor.value) {
          restoreDrafts(frame.contentWindow,owner);
        }
      }
      const actorAliases = method === 'query' && value.status === 'ok'
        ? queryActorAliases(contract, id, value.rows, actorNames) : undefined;
      respond(value.status && value.status !== 'ok' ? { code: value.code } : { value, ...(actorAliases && { actorAliases }) });
    } catch (e) { respond({ code: e.code || 'HOST_UNAVAILABLE' }); }
    finally { if (isCommand) inFlightCommands.delete(requestId); }
  }
  async function apply(method, confirmed = false) {
    if (pending) return;
    pending = true;
    try {
      const view = await request(method, { confirmed });
      if (!destroyed) {
        if (method !== 'preview') drafts.clear(method !== 'discard' && !preview?.presentationOnly);
        refresh(view);
      }
    } catch (e) { if (!destroyed) notice.textContent = e.message; }
    finally { pending = false; }
  }
  const select = control('select', '', () => toggle(!picking));
  actor.addEventListener('change', () => { sessionStorage.setItem(stored, actor.value); load(); });
  // Studio renders its own compact toolbar. Both shells use the same identity event
  // and the same host for selection, drafts, reset confirmation and preview.
  if (onPicking) {
    tools.hidden = true;
    tools.append(actor);
  } else tools.append(node('span', tr('试用身份','Try as')), actor, select);
  let showReset;
  host.append(tools);
  if (preview) {
    const banner = node('section', null, 'kernel-impact');
    const { layoutChanged, clearedRows, preservedRows, visibility, actionImpact = [] } = preview;
    const clears = layoutChanged && preservedRows === undefined;
    const title = preview.presentationOnly ? tr(`界面预览 · 业务仍为 V${current.number}`,`Design preview · Business rules stay at V${current.number}`)
      : preservedRows !== undefined ? tr(`预览 · 保留 ${preservedRows} 条试用记录`, `Preview · Keep ${preservedRows} trial records`)
      : clears ? tr(`结构变化，采用后将清空 ${clearedRows} 条试用记录。`, `Layout changed. Adopting clears ${clearedRows} trial records.`)
      : tr(`预览 · 保留 V${current.number} 的试用记录`, `Preview · Keep records from V${current.number}`);
    banner.append(node('strong', title), node('small', tr('预览中的试填不会带回工作版。','Preview entries stay in this copy.')));
    if (!clears && !preview.presentationOnly) {
      const changes = node('div', null, 'kernel-impact-changes');
      changes.setAttribute('aria-live','polite');
      const effects = [ ...actionImpact, ...visibility.map(row=>({ ...row, added:row.added.length, removed:row.removed.length })) ]
        .filter(row=>row.added || row.removed || row.inputChange || row.unmeasured);
      function renderImpact() {
        const own = effects.filter(row=>row.actor===actor.value);
        const rest = effects.filter(row=>row.actor!==actor.value);
        changes.replaceChildren();
        if (own.length) {
          const group = node('div');
          group.dataset.impact = 'current';
          group.append(...own.map(renderEffect));
          changes.append(group);
        }
        if (rest.length) {
          const details = node('details');
          const n = new Set(rest.map(row=>row.actor)).size;
          details.append(node('summary',tr(`另有 ${n} 个身份受影响`, `Changes for ${n} other ${n===1?'identity':'identities'}`)), ...rest.map(renderEffect));
          changes.append(details);
        }
      }
      function renderEffect({ actor:id, entity, command, added, removed, needsInput, inputChange, unmeasured }) {
        const verb = command ? term('commands',command) : tr('查看','view');
        const object = term('entities',entity);
        const delta = [added && tr(`增加 ${added} 条`,`${added} more`), removed && tr(`减少 ${removed} 条`,`${removed} fewer`)].filter(Boolean).join(tr('、',', '));
        const change = command ? tr(`可选${object}${delta}`,`${delta} selectable records (${object})`)
          : tr(`可见${object}${delta}`,`${delta} visible records (${object})`);
        const line = node('p');
        line.append(node('b',`${titleFor(id)} · ${verb}`));
        if (unmeasured) line.append(node('span',unmeasured==='filter'
          ? tr(`${object}需按筛选条件查看，未比较可见条数`, `Visibility for ${object} depends on filters. Counts were not compared.`)
          : tr(`${object}未显示记录编号，无法逐条比较`, `No record IDs are available to compare ${object}.`)));
        if (delta) line.append(node('span',change));
        if (added && needsInput) line.append(node('small',tr('填好后再判断能否提交','Submission depends on the values you enter')));
        if (inputChange) {
          const {required,ready} = inputChange;
          const rows = n => `${n} ${n === 1 ? 'record' : 'records'}`;
          if (required) line.append(node('span',tr(`${required} 条${object}现在需要补填`,`${rows(required)} now require${required===1?'s':''} input`)));
          if (ready) line.append(node('span',tr(`${ready} 条${object}无需再补填`,`${rows(ready)} no longer need${ready===1?'s':''} input`)));
        }
        return line;
      }
      renderImpact();
      actor.addEventListener('change',renderImpact);
      banner.append(changes);
    }
    const actions = node('div', null, 'kernel-actions');
    const adopt = control('adopt', clears ? tr('清空并采用','Clear and adopt') : tr('采用','Adopt'), () => apply('adopt', clears));
    adopt.className = 'btn small primary';
    actions.append(control('discard', tr('放弃','Discard'), () => apply('discard')), adopt);
    banner.append(actions);
    host.append(banner);
  } else {
    const prompt = node('div', null, 'kernel-actions');
    prompt.hidden = true;
    showReset = () => { toggle(false); prompt.hidden = false; cancel.focus(); };
    const reset = control('reset', tr('重置试用数据','Reset trial data'), showReset);
    const cancel = control('cancel', tr('取消','Cancel'), () => { prompt.hidden = true; if (onResetClose) onResetClose(); else reset.focus(); });
    prompt.append(node('span', tr('清空所有身份的试用记录？业务版本会保留。','Clear trial data for everyone? Versions will be kept.')), cancel,
      control('confirm-reset', tr('确认重置','Confirm reset'), () => apply('reset', true)));
    if (!onPicking) tools.append(reset);
    if (!onPicking && kernel.canPreview) tools.append(control('preview', tr('重新预览','Preview again'), () => apply('preview')));
    host.append(prompt);
  }
  host.append(notice);
  window.addEventListener('message', receive);
  // The inspector can use the active identity before the first trial visit.
  // Preserve the same frame and its unsaved local UI across later visits.
  if (!deferFrame) load();
  return {
    showTrial() { if (!frame) load(); },
    reloadTrial: load,
    switchActor(id) {
      if (destroyed || actor.value===id || !actors.some(a=>a.id===id)) return;
      actor.value=id;
      actor.dispatchEvent(new Event('change', {bubbles:true}));
    },
    setPicking(active) { if (!destroyed && picking!==active) toggle(active); },
    showReset,
    reopen: () => !destroyed && kernel.canPreview && apply('preview'),
    refreshLabels(next) {
      labels=next;
      for (const option of actor.options) option.text=titleFor(option.value);
    },
    reference: () => reference,
    locate(ref) {
      if (destroyed) return;
      if (picking) toggle(false);
      locator.locate(ref);
    },
    destroy() { destroyed = true; window.removeEventListener('message', receive); host.remove(); },
  };
}
