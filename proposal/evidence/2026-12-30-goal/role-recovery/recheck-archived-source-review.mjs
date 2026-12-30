// Reinterpret the exact saved second model response; makes no model request.
// The extra-source control is hand-written and is not evidence of approval.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { version } from '../../../../code/kernel/gen/change.mjs';
import { reusableRoleCommands, reviewCommandSources } from '../../../../code/kernel/gen/expectation-role-evidence.mjs';
import { preserveBusiness } from '../../../../code/server/core/kernel-preservation.mjs';

const evidence = dirname(fileURLToPath(import.meta.url));
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const copy = read(join(evidence, 'copy-inspection.json')).copy;
const previous = version(join(copy, 'kernel', 'working.sqlite'));
const failed = join(copy, 'kernel', '5ff79a3b-e9fd-40b7-a504-32ff1e2caa3a');
const plan = read(join(failed, 'expectations.json'));
const candidate = { contract:read(join(failed, 'contract.json')), extern:{},
  verification:{ ...plan, ...read(join(failed, 'comparison.json')) } };
const sources = plan.sources.map(({ text, kind }) => ({ text, ...(kind && { kind }) }));
const currentIds = read(join(failed, 'preservation-expectation-input.json')).focus.currentSourceIds;
let failure;
try { preserveBusiness(previous, candidate, { originals:currentIds.map(id => plan.sources.find(source => source.id === id).text) }); }
catch (error) { failure = error; }
assert.equal(failure?.diagnostic?.reason, 'UNVERIFIED_ROLE');
const gap = failure.diagnostic;
const reusable = reusableRoleCommands(previous, candidate, gap);
const reusedSourceIds = Object.fromEntries(reusable.map(item => {
  const texts = item.sources.map(id => previous.verification.sources.find(source => source.id === id)?.text);
  return [item.role, sources.flatMap((source, i) => texts.includes(source.text) ? [`s${i + 1}`] : [])];
}));
const runDirectory = read(join(evidence, 'archived-live-review.json')).runDirectory;
const archived = read(join(runDirectory, 'raw', '02.txt'));
const review = modelAnswer => reviewCommandSources({ ask:async () => JSON.stringify(modelAnswer),
  candidate, sources, gap, reusable, reusedSourceIds });
const exact = await review(archived);
assert.equal(exact.status, 'unresolved');
assert.equal(exact.reason, 'SOURCE_REVIEW_INCOMPLETE');
const missingCurrentIds = currentIds.filter(id => !archived.policies.some(policy =>
  policy.role === gap.role && policy.citations?.some(citation => citation.source === id)));
assert.deepEqual(missingCurrentIds, ['s9']);

const control = structuredClone(archived);
control.policies.push({ role:gap.role, operation:'deleteMessage', effects:[{ op:'delete', entity:'Message' }],
  decision:'unchanged', citations:[{ source:'s9', quote:plan.sources.find(source => source.id === 's9').text }] });
const handWrittenControl = await review(control);
assert.equal(handWrittenControl.status, 'supported');
const result = { mode:'offline exact saved model response; no new model calls or user approval',
  originalArchivedResult:'SOURCE_REVIEW_UNGROUNDED', exactAfterParserFix:{ status:exact.status, reason:exact.reason, missingCurrentIds },
  handWrittenControl:{ status:handWrittenControl.status,
    interpretation:'synthetic unchanged citation added only to demonstrate the missing-source dependency; not model evidence' },
  runDirectory, reusedCommands:reusable };
writeFileSync(join(evidence, 'archived-source-review-recheck.json'), JSON.stringify(result, null, 2) + '\n', { flag:'wx' });
console.log(JSON.stringify(result, null, 2));
