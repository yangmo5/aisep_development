import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const here = import.meta.dirname;
const protoDir = path.resolve(here, '..');
const srcDir = path.join(here, 'src');
const dataPath = path.join(protoDir, 'p11-lite-data.json');
const outPath = path.join(protoDir, 'aisep-p11-lite.html');

const [css, body, core, renderA, renderB, renderC] = await Promise.all([
  readFile(path.join(srcDir, 'style.css'), 'utf8'),
  readFile(path.join(srcDir, 'body.html'), 'utf8'),
  readFile(path.join(srcDir, 'app-core.js'), 'utf8'),
  readFile(path.join(srcDir, 'app-render-a.js'), 'utf8'),
  readFile(path.join(srcDir, 'app-render-b.js'), 'utf8'),
  readFile(path.join(srcDir, 'app-render-c.js'), 'utf8')
]);

const raw = await readFile(dataPath, 'utf8');
const data = JSON.parse(raw);
const inlineJson = JSON.stringify(data).replace(/<\//g, '<\\/');
const app = ['(function () {', core, renderA, renderB, renderC, 'boot();', '})();'].join('\n');

const html = [
  '<!doctype html>',
  '<html lang="zh-CN">',
  '<head>',
  '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
  '<meta name="color-scheme" content="light">',
  '<title>AISEP · Odoo Compatibility Workbench · P11-Lite</title>',
  '<style>',
  css,
  '</style>',
  '</head>',
  '<body class="is-booting">',
  body,
  '<script type="application/json" id="p11-data">' + inlineJson + '</script>',
  '<script>',
  app,
  '</script>',
  '</body>',
  '</html>',
  ''
].join('\n');

await writeFile(outPath, html, 'utf8');
console.log('built ' + outPath);
console.log('bytes ' + Buffer.byteLength(html, 'utf8') + ' · cases ' + data.cases.length + ' · schema ' + data.schema);
