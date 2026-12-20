// Informative only. HTML maxlength counts UTF-16 units, which would reject
// legitimate astral characters before the prototype can run the actual guard.
export function textLimitHint(limits, value, locale) {
  const {min = 0, max} = limits;
  const size = Array.from(String(value ?? '').trim()).length;
  const range = max === undefined ? `≥ ${min}` : min === max ? `${max}` : `${min}–${max}`;
  const outside = size < min || (max !== undefined && size > max);
  const text = locale === 'zh-CN' ? `已输入 ${size} · 要求 ${range} 个字符（去首尾空白）`
    : `${size} entered · ${range} characters after trimming`;
  return {text, outside};
}

export function showTrialTextLimit(container, input, field, locale) {
  if (!field.textLimits) return;
  const hint = document.createElement('small');
  const refresh = () => {
    const {text, outside} = textLimitHint(field.textLimits, input.value, locale);
    hint.textContent = text;
    hint.className = outside && input.value ? 'studio-bp-inline-error' : 'studio-muted';
  };
  input.addEventListener('input', refresh);
  refresh();
  container.append(hint);
}
