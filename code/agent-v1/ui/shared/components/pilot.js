// Small DOM primitives shared by the two preview shells. They do not own business state.
export function node(tag, attributes = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'text') element.textContent = value;
    else if (key === 'className') element.className = value;
    else if (key.startsWith('on') && typeof value === 'function') element.addEventListener(key.slice(2).toLowerCase(), value);
    else if (['value', 'checked', 'disabled', 'selected', 'hidden'].includes(key)) element[key] = value;
    else element.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat(Infinity)) if (child !== null && child !== undefined && child !== false) element.append(child);
  return element;
}
export function button(label, onClick, variant = 'secondary', attributes = {}) {
  return node('button', {type: 'button', className: `se-button se-button--${variant}`, 'data-focus': `button:${label}`, text: label, onClick, ...attributes});
}
export function status(label, tone = 'neutral') { return node('span', {className: `se-status se-status--${tone}`, text: label}); }
export function field(label, control, hint = '') {
  return node('label', {className: 'se-field'}, node('span', {className: 'se-field__label', text: label}), control,
    hint && node('span', {className: 'se-field__hint', text: hint}));
}
export function select(label, value, options, onChange, attributes = {}) {
  return node('select', {className: 'se-select', 'aria-label': label, 'data-focus': `select:${label}`, onChange, ...attributes},
    options.map(([key, text]) => node('option', {value: key, text, selected: key === value})));
}
export function emptyState(title, description, action, tone = '') {
  return node('div', {className: `se-empty ${tone}`, role: 'status'},
    node('span', {className: 'se-empty__eyebrow', text: 'AISEP'}),
    node('h3', {text: title}), node('p', {text: description}), action);
}
