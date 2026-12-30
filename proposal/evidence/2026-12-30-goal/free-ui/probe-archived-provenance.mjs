// Reinspect the archived page with synthetic projections, without a model or project data writes.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { inspectFreeValues } from '../../../../code/kernel/gen/free-ui-guard.mjs';

const evidence = resolve('proposal/evidence/2026-12-30-goal/free-ui');
const run = join(evidence, 'live-after/projects/p_20261229_ac3730/kernel/d1980006-d60f-4cf2-8888-64f8bc033eeb');
const contract = JSON.parse(readFileSync(join(run, 'contract.json'), 'utf8'));
const html = readFileSync(join(run, 'ui/index.html'), 'utf8');
const result = { modelCalls: 0, projectWrites: 0, provenance: await inspectFreeValues(contract, html) };
writeFileSync(join(evidence, 'archived-provenance-current.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result));
