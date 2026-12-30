// Diagnostic only: independently written expectations and hypothetical scoped
// probes locate subsequent blockers. Nothing here grants permissions or adopts.
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { version } from '../../../../code/kernel/gen/change.mjs';
import { replay, testContract } from '../../../../code/kernel/runtime/replay.mjs';
import { preserveBusiness } from '../../../../code/server/core/kernel-preservation.mjs';

const evidence = dirname(fileURLToPath(import.meta.url));
const read = file => JSON.parse(readFileSync(file,'utf8'));
const first = read(join(evidence,'archived-candidate-replay.json'));
const copy = first.copy, failed = join(copy,'kernel','5ff79a3b-e9fd-40b7-a504-32ff1e2caa3a');
const previous = version(join(copy,'kernel','working.sqlite'));
const plan = read(join(failed,'expectations.json'));
const comparison = read(join(failed,'comparison.json'));
const added = read(join(first.runDirectory,'preservation-expectations-addition.json')).scenarios[0];
const reviewRead = { id:'diagnosticTeacherPublishedRead', sources:['s7','s11','s13'], steps:[
  { actor:{ id:'teacher', roles:['teacher'] }, command:'postMessage', input:{ content:'独立对照' }, expect:{ status:'ok', id:1 } },
  { actor:{ id:'teacher', roles:['teacher'] }, command:'approveMessage', input:{ id:1 }, expect:{ status:'ok', id:1 } },
  { actor:{ id:'teacher', roles:['teacher'] }, query:'listMessages', expect:{ status:'ok', rows:[
    { _id:1, content:'独立对照', _createdBy:'teacher', status:'approved' },
  ] } },
] };
const copyForPending = { ...structuredClone(added), id:'diagnosticTeacherPendingRead' };
const contract = read(join(failed,'contract.json'));
const checks = [added,copyForPending,reviewRead];
const runtime = testContract(contract,{ sources:plan.sources, scenarios:checks });
const executed = replay(runtime,runtime.scenarios,{ now:plan.now });
const candidate = { contract, extern:{}, verification:{ ...plan, ...comparison,
  scenarios:[...plan.scenarios,...checks], passedIds:[...comparison.passedIds,...executed.scenarios.filter(scene => scene.passed).map(scene => scene.id)],
  preservationSupplements:[
    { rule:'commands.deleteMessage', roles:['teacher'], scenarios:[added.id] },
    { rule:'queries.listMyPending', roles:['teacher'], scenarios:[copyForPending.id] },
    { rule:'queries.listMessages', roles:['teacher'], scenarios:[reviewRead.id] },
  ] } };
const originals = first.originalDiagnostic.sourceIds.map(id => plan.sources.find(source => source.id === id).text);
let diagnostic = null, preserved = null;
try { preserved = preserveBusiness(previous,candidate,{ originals }).preservation; }
catch (error) { diagnostic = { code:error.code, ...error.diagnostic }; }
const report = { mode:'diagnostic replay only; hypothetical scopes are not source review or user approval',
  replay:executed.scenarios.map(({ id,passed,steps }) => ({ id,passed,
    failures:steps.flatMap((step,i) => step.passed ? [] : [{ step:i + 1, expected:step.expected, actual:step.actual }]) })),
  diagnostic, preserved };
writeFileSync(join(evidence,'next-gaps-diagnostic.json'),JSON.stringify(report,null,2)+'\n',{ flag:'wx' });
console.log(JSON.stringify(report));
