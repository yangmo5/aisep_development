// Compiles (contract, presentation, labels) into a deterministic, zero-external-resource
// self-contained HTML application powered by the AISEP Native Presentation Renderer.

import { readFileSync } from 'node:fs';
import { normalizePresentation } from '../dsl/presentation.mjs';
import { alignQueryLabels, creatorRestrictedCommands } from '../dsl/query-scope.mjs';

const nativeCss = readFileSync(new URL('./native-app.css', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const nativeRuntime = readFileSync(new URL('./native-runtime.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');

function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function safeJsonScript(value) {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

/**
 * Produces a deterministic, CSP-safe self-contained HTML document from an 8-tuple Presentation (P).
 * Zero LLM-authored HTML/JS; binds strictly to window.aisep at runtime.
 */
export function renderPresentationHtml({ contract, presentation, labels = {}, lang = 'zh-CN' }) {
  const normalized = presentation ? normalizePresentation(contract, presentation, labels) : presentation;
  const title = normalized?.brandTitle || normalized?.views?.[0]?.title || 'AISEP Application';
  const payload = safeJsonScript({ contract, presentation: normalized, labels: alignQueryLabels(contract, labels), lang,
    creatorRestrictedCommands: creatorRestrictedCommands(contract) });
  return [
    '<!doctype html>',
    `<html lang="${escapeHtml(lang)}">`,
    '<head>',
    '<meta charset="utf-8">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${nativeCss}</style>`,
    '</head>',
    '<body>',
    '<div id="aisep-root"></div>',
    `<script id="aisep-native-spec" type="application/json">${payload}</script>`,
    `<script>${nativeRuntime}</script>`,
    '</body>',
    '</html>',
  ].join('\n');
}
