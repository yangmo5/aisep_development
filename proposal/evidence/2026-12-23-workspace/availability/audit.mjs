import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { observeTargetAvailability } from '../../../../code/kernel/gen/action-availability.mjs';
import { materialize } from '../../../../code/kernel/gen/pipeline.mjs';
import { replay, testContract } from '../../../../code/kernel/runtime/replay.mjs';
import { archivedPair, archivedPoll, readFixture } from '../../../../code/kernel/test/action-availability-fixtures.mjs';
import { sha } from '../../../../code/kernel/test/action-availability-replay.mjs';

const { now } = JSON.parse(readFixture('result.json', archivedPoll));
const dir = process.argv[2];
if (dir) mkdirSync(dir, { recursive: true });
using scratch = mkdtempDisposableSync(join(tmpdir(), 'aisep-availability-audit-'));
function inspect(contract, options) {
  const results = replay(contract, undefined, options);
  const targets = observeTargetAvailability(contract, options);
  const steps = results.scenarios.flatMap(scenario => scenario.steps);
  return { contractSha256: sha(JSON.stringify(contract)), total: steps.length,
    matched: steps.filter(step => step.passed).length, unchanged: steps.filter(step => step.unchanged === true).length,
    targets: targets.observed.length, missing: targets.observed.filter(target => !target.listed).length,
    ...targets };
}
const { before, fixed } = archivedPair();
const versions = process.argv.slice(3).map(location => {
  const { contract, extern, verification } = JSON.parse(readFileSync(location, 'utf8'));
  const externDir = materialize(scratch.path, contract, extern ?? {});
  return { location, selfTest: inspect(contract, { now, externDir }),
    ...(verification && { independent: inspect(testContract(contract, verification), { now: verification.now, externDir }) }) };
});
const audit = { modelCalls: 0, mode: 'deterministic replay', archived: { B: inspect(before, { now }), D: inspect(fixed, { now }) }, versions };
if (dir) writeFileSync(join(dir, 'targets.json'), JSON.stringify(audit, null, 2) + '\n', { flag: 'wx' });
const short = ({ matched, total, targets, missing, unchanged }) => ({ matched, total, targets, missing, unchanged });
console.log(JSON.stringify({ archived: { B: short(audit.archived.B), D: short(audit.archived.D) },
  versions: versions.map(item => ({ location: item.location, selfTest: short(item.selfTest),
    ...(item.independent && { independent: short(item.independent) }) })) }, null, 2));
