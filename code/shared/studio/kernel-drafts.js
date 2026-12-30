export function trialRecordInputs(contract) {
  return contract.commands.map(({id,input,target})=>[id,{ target:target?.by,
    refs:(input ?? []).filter(field=>/^ref\(/u.test(field.type) && field.id!==target?.by)
      .map(field=>[field.id,field.required===true]) }]);
}

// This function is installed only in the Studio frame. Standalone applications never
// emit form data to the host. Restoring values dispatches no events and submits nothing.
export function trialFormAgent(recordInputs = []) {
  const selector = 'input,textarea,select,[contenteditable="true"]';
  const sensitive = /(?:^|\s)(?:off|one-time-code|current-password|new-password|cc-\S+)(?:$|\s)/iu;
  const allowed = new Set(['text','number','textarea','email','tel','url','search','date','datetime-local','time','week',
    'month','checkbox','radio','select-one','select-multiple','editable']);
  // Browser autofill is independent of a trial draft. Only an explicitly bound,
  // ordinary business input may opt out of autofill and still keep a tab-local draft.
  const secret = /password|passcode|passphrase|pin(?:code)?\b|secret|token|otp|creditcard|cardnumber|cvv|cvc|securitycode|verificationcode|apikey|credential|密码|口令|验证码|密钥|银行卡|证件号/iu;
  const references = new Map(recordInputs), drafts = new Map(), seen = new WeakMap();
  let touchedRecord = false;
  const notify = data => window.parent.postMessage(data, '*');
  // This is a best-effort signal for the Studio host, not proof against an
  // arbitrary page script, which can also send messages to its parent.
  function interaction(event) {
    if (event.isTrusted) notify({type:'aisep:interaction'});
  }
  window.addEventListener('pointerdown',interaction,true);
  window.addEventListener('keydown',interaction,true);
  window.addEventListener('click',interaction,true);
  function remember(el,entry) {
    seen.set(el,entry);
    touchedRecord ||= Boolean(entry.row || entry.records);
  }
  const valueOf = (el,type) => type === 'editable' ? el.textContent : type === 'select-multiple' ? Array.from(el.selectedOptions,o=>o.value)
    : type === 'radio' || type === 'checkbox' ? el.checked : el.value;
  function setValue(el,type,value) {
    if (type.startsWith('select-')) {
      const values = new Set(Array.isArray(value) ? value : [value]);
      if ([...values].some(v=>!Array.from(el.options).some(o=>o.value===v))) return false;
      if (!values.size) el.selectedIndex = -1;
      else for (const option of el.options) option.selected = values.has(option.value);
    } else if (type === 'editable') el.textContent = value;
    else if (type === 'checkbox' || type === 'radio') el.checked = value;
    else el.value = value;
    return true;
  }
  function selectedRecords(area,group,field) {
    const record = references.get(group);
    const records = record?.refs ?? [];
    if (record?.target===field || records.some(([id])=>id===field)) return;
    const selected = [];
    for (const [id,required] of records) {
      const pickers = [...area.querySelectorAll('[data-aisep-input]')].filter(el=>
        el.dataset.aisepInput===id && el.closest('[data-aisep-command]')===area);
      const picker = pickers.length===1 && pickers[0];
      const value = picker && picker.matches('select:not([multiple]),input:not([type=radio]):not([type=checkbox])') && picker.value;
      if (typeof value!=='string' || (value || required) && !/^[1-9]\d*$/u.test(value)) return;
      selected.push([id,value]);
    }
    return selected;
  }
  function describe(el) {
    const type = el.type || 'editable';
    const bound = el.dataset.aisepInput && el.closest('[data-aisep-command]') && ['text','number','textarea','search'].includes(type);
    const privateField = [el.name,el.id,el.dataset.aisepInput,el.getAttribute('aria-label'),el.placeholder,
      ...Array.from(el.labels ?? [],l=>l.textContent)].some(s=>s && secret.test(s.replace(/[-_\s]/gu,'')));
    if (!allowed.has(type) || privateField || el.disabled || el.readOnly || el.closest('[data-aisep-private]') ||
        (sensitive.test(el.autocomplete) && !(bound && el.autocomplete==='off')) || sensitive.test(el.form?.autocomplete)) return;
    const line = el.closest('[data-aisep-entity], [data-aisep-id]');
    if (line && (!line.dataset.aisepEntity || !/^[1-9]\d*$/u.test(line.dataset.aisepId))) return;
    const area = el.closest('[data-aisep-command]');
    const group = area?.dataset.aisepCommand || '';
    const field = el.dataset.aisepInput || el.name || el.id || '';
    // Setting a record picker can change its visible option without changing
    // the selected record in the page's logic. Bind the other edits to it.
    const records = selectedRecords(area,group,field);
    if (!records) return;
    const row = line && [line.dataset.aisepEntity,line.dataset.aisepId];
    const form = group || el.form?.id || el.closest('section[id]')?.id || '';
    const key = JSON.stringify([row,form,field,type,el.dataset.aisepDraftKey || el.id || '',
      type === 'radio' || type === 'checkbox' ? el.value : null,...(records.length ? [records] : [])]);
    return {key,group,field,row,type,...(records.length && {records})};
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
    const area = el.closest('[data-aisep-command]');
    if (references.get(area?.dataset.aisepCommand)?.refs.some(([id])=>id===el.dataset.aisepInput)) {
      queueMicrotask(restore);
      return;
    }
    const info = describe(el);
    if (!info || fields().get(info.key)?.el !== el) return;
    const {type,key} = info;
    const value = valueOf(el,type);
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
    remember(el,entry);
    drafts.set(key,entry);
    notify({type:'aisep:edit',key,entry});
  }
  function restore() {
    if (!drafts.size && !touchedRecord) return;
    for (const [key,control] of fields()) {
      if (!control) continue;
      const {el,info:{type}} = control;
      const prior = seen.get(el);
      if (prior?.key === key) continue;
      if (prior && JSON.stringify([prior.row,prior.records]) !== JSON.stringify([control.info.row,control.info.records])) {
        if (JSON.stringify(valueOf(el,type))===JSON.stringify(prior.value)) {
          setValue(el,type,type.startsWith('select-') ? [] : typeof prior.value==='boolean' ? false : '');
        }
        seen.delete(el);
      }
      const entry = drafts.get(key);
      if (entry && setValue(el,type,entry.value)) remember(el,entry);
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
    new MutationObserver(restore).observe(document.body,{childList:true,subtree:true,attributes:true,
      attributeFilter:['disabled','readonly','data-aisep-entity','data-aisep-id']});
    notify({type:'aisep:form-ready'});
  },{once:true});
}

// Project, business revision, trial copy and identity are all independent axes.
// Session storage is tab-local. Only a user's edits go here, never a query result.
export function trialDrafts(project,kernel,storage) {
  const prefix = `aisep.kernel.form.${encodeURIComponent(project)}:`;
  const scope = kernel.formDraftScope ? `copy.${encodeURIComponent(kernel.formDraftScope)}`
    : kernel.preview ? `preview.${kernel.session}` : `work.${kernel.current.number}.${kernel.working?.hash ?? ''}`;
  const area = `${prefix}${scope}.`;
  const key = actor => area + encodeURIComponent(actor);
  const commands = new Map((kernel.preview ?? kernel.current).contract.commands.map(op=>[op.id,op]));
  const references = new Map(trialRecordInputs((kernel.preview ?? kernel.current).contract));
  function recordBound(entry) {
    const target = commands.get(entry.group)?.target;
    if (target && (entry.row?.[0] !== target.entity || !/^[1-9]\d*$/u.test(entry.row?.[1]))) return false;
    const record = references.get(entry.group);
    const bindings = record?.refs ?? [];
    if (record?.target===entry.field || bindings.length !== (entry.records?.length ?? 0)) return false;
    return bindings.every(([name,required],i)=>{
      const [id,value] = Array.isArray(entry.records[i]) ? entry.records[i] : [];
      return id===name && typeof value==='string' && (!(value || required) || /^[1-9]\d*$/u.test(value));
    });
  }
  function read(actor) {
    try {
      const saved = JSON.parse(storage.getItem(key(actor)) || '[]');
      const entries = Array.isArray(saved) ? saved : saved.entries;
      return { values:new Map(entries.map(entry=>[entry.key,{...entry, editId:entry.editId ?? entry.key}])), pending:new Map(saved.pending) };
    } catch { return { values:new Map(), pending:new Map() }; }
  }
  function save(actor,{values,pending}) {
    try {
      const entries = [...values.values()];
      const remaining = new Set(entries.map(entry=>entry.editId));
      const receipts = [...pending].filter(([,ids])=>ids.some(id=>remaining.has(id)));
      const raw = JSON.stringify({entries,pending:receipts});
      if (!values.size || raw.length > 120000) storage.removeItem(key(actor));
      else storage.setItem(key(actor),raw);
    } catch { /* Unavailable tab storage must not block the trial. */ }
  }
  function edit(actor,id,entry) {
    if (typeof id !== 'string' || id.length > 2048) return;
    const state = read(actor);
    if (entry === undefined) state.values.delete(id);
    else {
      if (entry?.key !== id || !recordBound(entry) || !['string','boolean'].includes(typeof entry.value) &&
        !(Array.isArray(entry.value) && entry.value.every(v=>typeof v==='string'))) return;
      state.values.set(id,{...entry,editId:entry.editId ?? crypto.randomUUID()});
    }
    save(actor,state);
  }
  function finish(actor,receipts) {
    const state=read(actor), edits=new Set(), cleared=[];
    for (const [request,ok,submitted = state.pending.get(request)] of receipts) {
      state.pending.delete(request);
      if (ok) for (const id of submitted ?? []) edits.add(id);
    }
    for (const [key,entry] of state.values) {
      if (!edits.has(entry.editId)) continue;
      state.values.delete(key);
      cleared.push(key);
    }
    save(actor,state);
    return cleared;
  }
  function submit(actor,id,input,request) {
    const command = commands.get(id);
    const state = read(actor);
    const submitted = [...state.values.values()].filter(d => {
      if (d.group && d.group !== id) return false;
      if (!recordBound(d)) return false;
      if (d.row && (command?.target?.entity !== d.row[0] || String(input?.[command.target.by]) !== d.row[1])) return false;
      if (d.records?.some(([id,value])=>String(input?.[id] ?? '')!==value)) return false;
      if (d.group && Object.hasOwn(input ?? {},d.field)) return true;
      const matches = v=>String(v)===String(d.value);
      return d.field ? Object.hasOwn(input ?? {},d.field) && matches(input[d.field]) : Object.values(input ?? {}).some(matches);
    }).map(d=>d.editId);
    if (request && submitted.length) {
      state.pending.set(request,submitted);
      save(actor,state);
    }
    return (ok=true) => finish(actor,[[request,ok,submitted]]);
  }
  function entries(actor) {
    const {values,pending} = read(actor);
    const awaiting = new Set([...pending.values()].flat());
    return [...values.values()].filter(d=>recordBound(d) && !awaiting.has(d.editId));
  }
  function clear(all) {
    try {
      for (let i=storage.length-1;i>=0;i--) {
        const name=storage.key(i);
        if (name?.startsWith(all ? prefix : area)) storage.removeItem(name);
      }
    } catch { /* Best effort. */ }
  }
  return { entries, edit, submit, clear, pending:actor=>[...read(actor).pending.keys()],
    reconcile:(actor,checked,committed)=>finish(actor,checked.map(id=>[id,committed.includes(id)])) };
}
