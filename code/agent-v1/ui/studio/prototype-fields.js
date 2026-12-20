// Typed presentation only. The trial service still validates and executes every operation.
import {moneyText,toCents} from '../shared/approval-request.js';
import {showTrialTextLimit} from '../shared/trial-text.js';
const list = value => Array.isArray(value) ? value : [];
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const typeOf = field => field.valueType ?? {kind: field.type, ...(field.unit ? {unit: field.unit} : {})};

// A duration is still a number. Offer clock notation only on explicitly
// named minute endpoints, and keep the original integer wire format.
const clockSuffix = /\s*[（(](?:HH:mm[^）)]*|(?:当日分钟数?|minutes since midnight|minute of day)(?:\s*[,，;；]\s*(?:如|例如|e\.g\.)?\s*\d{1,4}\s*=\s*\d{1,2}:\d{2})?)[）)]$/iu;
export function clockLabel(name) {
  return name.replace(clockSuffix, '') || name;
}
export function clockField(field) {
  const type = typeOf(field);
  if (type.kind === 'integer' && (field.clock || clockSuffix.test(field.name) || /\bHH:mm\b/u.test(field.name))) return true;
  return !field.display && type.kind === 'integer' && /^(?:minutes?|min|分钟)$/iu.test(type.unit) &&
    [field.id?.split('.').at(-1), field.name].some(name =>
      /^(?:(?:start|begin|end|finish|from|to)[ _-]?(?:time|minutes?|min)?|(?:开始|起始|结束|截止)(?:时间|分钟))$/iu.test(name));
}

export function clockText(value) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 1440) return String(value);
  return [Math.floor(value / 60), value % 60].map(n => String(n).padStart(2, '0')).join(':');
}

function clockMinutes(value) {
  const text = value.trim();
  if (/^-?\d+$/u.test(text)) return Number(text);
  if (text === '24:00') return 1440;
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/u.exec(text);
  return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
}

export function createPrototypeFields({el, button, fieldLabel, valueText, booleanLabel, locale, enums = []}) {
  const domains = new Map(enums.map(term => [term.id, list(term.members)]));
  const inputs = new Map();
  const choicesFor = field => typeOf(field).kind === 'enum'
    ? list(domains.get(typeOf(field).enumId)).map(value => ({value, label: value})) : list(field.options);

  function editor(field, value, onChange, path = [field.id]) {
    const type = typeOf(field);
    const structured = ['record', 'list'].includes(type.kind);
    const box = el(structured ? 'fieldset' : 'label', 'studio-bp-field' + (structured ? ' studio-bp-structured-field' : ''));
    box.dataset.fieldPath = JSON.stringify(path);
    const caption = el(structured ? 'legend' : 'span', '', field.display==='datetime-local'?field.name:fieldLabel({...field, unit: type.unit ?? field.unit}));
    if (field.display === 'money' && !/[（(](?:元|CNY|人民币)[）)]$/iu.test(caption.textContent)) caption.textContent += locale === 'zh-CN' ? '（元）' : ' (CNY)';
    box.append(caption);
    let current = value;
    const change = next => { current = next; onChange(next); };
    if (structured) {
      const body = el('div', 'studio-bp-structured-body');
      const draw = () => {
        for (const key of inputs.keys()) {
          const child = JSON.parse(key);
          if (child.length > path.length && path.every((part, index) => child[index] === part)) inputs.delete(key);
        }
        body.replaceChildren();
        if (field.nullable && current == null) {
          body.append(el('span', 'studio-muted', 'No value'), button(type.kind === 'list' ? 'Set list' : 'Set record', 'ghost small', () => {
            change(type.kind === 'list' ? [] : {}); draw();
          }));
          return;
        }
        if (type.kind === 'record') {
          for (const child of list(type.fields)) {
            body.append(editor(child, object(current)[child.id], next => change({...object(current), [child.id]: next}), [...path, child.id]));
          }
          if (!list(type.fields).length) body.append(button('Use empty record', 'ghost small', () => { change({}); draw(); }));
        } else {
          if (!list(current).length) body.append(el('p', 'studio-muted studio-bp-collection-empty', 'No entries'));
          list(current).forEach((entry, index) => {
            const row = el('div', 'studio-bp-list-entry');
            row.append(editor({id: String(index), name: `Entry ${index + 1}`, valueType: type.elementType, nullable: false}, entry, next => {
              const entries = [...list(current)]; entries[index] = next; change(entries);
            }, [...path, index]));
            const remove = button('Remove entry', 'ghost small', () => { change(list(current).filter((_, i) => i !== index)); draw(); });
            remove.setAttribute('aria-label', `Remove ${fieldLabel(field)} entry ${index + 1}`);
            row.append(remove); body.append(row);
          });
          const actions = el('div', 'studio-bp-collection-actions');
          const add = button('Add entry', 'ghost small', () => {
            const kind = type.elementType?.kind;
            change([...list(current), kind === 'record' ? {} : kind === 'list' ? [] : undefined]); draw();
          });
          add.disabled = list(current).length >= 256;
          actions.append(add);
          if (current == null) actions.append(button('Use empty list', 'ghost small', () => { change([]); draw(); }));
          body.append(actions);
        }
        if (field.nullable) body.append(button('Clear value', 'ghost small', () => { change(null); draw(); }));
      };
      draw(); box.append(body);
      return box;
    }

    const choices = type.kind === 'bool'
      ? [{value: true, label: booleanLabel(true)}, {value: false, label: booleanLabel(false)}] : choicesFor(field);
    const select = type.kind === 'bool' || type.kind === 'enum' || choices.length > 0 || field.reference===true;
    const input = el(select ? 'select' : field.display==='multiline'?'textarea':'input');
    input.name = path.length === 1 ? field.id : JSON.stringify(path);
    input.dataset.fieldPath = JSON.stringify(path);
    inputs.set(JSON.stringify(path), input);
    if (select) {
      input.append(new Option(locale==='zh-CN'?'请选择':'Choose an option', ''));
      for (const choice of choices) {
        const option = new Option(choice.label ?? String(choice.value), String(choice.value));
        option.disabled = choice.disabled === true;
        input.append(option);
      }
      input.value = current == null ? '' : String(current);
      input.addEventListener('change', () => change(input.value === '' ? null : type.kind === 'bool' ? input.value === 'true' : input.value));
    } else if (field.display === 'datetime-local') {
      input.type='datetime-local';input.required=true;input.step='60';input.value=current??'';
      input.addEventListener('input',()=>change(input.value));
    } else if (field.display === 'money'||field.display==='hundredths') {
      input.type = 'number'; input.inputMode = 'decimal'; input.step = '0.01'; input.min = field.display==='hundredths'?'0':'0.01';
      input.placeholder = '0.00';
      input.value = Number.isSafeInteger(current) ? moneyText(current) : current ?? '';
      // Stored examples are cents. Draft typing stays in major units until submission.
      input.addEventListener('input', () => change(input.value));
    } else if (clockField(field)) {
      input.type = 'text';
      input.placeholder = locale === 'zh-CN' ? 'HH:mm 或分钟数' : 'HH:mm or minutes';
      // Keep partial and rejected text editable across re-renders. Parse on submit.
      input.value = current == null ? '' : clockText(current);
      input.addEventListener('input', () => change(input.value));
    } else {
      if(field.display==='multiline')input.rows=5;
      else if(field.display==='secret'){input.type='password';input.autocomplete='new-password';}
      else input.type = field.display === 'date' ? 'date' : type.kind === 'integer' ? 'number' : 'text';
      if (input.type === 'number') input.step = '1';
      if (input.type === 'text' && /^(?:date|day|日期)$/iu.test(field.name)) input.placeholder = 'YYYY-MM-DD';
      input.value = current == null ? '' : String(current);
      input.addEventListener('input', () => change(input.type === 'number' ? input.value === '' ? null : +input.value : input.value));
    }
    input.required = !field.nullable && (type.kind !== 'text' || field.nonEmpty === true || field.display === 'date' && !field.optionalDate || field.requiredText === true);
    box.append(input);
    showTrialTextLimit(box, input, field, locale);
    return box;
  }

  function inputValue(field, value, path = [field.id]) {
    const type = typeOf(field);
    const fail = (message, label = path.join(' › ')) => { throw Object.assign(new Error(`${label} ${message}`), {fieldPath: JSON.stringify(path)}); };
    if (field.display==='datetime-local') {
      // Both endpoints are local civil time, including midnight crossings.
      const ms=Date.parse(`${value}:00Z`);
      if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,16)!==value)fail('requires a date and time.');
      return ms/60000;
    }
    if ((field.display === 'money'||field.display==='hundredths') && typeof value === 'string') value = toCents(value);
    // A blank text control represents the declared empty string when nonEmpty is false.
    if (value === undefined && type.kind === 'text' && !field.nullable && !field.nonEmpty) value = '';
    // A required fieldset has child controls even before one is edited. Validate
    // those children so empty text and explicit nullable fields stay representable.
    if (value === undefined && type.kind === 'record' && !field.nullable && list(type.fields).length) value = {};
    if (value == null || value === '' && field.nullable) {
      if (field.nullable) return null;
      fail('requires a value.');
    }
    if (clockField(field) && typeof value === 'string') {
      value = clockMinutes(value);
      if (!Number.isSafeInteger(value)) fail(locale === 'zh-CN' ? '请输入有效时间（如 09:05）或整数分钟。' : 'Enter a time (09:05) or whole minutes.',
        fieldLabel?.(field) || field.name);
    }
    if (type.kind === 'record') {
      if (typeof value !== 'object' || Array.isArray(value)) fail('requires a record.');
      return Object.fromEntries(list(type.fields).map(child => [child.id, inputValue(child, value[child.id], [...path, child.id])]));
    }
    if (type.kind === 'list') {
      if (!Array.isArray(value)) fail('requires a list.');
      if (value.length > 256) fail('exceeds 256 entries.');
      return value.map((entry, index) => inputValue({id: String(index), valueType: type.elementType, nullable: false}, entry, [...path, index]));
    }
    if (type.kind === 'bool' && typeof value !== 'boolean') fail('requires Yes or No.');
    if (type.kind === 'integer' && (!Number.isSafeInteger(value) || Object.is(value, -0))) fail('requires a whole number.');
    if (['text', 'entityRef'].includes(type.kind) && typeof value !== 'string') fail('requires text.');
    if ((field.nonEmpty || type.kind === 'entityRef') && value === '') fail('requires a nonempty value.');
    if (type.kind === 'enum' && !list(domains.get(type.enumId)).includes(value)) fail('requires a declared option.');
    return value;
  }

  function readValue(field, value) {
    const type = typeOf(field);
    if (value == null) return el('span', '', valueText(value));
    if (type.kind === 'record' && typeof value === 'object' && !Array.isArray(value)) {
      const result = el('dl', 'studio-bp-nested-values');
      for (const child of list(type.fields)) {
        const data = el('dd'); data.append(readValue(child, value[child.id]));
        result.append(el('dt', '', fieldLabel({...child, unit: child.valueType?.unit})), data);
      }
      return result;
    }
    if (type.kind === 'list' && Array.isArray(value)) {
      if (!value.length) return el('span', 'studio-muted', 'No entries');
      if (type.elementType?.kind === 'record') {
        const scroll = el('div', 'studio-bp-table-scroll studio-bp-nested-table');
        const table = el('table', 'studio-bp-table');
        const header = table.createTHead().insertRow();
        for (const child of list(type.elementType.fields)) header.append(el('th', '', fieldLabel({...child, unit: child.valueType?.unit})));
        const body = table.createTBody();
        for (const entry of value) {
          const row = body.insertRow();
          for (const child of list(type.elementType.fields)) row.insertCell().append(readValue(child, object(entry)[child.id]));
        }
        scroll.append(table); return scroll;
      }
      const entries = el('ol', 'studio-bp-value-list');
      for (const entry of value) {
        const row = el('li'); row.append(readValue({valueType: type.elementType}, entry)); entries.append(row);
      }
      return entries;
    }
    return el('span', '', clockField(field) ? clockText(value) : valueText(value));
  }
  function compactValue(field, value) {
    const type = typeOf(field);
    if (value == null) return valueText(value);
    if (type.kind === 'list') {
      if (!Array.isArray(value)) return valueText(null);
      return `${value.length} ${value.length === 1 ? 'entry' : 'entries'}`;
    }
    if (type.kind === 'record') {
      if (typeof value !== 'object' || Array.isArray(value)) return valueText(null);
      const count = list(type.fields).filter(child => Object.hasOwn(value, child.id)).length;
      return `${count} ${count === 1 ? 'field' : 'fields'}`;
    }
    return clockField(field) ? clockText(value) : valueText(value);
  }
  const markError = (path, errorId) => {
    for (const input of inputs.values()) input.setAttribute('aria-invalid', 'false');
    const input = inputs.get(path);
    if (input) { input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', errorId); input.focus(); }
  };
  return {editor, inputValue, readValue, compactValue, markError};
}
