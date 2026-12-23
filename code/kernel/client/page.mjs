import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export function checkResources(html) {
  if (typeof html !== 'string' || /<link\b|<[a-z][^>]*\s(?:src|srcset|poster)\s*=/iu.test(html)) {
    throw new TypeError('Expected self-contained HTML without external resources');
  }
}

const baseCss = readFileSync(new URL('./aisep-base.css', import.meta.url), 'utf8').replaceAll('\r\n', '\n');

// Explicit display rules on buttons and layout classes would otherwise override the browser's hidden attribute.
const hidden = '[hidden]:not([hidden="until-found" i]) { display: none !important; }';

// Both renderers use the same cascade. The probe installs its API before navigation instead.
export function prototypeHtml(html, client = '') {
  checkResources(html);
  // A generated HTML document may omit its head. Normalize it once for the probe,
  // Studio and standalone build so that the same styles and client are installed.
  const head=/<head\b[^>]*>/iu;
  if (!head.test(html)) html=html.replace(/<html\b[^>]*>/iu,tag=>tag+'<head></head>');
  return html.replace(head, tag => `${tag}<style>${baseCss}</style><style>${hidden}</style>${client}`);
}

export function policies(ui) {
  const hash = source => `'sha256-${createHash('sha256').update(source).digest('base64')}'`;
  const hashes = re => [...ui.matchAll(re)].map(match => hash(match[1])).join(' ');
  const scripts = hashes(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/giu);
  const styles = hashes(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/giu);
  return { scripts, styles };
}
