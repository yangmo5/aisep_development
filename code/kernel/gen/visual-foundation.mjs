const compositionClass = /(?:^|[^\w-])aisep-(?:focus-grid|readout|entry-grid|field|action-row|scroll|feedback)(?![\w-])/u;
const recordClass = /(?:^|[^\w-])aisep-(?:sheet|grow|records|number|state)(?![\w-])/u;
const tags = /<!--[\s\S]*?(?:-->|$)|<(style|script|title|textarea)(?=[\s/>])((?:[^"'<>]|"[^"]*"|'[^']*')*)>[\s\S]*?<\/\1\s*>|<([a-z][\w:-]*)(?=[\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>/giu;
const attributes = /([^\s"'<>/=]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?/gu;

const compositionCss = `.aisep-focus-grid {
  display: grid; grid-template-columns: repeat(var(--focus-columns, 2), minmax(0, 1fr));
  gap: var(--work-gap, clamp(10px, 2.5vw, 24px));
}
.aisep-readout {
  font-size: var(--readout-size, clamp(3rem, 12vw, 8rem)); font-weight: 720;
  line-height: .98; letter-spacing: -.045em; font-variant-numeric: tabular-nums lining-nums;
}
.aisep-entry-grid {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--field-width, 10rem)), 1fr));
  align-items: end; gap: var(--work-gap, 12px);
}
.aisep-field { display: grid; gap: 5px; min-width: 0; }
.aisep-field [aria-invalid="true"] { border-color: var(--danger); }
.aisep-action-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; }
:where(.aisep-focus-grid, .aisep-entry-grid, .aisep-action-row) > * { min-width: 0; }
.aisep-scroll { min-width: 0; max-width: 100%; overflow-x: auto; }
.aisep-feedback:empty {
  display: block; position: absolute; width: 1px; height: 1px; overflow: hidden;
  clip-path: inset(50%); padding: 0; border: 0;
}`;

const recordCss = `
main.aisep-sheet {
  box-sizing: border-box;
  inline-size: 100%; max-inline-size: 72rem; margin-inline: auto;
  padding: 20px clamp(16px, 4%, 32px) 28px;
  display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; gap: 20px;
  color: var(--ink, #1c1917);
}
main.aisep-sheet > h1, main.aisep-sheet > header > h1 {
  font-size: clamp(22px, 2.6vw, 26px); font-weight: 680; line-height: 1.2; letter-spacing: -.02em;
}
main.aisep-sheet > :where(form, section) + section {
  border-block-start: 1px solid var(--line, #e7e5e4); padding-block-start: 14px;
}
main.aisep-sheet > section > h2 {
  margin-block-end: 8px; font-size: 15px; font-weight: 650;
}

/* A long field opts into a flexible row without changing the existing grid. */
.aisep-entry-grid:has(> .aisep-field.aisep-grow) {
  display: flex; flex-wrap: wrap; align-items: flex-end;
  container: aisep-entry-grid / inline-size;
}
:where(.aisep-entry-grid:has(> .aisep-field.aisep-grow)) > .aisep-field {
  flex: 0 1 min(100%, var(--field-width, 7.5rem));
}
.aisep-entry-grid > .aisep-field.aisep-grow { flex: 1 1 min(100%, 20rem); }
@container aisep-entry-grid (width < 36rem) {
  .aisep-entry-grid > .aisep-field.aisep-grow { flex-basis: 100%; }
}
.aisep-entry-grid:has(> .aisep-field.aisep-grow) > .aisep-field :where(
  input:not([type="hidden"], [type="checkbox"], [type="radio"], [type="file"], [type="range"], [type="color"]), select
) { block-size: 34px; }
.aisep-entry-grid:has(> .aisep-field.aisep-grow) :where(button) {
  min-block-size: 34px; max-inline-size: 100%; overflow-wrap: anywhere;
}

.aisep-scroll:has(> table.aisep-records) {
  border: 1px solid var(--line, #e7e5e4); border-radius: 8px;
}
.aisep-scroll:has(> table.aisep-records):focus-visible { outline-offset: -2px; }
.aisep-scroll > table.aisep-records { min-inline-size: 30rem; }
table.aisep-records {
  inline-size: 100%; border-collapse: separate; border-spacing: 0;
  color: var(--ink, #1c1917); font-size: 14px; line-height: 1.45; overflow-wrap: anywhere;
}
table.aisep-records > :where(thead, tbody, tfoot) > tr { height: 40px; }
table.aisep-records > :where(thead, tbody, tfoot) > tr > :where(th, td) {
  padding: 5px 12px; vertical-align: middle; border-block-end: 1px solid var(--line, #e7e5e4);
}
table.aisep-records > thead > tr > th {
  background: var(--surface-2, #fafaf9); color: var(--ink-2, #44403c);
  border-block-end-color: var(--line-strong, #d6d3d1); font-size: 13px; font-weight: 650;
}
.aisep-scroll > table.aisep-records > thead > tr > th {
  position: sticky; inset-block-start: 0; z-index: 1;
}
table.aisep-records > tbody > tr:hover {
  background: color-mix(in srgb, var(--ink, #1c1917) 4%, var(--surface, white));
}
table.aisep-records > tbody > tr:focus-within { background: var(--accent-soft, #eef2fd); }
table.aisep-records > tbody:last-child > tr:last-child > :where(th, td) { border-block-end: 0; }
table.aisep-records > tbody :where(button:not(.link)) {
  min-block-size: 28px; padding: 2px 8px; font-size: 13px;
}
table.aisep-records :where(th, td).aisep-number {
  text-align: right; font-variant-numeric: tabular-nums lining-nums; white-space: nowrap;
}
table.aisep-records :where(th, td):is(.aisep-state, :has(> .aisep-state)) {
  inline-size: 1%; min-inline-size: 9rem;
}
table.aisep-records .aisep-state:not(th, td) {
  display: inline-flex; align-items: center; min-block-size: 22px; max-inline-size: 100%;
  padding: 2px 7px; border-radius: 6px;
  background-color: color-mix(in srgb, currentColor 8%, var(--surface, white));
  font-size: 12px; font-weight: 550; line-height: 1.3;
  white-space: normal; overflow-wrap: anywhere;
}
table.aisep-records .aisep-state.tag::before { flex: none; background: currentColor; }`;

// Replace managed blocks when a later layout opts into records. Keep authored
// styles and raw text intact, and keep one marker understood by the style editor.
export function includeVisualFoundation(html) {
  const records = recordClass.test(html);
  if (!records && !compositionClass.test(html)) return html;

  const block = `<style data-aisep-composition>\n@layer aisep-composition {\n${compositionCss}${records ? recordCss : ''}\n}\n</style>`;
  const managed = [];
  let headEnd, htmlEnd;
  for (const match of html.matchAll(tags)) {
    const [, rawTag, rawAttributes, tag] = match;
    const end = match.index + match[0].length;
    if (rawTag?.toLowerCase() === 'style' &&
      [...rawAttributes.matchAll(attributes)].some(([, name]) => name.toLowerCase() === 'data-aisep-composition')) {
      managed.push({ start: match.index, end });
    }
    if (tag?.toLowerCase() === 'head') headEnd ??= end;
    if (tag?.toLowerCase() === 'html') htmlEnd ??= end;
  }

  if (managed.length) {
    let updated = '', cursor = 0;
    for (const [index, { start, end }] of managed.entries()) {
      updated += html.slice(cursor, start) + (index === 0 ? block : '');
      cursor = end;
    }
    return updated + html.slice(cursor);
  }
  if (headEnd !== undefined) return html.slice(0, headEnd) + block + html.slice(headEnd);
  if (htmlEnd !== undefined) return html.slice(0, htmlEnd) + `<head>${block}</head>` + html.slice(htmlEnd);
  return html;
}
