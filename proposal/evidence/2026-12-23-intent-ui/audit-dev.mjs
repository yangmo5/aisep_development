import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { draftNotes } from '../../../code/kernel/gen/product-review.mjs';
import { assertProductionInput, reusableFromC } from './compare.mjs';

const root = import.meta.dirname;
export const devCases = JSON.parse(readFileSync(join(root, 'dev.json'), 'utf8'));
export const groups = ['A', 'B', 'C', 'D'];
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const optional = file => existsSync(file) ? read(file) : undefined;

export function readCase(group, id) {
  const dir = join(root, 'first', 'dev', group, id);
  const names = existsSync(dir) ? readdirSync(dir) : [];
  const inputs = names.flatMap(name => {
    const match = /^input-(\d+)\.json$/u.exec(name);
    return match ? [{ num: Number(match[1]), ...read(join(dir, name)) }] : [];
  }).sort((a, b) => a.num - b.num);
  const issues = names.flatMap(name => {
    const match = /^(.+)-failure-(\d+)\.json$/u.exec(name);
    return match ? [{ stage: match[1], retry: Number(match[2]) - 1, ...read(join(dir, name)) }] : [];
  });
  const usage = names.includes('usage.jsonl')
    ? readFileSync(join(dir, 'usage.jsonl'), 'utf8').split(/\r?\n/u).filter(Boolean).map(line => JSON.parse(line))
    : [];
  return { dir, inputs, issues, usage, result: optional(join(dir, 'result.json')), source: optional(join(dir, 'source.json')) };
}

function auditCase(group, id, text) {
  const { dir, inputs, usage, issues, result, source } = readCase(group, id);
  assert.ok(result, '缺少结果回执');
  assert.ok(!result.error && !result.total?.stopped, `结果失败 ${result.error ?? result.total?.stopped}`);
  assert.match(source?.digest ?? '', /^[a-f0-9]{64}$/u, '缺少源码摘要');
  for (const { num, ...input } of inputs) {
    assertProductionInput(input);
    assert.equal(input.data.text, text, `第 ${num} 个请求的原话`);
  }
  const calls = usage.filter(row => row.event === 'call');
  const shared = result.shared ?? [];
  assert.equal(calls.length, result.total.calls, '计量回执的调用数');
  assert.equal(calls.reduce((sum, row) => sum + (row.tokens ?? 0), 0), result.total.knownTokens, '计量回执的已知 token');
  assert.equal(calls.length + shared.length, inputs.length, '每个逻辑请求应有实调或复用凭据');
  assert.equal(new Set(shared.map(row => row.num)).size, shared.length, '复用记录的逻辑请求编号应唯一');
  let callIndex = 0;
  for (const input of inputs) {
    if (shared.some(row => row.num === input.num)) continue;
    const call = calls[callIndex++];
    assert.deepEqual([call.stage, call.retry], [input.stage, input.retry], '实调凭据和请求的阶段、重试号');
    assert.ok(existsSync(join(dir, call.output ?? 'missing')), `缺少第 ${call.call} 次实调的原始输出`);
  }
  const draft = readFileSync(join(dir, 'product-draft.md'), 'utf8');
  assert.equal(draft, result.productDraft, '给评审的草案应等于产品草案');
  const notes = draftNotes(draft);
  const malformedMarks = draft.split(/\r?\n/u).filter(line => /^\s*(?:[-*+]\s+)?[?？@＠](?!\s)\S/u.test(line));
  const review = inputs.filter(row => row.stage === 'productReview');
  const expectedOpen = notes.open.map((topic, index) => ({ n: index + 1, text: topic }));
  assert.ok(review.length && review[0].retry === 0, '缺少首轮复核输入');
  for (const { data } of review) {
    assert.equal(data.draft, draft, '复核应接收完整草案');
    assert.deepEqual(data.open ?? [], expectedOpen, '复核收到的 open 应与草案的标记一一对应');
  }
  assert.ok(result.brief?.trim() && Array.isArray(result.decisions), '缺少最终 brief 或问题数组');
  const routes = result.understanding?.choices ?? [];
  expectedOpen.forEach(({ text: topic }, index) => {
    const route = routes[index];
    assert.equal(route?.text, topic, `缺少第 ${index + 1} 条 open 的去向`);
    if (route.disposition === 'asked') {
      assert.ok(Number.isInteger(route.question) && result.decisions[route.question - 1], '去向须指向有效问题');
    } else {
      assert.ok(['given', 'design', 'outside', 'deferred'].includes(route.disposition), '去向类型有效');
      assert.ok(route.disposition === 'given' ? route.quote?.trim() && text.includes(route.quote) : route.reason?.trim(), '去向须附原话或理由');
    }
  });
  assert.ok(Array.isArray(result.knowledge) && result.knowledge.some(row => row.status === 'provided'), '缺少知识轨迹');
  const provided = result.knowledge.filter(row => row.status === 'provided');
  const practices = review[0].data.practices ?? [];
  assert.equal(provided.filter(row => !row.version).length, review[0].data.checks.length, '轨迹中的检查项应对应实际请求');
  assert.deepEqual(provided.filter(row => row.version).map(row => `${row.id}@${row.version}`).sort(),
    practices.map(row => `${row.id}@${row.version}`).sort(), '轨迹中的实践应对应实际请求');
  if (group === 'C') {
    assert.equal(shared.length, 0, 'C 应以实调提供复用源');
    assert.equal(practices.length, 0, 'C 未送专项实践');
    assert.ok(calls.some(row => row.stage === 'productDraft' && row.retry === 0), '缺少 C 的草案实调');
  } else {
    const c = readCase('C', id);
    assert.deepEqual(source, c.source, 'C/D 的产品源码摘要');
    assert.equal(draft, readFileSync(join(c.dir, 'product-draft.md'), 'utf8'), 'C/D 的草案内容');
    assert.equal(calls.filter(row => row.stage === 'productDraft').length, 0, 'D 禁止实调草案');
    assert.equal(shared.filter(row => row.stage === 'productDraft').length, 1, 'D 必须复用一份草案');
    for (const { num, ...input } of inputs) {
      const reuse = reusableFromC(c.dir, id, input);
      const row = shared.find(entry => entry.num === num);
      assert.equal(Boolean(row), Boolean(reuse), `第 ${num} 个请求的复用选择`);
      if (reuse) assert.deepEqual(row, {group:'C', num, stage:input.stage, retry:input.retry,
        sourceCall:reuse.sourceCall, tokens:reuse.tokens, rawSha256:reuse.rawSha256});
    }
  }
  return {
    id, group, source: source.digest, open: expectedOpen.length, concepts: notes.concepts.length, malformedMarks:malformedMarks.length,
    questions: result.decisions.length, checks: review[0].data.checks.length, practices: practices.map(row => row.id),
    knowledgeRows: result.knowledge.length, calls: calls.length, retries: calls.filter(row => row.retry > 0).length,
    rejectedResponses: issues.map(({ stage, retry }) => `${stage}/${retry}`),
    reused: shared.map(({ stage, retry, sourceCall }) => `${stage}/${retry} ← C/${sourceCall}`),
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [group, ...selection] = process.argv.slice(2);
  const ids = selection.length ? selection : devCases.map(row => row.id);
  assert.ok(['C', 'D'].includes(group) && ids.every(id => devCases.some(row => row.id === id)), 'audit-dev.mjs C|D [dev-id ...]');
  const versions = new Set();
  for (const id of ids) {
    try {
      const report = auditCase(group, id, devCases.find(row => row.id === id).text);
      versions.add(report.source);
      console.log(JSON.stringify(report));
    } catch (error) {
      console.error(`${group}/${id} ${error.message}`);
      process.exitCode = 1;
    }
  }
  if (versions.size > 1) {
    console.error(`${group} 的题目使用了不同源码版本`);
    process.exitCode = 1;
  }
}
