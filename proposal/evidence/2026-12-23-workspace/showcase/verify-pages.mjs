import assert from 'node:assert/strict';
import { copyFileSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { version } from '../../../../code/kernel/gen/change.mjs';
import { applyViewEdits } from '../../../../code/kernel/gen/view-revision.mjs';
import { digest } from '../../../../code/kernel/runtime/storage.mjs';
import { evidence, folder, hash, raw, read, rel, save, sha, slot } from './paths.mjs';
import { bench, instance, project, working } from './studio.mjs';

await instance();
for (const key of ['threshold','note']) {
  const {id} = project(key);
  const state = await bench(id);
  const { preview } = state;
  const baseText = version(working(id)).html;
  const recorded = read(join(evidence,`replay-${key}-live.json`));
  assert.deepEqual(preview,recorded.preview);
  const root = join(folder(id),'kernel');
  const generation = readdirSync(root).map(name => join(root,name)).find(dir => {
    const req = join(dir,'request.json');
    return existsSync(req) && read(req).text === recorded.text && existsSync(join(dir,'ui/index.html'));
  });
  assert.ok(generation,`${key} missing checked page`);
  const productPage = join(generation,'ui/index.html');
  const modelOut = join(slot,'model-calls',`${key}.response.txt`);
  const regenerated = applyViewEdits(baseText,raw(modelOut));
  assert.equal(hash(productPage),sha(regenerated));
  const actualEdits = JSON.parse(raw(modelOut)).edits;
  if (key === 'threshold') {
    assert.equal(actualEdits.length,2);
    assert.ok(actualEdits.every(edit => /^<p class="rule" data-aisep-rule>/u.test(edit.find) && /^<p class="rule" data-aisep-rule>/u.test(edit.replace)));
    assert.equal((regenerated.match(/data-aisep-rule>[^<]*500/gu) ?? []).length,2);
    assert.doesNotMatch(regenerated,/data-aisep-rule>[^<]*200/u);
  }
  const independent = read(join(generation,'comparison.json'));
  const checks = read(join(generation,'ui-check.json'));
  const consumption = read(join(slot,'model-calls',`${key}.usage.json`));
  assert.equal(independent.passedIds.length,key === 'threshold' ? 6 : 9);
  assert.equal(recorded.turn.result.stageSummary.uiAttempts,1);
  assert.equal(consumption.finish,'stop');
  writeFileSync(join(slot,`${key}-verified.html`),regenerated,{flag:'wx'});
  copyFileSync(modelOut,join(evidence,`${key}-model-edits.json`));
  save(join(evidence,`${key}-page.json`),{
    id,requestId:preview.request,pageHash:sha(regenerated),basePageHash:sha(baseText),
    contractHash:digest(preview.contract),independent:independent.passedIds,combined:preview.verification,
    usage:consumption,checkedPage:rel(productPage),modelDeltaHash:hash(modelOut),checks,
  });
  console.log(JSON.stringify({key,link:project(key).link,pageHash:sha(regenerated),independent:independent.passedIds.length,
    combined:preview.verification.total, elapsedMs:consumption.elapsedMs,tokens:consumption.totalTokens}));
}
