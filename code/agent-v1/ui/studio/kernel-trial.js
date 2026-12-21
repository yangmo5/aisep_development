import { label, recordLabel } from './kernel-understanding.js';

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

export function mountKernelTrial({ root, kernel, base, tr, api, refresh, onReference, project }) {
  const { session, actors, current, preview } = kernel;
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
  const draftRoot = `aisep.kernel.draft.${encodeURIComponent(project)}.${encodeURIComponent(kernel.working?.hash || `v${current.number}`)}`;
  const draftKey = actorId => `${draftRoot}.${encodeURIComponent(actorId)}`;
  function readDraft(actorId) {
    try {
      const value = sessionStorage.getItem(draftKey(actorId));
      const draft = value ? JSON.parse(value) : null;
      return draft?.version === 1 && draft.controls && typeof draft.controls === 'object' ? draft : null;
    } catch { return null; }
  }
  function writeDraft(actorId, draft) {
    if (!draft || draft.version !== 1 || !draft.controls || typeof draft.controls !== 'object') return;
    try {
      const value = JSON.stringify(draft);
      if (value.length <= 120000) sessionStorage.setItem(draftKey(actorId), value);
    } catch { /* Draft recovery is best effort and must never block the trial. */ }
  }
  function clearDraft(actorId) { try { sessionStorage.removeItem(draftKey(actorId)); } catch {} }
  function clearDrafts() {
    try {
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const key = sessionStorage.key(i);
        if (key?.startsWith(`${draftRoot}.`)) sessionStorage.removeItem(key);
      }
    } catch {}
  }
  const labels = (preview ?? current).labels;
  const term = (group, id) => (zh && labels?.[group]?.[id]) || label(id, zh);
  const titleFor = id => {
    const role = id.slice(0,-2);
    return term('roles',role) + (zh ? id.endsWith('-1') ? '甲' : '乙' : ' ' + id.at(-1));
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
  const request = (method, payload) => api(base + '/kernel', { method: 'POST', body: { ...payload, method, session, actor: actor.value } });
  function setReference(value) { reference = value; onReference(); }
  function toggle(active) {
    picking = active;
    select.setAttribute('aria-pressed', String(active));
    select.textContent = active ? tr('取消选择','Cancel selection') : tr('选择元素','Select element');
    notice.textContent = active ? tr('点选一条记录或用 Tab 和回车引用，按 Esc 取消。','Click a record or press Tab and Enter to quote it. Esc cancels.') : '';
    frame?.contentWindow?.postMessage({ type:'aisep:pick', active }, '*');
  }
  function load() {
    toggle(false);
    setReference(null);
    frame?.remove();
    frame = node('iframe');
    frame.dataset.kernelFrame = session;
    frame.title = tr('试用原型','Trial prototype');
    frame.sandbox = 'allow-scripts';
    frame.addEventListener('load', () => {
      frame?.contentWindow?.postMessage({ type: 'aisep:draft:restore', draft: readDraft(actor.value) }, '*');
    }, { once: true });
    frame.src = base + '/kernel-frame?session=' + encodeURIComponent(session);
    host.append(frame);
  }
  async function receive(event) {
    if (event.origin !== 'null' || !frame || event.source !== frame.contentWindow) return;
    const { type, seq, method, entity, id, input } = event.data ?? {};
    const source = event.source;
    const active = () => !destroyed && source === frame.contentWindow;
    if (type === 'aisep:draft:ready') {
      frame.contentWindow?.postMessage({ type: 'aisep:draft:restore', draft: readDraft(actor.value) }, '*');
      return;
    }
    if (type === 'aisep:draft') {
      writeDraft(actor.value, event.data.draft);
      return;
    }
    if (type === 'aisep:picked' && picking) {
      toggle(false);
      if (!entity) return;
      try {
        const ref = await request('select', { entity, id });
        if (active()) setReference({ ...ref, quote: recordLabel(ref, zh, labels) });
      } catch (e) { if (active()) notice.textContent = e.message; }
      return;
    }
    if (type !== 'aisep:request' || !Number.isSafeInteger(seq) || !['caps','query','command'].includes(method)) return;
    const respond = result => { if (active()) source.postMessage({ type:'aisep:response', seq, ...result }, '*'); };
    if (method === 'command' && picking) return respond({ code:'PICKING' });
    try {
      const value = await request(method, { id, input, requestId: crypto.randomUUID() });
      if (active() && method === 'command' && value.status === 'ok') {
        setReference(null);
        clearDraft(actor.value);
        source.postMessage({ type: 'aisep:draft:clear' }, '*');
      }
      respond(value.status && value.status !== 'ok' ? { code: value.code } : { value });
    } catch (e) { respond({ code: e.code || 'HOST_UNAVAILABLE' }); }
  }
  async function apply(method, confirmed = false) {
    if (pending) return;
    pending = true;
    try {
      const view = await request(method, { confirmed });
      if (!destroyed) {
        if (['preview', 'discard', 'adopt', 'reset'].includes(method)) clearDrafts();
        refresh(view);
      }
    } catch (e) { if (!destroyed) notice.textContent = e.message; }
    finally { pending = false; }
  }
  const select = control('select', '', () => toggle(!picking));
  actor.addEventListener('change', () => { sessionStorage.setItem(stored, actor.value); load(); });
  tools.append(node('span', tr('试用身份','Try as')), actor, select);
  host.append(tools);
  if (preview) {
    const banner = node('section', null, 'kernel-impact');
    const { layoutChanged, clearedRows, preservedRows, visibility } = preview;
    const clears = layoutChanged && preservedRows === undefined;
    const title = preservedRows !== undefined ? tr(`预览 · 保留 ${preservedRows} 条试用记录`, `Preview · Keep ${preservedRows} trial records`)
      : clears ? tr(`结构变化，采用后将清空 ${clearedRows} 条试用记录。`, `Layout changed. Adopting clears ${clearedRows} trial records.`)
      : tr(`预览 · 保留 V${current.number} 的试用记录`, `Preview · Keep records from V${current.number}`);
    banner.append(node('strong', title), node('small', tr('预览中的试填不会带回工作版。','Preview entries stay in this copy.')));
    if (!clears) {
      const details = node('details');
      details.append(node('summary', tr('各身份的可见范围变化','Visibility by identity')));
      for (const row of visibility) {
        const delta = [row.added.length && `+ ${row.added.join(', ')}`,row.removed.length && `− ${row.removed.join(', ')}`].filter(Boolean);
        details.append(node('div', `${titleFor(row.actor)} · ${term('entities',row.entity)} · ${delta.join(' / ') || tr('不变','Unchanged')}`));
      }
      banner.append(details);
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
    const reset = control('reset', tr('重置试用数据','Reset trial data'), () => { prompt.hidden = false; cancel.focus(); });
    const cancel = control('cancel', tr('取消','Cancel'), () => { prompt.hidden = true; reset.focus(); });
    prompt.append(node('span', tr('清空所有身份的试用记录？业务版本会保留。','Clear trial data for everyone? Versions will be kept.')), cancel,
      control('confirm-reset', tr('确认重置','Confirm reset'), () => apply('reset', true)));
    tools.append(reset);
    if (kernel.canPreview) tools.append(control('preview', tr('重新预览','Preview again'), () => apply('preview')));
    host.append(prompt);
  }
  host.append(notice);
  window.addEventListener('message', receive);
  load();
  return { reference: () => reference, destroy() { destroyed = true; window.removeEventListener('message', receive); host.remove(); } };
}
