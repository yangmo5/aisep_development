// A trusted local runtime is a separate connection, never a native delivery receipt.
export function safeLocalApplicationUrl(value, projectId) {
  if (!projectId || value?.schema !== 'aisep-local-application/1' || value.projectId !== projectId ||
    value.configured !== true || value.status !== 'running' || value.certifiedDeployment !== false) return '';
  try {
    const url = new URL(value.url);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) return '';
    return url.href;
  } catch { return ''; }
}

const labels = {running: 'Running', unavailable: 'Unavailable', stale: 'Stale', missing: 'Not connected'};
function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

export function mountLocalApplicationView({root, api, onFallback, requestTimeoutMs = 4000, locale = 'en'}) {
  let project = '', source = '', generation = 0, payload = null, state = 'empty', signature = '', controller = null;
  let destroyed = false, fallback = false, native = false;
  const tr=(zh,en)=>locale==='zh-CN'?zh:en;
  const states=tr({running:'运行中',unavailable:'不可用',stale:'需要更新',missing:'未连接'},labels);

  function render() {
    if (destroyed) return;
    if (state === 'fallback') {
      const reset = !fallback;
      fallback = true;
      onFallback?.({reset});
      return;
    }
    fallback = false;
    const next = JSON.stringify([project, state, payload]);
    if (signature === next) return;
    signature = next;
    root.replaceChildren();
    if (!project) return;
    if (state === 'loading') {
      const loading = node('div', tr('正在检查应用连接…','Checking app connection…'), 'app-empty');
      loading.setAttribute('role', 'status');
      root.append(loading);
      return;
    }
    const header = node('div', '', 'app-hostbar');
    header.append(node('strong', payload?.name || tr('应用','Application')));
    const status = node('span', states[payload?.status] || tr('不可用','Unavailable'), 'app-state');
    status.dataset.status = payload?.status || 'unavailable';
    status.setAttribute('role', 'status');
    header.append(status, node('span', tr('本机服务','Local runtime'), 'app-meta'));
    const url = safeLocalApplicationUrl(payload, project);
    if (url) {
      const open = node('a', tr('打开应用','Open app'), 'btn small primary');
      open.dataset.testid = 'studio-open-app';
      open.setAttribute('href', url);
      open.setAttribute('target', '_blank');
      open.setAttribute('rel', 'noopener noreferrer');
      header.append(open);
    }
    const refresh = node('button', tr('刷新','Refresh'), 'btn small ghost');
    refresh.setAttribute('type', 'button');
    refresh.dataset.testid = 'studio-app-refresh';
    refresh.addEventListener('click', () => load());
    header.append(refresh);
    root.append(header);
    if (!url) {
      const message = node('div', '', 'app-empty');
      const reasons = Array.isArray(payload?.reasons) ? payload.reasons.map(reason => reason?.message).filter(Boolean) : [];
      message.append(node('p', reasons.join(' ') || (state === 'error'
        ? tr('未能检查应用连接，请刷新重试。','The app connection could not be checked. Refresh to try again.')
        : tr('请重新启动 AISEP，连接本机应用。','Start AISEP again to reconnect the local application.'))));
      root.append(message);
    }
  }

  async function load() {
    if (!project || destroyed) return;
    if (native) {state = 'fallback';render();return;}
    controller?.abort();
    controller = new AbortController();
    const ownedController = controller;
    const current = ++generation, requestedProject = project, signal = ownedController.signal;
    if (state !== 'ready') {state = 'loading'; payload = null; render();}
    let timer;
    try {
      const value = await Promise.race([
        api('/api/projects/' + encodeURIComponent(project) + '/local-application', {signal}),
        new Promise((_, reject) => {timer = setTimeout(() => {ownedController.abort(); reject(new Error('Connection timed out.'));}, requestTimeoutMs);}),
      ]);
      if (destroyed || current !== generation || requestedProject !== project) return;
      if (value?.schema !== 'aisep-local-application/1' || value.projectId !== project) throw new Error('The app connection does not match this project.');
      if (value.configured === false && value.status === 'missing') {payload = null; state = 'fallback';}
      else {payload = value; state = 'ready';}
    } catch {
      if (destroyed || current !== generation || requestedProject !== project) return;
      payload = null; state = 'error';
    } finally {
      clearTimeout(timer);
      if (!destroyed && current === generation) render();
    }
  }

  return {
    update({projectId = '', sourceIdentity = '', preferDeployment = false}) {
      if (destroyed) return;
      if (project !== projectId || source !== sourceIdentity || native !== preferDeployment) {
        // A managed installation is already verified by the lifecycle. A late
        // timeout for another connection must never replace its controls.
        native = preferDeployment;
        fallback = false;
        ++generation; controller?.abort();
        project = projectId; source = sourceIdentity; payload = null; state = 'empty'; signature = '';
        root.replaceChildren();
        if (project) return load();
      }
      render();
    },
    refresh: load,
    destroy() {destroyed = true; ++generation; controller?.abort(); root.replaceChildren();},
  };
}
