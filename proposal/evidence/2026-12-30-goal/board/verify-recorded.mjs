// Read-only checks against the retained real-browser evidence and synthetic project.
// No model call, browser action, contract injection, or project mutation.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const ev = 'E:/AISEP_New/proposal/evidence/2026-12-30-goal/board';
const proj = 'E:/AISEP_New/tmp/goal-20261230/board/studio/projects/p_20261229_f0e090/kernel';
const v1 = `${proj}/632348b7-1d8b-4763-b3c7-efda269c9502`;
const correction = `${proj}/b3f40609-a973-416c-93b0-9a8af3eb3c9d`;
const read = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const cap = label => read(`${ev}/${label}.json`);
const text = label => cap(label).frames.map(x => x.text).join('\n');
const required = (condition, message) => { if (!condition) throw Error(message); };
const usage = read(`${ev}/usage-final.json`), request = read(`${v1}/request.json`);
const contractBytes = fs.readFileSync(`${v1}/contract.json`), contract = JSON.parse(contractBytes);
const report = read(`${ev}/offline-replay.json`), bridge = read(`${ev}/bridge-check.json`);
const requests = read(`${proj}/requests.json`), first = requests[0], second = requests[1], failed = requests[2];
required(request.text === '我想做一个轻量的留言板软件。', 'first sentence changed');
required(request.answer === '显示当前使用者的名称或身份，便于区分发布者', 'actual answer changed');
required(!/谁能发布|谁能看到/u.test(text('02-l0-clarification')), 'clarification record changed');
required(text('08-l0-message-created').includes('1\t大家好\t林夏'), 'first creation missing');
for (const label of ['10-l0-second-actor-read','12-l0-after-refresh','28-fresh-context-second-actor'])
  required(text(label).includes('1\t大家好\t林夏'), `${label} did not retain the same record`);
required(text('06-l0-empty-rejected').includes('留言总数\n0'), 'UI empty baseline changed');
required(bridge.result.code === 'GUARD' && JSON.stringify(bridge.before) === JSON.stringify(bridge.after), 'bridge empty rejection changed');
required(text('15-l0-understanding-expanded').includes('正文去除首尾空白后为空则拒绝提交'), 'displayed default changed');
required(text('21-l0-whitespace-result').includes('留言总数\n2'), 'whitespace write missing');
required(text('24-l0-correction-error-details').includes('CONTRACT_INVALID'), 'correction failure missing');
required(text('25-l0-after-failed-correction-refresh').includes('留言总数\n2'), 'failed correction did not preserve rows');
required(!text('30-l0-b-before-next-record').includes('下午见') && !text('33-l0-b-before-refresh').includes('下午见'), 'second browser baseline changed');
required(text('32-l0-a-next-record-created').includes('3\t下午见\t林夏'), 'second valid record missing');
required(text('34-l0-b-after-refresh').includes('3\t下午见\t林夏'), 'second actor refresh missing');
required(text('35-l0-b-new-record-detail').includes('留言 #3'), 'second actor detail missing');
required(report.checks[2].pass === false && report.checks[2].actual.blank.status === 'ok', 'offline counterexample changed');
required(crypto.createHash('sha256').update(contractBytes).digest('hex') === report.contractSha256, 'contract hash mismatch');
required(failed.status === 'failed' && failed.error === 'CONTRACT_INVALID' && requests.length === 3, 'unexpected requirements request count');
required(usage.totals.calls === 7 && usage.totals.tokens === 50848, 'usage count changed');
const elapsed = r => new Date(r.updatedAt) - new Date(r.startedAt);
const failures = [1,2].map(i => read(`${correction}/contract-failure-${i}.json`).failure);
const result = {at:new Date().toISOString(),kind:'read-only check of recorded synthetic evidence',passed:true,
  project:'p_20261229_f0e090',contractSha256:report.contractSha256, actualQuestionCount:request.decisions.length,
  wallMs:{firstQuestion:elapsed(first),answerToV1:elapsed(second),correction:elapsed(failed)},
  usage:usage.totals, correctionFailures:failures,
  note:'Passing means the retained evidence reproduces these observations; it does not mean L0 passed.'};
fs.writeFileSync(`${ev}/recorded-verification.json`, JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));
