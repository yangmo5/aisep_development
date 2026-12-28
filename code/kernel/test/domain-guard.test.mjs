import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const development = /健身|千卡|储物箱|收纳物品|零星采购|调休|羽毛球|耗材|申领单|甜品|泡芙|咖啡|积分|兑换单|卤肉饭|晚餐预订|琴房|展位|恒温箱|机时/u;
const domain = /留言|公告|班级|老师|学生|维修|报修|工单|报名|board|message|teacher|student|repair|ticket|signup|enrollment/iu;

// Detect literal paths and adjacent components in join/resolve calls, including Windows paths.
const fixturePath = /\btest(?:[\\/]+|['"`]\s*,\s*['"`])fixtures\b/iu;

test('gen, export, runtime and client cannot reference the hand-written test fixtures', () => {
  const violations = [];
  for (const dir of ['gen', 'export', 'runtime', 'client', 'dsl', 'render', 'orchestration']) for (const entry of readdirSync(join(root, dir), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const source = readFileSync(path, 'utf8');
    const match = fixturePath.exec(source);
    if (match) violations.push(`${relative(root, path)}:${source.slice(0, match.index).split('\n').length} test/fixtures`);
  }
  assert.deepEqual(violations, []);
});

test('runtime and export use only Node built-ins and relative kernel imports', () => {
  const violations = [];
  const importSpec = /(?:^|\n)\s*import\s+(?:[^'"]+\s+from\s+)?['"]([^'"]+)['"]/gu;
  for (const dir of ['runtime', 'export', 'dsl', 'render', 'orchestration']) {
    for (const entry of readdirSync(join(root, dir), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.mjs')) continue;
      const path = join(entry.parentPath, entry.name);
      const source = readFileSync(path, 'utf8');
      for (const match of source.matchAll(importSpec)) {
        const spec = match[1];
        if (spec.startsWith('node:')) continue;
        if (spec.startsWith('./') || ((dir === 'export' || dir === 'dsl' || dir === 'render' || dir === 'orchestration') && (spec.startsWith('../runtime/') || spec.startsWith('../client/') || spec.startsWith('../dsl/') || spec.startsWith('../render/') || spec.startsWith('../orchestration/') || spec.startsWith('../ui/') || spec.startsWith('../app/')))) continue;
        violations.push(`${relative(root, path)} -> ${spec}`);
      }
    }
  }
  assert.deepEqual(violations, []);
});

function vocabulary(name, line) {
  // Exempt only the browser transport syntax. Still check the handler, payload and remaining text.
  if (/^client[\\/](?:aisep-client|host)\.js$/u.test(name)) {
    line = line.replace(/\bwindow\.addEventListener\(['"]message['"],|\b(?:window\.parent|event\.source)\.postMessage\(/gu, '');
  }
  if (/^export[\\/]worker\.mjs$/u.test(name)) {
    line = line.replace(/\b(?:worker|parentPort)\.(?:on\('message',|postMessage\()/gu, '');
  }
  return domain.exec(line) ?? development.exec(line);
}

test('browser transport names do not excuse domain words on the same line or in other assets', () => {
  for (const script of ['client/host.js', 'client/aisep-client.js']) {
    assert.equal(vocabulary(script, "window.addEventListener('message', receive)"), null);
    assert.equal(vocabulary(script, 'window.parent.postMessage(value)'), null);
    assert.ok(vocabulary(script, "window.addEventListener('message', () => render('message'))"));
    assert.ok(vocabulary(script, "event.source.postMessage({type:'messages'})"));
    assert.ok(vocabulary(script, 'const message = 1;'));
  }
  assert.ok(vocabulary('client/aisep-base.css', '.message { color: red }'));
  assert.equal(vocabulary('export/worker.mjs', "worker.on('message', receive)"), null);
  assert.ok(vocabulary('export/worker.mjs', "parentPort.postMessage({name:'teacher'})"));
  assert.ok(vocabulary('client/host.html', '<label>报名</label>'));
  assert.ok(vocabulary('gen/prompts.mjs', "window.addEventListener('message', receive)"));
});

test('development topics are forbidden in product code and every top-level ladder module', () => {
  assert.ok(vocabulary('gen/prompts.mjs', '零星采购'));
  for (const file of readdirSync(join(root,'ladder')).filter(name => name.endsWith('.mjs'))) {
    assert.doesNotMatch(file, development);
    assert.doesNotMatch(readFileSync(join(root,'ladder',file), 'utf8'), development, file);
  }
});

test('runtime, gen, client and export contain no fixture vocabulary', () => {
  const violations = [];
  for (const dir of ['runtime', 'gen', 'client', 'export', 'dsl', 'render', 'orchestration']) {
    for (const entry of readdirSync(join(root, dir), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const path = join(entry.parentPath, entry.name);
      const name = relative(root, path);
      if (domain.test(name) || development.test(name)) violations.push(name);
      readFileSync(path, 'utf8').split(/\r?\n/).forEach((line, index) => {
        const match = vocabulary(name, line);
        if (match) violations.push(`${name}:${index + 1} ${match[0]}`);
      });
    }
  }
  assert.deepEqual(violations, []);
});

test('the benchmark and all local evaluation modules are free of topic literals, fixture imports and built-in suites', () => {
  const modules = new Set(['bench.mjs']);
  const extra = /图书|借阅|社团|报销|名额已满|留言板|维修员|提交报销|entry list|enrolment|library\.json/iu;
  for (const file of modules) {
    const code = readFileSync(join(root,'ladder',file),'utf8');
    assert.doesNotMatch(file,domain);
    assert.doesNotMatch(code,fixturePath,file);
    assert.doesNotMatch(code,domain,file);
    assert.doesNotMatch(code,extra,file);
    assert.doesNotMatch(code,/['"]\.\/run\.mjs['"]|levels\.json|proposal[\\/]evidence/u,file);
    for (const [,name] of code.matchAll(/['"]\.\/([^'"]+\.mjs)['"]/gu)) modules.add(name);
  }
  for (const file of ['runner','format','bind','checks','change-checks','browser']) assert.ok(modules.has(`${file}.mjs`));
});
