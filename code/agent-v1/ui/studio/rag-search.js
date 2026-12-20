// Search template clauses with the existing hybrid retrieval service.
export function openRagSearch({api, onApply, locale='en', initialQuery = ''}) {
  const tr=(zh,en)=>locale==='zh-CN'?zh:en;
  const dialog = document.createElement('dialog');
  dialog.className = 'kb-dialog rag-dialog';
  dialog.dataset.testid = 'rag-dialog';
  dialog.setAttribute('aria-label', tr('检索模板条款','Search knowledge'));
  const state = {query: initialQuery, results: [], error: '', busy: false};
  const el = (tag, cls, ...children) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    for (const child of children) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  };
  const close = () => { if (dialog.open) dialog.close(); dialog.remove(); };
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('click', event => { if (event.target === dialog) close(); });
  async function search() {
    const query = state.query.trim();
    if (!query || state.busy) return;
    state.busy = true; state.error = '';state.results=[]; render();
    try {
      const data = await api('/api/template-rag?mode=hybrid&limit=6&q=' + encodeURIComponent(query));
      state.results = Array.isArray(data.results) ? data.results : [];

    } catch (error) { state.error = error.message || tr('检索失败','Template search failed'); }
    finally { state.busy = false; render(); }
  }
  function render() {
    dialog.replaceChildren();
    const header = el('header', 'kb-head');
    const heading = el('div');
    heading.append(el('h2', '', tr('检索模板条款','Search knowledge')));
    heading.append(el('p', '', tr('输入业务关键词，展开原文后按需引用。','Find engineering clauses for the current requirements.')));
    header.append(heading, el('div', 'kb-head-actions', el('button', 'btn ghost small', tr('关闭','Close'))));
    const closeButton = header.querySelector('.kb-head-actions button');
    if (closeButton) { closeButton.type = 'button'; closeButton.addEventListener('click', close); }
    const body = el('div', 'rag-body');
    const input = el('input', 'rag-input');
    input.type = 'search';
    input.placeholder = tr('输入需求或工程条款','Search requirements or engineering clauses');
    input.value = state.query;
    input.addEventListener('input', () => { state.query = input.value; });
    input.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); void search(); } });
    const searchButton = el('button', 'btn primary small', state.busy ? tr('搜索中…','Searching…') : tr('搜索','Search'));
    searchButton.type = 'button'; searchButton.disabled = state.busy;
    searchButton.addEventListener('click', () => void search());
    body.append(el('div', 'rag-search-row', input, searchButton));
    if (state.error) body.append(el('p', 'kb-error', state.error));
    if (!state.results.length && !state.busy) body.append(el('p', 'kb-empty', tr('暂无匹配条款。','No matching clauses yet.')));
    for (const item of state.results) {
      const row = el('div', 'rag-result');
      const copy = el('div');
      copy.append(el('strong', '', item.templateTitle + ' · ' + item.title));
      copy.append(el('small', '', item.templateId + ' · ' + item.clauseId + ' · score ' + Number(item.score).toFixed(2)));
      const full=el('details','', el('summary','',tr('查看原文','Read clause')),el('pre','',item.text));
      copy.append(full);
      if(onApply) {
        const use=el('button','btn primary small',tr('引用此条款','Attach this clause'));
        use.type='button';use.dataset.testid='rag-apply';
        use.addEventListener('click',()=>{
          if(onApply({id:item.templateId,version:item.templateVersion,hash:item.sourceHash,clauseId:item.clauseId,text:item.text}))close();
        });
        copy.append(use);
      }
      row.append(copy);body.append(row);
    }
    dialog.append(header, body);
  }
  document.body.append(dialog);
  dialog.showModal();
  render();
  if (state.query) void search();
  return {close};
}
