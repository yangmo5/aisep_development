const compositionClass = /(?:^|[^\w-])aisep-(?:focus-grid|readout|entry-grid|field|action-row|scroll|feedback)(?![\w-])/u;
const marker = /<style\b[^>]*\sdata-aisep-composition(?=[\s=>/])/iu;

const compositionCss = `@layer aisep-composition {
.aisep-focus-grid {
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
}
}`;

// Keep pages self-contained across the trial and export. A subsequent edit
// starts from the same stylesheet, and authored unlayered CSS takes precedence.
export function includeVisualFoundation(html) {
  if (!compositionClass.test(html) || marker.test(html)) return html;
  const block = `<style data-aisep-composition>\n${compositionCss}\n</style>`;
  const head = /<head\b[^>]*>/iu;
  if (head.test(html)) return html.replace(head, tag => tag + block);
  return html.replace(/<html\b[^>]*>/iu, tag => `${tag}<head>${block}</head>`);
}
