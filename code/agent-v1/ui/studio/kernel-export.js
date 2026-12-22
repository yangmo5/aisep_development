import { independentStatus } from '../shared/independent-status.js';
import { understanding } from './kernel-understanding.js';

// This review is local to the adopted version. Keeping the prototype mounted preserves form input.
export function reviewKernelExport({ kernel, hash, tr, trigger, confirm, active }) {
  const { current, history, session } = kernel;
  const el = (tag, text) => {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    return element;
  };
  const dialog = el('dialog');
  dialog.className = 'kernel-export';
  dialog.dataset.testid = 'kernel-export-review';
  dialog.setAttribute('aria-labelledby','kernel-export-title');
  const title = el('h2',tr('生成应用','Generate app') + ` · V${current.number}`);
  title.id = 'kernel-export-title';
  const body = el('div');
  body.append(el('p',tr('导出当前规则、界面、独立服务、本地账号工具和验收脚本。应用从空库开始，试用记录和账号不会带入。',
    'Export the rules, interface, standalone server, account tools and acceptance tests. The app starts with no records or accounts.')),
    el('strong',tr('契约哈希 · SHA-256','Contract hash · SHA-256')),el('code',hash),understanding(current,tr,history.at(-1),false,{review:true}));
  const {unresolved}=independentStatus(current.verification);
  if (unresolved) {
    const warning=el('p',tr('仍有规则未对齐，随包验收会报告未通过。',
      'Some rules remain unresolved. The packaged acceptance tests will report a failure.'));
    warning.id='kernel-export-warning';
    dialog.setAttribute('aria-describedby',warning.id);
    dialog.append(warning);
  }
  const actions = el('footer');
  const back = el('button',tr('返回原型','Back to prototype'));
  back.className = 'btn ghost';
  back.onclick = close;
  const submit = el('button',tr('确认导出','Confirm export'));
  submit.className = 'btn primary';
  submit.dataset.testid = 'kernel-export-confirm';
  const status = el('p');
  status.setAttribute('role','status');
  actions.append(back,submit);
  dialog.prepend(title);
  dialog.append(body,status,actions);
  function close() {
    dialog.close();
    dialog.remove();
    trigger?.setAttribute('aria-expanded','false');
    trigger?.focus();
  }
  dialog.oncancel = event => { event.preventDefault(); if (!back.disabled) close(); };
  submit.onclick = async () => {
    if (submit.disabled) return;
    if (!active()) {
      status.textContent = tr('当前版本已变更，请返回并重新审阅。','The version changed. Return and review again.');
      return;
    }
    submit.disabled = back.disabled = true;
    status.textContent = tr('正在导出…','Exporting…');
    try {
      const result = await confirm({ method:'export', session, number:current.number, hash, confirmed:true });
      title.textContent = tr('已导出应用','App exported') + ` · V${result.number}`;
      body.replaceChildren(el('strong',tr('应用目录','Application directory')),el('code',result.directory),
        el('p',tr('在该目录打开终端。先按 README.md 建立本地账号，再启动服务。',
          'Open a terminal here. Follow README.md to create a local account before starting the server.')),
        el('strong',tr('启动服务','Start server')),el('code',result.start),
        el('strong',tr('独立验收','Run acceptance tests')),el('code',result.acceptance));
      status.textContent = tr('导出完成，服务尚未启动。','Exported. The server has not been started.');
      submit.remove();
    } catch (error) {
      submit.disabled = false;
      status.textContent = error.message || tr('导出失败，请返回后重试。','Could not export. Return and retry.');
    } finally { back.disabled = false; back.focus(); }
  };
  document.body.append(dialog);
  trigger?.setAttribute('aria-expanded','true');
  dialog.showModal();
  back.focus();
}
