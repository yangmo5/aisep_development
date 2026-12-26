import assert from 'node:assert/strict';
import { join } from 'node:path';
import { evidence, raw, read, sha } from './paths.mjs';

export function modelReplay(key, fixture) {
  const calls = [];
  const simulated = (stage, content) => {
    calls.push(stage);
    return { content, usage:{ total_tokens:1 } };
  };

  // This client belongs to one isolated run. It has no provider transport.
  const client = { async chat(turns) {
    const data = JSON.parse(turns.at(-1).content);
    if (data.previousHtml) {
      assert.ok(key === 'threshold' || key === 'note');
      assert.equal(data.request, fixture.text);
      assert.equal(sha(data.previousHtml), read(join(evidence, key + '-page.json')).basePageHash);
      assert.deepEqual(data.contract.commands, JSON.parse(fixture.contractOutput).contract.commands);
      return simulated('archived page edits', raw(join(evidence, key + '-model-edits.json')).trimEnd());
    }
    if (data.correction) {
      assert.equal(key, 'noteFirst');
      return simulated('synthetic empty sample correction', '{"fixes":[]}');
    }
    if (data.sources) {
      assert.deepEqual(data, fixture.publicInput);
      return simulated('archived independent expectations', fixture.expectationOutput);
    }
    if (data.failure) {
      assert.equal(key, 'noteFirst');
      return simulated('archived rejected contract correction', fixture.revisionOutput);
    }
    assert.equal(data.text, fixture.text);
    return simulated('archived first contract', fixture.contractOutput);
  } };
  return { client, calls };
}
