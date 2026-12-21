import { isDeepStrictEqual } from 'node:util';
import { validateContract } from './contract.mjs';
import { openKernel } from './runtime.mjs';

// Independent evidence has its own source ids. Only an ephemeral replay sees this overlay.
export function testContract(contract, { sources, scenarios }) {
  const extra = sources.filter(s => !contract.sources.some(original => original.id === s.id));
  return { ...contract, sources:[...contract.sources, ...extra], scenarios };
}

export function replay(contract, scenarios = contract.scenarios, { now, externDir } = {}) {
  const spec = validateContract({ ...contract, scenarios });
  const results = scenarios.map(scenario => {
    using kernel = openKernel(spec, { now, externDir, scenarioId: scenario.id });
    const steps = scenario.steps.map(({ actor, command, query, id, input, expect }) => {
      const actual = command ? kernel.command(command, actor, input) : kernel.query(query, actor, input, { id });
      return { expected: structuredClone(expect), actual, passed: isDeepStrictEqual(actual, expect) };
    });
    return { id: scenario.id, steps, passed: steps.every(s => s.passed) };
  });
  return { passed: results.every(s => s.passed), scenarios: results };
}
