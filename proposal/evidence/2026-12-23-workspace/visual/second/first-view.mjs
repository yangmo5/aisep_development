import { actionAvailabilityGuidance } from '../../../../../code/kernel/gen/action-availability.mjs';

// The first-view path gives the model a small authored surface while keeping
// the host-owned transport and recovery behavior in one inline helper.

export const firstViewStarter = `<title>应用名</title>
<style>
  :root { --primary: #174c46; --gutter: clamp(16px, 4vw, 36px); --control-h: 44px }
  main { max-width: 66rem }
  h1 { font-size: clamp(1.6rem, 4vw, 3rem) }
</style>
<main class="stack">
  <h1>应用名</h1>
  <div id="work"></div>
  <p id="feedback" class="aisep-feedback notice" role="status"></p>
</main>
<script>
  // 在这里连接真实读写。
</script>`;

const firstViewApi = `const view = aisepView(async live => { /* 读取并更新 DOM */ }, {notice: statusElement});
首次自动执行，只读。live.hasQuery(id) 判断可见区，await live.rows(id,input?) 返回 rows，live.can(command,row?) 判断可用性。live.markRow(el,entity,row) 绑定 _id，live.field(el,name,value) 写文本及字段标记，都返回 el。
view.run(button,command,input?,{notice,errors,saved,success}) 在点击处理器中调用，防重复、写后读回、显示拒绝。对象输入传真实主键。view.bindForm(form,button,command,options) 绑定 type=button 的点击和单行输入的 Enter，用 view.values(form,command) 取类型化输入。嵌入时没有原生 submit。saved 只在确认写入后调用；view.reload() 重读。`;

const firstViewGuidance = `立即输出短而完整的可操作应用。可改写 starter 的 title、style、main、script 后直接交这四段；也可交完整 HTML，用 aisep.caps/query/command。只交成品。优先复用 api，勿重写读写、按钮、表单和反馈的基础实现。
按 sources、operations 和 focus 构图。让 480/760 像素的首屏直达主任务，创作自身的配色与层次。空库保留第一步，完成后突出结果与下一步。复用 .stack、.primary、.tag[data-tone]、.notice、.aisep-focus-grid、.aisep-readout、.aisep-entry-grid 和 .aisep-field。只写自己需要的样式。
按 hasQuery/can 展示当前身份权限内的工作。用 type=button 和真实点击监听。操作区标 data-aisep-command="命令id"，输入关联 label，name 与 data-aisep-input 均为真实输入 id。用 markRow、field 呈现记录，单位在值外。目标动作绑定授权行及其 _id。拒绝保留输入。无外链、内联属性样式、内联事件或独立持久化。`;

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function visibleLabels(labels, visibleFields) {
  if (!record(labels)) return;
  const fields = Object.fromEntries(Object.entries(labels.fields ?? {})
    .filter(([key]) => visibleFields.has(key)));
  const values = Object.fromEntries(Object.entries(labels.values ?? {})
    .filter(([key]) => visibleFields.has(key.split('.').slice(0, 2).join('.'))));
  return {
    ...(labels.roles && { roles:labels.roles }),
    ...(labels.entities && { entities:labels.entities }),
    ...(labels.commands && { commands:labels.commands }),
    ...(labels.queries && { queries:labels.queries }),
    ...(labels.inputs && { inputs:labels.inputs }),
    ...(Object.keys(fields).length && { fields }),
    ...(Object.keys(values).length && { values }),
  };
}

export function firstViewInput({ contract, design, direction, labels, request } = {}) {
  const sources = (contract?.sources ?? []).map(source => source?.text).filter(text => typeof text === 'string');
  const lang = /\p{Script=Han}/u.test(request ?? sources[0] ?? '') ? 'zh-CN' : 'en';
  const queries = (contract?.queries ?? []).map(({ id, roles, entity, input, fields }) => ({
    id, roles, entity, input:input ?? [], fields:fields ?? [],
  }));
  const commands = (contract?.commands ?? []).map(({ id, roles, input, target, bounds }) => ({
    id, roles, input:input ?? [], ...(target && { target }), ...(bounds && { bounds }),
  }));
  const visibleFields = new Set();
  for (const query of queries) for (const field of query.fields) visibleFields.add(`${query.entity}.${field}`);
  return {
    lang, sources, operations:{ commands, queries },
    ...(request && { request }),
    ...(labels && { labels:visibleLabels(labels, visibleFields) }),
    ...(design && { design }),
    ...(direction?.business && { focus:direction.business }),
    starter:firstViewStarter, api:firstViewApi,
  };
}

// This function is stringified into a generated page. Keep it self-contained.
export function viewSupport(aisep, paint, { notice, lang = typeof document === 'undefined' ? 'en' : document.documentElement.lang } = {}) {
  const english = /^en(?:$|-)/i.test(lang);
  const text = (en, zh) => english ? en : zh;
  const readFailure = Symbol('read');
  let caps = { commands:[], queries:[] };
  let loading, writing = false;
  const capability = id => caps.commands.find(op => op.id === id);
  const hasQuery = id => caps.queries.some(op => op.id === id);
  function feedback(element, value, tone) {
    if (!element) return;
    element.textContent = value;
    element.dataset.tone = tone;
  }
  function reload() {
    loading ??= Promise.resolve().then(async () => {
      try {
        caps = await aisep.caps().catch(() => { throw readFailure; });
        await paint(view);
        if (notice?.dataset.tone === 'warn') feedback(notice, '', 'info');
        return true;
      } catch (error) {
        caps = { commands:[], queries:[] };
        if (error !== readFailure) throw error;
        feedback(notice, text('Could not read the current records. Retry reading.', '未能读取当前记录，请重试读取。'), 'warn');
        return false;
      }
    }).finally(() => { loading = undefined; });
    return loading;
  }
  const view = {
    reload, hasQuery,
    async rows(id, input = {}) {
      if (!hasQuery(id)) return [];
      try {
        const result = await aisep.query(id, input);
        if (!Array.isArray(result?.rows)) throw readFailure;
        return result.rows;
      } catch { throw readFailure; }
    },
    can(id, row) {
      const op = capability(id);
      return Boolean(op && op.availability !== 'unavailable' &&
        (!Array.isArray(op.ids) || Number.isSafeInteger(row?._id) && op.ids.includes(row._id)));
    },
    markRow(element, entity, row) {
      if (Number.isSafeInteger(row?._id)) {
        element.dataset.aisepEntity = entity;
        element.dataset.aisepId = String(row._id);
      } else {
        delete element.dataset.aisepEntity;
        delete element.dataset.aisepId;
      }
      return element;
    },
    field(element, id, value) {
      element.dataset.aisepField = id;
      element.textContent = value == null ? '' : String(value);
      return element;
    },
    values(form, id) {
      const data = new FormData(form);
      const fields = capability(id)?.input ?? [];
      const entries = [];
      for (const field of fields) {
        const control = form.elements.namedItem(field.id);
        if (!control || control.disabled) continue;
        let value = data.get(field.id);
        if (field.type === 'boolean' && control.type === 'checkbox') value = control.checked;
        if (value === null || (value === '' && !field.required)) continue;
        if (typeof value === 'string' && (field.type === 'integer' || field.type.startsWith('ref(')) && /^-?\d+$/u.test(value)) value = Number(value);
        if (field.type === 'boolean' && (value === 'true' || value === 'false')) value = value === 'true';
        if (field.type === 'time' && control.type === 'datetime-local' && value) {
          const date = new Date(value);
          if (Number.isFinite(date.getTime())) value = date.toISOString();
        }
        entries.push([field.id, value]);
      }
      return Object.fromEntries(entries);
    },
    bindForm(form, button, id, { read, ...options } = {}) {
      if (button.type !== 'button' || button.form !== form) throw new TypeError('Expected a type=button control in the form');
      function send() {
        if (button.disabled || !form.reportValidity()) return;
        const values = view.values(form, id);
        const input = read ? read(values) : values;
        if (input != null) return view.run(button, id, input, options);
      }
      button.addEventListener('click', send);
      const simpleInputs = 'input:not([type]), input:is([type="text"],[type="number"],[type="email"],[type="search"],[type="tel"],[type="url"],[type="password"])';
      form.addEventListener('keydown', event => {
        if (event.defaultPrevented || event.isComposing || event.key !== 'Enter' || !event.target.matches(simpleInputs)) return;
        event.preventDefault();
        if (!event.repeat) send();
      });
    },
    async run(button, id, input = {}, options = {}) {
      const op = capability(id);
      if (writing || loading || !op || op.availability === 'unavailable') return false;
      writing = true;
      button?.setAttribute('aria-busy', 'true');
      const local = options.notice ?? notice;
      feedback(local, '', 'info');
      try {
        let outcome, code;
        try {
          outcome = await aisep.command(id, input);
          if (outcome?.status !== 'ok') code = outcome?.code ?? 'REQUEST_FAILED';
        } catch (error) { code = error?.code ?? 'REQUEST_FAILED'; }
        const refreshed = await reload();
        if (!code) {
          options.saved?.(outcome);
          feedback(local, refreshed ? options.success ?? '' :
            text('Saved. Retry reading to see the updated result.', '已保存，请重新读取结果。'), refreshed ? 'ok' : 'warn');
          return true;
        }
        const recourse = {
          ROLE:text('This identity cannot perform the action.', '当前身份不能执行此操作。'),
          TARGET:text('This record is no longer available. Refresh the list.', '该记录目前不可操作，请查看更新后的列表。'),
          TYPE:text('Check the inputs and try again.', '请核对输入后重试。'),
          GUARD:text('The action was declined. Check the current values and try again.', '操作被拒绝，请核对当前状态或输入。'),
          INVARIANT:text('The action would conflict with the current records.', '操作与现有记录冲突，请核对后重试。'),
          ENSURES:text('The result did not meet the rule. Check the input and try again.', '结果不符合规则，请核对输入。'),
        };
        feedback(local, options.errors?.[code] ?? recourse[code] ??
          text('Could not confirm the action. Check the records before trying again.', '未能确认操作结果，请先查看记录再重试。'), 'danger');
        return false;
      } finally {
        writing = false;
        button?.removeAttribute('aria-busy');
      }
    },
  };
  reload();
  return Object.freeze(view);
}

export function firstViewPrompt({ contract, design, labels, direction, brief } = {}) {
  const data = firstViewInput({ contract, design:direction?.business ? undefined : design, labels, direction });
  // Parent keys and set editing are useful when exposed by the public shape.
  const contextualAction = data.operations.queries.some(op => op.input.length) ||
    data.operations.commands.some(op => op.target && op.input.some(field => field.id !== op.target.by));
  return {
    instruction: contextualAction ? `${firstViewGuidance}\n${actionAvailabilityGuidance()}` : firstViewGuidance,
    data: { ...data, ...(brief && {brief}) },
  };
}

export function composeFirstView(raw, lang) {
  const response = raw.trim();
  // Accept one complete fenced block, as the ordinary full-HTML reader does.
  const blocks = [...response.matchAll(/^[ \t]*```html[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```[ \t]*\r?$/gimu)];
  if (blocks.length > 1) throw new TypeError('Expected a single HTML candidate');
  const text = (blocks[0]?.[1] ?? response.replace(/^```[ \t]*\r?\n([\s\S]+?)\r?\n```$/u, '$1')).trim();
  if (/^(?:<!doctype\s+html|<html)(?=[\s>])/iu.test(text)) {
    if (!/<\/html\s*>$/iu.test(text) || /<\/html\s*>\s*\S/iu.test(text)) throw new TypeError('Expected a closed HTML document');
    return { html:text, format:'full' };
  }
  const parts = text.match(/^(<title>[^<>]+<\/title>)\s*(<style>[\s\S]*?<\/style>)\s*(<main(?:\s[^>]*)?>[\s\S]+?<\/main>)\s*<script>([\s\S]*)<\/script>$/iu);
  const logicText = parts?.[4].replace(/^\s*\/\/.*$/gmu, '').trim();
  if (!logicText || !/(?:aisepView\s*\(|aisep\.)/u.test(logicText)) {
    throw new TypeError('Expected authored title, style, main and script, or a closed HTML document');
  }
  if (!/^[a-z]{2,3}(?:-[A-Za-z0-9]+)*$/u.test(lang)) throw new TypeError('Invalid starter language');
  const [, title, css, body, logic] = parts;
  const helper = `const aisepView = (paint, options) => (${viewSupport.toString()})(aisep, paint, options);`;
  const html = ['<!doctype html>', `<html lang="${lang}">`, '<head>', '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">', title, css, '</head>',
    '<body>', body, '<script>', helper, '</script>', '<script>', logic, '</script>', '</body>', '</html>'].join('\n');
  return { html, format:'parts' };
}
