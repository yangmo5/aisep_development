// Read-only accounting of explicitly identified synthetic experiment ledgers.
// No configuration, developer-session records, project databases or model requests.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const label = process.argv[2];
if (!/^[a-z0-9-]+$/u.test(label ?? '') || process.argv.length !== 3) throw new Error('Provide an unused lowercase capture label');
const output = join(here, `r8-${label}`);
if (existsSync(output)) throw new Error('Capture label already used');
const ev = 'proposal/evidence/2026-12-30-goal';
const tmp = 'tmp/goal-20261230';
const sources = [];
const add = (group, path, namespace, extra = {}) => sources.push({ group, path, namespace, ...extra });
const project = (group, base, projectId, runIds) => {
  for (const run of runIds) add(group, `${base}/projects/${projectId}/kernel/${run}/usage.jsonl`, `project:${projectId}/run:${run}`);
};
const isolated = (group, path, namespace) => add(group, path, `isolated:${namespace}`);

project('Q1 采购首测', `${tmp}/qa/studio`, 'p_20261229_71fab3', [
  '1ec5c8c9-8cbc-4490-aaa5-1a2171a927ad', '4b9b4549-1e5a-4ad6-aa7a-1ab40588f953',
]);
project('Q2 采购复测', `${tmp}/qa-round2/studio`, 'p_20261229_77bed7', ['6b1e1a79-9605-419c-83a0-d41f5f4bbe98']);
project('留言板 L0', `${tmp}/board/studio`, 'p_20261229_f0e090', [
  '8268c0a5-ff28-428b-9023-04210f845b9e', 'e0dcf376-e32a-4ae5-8163-de6dd7cf6a0a', 'ea38fb46-4e16-445f-b4f0-c95a688e1184',
]);
project('留言板第二轮', `${tmp}/board-round2/studio`, 'p_20261229_758d69', [
  '1a37b9a3-cff2-4121-804b-773531e5a007', '586de8d7-0c11-4e14-be8f-f49005690b52',
]);
project('留言板第二轮', `${tmp}/board-round2/studio-old`, 'p_20261229_f0e090', ['7e982508-646c-4a97-a531-8a838b72efe3']);
project('留言板第三轮', `${tmp}/board-round3/studio`, 'p_20261229_758d69', [
  '0a8d1f35-9179-4a07-b392-b5a745ddffff', '6ad7c826-9abd-4734-ad91-8f1fe133f1f2', '8f07c72b-728c-4463-a777-c84ad73dafb2',
]);
project('Q3 采购演进', `${tmp}/evolution/studio`, 'p_20261229_77bed7', ['da8de07f-f3f8-45c7-94a8-1b213da30628']);
project('Q3 采购演进', `${tmp}/evolution/studio-v2`, 'p_20261229_77bed7', ['1147a140-7788-491c-b946-a6ded0a0ca5d']);
for (const run of ['live-verification-1', 'live-verification-2']) isolated('Q4 采购补验及浏览器', `${tmp}/evolution-v2/${run}/usage.jsonl`, `Q4/${run}`);
project('Q4 采购补验及浏览器', `${tmp}/evolution-v2/browser-studio`, 'p_20261229_77bed7', ['411893cd-8c8a-4292-93a8-248c94a4252f']);
for (const run of ['live-independent-01', 'live-preservation-02', 'live-preservation-03', 'archive-supplement-02-live-audit', 'live-preservation-05', 'live-preservation-06']) {
  isolated('Q5 采购补验', `${tmp}/evolution-v3/${run}/usage.jsonl`, `Q5/${run}`);
}
isolated('Q6 采购焦点复核', `${tmp}/evolution-v4/live-anchor-01/usage.jsonl`, 'Q6/live-anchor-01');
for (const run of ['live-operation-01', 'live-operation-02', 'live-pending-01']) {
  isolated('Q7 采购焦点复核', `${tmp}/evolution-v5/${run}/usage.jsonl`, `Q7/${run}`);
}
isolated('H5 角色补验', `${tmp}/role-recovery/archived-replay-de59ee87-31f2-4ba1-9a27-7c953f3be720/usage.jsonl`, 'H5/archived-replay-de59ee87');
for (const run of ['live-b0a280ce-20b1-4776-a767-731ef7a98db8', 'live-23415121-a958-4e19-bc5f-8e56d3417c17', 'live-a5528747-0352-4fd0-8f8e-7c6fb5b72fc0']) {
  isolated('H6 角色补验', `${tmp}/role-recovery-v2/${run}/usage.jsonl`, `H6/${run}`);
}
for (const run of ['replay-3757e214-890a-4f93-a9a3-dea40d262665', 'replay-59746bd8-0e00-4c07-89e9-aced117e36c1', 'replay-02b8ac2e-7421-4fd5-b9e3-4be01b1e61af']) {
  isolated('H7 角色独立复核', `${tmp}/role-recovery-v3/${run}/usage.jsonl`, `H7/${run}`);
}
for (const run of ['live-review', 'projection-review']) {
  isolated('H8 角色焦点复核', `${tmp}/role-recovery-v4/${run}/usage.jsonl`, `H8/${run}`);
}
for (const run of ['run-01-purchase', 'run-02-choir', 'run-03-purchase', 'run-04-risk']) isolated('G2 首轮理解', `${ev}/intake/runs/${run}/usage.jsonl`, `G2/${run}`);
project('P3 自由页', `${ev}/free-ui/live-before`, 'p_20261229_51f530', ['2862d80b-baae-42a3-8ad8-0fa2b3354e84']);
project('P3 自由页', `${ev}/free-ui/live-after`, 'p_20261229_ac3730', ['905d5ef0-c513-4845-a676-c0c1d9306400']);
isolated('G7 时间样式', `${ev}/time-input/live-local-patch/usage.jsonl`, 'G7/live-local-patch');
isolated('R4 强度对照', `${ev}/routing-effort/first-high/usage.jsonl`, 'R4/first-high');
project('R4 强度对照', `${ev}/routing-effort/isolated-data/studio`, 'p_20261229_8509e5', [
  'b2dcfea6-f680-444b-899e-872cbf2fe7f5', '11d2e100-fc20-4d67-a93c-803c47ba7813',
]);
isolated('R5 混合变更', `${ev}/selection-final/mixed-live/usage.jsonl`, 'R5/mixed-live');

// Known inherited copies are deliberately visited: same original project/run and
// call number must carry identical records, or collection fails instead of guessing.
project('Q2 采购复测', `${tmp}/evolution/baseline`, 'p_20261229_77bed7', ['6b1e1a79-9605-419c-83a0-d41f5f4bbe98']);
project('留言板第二轮', `${tmp}/board-round3/studio`, 'p_20261229_758d69', [
  '1a37b9a3-cff2-4121-804b-773531e5a007', '586de8d7-0c11-4e14-be8f-f49005690b52',
]);
const copyRoot = resolve(root, ev, 'free-ui-final');
for (const name of readdirSync(copyRoot).sort()) {
  const path = `${ev}/free-ui-final/${name}/projects/p_20261229_ac3730/kernel/905d5ef0-c513-4845-a676-c0c1d9306400/usage.jsonl`;
  if (existsSync(resolve(root, path))) add('P3 自由页', path, 'project:p_20261229_ac3730/run:905d5ef0-c513-4845-a676-c0c1d9306400');
}

// Only these known synthetic examples are read recursively. A record that
// claims live mode here is reported for review, not silently called simulated.
const synthetic = [];
function walkSynthetic(path) {
  if (!existsSync(path)) return;
  for (const item of readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const next = join(path, item.name);
    if (item.isDirectory()) walkSynthetic(next);
    else if (item.isFile() && item.name === 'usage.jsonl') synthetic.push(next);
  }
}
walkSynthetic(resolve(root, ev, 'free-ui/synthetic-studio'));
synthetic.push(resolve(root, ev, 'routing-effort/output-budget-replay/usage.jsonl'));

const sha = value => createHash('sha256').update(value).digest('hex');
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])])) : value;
const records = new Map(), duplicateRows = [], nonCalls = [], manifest = [], issues = [], simulated = [];
const fields = ['mode', 'level', 'stage', 'group', 'retry', 'event', 'call', 'model', 'ms', 'maxTokens',
  'reasoningEffort', 'requestedEffort', 'effectiveEffort', 'effortSource', 'effortReason', 'retryReason',
  'promptTokens', 'completionTokens', 'reasoningTokens', 'tokens', 'reportedTokens', 'finish', 'error', 'transport', 'status'];
function selected(row) { return Object.fromEntries(fields.filter(k => Object.hasOwn(row, k)).map(k => [k, row[k]])); }
function readLedger(source, category) {
  const absolute = resolve(root, source.path);
  if (!existsSync(absolute)) { issues.push({ kind: 'missing-ledger', path: source.path }); return; }
  const bytes = readFileSync(absolute), sourceSha256 = sha(bytes);
  manifest.push({ path: source.path, group: source.group, namespace: source.namespace, sha256: sourceSha256, category });
  const lines = bytes.toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    let row;
    try { row = JSON.parse(lines[i]); } catch { issues.push({ kind: 'invalid-json', path: source.path, line: i + 1 }); continue; }
    const evidence = { source: source.path, line: i + 1, sourceSha256 };
    if (category === 'simulated') {
      if (row.mode !== 'simulated') issues.push({ kind: 'unexpected-simulation-mode', ...evidence, mode: row.mode ?? null });
      simulated.push({ ...evidence, ...selected(row) });
      continue;
    }
    if (row.event !== 'call') { nonCalls.push({ ...evidence, namespace: source.namespace, ...selected(row), stop: row.stop ?? null }); continue; }
    if (row.mode !== 'live' || !Number.isSafeInteger(row.call) || row.call < 1) {
      issues.push({ kind: 'unaccountable-record', ...evidence, mode: row.mode ?? null, call: row.call ?? null }); continue;
    }
    const key = `${source.namespace}/call:${row.call}`;
    const previous = records.get(key);
    const fact = selected(row), fullRecordSha256 = sha(JSON.stringify(canonical(row)));
    if (previous) {
      // All recorded identity and measurement fields must agree before deduplication.
      if (previous.fullRecordSha256 !== fullRecordSha256) issues.push({ kind: 'identity-conflict', key, first: previous.source, duplicate: evidence.source });
      else duplicateRows.push({ key, original: previous.source, duplicate: evidence.source, line: evidence.line });
      continue;
    }
    records.set(key, { key, accountingGroup: source.group, ...evidence, fullRecordSha256, fact });
  }
}
for (const source of sources) readLedger(source, 'real');
for (const [i, absolute] of synthetic.entries()) readLedger({ group: '模拟', path: absolute.slice(root.length + 1).replaceAll('\\', '/'), namespace: `simulation:${i}` }, 'simulated');

const items = [...records.values()].sort((a, b) => a.accountingGroup.localeCompare(b.accountingGroup, 'zh') || a.key.localeCompare(b.key));
const groups = {};
for (const item of items) {
  const g = groups[item.accountingGroup] ??= { calls: 0, knownTokens: 0, unknownTokenCalls: 0, retryCalls: 0, retryKnownTokens: 0, truncatedCalls: 0, errorCalls: 0, callMs: 0, promptTokens: 0, completionTokens: 0, unknownPromptCalls: 0, unknownCompletionCalls: 0 };
  const r = item.fact; g.calls++;
  if (Number.isSafeInteger(r.tokens) && r.tokens >= 0) g.knownTokens += r.tokens; else g.unknownTokenCalls++;
  if (Number.isSafeInteger(r.promptTokens) && r.promptTokens >= 0) g.promptTokens += r.promptTokens; else g.unknownPromptCalls++;
  if (Number.isSafeInteger(r.completionTokens) && r.completionTokens >= 0) g.completionTokens += r.completionTokens; else g.unknownCompletionCalls++;
  if (r.retry > 0) { g.retryCalls++; if (Number.isSafeInteger(r.tokens) && r.tokens >= 0) g.retryKnownTokens += r.tokens; }
  if (r.finish === 'length') g.truncatedCalls++;
  if (r.error) g.errorCalls++;
  if (Number.isSafeInteger(r.ms) && r.ms >= 0) g.callMs += r.ms;
}
const expected = {
  'Q1 采购首测': [12, 249898], 'Q2 采购复测': [9, 123482], '留言板 L0': [7, 50848],
  '留言板第二轮': [7, 43237], '留言板第三轮': [9, 101891], 'Q3 采购演进': [12, 285649],
  'Q4 采购补验及浏览器': [11, 175502], 'Q5 采购补验': [7, 81397], 'H5 角色补验': [2, 23966],
  'H6 角色补验': [4, 80574], 'G2 首轮理解': [10, 63747], 'P3 自由页': [13, 164849],
  'G7 时间样式': [1, 1997], 'R4 强度对照': [7, 98410], 'R5 混合变更': [1, 2877],
  'Q6 采购焦点复核': [1, 2719], 'Q7 采购焦点复核': [3, 4380],
  'H7 角色独立复核': [3, 73797], 'H8 角色焦点复核': [2, 6458],
};
for (const [name, [calls, tokens]] of Object.entries(expected)) {
  if (groups[name]?.calls !== calls || groups[name]?.knownTokens !== tokens) issues.push({ kind: 'receipt-mismatch', group: name, expectedCalls: calls, expectedTokens: tokens, actual: groups[name] ?? null });
}
const overall = Object.values(groups).reduce((a, g) => ({ calls: a.calls + g.calls, knownTokens: a.knownTokens + g.knownTokens,
  unknownTokenCalls: a.unknownTokenCalls + g.unknownTokenCalls, retryCalls: a.retryCalls + g.retryCalls,
  retryKnownTokens: a.retryKnownTokens + g.retryKnownTokens, truncatedCalls: a.truncatedCalls + g.truncatedCalls,
  errorCalls: a.errorCalls + g.errorCalls }), { calls: 0, knownTokens: 0, unknownTokenCalls: 0, retryCalls: 0, retryKnownTokens: 0, truncatedCalls: 0, errorCalls: 0 });
const summary = { capturedAt: new Date().toISOString(), definition: 'Known live meter call records in the explicit source list; lower bound, not a bill.',
  overall, groups, duplicatesExcluded: duplicateRows.length, nonCallEvents: nonCalls.length,
  simulated: { records: simulated.length, callEvents: simulated.filter(r => r.event === 'call').length, unexpectedLive: simulated.filter(r => r.mode !== 'simulated').length },
  separatelyAttestedNotInStrictTotal: [
    { group: 'G1 早轮理解', calls: 6, tokens: 33517, retries: 0, evidence: `${ev}/progress.md:43`, reason: '逐次账本和运行标识未找到，不能自动跨账本去重' },
    { group: 'R1 路由早期实发', calls: 2, tokens: 3535, evidence: `${ev}/interrupt/receipt.md`, reason: '784 + 2751；逐次账本和运行标识未找到' },
    { group: 'R4 标题', calls: 1, tokens: null, evidence: `${ev}/routing-effort/receipt.md`, reason: '真实额外标题请求未写入 Kernel 账本' },
  ], issues };
mkdirSync(output);
writeFileSync(join(output, 'per-request.jsonl'), items.map(x => JSON.stringify(x)).join('\n') + '\n');
writeFileSync(join(output, 'source-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
writeFileSync(join(output, 'duplicates-excluded.json'), JSON.stringify(duplicateRows, null, 2) + '\n');
writeFileSync(join(output, 'non-call-events.json'), JSON.stringify(nonCalls, null, 2) + '\n');
writeFileSync(join(output, 'simulation-records.jsonl'), simulated.map(x => JSON.stringify(x)).join('\n') + '\n');
writeFileSync(join(output, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
if (issues.length) process.exitCode = 1;
