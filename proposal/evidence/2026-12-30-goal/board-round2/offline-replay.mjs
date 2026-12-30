// Replay archived synthetic model output in memory; no model call and no old project writes.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { applyRuleEdits } from '../../../../code/kernel/gen/route-turn.mjs';
import { validateContract } from '../../../../code/kernel/runtime/contract.mjs';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';

const home = new URL('../../../../tmp/goal-20261230/board/studio/projects/p_20261229_f0e090/kernel/', import.meta.url);
const contractPath = new URL('632348b7-1d8b-4763-b3c7-efda269c9502/contract.json',home);
const failurePath = new URL('b3f40609-a973-416c-93b0-9a8af3eb3c9d/contract-failure-1.json',home);
const bytes = url => readFileSync(url);
const sha = url => createHash('sha256').update(bytes(url)).digest('hex');
const contract = JSON.parse(bytes(contractPath));
const failure = JSON.parse(bytes(failurePath));
const output = JSON.parse(failure.previousOutput);
const correction = '刚才只输入空格也发出了一条空留言。正文只有空白时不要发布，提示我补充内容并保留输入。';
const patched = applyRuleEdits({contract},{ruleEdits:output.ruleEdits},[correction]).contract;
validateContract(patched);
const actor={id:'simulated-a',roles:['member']};
const checks=[];
{
  using old = openKernel(contract);
  const result=old.command('createMessage',actor,{content:'   '});
  checks.push({name:'archived V1 accepts the failed counterexample',pass:result.status==='ok',result});
}
{
  using revised = openKernel(patched);
  const before=revised.query('listMessages',actor);
  for(const content of ['', '   ', '\u00a0\u3000\u0085']) {
    const result=revised.command('createMessage',actor,{content});
    const after=revised.query('listMessages',actor);
    checks.push({name:'archived correction rejects blank with no write', input:JSON.stringify(content),
      pass:result.code==='GUARD' && JSON.stringify(before)===JSON.stringify(after), result});
  }
  const result=revised.command('createMessage',actor,{content:'  示例  '});
  const after=revised.query('listMessages',actor);
  checks.push({name:'legal content retains surrounding spaces',pass:result.status==='ok' && after.rows[0]?.content==='  示例  ',result});
}
const report={kind:'archived real model output, offline in-memory replay; simulated, not user approval',
  at:new Date().toISOString(), contract:{path:fileURLToPath(contractPath),sha256:sha(contractPath)},
  failedOutput:{path:fileURLToPath(failurePath),sha256:sha(failurePath),originalFailure:failure.failure,
    attemptedRuleEdits:output.ruleEdits}, checks,
  limitation:'Validates the archived rule edit and runtime behavior only; it does not prove Studio UI or any new model output.'};
writeFileSync(new URL('offline-replay.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({checks:checks.map(({name,pass})=>({name,pass}))}));
if(checks.some(c=>!c.pass)) process.exitCode=1;
