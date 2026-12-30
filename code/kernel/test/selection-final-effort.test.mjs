import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { checked } from '../gen/contract-helpers.mjs';
import { tempFile } from './database.mjs';

for (const options of [
  { effort:'high', lockEffort:true, expected:'high' },
  { effort:'low', lockEffort:true, expected:'low' },
  { effort:'high', lockEffort:false, expected:'low' },
  { expected:'low' },
]) {
  test(`checked truncation respects the locked choice ${JSON.stringify(options)}`, async t => {
    const seen = [];
    const { expected, ...extraOptions } = options;
    const result = await checked({ dir:dirname(tempFile(t)), stage:'contract', prompt:'p', data:{}, extraOptions,
      async ask(_stage, _prompt, _data, retry, opts) {
        seen.push(opts);
        if (!retry) throw Object.assign(new Error('clipped'), { code:'OUTPUT_TRUNCATED', previousOutput:'{' });
        return '{}';
      }, check:async value => ({ value }) });
    assert.equal(result.attempts, 2);
    assert.equal(seen[1]?.effort, expected);
    assert.equal(seen[1]?.lockEffort, extraOptions.lockEffort);
  });
}
