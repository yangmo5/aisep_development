export const THEME_PRESETS = Object.freeze([
  'clean-slate',
  'warm-editorial',
  'compact-workbench',
  'crisp-utility',
]);

const compositionClass = /(?:^|[^\w-])aisep-(?:focus-grid|readout|entry-grid|field|action-row|scroll|feedback)(?![\w-])/u;
const recordClass = /(?:^|[^\w-])aisep-(?:sheet|grow|records|number|state)(?![\w-])/u;
const primitiveClass = /(?:^|[^\w-])aisep-(?:pill|empty|toast|banner|surface|appbar|tabs|btn|avatar|feed|diff)(?![\w-])/u;
const themeAttr = /\bdata-aisep-theme\s*=\s*(?:"(?:clean-slate|warm-editorial|compact-workbench|crisp-utility)"|'(?:clean-slate|warm-editorial|compact-workbench|crisp-utility)')/iu;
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

const commercialCss = `
:root {
  --aisep-font: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif;
  --aisep-mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  --aisep-space-1: 4px;
  --aisep-space-2: 8px;
  --aisep-space-3: 16px;
  --aisep-space-4: 24px;
  --aisep-space-5: 32px;
  --aisep-radius-sm: 6px;
  --aisep-radius-md: 8px;
  --aisep-radius-lg: 10px;
  --aisep-control-h: 32px;
  --aisep-hairline: rgba(15, 23, 42, 0.08);
  --aisep-shadow-xs: 0 1px 2px rgba(15, 23, 42, 0.04);
  --aisep-shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.08), 0 0 0 1px rgba(15, 23, 42, 0.04);
  --aisep-focus-ring: rgba(37, 99, 235, 0.14);
}
:where(:root[data-aisep-theme="clean-slate"], :root:has([data-aisep-theme="clean-slate"])) {
  --aisep-accent: #2563eb;
  --aisep-focus-ring: rgba(37, 99, 235, 0.14);
  --primary: var(--aisep-accent);
  --accent: var(--aisep-accent);
}
:where([data-aisep-theme="clean-slate"]) {
  --bg: #f6f7f9;
  --surface: #ffffff;
  --surface-2: #f8fafc;
  --surface-hover: #f8fafc;
  --ink: #0f172a;
  --ink-2: #475569;
  --muted: #64748b;
  --faint: #94a3b8;
  --line: rgba(15, 23, 42, 0.08);
  --line-strong: rgba(15, 23, 42, 0.14);
  --aisep-accent: #2563eb;
  --aisep-focus-ring: rgba(37, 99, 235, 0.14);
  --accent-soft: color-mix(in srgb, var(--aisep-accent) 9%, var(--surface));
  font-family: var(--aisep-font);
  font-size: 14px;
  line-height: 1.55;
  background-color: var(--bg);
  color: var(--ink);
  -webkit-font-smoothing: antialiased;
}
:where(:root[data-aisep-theme="warm-editorial"], :root:has([data-aisep-theme="warm-editorial"])) {
  --aisep-accent: #b45309;
  --aisep-focus-ring: rgba(180, 83, 9, 0.16);
  --primary: var(--aisep-accent);
  --accent: var(--aisep-accent);
}
:where([data-aisep-theme="warm-editorial"]) {
  --bg: #faf8f5;
  --surface: #ffffff;
  --surface-2: #f5f2ec;
  --surface-hover: #f8f6f2;
  --ink: #1c1917;
  --ink-2: #57534e;
  --muted: #78716c;
  --faint: #a8a29e;
  --line: rgba(41, 37, 36, 0.09);
  --line-strong: rgba(41, 37, 36, 0.17);
  --aisep-accent: #b45309;
  --aisep-focus-ring: rgba(180, 83, 9, 0.16);
  --accent-soft: color-mix(in srgb, var(--aisep-accent) 9%, var(--surface));
  font-family: var(--aisep-font);
  font-size: 14px;
  line-height: 1.6;
  background-color: var(--bg);
  color: var(--ink);
  -webkit-font-smoothing: antialiased;
}
:where(:root[data-aisep-theme="compact-workbench"], :root:has([data-aisep-theme="compact-workbench"])) {
  --aisep-accent: #4f46e5;
  --aisep-focus-ring: rgba(79, 70, 229, 0.15);
  --primary: var(--aisep-accent);
  --accent: var(--aisep-accent);
}
:where([data-aisep-theme="compact-workbench"]) {
  --bg: #f4f5f7;
  --surface: #ffffff;
  --surface-2: #f8f9fb;
  --surface-hover: #f3f4f6;
  --ink: #111827;
  --ink-2: #4b5563;
  --muted: #6b7280;
  --faint: #9ca3af;
  --line: rgba(17, 24, 39, 0.08);
  --line-strong: rgba(17, 24, 39, 0.15);
  --aisep-accent: #4f46e5;
  --aisep-focus-ring: rgba(79, 70, 229, 0.15);
  --accent-soft: color-mix(in srgb, var(--aisep-accent) 9%, var(--surface));
  --work-gap: 8px;
  font-family: var(--aisep-font);
  font-size: 13.5px;
  line-height: 1.5;
  background-color: var(--bg);
  color: var(--ink);
  -webkit-font-smoothing: antialiased;
}
:where(:root[data-aisep-theme="crisp-utility"], :root:has([data-aisep-theme="crisp-utility"])) {
  --aisep-accent: #0f766e;
  --aisep-focus-ring: rgba(15, 118, 110, 0.15);
  --primary: var(--aisep-accent);
  --accent: var(--aisep-accent);
}
:where([data-aisep-theme="crisp-utility"]) {
  --bg: #f8fafc;
  --surface: #ffffff;
  --surface-2: #f1f5f9;
  --surface-hover: #f8fafc;
  --ink: #09090b;
  --ink-2: #3f3f46;
  --muted: #71717a;
  --faint: #a1a1aa;
  --line: rgba(15, 23, 42, 0.10);
  --line-strong: rgba(15, 23, 42, 0.18);
  --aisep-accent: #0f766e;
  --aisep-focus-ring: rgba(15, 118, 110, 0.15);
  --accent-soft: color-mix(in srgb, var(--aisep-accent) 9%, var(--surface));
  font-family: var(--aisep-font);
  font-size: 14px;
  line-height: 1.55;
  background-color: var(--bg);
  color: var(--ink);
  -webkit-font-smoothing: antialiased;
}
:where([data-aisep-theme]) h1 {
  font-size: 18px;
  font-weight: 650;
  line-height: 1.3;
  letter-spacing: -0.02em;
  color: var(--ink);
}
:where([data-aisep-theme]) :where(p, li) {
  line-height: 1.6;
}
.aisep-surface {
  background: var(--surface, #ffffff);
  border: 1px solid var(--line, var(--aisep-hairline));
  border-radius: var(--aisep-radius-lg, 10px);
  box-shadow: var(--aisep-shadow-xs, 0 1px 2px rgba(15, 23, 42, 0.04));
}
.aisep-surface .aisep-surface {
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}
.aisep-appbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 16px;
  min-block-size: 52px;
  padding: 10px clamp(16px, 3vw, 24px);
  background: color-mix(in srgb, var(--surface, #ffffff) 94%, transparent);
  border-block-end: 1px solid var(--line, var(--aisep-hairline));
  backdrop-filter: blur(8px);
}
.aisep-appbar-title {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.aisep-appbar-title h1 {
  margin: 0;
  font-size: 18px;
  font-weight: 650;
  line-height: 1.25;
  letter-spacing: -0.02em;
  color: var(--ink, #0f172a);
}
.aisep-appbar-meta {
  font-size: 12px;
  color: var(--muted, #64748b);
  font-variant-numeric: tabular-nums lining-nums;
  white-space: nowrap;
}
.aisep-tabs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: var(--aisep-radius-md, 8px);
  background: color-mix(in srgb, var(--ink, #0f172a) 5.5%, transparent);
}
.aisep-tabs > :where(button, a) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-block-size: 28px;
  height: 28px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--aisep-radius-sm, 6px);
  background: transparent;
  color: var(--ink-2, #475569);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1;
  text-decoration: none;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease, color 140ms ease, box-shadow 140ms ease;
}
.aisep-tabs > :where(button, a):hover {
  color: var(--ink, #0f172a);
  background: color-mix(in srgb, var(--surface, #ffffff) 55%, transparent);
}
.aisep-tabs > :where(button, a):is(.active, [aria-selected="true"], [aria-current="true"]) {
  background: var(--surface, #ffffff);
  color: var(--ink, #0f172a);
  font-weight: 600;
  box-shadow: var(--aisep-shadow-sm, 0 1px 2px rgba(15, 23, 42, 0.08), 0 0 0 1px rgba(15, 23, 42, 0.04));
}
.aisep-tabs .aisep-tabs-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-inline-size: 18px;
  height: 16px;
  padding: 0 5px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 550;
  font-variant-numeric: tabular-nums lining-nums;
  background: color-mix(in srgb, var(--ink, #0f172a) 7%, transparent);
  color: var(--muted, #64748b);
}
.aisep-tabs > :is(.active, [aria-selected="true"], [aria-current="true"]) .aisep-tabs-count {
  background: var(--accent-soft, #eff6ff);
  color: var(--aisep-accent, #2563eb);
}
.aisep-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-block-size: var(--aisep-control-h, 32px);
  padding: 0 12px;
  border-radius: var(--aisep-radius-sm, 6px);
  border: 1px solid var(--line-strong, rgba(15, 23, 42, 0.14));
  background: var(--surface, #ffffff);
  color: var(--ink, #0f172a);
  font-family: inherit;
  font-size: 13px;
  font-weight: 550;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  box-shadow: 0 1px 1px rgba(15, 23, 42, 0.03);
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, box-shadow 140ms ease, transform 80ms ease;
}
.aisep-btn:hover:not(:disabled) {
  background: var(--surface-hover, #f8fafc);
  border-color: color-mix(in srgb, var(--ink, #0f172a) 22%, transparent);
}
.aisep-btn:active:not(:disabled) {
  transform: translateY(0.5px);
  background: var(--surface-2, #f1f5f9);
}
.aisep-btn:focus-visible {
  outline: none;
  border-color: var(--aisep-accent, #2563eb);
  box-shadow: 0 0 0 3px var(--aisep-focus-ring, rgba(37, 99, 235, 0.14));
}
.aisep-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
  box-shadow: none;
}
.aisep-btn-sm {
  min-block-size: 28px;
  padding: 0 9px;
  font-size: 12px;
  font-weight: 500;
}
.aisep-btn-primary {
  background: var(--aisep-accent, #2563eb);
  border-color: var(--aisep-accent, #2563eb);
  color: #ffffff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.18);
}
.aisep-btn-primary:hover:not(:disabled) {
  background: color-mix(in srgb, var(--aisep-accent, #2563eb), #000000 10%);
  border-color: color-mix(in srgb, var(--aisep-accent, #2563eb), #000000 10%);
}
.aisep-btn-primary:active:not(:disabled) {
  background: color-mix(in srgb, var(--aisep-accent, #2563eb), #000000 16%);
}
.aisep-btn-ghost {
  background: transparent;
  border-color: transparent;
  color: var(--ink-2, #475569);
  box-shadow: none;
}
.aisep-btn-ghost:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ink, #0f172a) 5.5%, transparent);
  border-color: transparent;
  color: var(--ink, #0f172a);
}
.aisep-btn-ghost:active:not(:disabled) {
  background: color-mix(in srgb, var(--ink, #0f172a) 9%, transparent);
}
.aisep-btn-danger {
  background: transparent;
  border-color: transparent;
  color: #b42318;
  box-shadow: none;
}
.aisep-btn-danger:hover:not(:disabled) {
  background: #fef2f2;
  border-color: rgba(180, 35, 24, 0.18);
  color: #991b1b;
}
.aisep-btn-danger:active:not(:disabled) {
  background: #fee2e2;
}
.aisep-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  inline-size: 30px;
  block-size: 30px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 650;
  line-height: 1;
  letter-spacing: -0.01em;
  user-select: none;
  background: #eef2ff;
  color: #4338ca;
  box-shadow: inset 0 0 0 1px rgba(15, 23, 42, 0.06);
}
.aisep-avatar[data-size="sm"] { inline-size: 24px; block-size: 24px; font-size: 10.5px; }
.aisep-avatar[data-size="lg"] { inline-size: 36px; block-size: 36px; font-size: 13px; }
.aisep-avatar[data-tone="blue"] { background: #eff6ff; color: #1d4ed8; }
.aisep-avatar[data-tone="indigo"] { background: #eef2ff; color: #4338ca; }
.aisep-avatar[data-tone="emerald"] { background: #ecfdf5; color: #047857; }
.aisep-avatar[data-tone="amber"] { background: #fffbeb; color: #b45309; }
.aisep-avatar[data-tone="violet"] { background: #f5f3ff; color: #6d28d9; }
.aisep-avatar[data-tone="teal"] { background: #f0fdfa; color: #0f766e; }
.aisep-avatar[data-tone="rose"] { background: #fff1f2; color: #be123c; }
.aisep-avatar[data-tone="slate"] { background: #f1f5f9; color: #334155; }
.aisep-feed {
  display: flex;
  flex-direction: column;
  background: var(--surface, #ffffff);
}
.aisep-feed-row {
  padding: 14px 20px;
  border-block-end: 1px solid var(--line, var(--aisep-hairline));
  transition: background-color 120ms ease;
}
.aisep-feed-row:last-child { border-block-end: 0; }
.aisep-feed-row:hover { background: var(--surface-hover, #f8fafc); }
.aisep-diff {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.aisep-diff-col {
  padding: 10px 12px;
  border-radius: var(--aisep-radius-md, 8px);
  border: 1px solid var(--line, var(--aisep-hairline));
  background: var(--surface-2, #f8fafc);
  font-size: 13.5px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.aisep-diff-col:is(.old, [data-kind="old"]) {
  background: #fef2f2;
  border-color: rgba(185, 28, 28, 0.16);
  color: #450a0a;
}
.aisep-diff-col:is(.new, [data-kind="new"]) {
  background: #f0fdf4;
  border-color: rgba(21, 128, 61, 0.18);
  color: #052e16;
}
.aisep-diff-label {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-block-end: 4px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--muted, #64748b);
}
.aisep-diff-col:is(.old, [data-kind="old"]) .aisep-diff-label { color: #991b1b; }
.aisep-diff-col:is(.new, [data-kind="new"]) .aisep-diff-label { color: #166534; }
@media (max-width: 640px) {
  .aisep-diff { grid-template-columns: minmax(0, 1fr); }
}
.aisep-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-block-size: 22px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 560;
  line-height: 1.25;
  white-space: nowrap;
  font-variant-numeric: tabular-nums lining-nums;
  background: color-mix(in srgb, currentColor 9%, var(--surface, #ffffff));
  color: var(--ink-2, #475569);
}
.aisep-pill[data-tone]::before {
  content: "";
  inline-size: 6px;
  block-size: 6px;
  border-radius: 999px;
  flex-shrink: 0;
  background: currentColor;
}
.aisep-pill[data-tone="ok"] { color: #15803d; background: #ecfdf5; }
.aisep-pill[data-tone="warn"] { color: #b45309; background: #fffbeb; }
.aisep-pill[data-tone="danger"] { color: #b91c1c; background: #fef2f2; }
.aisep-pill[data-tone="info"] { color: #1d4ed8; background: #eff6ff; }
.aisep-empty {
  padding: var(--aisep-space-5, 32px) var(--aisep-space-3, 16px);
  text-align: center;
  color: var(--muted, #64748b);
  font-size: 13.5px;
  line-height: 1.55;
  border: 0;
  border-radius: var(--aisep-radius-md, 8px);
  background: transparent;
}
.aisep-toast, .aisep-banner {
  display: flex;
  align-items: center;
  gap: var(--aisep-space-2, 8px);
  padding: 8px 12px;
  border: 1px solid var(--line, var(--aisep-hairline));
  border-radius: var(--aisep-radius-sm, 6px);
  background: var(--surface, #ffffff);
  color: var(--ink, #0f172a);
  font-size: 13px;
  line-height: 1.45;
}
.aisep-toast:empty, .aisep-banner:empty { display: none; }
.aisep-toast[data-tone="ok"], .aisep-banner[data-tone="ok"] { color: #166534; background: #f0fdf4; border-color: rgba(22, 101, 52, 0.18); }
.aisep-toast[data-tone="warn"], .aisep-banner[data-tone="warn"] { color: #92400e; background: #fffbeb; border-color: rgba(146, 64, 14, 0.20); }
.aisep-toast[data-tone="danger"], .aisep-banner[data-tone="danger"], .aisep-toast[data-tone="error"], .aisep-banner[data-tone="error"] { color: #991b1b; background: #fef2f2; border-color: rgba(153, 27, 27, 0.20); }
.aisep-toast[data-tone="info"], .aisep-banner[data-tone="info"] { color: #1e40af; background: #eff6ff; border-color: rgba(30, 64, 175, 0.18); }`;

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
table.aisep-records .aisep-state:not(th, td),
table.aisep-records td.aisep-state > .tag {
  display: inline-flex; align-items: center; min-block-size: 22px; max-inline-size: 100%;
  padding: 2px 7px; border-radius: 6px;
  background-color: color-mix(in srgb, currentColor 8%, var(--surface, white));
  font-size: 12px; font-weight: 550; line-height: 1.3;
  white-space: normal; overflow-wrap: anywhere;
}
table.aisep-records .aisep-state.tag::before,
table.aisep-records td.aisep-state > .tag::before { flex: none; background: currentColor; }`;

// Replace managed blocks when a later layout opts into records or theme presets. Keep
// authored styles and raw text intact, and keep one marker understood by the style editor.
export function includeVisualFoundation(html) {
  const records = recordClass.test(html);
  const commercial = primitiveClass.test(html) || themeAttr.test(html);
  if (!records && !commercial && !compositionClass.test(html)) return html;

  const layers = [compositionCss, commercial && commercialCss, records && recordCss].filter(Boolean).join('');
  const block = `<style data-aisep-composition>\n@layer aisep-composition {\n${layers}\n}\n</style>`;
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
