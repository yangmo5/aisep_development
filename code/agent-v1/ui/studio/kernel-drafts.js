// This function is installed only in the Studio frame. Standalone applications never
// emit form data to the host. Restoring values dispatches no events and submits nothing.
export function trialFormAgent() {
  const selector = 'input,textarea,select,[contenteditable="true"]';
  const sensitive = /(?:^|\s)(?:off|one-time-code|current-password|new-password|cc-\S+)(?:$|\s)/iu;
  const allowed = new Set(['text','number','textarea','email','tel','url','search','date','datetime-local','time','week',
    'month','checkbox','radio','select-one','select-multiple','editable']);
  const drafts = new Map(), seen = new WeakSet();
  const notify = data => window.parent.postMessage(data, '*');
  function describe(el) {
    const type = el.type || 'editable';
    if (!allowed.has(type) || el.disabled || el.readOnly || el.closest('[data-aisep-private]') ||
        sensitive.test(el.autocomplete) || sensitive.test(el.form?.autocomplete)) return;
    const line = el.closest('[data-aisep-entity][data-aisep-id]');
    const area = el.closest('[data-aisep-command]');
    const group = area?.dataset.aisepCommand || '';
    const field = el.dataset.aisepInput || el.name || el.id || '';
    const row = line && [line.dataset.aisepEntity,line.dataset.aisepId];
    const form = group || el.form?.id || el.closest('section[id]')?.id || '';
    const key = JSON.stringify([row,form,field,type,el.dataset.aisepDraftKey || el.id || '',
      type === 'radio' || type === 'checkbox' ? el.value : null]);
    return {key,group,field,row,type};
  }
  // Never use the position in a list as identity. Ambiguous fields stay local to this page.
  function fields() {
    const result = new Map();
    for (const el of document.querySelectorAll(selector)) {
      const info = describe(el);
      if (info) result.set(info.key, result.has(info.key) ? null : {el,info});
    }
    return result;
  }
  function capture(event) {
    const el = event.target;
    if (!event.isTrusted || !el.matches?.(selector)) return;
    const info = describe(el);
    if (!info || fields().get(info.key)?.el !== el) return;
    const {type,key} = info;
    const value = type === 'editable' ? el.textContent : type === 'select-multiple' ? Array.from(el.selectedOptions,o=>o.value)
      : type === 'radio' || type === 'checkbox' ? el.checked : el.value;
    if (type === 'radio') {
      for (const [id,entry] of drafts) {
        if (entry.type === 'radio' && id !== key && entry.family === JSON.stringify([info.row,info.group,el.form?.id,el.name])) {
          drafts.delete(id);
          notify({type:'aisep:edit',key:id});
        }
      }
      info.family = JSON.stringify([info.row,info.group,el.form?.id,el.name]);
    }
    const entry = {...info,value};
    seen.add(el);
    drafts.set(key,entry);
    notify({type:'aisep:edit',key,entry});
  }
  function restore() {
    if (!drafts.size) return;
    for (const [key,control] of fields()) {
      if (!control || seen.has(control.el) || !drafts.has(key)) continue;
      const {el,info:{type}} = control;
      const {value} = drafts.get(key);
      if (type.startsWith('select-')) {
        const values = new Set(Array.isArray(value) ? value : [value]);
        if ([...values].some(v=>!Array.from(el.options).some(o=>o.value===v))) continue;
        for (const option of el.options) option.selected = values.has(option.value);
      } else if (type === 'editable') el.textContent = value;
      else if (type === 'checkbox' || type === 'radio') el.checked = value;
      else el.value = value;
      seen.add(el);
    }
  }
  window.addEventListener('input',capture,true);
  window.addEventListener('change',capture,true);
  window.addEventListener('message',event=>{
    if (event.source !== window.parent) return;
    if (event.data?.type === 'aisep:restore') {
      for (const entry of event.data.entries) if (!drafts.has(entry.key)) drafts.set(entry.key,entry);
      restore();
    }
    if (event.data?.type === 'aisep:forget') for (const key of event.data.keys) drafts.delete(key);
  });
  window.addEventListener('DOMContentLoaded',()=>{
    new MutationObserver(restore).observe(document.body,{childList:true,subtree:true});
    notify({type:'aisep:form-ready'});
  },{once:true});
}

// Project, business revision, trial copy and identity are all independent axes.
// Session storage is tab-local. Only a user's edits go here, never a query result.
export function trialDrafts(project,kernel,storage) {
  const prefix = `aisep.kernel.form.${encodeURIComponent(project)}:`;
  const area = prefix + (kernel.preview ? `preview.${kernel.session}` : `work.${kernel.current.number}.${kernel.working?.hash ?? ''}`) + '.';
  const key = actor => area + encodeURIComponent(actor);
  function read(actor) {
    try { return new Map(JSON.parse(storage.getItem(key(actor)) || '[]').map(entry=>[entry.key,entry])); }
    catch { return new Map(); }
  }
  function save(actor,values) {
    try {
      const raw = JSON.stringify([...values.values()]);
      if (!values.size || raw.length > 120000) storage.removeItem(key(actor));
      else storage.setItem(key(actor),raw);
    } catch { /* Unavailable tab storage must not block the trial. */ }
  }
  function edit(actor,id,entry) {
    if (typeof id !== 'string' || id.length > 2048) return;
    const values = read(actor);
    if (entry === undefined) values.delete(id);
    else {
      if (entry?.key !== id || !['string','boolean'].includes(typeof entry.value) &&
        !(Array.isArray(entry.value) && entry.value.every(v=>typeof v==='string'))) return;
      values.set(id,entry);
    }
    save(actor,values);
  }
  function submit(actor,id,input) {
    const command = (kernel.preview ?? kernel.current).contract.commands.find(op=>op.id===id);
    const submitted = [...read(actor).values()].filter(d => {
      if (d.group && d.group !== id) return false;
      if (d.row && (command?.target?.entity !== d.row[0] || String(input?.[command.target.by]) !== d.row[1])) return false;
      if (d.group && Object.hasOwn(input ?? {},d.field)) return true;
      const matches = v=>String(v)===String(d.value);
      return d.field ? Object.hasOwn(input ?? {},d.field) && matches(input[d.field]) : Object.values(input ?? {}).some(matches);
    });
    return () => {
      const values=read(actor), cleared=[];
      for (const d of submitted) {
        if (JSON.stringify(values.get(d.key)) !== JSON.stringify(d)) continue;
        values.delete(d.key);
        cleared.push(d.key);
      }
      save(actor,values);
      return cleared;
    };
  }
  function clear(all) {
    try {
      for (let i=storage.length-1;i>=0;i--) {
        const name=storage.key(i);
        if (name?.startsWith(all ? prefix : area)) storage.removeItem(name);
      }
    } catch { /* Best effort. */ }
  }
  return {entries:actor=>[...read(actor).values()],edit,submit,clear};
}
