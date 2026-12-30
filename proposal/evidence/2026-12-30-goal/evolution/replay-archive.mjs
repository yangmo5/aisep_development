// Read-only replay of the synthetic QA archive. No model requests or project writes.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compileContractDelta } from '../../../../code/kernel/dsl/modular-compiler.mjs';
import { replay, testContract } from '../../../../code/kernel/runtime/replay.mjs';

const root = resolve('tmp/goal-20261230/qa-round2/studio/projects/p_20261229_77bed7/kernel');
const read = file => JSON.parse(readFileSync(resolve(root, file), 'utf8'));
const v1 = '33569614-15db-46e3-b0a8-f6f76ce9f9e2';
const failed = 'b8378a7d-265f-4082-b618-e14c4ab3185c';
const contract = read(`${v1}/contract.json`);
const independent = read(`${v1}/expectations.json`);
const comparison = read(`${v1}/comparison.json`);
const request = read(`${failed}/request.json`);
const relevant = report => report.scenarios.map(s => ({ id:s.id, passed:s.passed,
  first:s.steps.findIndex(step => !step.passed),
  ...(s.steps.find(step => !step.passed) && { mismatch:s.steps.find(step => !step.passed) }) }));
const output = {
  v1: { roles:contract.roles, sources:contract.sources, scenarios:contract.scenarios.map(s => ({ id:s.id,
    sources:s.sources, initial:s.initial ?? {}, steps:s.steps.map((step, index) => ({ index,
      actor:step.actor.roles, call:step.command ?? step.query, input:step.input, expect:step.expect })) })),
    contractReplay:relevant(replay(contract, contract.scenarios, { now:independent.now })),
    independentPassedIds:comparison.passedIds,
    independentReplay:relevant(replay(testContract(contract, independent), independent.scenarios, { now:independent.now })) },
  attempts:[],
};
for (let i=1; i<=3; i++) {
  const archive = read(`${failed}/contract-failure-${i}.json`);
  const delta = JSON.parse(archive.previousOutput).contractDelta;
  const entry = { attempt:i, archivedFailure:archive.failure,
    fields:(delta.extendEntities ?? []).flatMap(e => (e.addFields ?? []).map(f => ({ entity:e.id, ...f }))),
    added:(delta.addScenarios ?? []).map(s=>s.id), replaced:(delta.replaceScenarios ?? []).map(s=>s.id),
    commands:[...(delta.replaceCommands ?? []), ...(delta.addCommands ?? [])].map(c=>({id:c.id,input:c.input,modifies:c.modifies})) };
  try {
    const candidate = compileContractDelta(contract, delta, [request.text]).contract;
    entry.replay = relevant(replay(candidate, candidate.scenarios, { now:independent.now }));
    entry.priorInitial = candidate.scenarios.filter(s => contract.scenarios.some(old=>old.id===s.id))
      .map(s=>({id:s.id,initial:s.initial ?? {}}));
  } catch (error) { entry.compileError = {code:error.code,path:error.path,diagnostic:error.diagnostic}; }
  output.attempts.push(entry);
}
console.log(JSON.stringify(output, null, 2));
