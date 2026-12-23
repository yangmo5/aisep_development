import { independentStatus } from '../shared/independent-status.js';
import { understanding } from './kernel-understanding.js';

// This review is local to the adopted version. Keeping the prototype mounted preserves form input.
export function reviewKernelExport({ kernel, hash, tr, trigger, confirm, active, developer = false,
  renderUnderstanding = understanding }) {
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
  const contents = el('section');
  contents.className = 'kernel-export-contents';
  contents.append(el('h3',tr('导出内容','Export contents')),
    el('p',tr('本地应用目录包含业务规则、界面、本地服务、建号工具、验收脚本和使用说明。',
      'The local app folder contains the business rules, interface, local server, account tools, acceptance tests and a setup guide.')),
    el('p',tr('首次启动是空库。试用记录和试用账号不会带入，需要另建账号。',
      'The app starts with an empty database. Trial data and trial accounts stay here. Create new accounts for the app.')));
  const engineering = el('details');
  engineering.className = 'kernel-export-engineering';
  engineering.open = developer;
  engineering.append(el('summary',tr('工程详情','Engineering details')),
    el('strong',tr('契约哈希 · SHA-256','Contract hash · SHA-256')),el('code',hash),
    el('p',tr('启动、创建账号和运行验收的方法见导出目录的 README.md。',
      'The exported README.md explains how to start the app, create accounts and run acceptance tests.')));
  const business = renderUnderstanding(current,tr,history.at(-1),false,{review:developer});
  body.append(contents,...(developer ? [engineering,business] : [business,engineering]));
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
