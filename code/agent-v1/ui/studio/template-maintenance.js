// Manage software engineering template working copies, publication and version history.
const validationMessages = new Map([
  ['模板 ID 无效。', 'The template ID is invalid.'],
  ['模板不存在。', 'The template was not found.'],
  ['模板正文需在 200–200000 字符内。', 'Template content must contain 200–200000 characters.'],
  ['模板标题必填。', 'A template title of at most 160 characters is required.'],
  ['版本需为 x.y.z。', 'The version must use the x.y.z format.'],
  ['请先保存模板工作副本。', 'Save the template working copy first.'],
  ['没有可恢复的工作副本。', 'There is no working copy to restore.'],
  ['未找到该历史版本。', 'The historical version was not found.'],
  ['请先发布工作副本，再正式采用。', 'Publish the working copy before adopting it.'],
]);

export function openTemplateMaintenance({api, initialId = '', onChanged}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'kb-dialog tm-dialog';
  dialog.setAttribute('aria-label', 'Knowledge maintenance');
  dialog.dataset.testid = 'tm-dialog';
  const state = {templates: [], selected: '', detail: null, query: '', busy: false, error: '', result: '', changed: false};
  const el = (tag, cls, ...children) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    for (const child of children) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  };
  const button = (label, cls, handler) => {
    const node = el('button', 'btn ' + (cls || 'ghost small'), label);
    node.type = 'button';
    if (handler) node.addEventListener('click', handler);
    return node;
  };
  const errorView = error => {
    const original = error.message || String(error);
    const message = validationMessages.get(original) ?? (!/\p{Script=Han}/u.test(original) ? original
      : 'The template operation failed. Inspect the diagnostic details.');
    const node = el('div', 'kb-error', el('p', '', message));
    if (message !== original) node.append(el('details', '', el('summary', '', 'Original diagnostic'), el('pre', '', original)));
    return node;
  };
  const close = () => {
    if (dialog.open) dialog.close();
    dialog.remove();
    if (state.changed) onChanged?.();
  };
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (state.changed) onChanged?.();
  });
  dialog.addEventListener('click', event => { if (event.target === dialog) close(); });

  async function loadList() {
    const data = await api('/api/templates');
    state.templates = Array.isArray(data.templates) ? data.templates : [];
    const target = initialId && state.templates.some(item => item.id === initialId) ? initialId : (state.templates[0]?.id || '');
    if (!state.selected) state.selected = target;
    if (state.selected && !state.templates.some(item => item.id === state.selected)) state.selected = target;
  }

  async function loadDetail(id) {
    if (!id) return;
    state.busy = true;
    state.error = '';
    render();
    try {
      const data = await api('/api/templates/' + encodeURIComponent(id));
      state.detail = data.template;
      state.result = '';
    } catch (error) {
      state.error = error;
    } finally {
      state.busy = false;
      render();
    }
  }

  async function select(id) {
    state.selected = id;
    state.detail = null;
    await loadDetail(id);
  }

  async function save() {
    if (state.busy || !state.detail) return null;
    state.busy = true;
    state.error = '';
    state.result = 'Saving working copy…';
    render();
    try {
      const detail = state.detail;
      const prior=detail.history?.at(-1);
      if(prior&&prior.version===detail.version&&(prior.content!==detail.content||prior.title!==detail.title)) {
        detail.version=prior.version.replace(/\d+$/,value=>String(Number(value)+1));
      }
      const data = await api('/api/templates/' + encodeURIComponent(detail.id), {method: 'POST', body: {
        action: 'save',
        title: detail.title,
        version: detail.version || '0.1.0',
        content: detail.content,
        note: detail.note || '',
      }});
      state.changed = true;
      state.detail = data.template;
      state.templates = data.templates || state.templates;
      state.result = 'Working copy saved.';
      return data.template;
    } catch (error) {
      state.error = error;
      return null;
    } finally {
      state.busy = false;
      render();
    }
  }

  async function publish() {
    if (state.busy || !state.detail) return;
    const saved = await save();
    if (!saved) return;
    state.busy = true;
    state.error = '';
    state.result = 'Publishing working copy…';
    render();
    try {
      const data = await api('/api/templates/' + encodeURIComponent(saved.id), {method: 'POST', body: {action: 'publish', note: saved.note || ''}});
      state.changed = true;
      state.detail = data.template;
      state.templates = data.templates || state.templates;
      state.result = 'Published working copy ' + data.template.version + '.';
    } catch (error) {
      state.error = error;
    } finally {
      state.busy = false;
      render();
    }
  }

  async function adopt() {
    if (state.busy || !state.detail || state.detail.status !== 'published') return;
    if (!window.confirm('Adoption updates the official template file and registry hash. Continue?')) return;
    state.busy = true;
    state.error = '';
    state.result = 'Adopting template…';
    render();
    try {
      const data = await api('/api/templates/' + encodeURIComponent(state.detail.id), {method: 'POST', body: {action: 'adopt', note: state.detail.note || ''}});
      state.changed = true;
      state.detail = data.template;
      state.templates = data.templates || state.templates;
      state.result = 'Adopted ' + data.template.version + '; template file and registry updated.';
      await onChanged?.();
    } catch (error) {
      state.error = error;
    } finally {
      state.busy = false;
      render();
    }
  }

  async function restore(version) {
    if (state.busy || !state.detail) return;
    state.busy = true;
    state.error = '';
    try {
      const data = await api('/api/templates/' + encodeURIComponent(state.detail.id), {method: 'POST', body: {action: 'restore', version}});
      state.changed = true;
      state.detail = data.template;
      state.templates = data.templates || state.templates;
      state.result = 'Restored draft ' + data.template.version + '.';
    } catch (error) {
      state.error = error;
    } finally {
      state.busy = false;
      render();
    }
  }

  function render() {
    dialog.replaceChildren();
    const header = el('header', 'kb-head');
    const heading = el('div');
    heading.append(el('h2', '', 'Knowledge maintenance'));
    heading.append(el('p', '', 'Maintain engineering sources and published versions.'));
    header.append(heading, el('div', 'kb-head-actions', button('Close', 'ghost small', close)));
    const body = el('div', 'kb-body');
    const list = el('aside', 'kb-list');
    const search = el('input', 'kb-filter');
    search.type = 'search';
    search.placeholder = 'Search source ID, title or category';
    search.value = state.query;
    search.addEventListener('input', () => { state.query = search.value; render(); });
    const head = el('div', 'kb-list-head', el('strong', '', 'Engineering sources'), el('span', '', state.templates.length + ' sources'));
    list.append(head, search);
    const term = state.query.trim().toLowerCase();
    const filtered = state.templates.filter(item => !term
      || (item.id + ' ' + item.title + ' ' + item.category).toLowerCase().includes(term));
    for (const item of filtered) {
      const row = el('button', 'kb-item' + (state.selected === item.id ? ' is-active' : ''));
      row.type = 'button';
      row.dataset.testid = 'tm-item-' + item.id;
      const copy = el('div');
      copy.append(el('strong', '', item.title));
      copy.append(el('small', '', (item.category || item.id) + ' · ' + (item.managed ? 'v' + item.version : 'Registered')));
      row.append(copy, el('span', 'kb-status ' + (item.managed ? 'is-' + item.status : 'is-archived'), item.managed ? (item.status === 'published' ? 'Published' : item.status === 'released' ? 'Adopted' : 'Draft') : 'Registered'));
      row.addEventListener('click', () => void select(item.id));
      list.append(row);
    }
    if (!filtered.length) list.append(el('p', 'kb-empty', 'No matching templates.'));
    const detail = el('section', 'kb-detail');
    if (!state.detail) {
      detail.append(el('div', 'kb-empty', state.busy ? 'Loading template…' : 'Select a template.'));
      if (state.error) detail.append(errorView(state.error));
    } else {
      const item = state.detail;
      const headRow = el('div', 'kb-detail-head');
      const titleBox = el('div');
      titleBox.append(el('h3', '', item.title));
      titleBox.append(el('span', 'kb-status ' + (item.managed ? 'is-' + item.status : 'is-archived'), item.managed ? (item.status === 'published' ? 'Published working copy' : item.status === 'released' ? 'Adopted' : 'Working draft') : 'Registered template'));
      headRow.append(titleBox);
      detail.append(headRow);
      const meta = el('p', 'kb-result', item.path + (item.managed ? ' · ' + item.version : '') + (item.sourceChanged ? ' · Working copy differs from the registered hash' : ''));
      detail.append(meta);
      if (item.status === 'released') detail.append(el('p', 'kb-result', 'Template adopted and registry updated. Formal package release still requires the template release workflow.'));
      else if (item.sourceChanged) detail.append(el('p', 'kb-error', 'This working copy is used by the knowledge catalog. Formal packages and pinned interpretations require the template release workflow.'));
      const fields = el('div', 'kb-fields');
      const field = (label, control, hint) => {
        const wrap = el('label', 'kb-field');
        wrap.append(el('span', '', label), control);
        if (hint) wrap.append(el('small', '', hint));
        return wrap;
      };
      const title = el('input');
      title.type = 'text';
      title.value = item.title;
      title.disabled = state.busy;
      title.addEventListener('input', () => { item.title = title.value; });
      const version = el('input');
      version.type = 'text';
      version.value = item.version || '0.1.0';
      version.disabled = state.busy;
      version.dataset.field = 'version';
      version.addEventListener('input', () => { item.version = version.value; });
      const content = el('textarea');
      content.rows = 18;
      content.value = item.content;
      content.disabled = state.busy;
      content.dataset.field = 'content';
      content.addEventListener('input', () => { item.content = content.value; });
      const note = el('input');
      note.type = 'text';
      note.value = item.note || '';
      note.placeholder = 'Release notes';
      note.disabled = state.busy;
      note.addEventListener('input', () => { item.note = note.value; });
      fields.append(field('Template ID', (() => { const input = el('input'); input.type = 'text'; input.value = item.id; input.readOnly = true; return input; })()), field('Title', title), field('Version', version), field('Release notes', note));
      fields.append(field('Template content (Markdown)', content, 'Edit the title, category and clauses, then save the working copy.'));
      detail.append(fields);
      const actions = el('div', 'kb-actions');
      const saveButton = button('Save working copy', 'primary small', () => void save());
      saveButton.disabled = state.busy;
      saveButton.dataset.testid = 'tm-save';
      const publishButton = button('Publish working copy', 'small', () => void publish());
      publishButton.disabled = state.busy;
      publishButton.dataset.testid = 'tm-publish';
      actions.append(saveButton, publishButton);
      if (item.status === 'published') {
        const adoptButton = button('Adopt template', 'primary small', () => void adopt());
        adoptButton.disabled = state.busy;
        adoptButton.dataset.testid = 'tm-adopt';
        actions.append(adoptButton);
      }
      detail.append(actions);
      if (state.result) detail.append(el('p', 'kb-result', state.result));
      if (state.error) detail.append(errorView(state.error));
      const history = Array.isArray(item.history) ? item.history : [];
      if (history.length) {
        const box = el('details', 'kb-history');
        box.append(el('summary', '', 'Version history · ' + history.length));
        for (const entry of history.slice().reverse()) {
          const row = el('div', 'kb-history-row');
          const copy = el('div');
          copy.append(el('strong', '', entry.version + ' · ' + (entry.publishedAt || '')), el('small', '', (entry.author || 'system') + (entry.note ? ' · ' + entry.note : '')));
          row.append(copy);
          const restoreButton = button('Restore as draft', 'ghost small', () => void restore(entry.version));
          restoreButton.disabled = state.busy;
          row.append(restoreButton);
          box.append(row);
        }
        detail.append(box);
      }
    }
    body.append(list, detail);
    dialog.append(header, body);
  }

  document.body.append(dialog);
  dialog.showModal();
  render();
  void (async () => {
    state.busy = true;
    render();
    try {
      await loadList();
      await loadDetail(state.selected);
    } catch (error) {
      state.error = error;
    } finally {
      state.busy = false;
      render();
    }
  })();
  return {close};
}
