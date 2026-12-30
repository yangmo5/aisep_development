// Replay the actual synthetic draft against the frozen and current parsers.
// No network, model calls, or changes to either project.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {draftNotes as current} from '../../../../code/kernel/gen/product-review.mjs';
import {draftNotes as frozen} from '../../../../tmp/goal-20261230/board-round2/snapshot-01/code/kernel/gen/product-review.mjs';

const draftPath = new URL('../../../../tmp/goal-20261230/board-round2/studio/projects/p_20261229_758d69/kernel/f3f9ad4f-d5a8-4512-92da-d4e870d907e4/product-draft.md', import.meta.url);
const bytes = fs.readFileSync(draftPath);
const draft = bytes.toString('utf8');
const before = frozen(draft), after = current(draft);
const result = {
  kind:'archived real synthetic draft; offline parser replay', at:new Date().toISOString(),
  draftSha256:crypto.createHash('sha256').update(bytes).digest('hex'),
  frozen:{open:before.open.length,access:before.access?.length ?? 0},
  current:{open:after.open.length,access:after.access?.length ?? 0},
  checks:{sameTopicCount:before.open.length === after.open.length,
    twoAccessTopics:after.access?.length === 2,
    remainingTopicUnlabelled:after.open.length - (after.access?.length ?? 0) === 1},
  limitation:'The real first run still asked both questions. Replay proves parsing only, not a future model decision.',
};
fs.writeFileSync(new URL('draft-suffix-replay.json',import.meta.url), JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));
assert.deepEqual(Object.values(result.checks), [true,true,true]);
