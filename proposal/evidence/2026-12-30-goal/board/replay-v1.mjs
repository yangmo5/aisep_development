// Supplemental offline replay of the actual V1 output, using the frozen runtime
// and an in-memory database. It does not create a project or call a model.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { openKernel } from 'file:///E:/AISEP_New/tmp/goal-20261230/board/snapshot-02/code/kernel/runtime/runtime.mjs';
const home = 'E:/AISEP_New/tmp/goal-20261230/board/studio/projects/p_20261229_f0e090/kernel';
const dir = `${home}/632348b7-1d8b-4763-b3c7-efda269c9502`;
const correction = `${home}/b3f40609-a973-416c-93b0-9a8af3eb3c9d`;
const contractPath = `${dir}/contract.json`;
const contractBytes = fs.readFileSync(contractPath);
const contract = JSON.parse(contractBytes);
const request = JSON.parse(fs.readFileSync(`${dir}/request.json`, 'utf8'));
const expectationInput = JSON.parse(fs.readFileSync(`${dir}/expectation-input.json`, 'utf8'));
const expectations = JSON.parse(fs.readFileSync(`${dir}/expectations.json`, 'utf8'));
const comparison = JSON.parse(fs.readFileSync(`${dir}/comparison.json`, 'utf8'));
const checks = [];
const a = { id: 'simulated-a', roles: ['member'] }, b = { id: 'simulated-b', roles: ['member'] };
const kernel = openKernel(contract);
try {
  const first = kernel.command('createMessage', a, { content: '大家好' });
  const byB = kernel.query('listMessages', b);
  checks.push({ name:'same row visible to second actor', pass:first.status === 'ok' && byB.rows.some(r => r._id === first.id && r.content === '大家好' && r._createdBy === a.id), actual:{first,byB} });
  const before = kernel.query('listMessages', a);
  const empty = kernel.command('createMessage', a, { content: '' });
  const after = kernel.query('listMessages', a);
  checks.push({ name:'empty denied and no write', pass:empty.status === 'denied' && empty.code === 'GUARD' && JSON.stringify(before) === JSON.stringify(after), actual:{empty,before,after} });
  const blank = kernel.command('createMessage', a, { content: '   ' });
  const afterBlank = kernel.query('listMessages', b);
  checks.push({ name:'whitespace denied and no write (promised default)', pass:blank.status === 'denied' && JSON.stringify(after) === JSON.stringify(afterBlank), actual:{blank,afterBlank} });
} finally { kernel.close(); }
const failures = [1,2].map(i => {
  const f = JSON.parse(fs.readFileSync(`${correction}/contract-failure-${i}.json`, 'utf8'));
  const previous = JSON.parse(f.previousOutput);
  return { attempt:i, diagnostic:f.failure, attemptedGuard:previous.ruleEdits?.[0]?.to };
});
const report = { kind:'supplemental offline replay; not a real user approval', at:new Date().toISOString(),
  contract:contractPath, contractSha256:crypto.createHash('sha256').update(contractBytes).digest('hex'),
  requestBriefContainsWhitespace: /仅含空白/u.test(request.brief),
  contractGuard: contract.commands.find(c => c.id === 'createMessage').guard,
  independentInputKeys:Object.keys(expectationInput), independentScenarioCount:expectations.scenarios.length,
  independentWhitespaceCase:JSON.stringify(expectations.scenarios).includes('   '),
  reportedComparison:{aligned:comparison.aligned, passedIds:comparison.passedIds}, checks, correctionFailures:failures,
  limitations:['Replay uses the generated contract, not a replacement for the real Studio and Chrome evidence.', 'The displayed whitespace policy was an unconfirmed default, not an original user answer.'] };
const output = 'E:/AISEP_New/proposal/evidence/2026-12-30-goal/board/offline-replay.json';
fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({checks:checks.map(({name,pass}) => ({name,pass})), correctionFailures:failures.map(({attempt,diagnostic}) => ({attempt,diagnostic}))}));
if (checks.some(c => !c.pass)) process.exitCode = 1;
