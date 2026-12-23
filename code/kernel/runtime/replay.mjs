import { isDeepStrictEqual } from 'node:util';
import { validateContract } from './contract.mjs';
import { openKernel } from './runtime.mjs';

// Independent evidence has its own source ids. Only an ephemeral replay sees this overlay.
export function testContract(contract, { sources, scenarios }) {
  const taken = new Set(contract.sources.map(s => s.id.toLowerCase()));
  const names = new Map();
  const extra = sources.map(({ id, text }) => {
    let key = id;
    while (taken.has(key.toLowerCase())) key = `e_${key}`;
    taken.add(key.toLowerCase());
    names.set(id, key);
    return { id:key, text };
  });
  return { ...contract, sources:[...contract.sources, ...extra],
    scenarios:scenarios.map(s => ({...s, sources:s.sources.map(id => names.get(id))})) };
}

export function replay(contract, scenarios = contract.scenarios, { now, externDir } = {}) {
  const spec = validateContract({ ...contract, scenarios });
  const results = scenarios.map(scenario => {
    using kernel = openKernel(spec, { now, externDir, scenarioId: scenario.id });
    const steps = scenario.steps.map(({ actor, command, query, id, input, expect }) => {
      const before=command && expect.status!=='ok' ? kernel.stateDigest() : undefined;
      const actual = command ? kernel.command(command, actor, input) : kernel.query(query, actor, input, { id });
      const unchanged=before===undefined ? undefined : kernel.stateDigest()===before;
      return { expected: structuredClone(expect), actual, passed: unchanged!==false && isDeepStrictEqual(actual, expect),
        ...(before!==undefined && {unchanged}) };
    });
    return { id: scenario.id, steps, passed: steps.every(s => s.passed) };
  });
  return { passed: results.every(s => s.passed), scenarios: results };
}
