import assert from 'node:assert/strict';
import test from 'node:test';
import { sharedPlatformGuidance } from '../gen/platform-invariants.mjs';
import { productDraftPrompt } from '../gen/product-review.mjs';

test('contract and independent expectation guidance describe the supported, opt-in trim operation', () => {
  for (const agent of ['contract', 'expectation']) {
    const guidance = sharedPlatformGuidance(agent);
    assert.match(guidance, /trim/u);
    assert.match(guidance, /Unicode/u);
    assert.match(guidance, /原话|实答/u);
    assert.doesNotMatch(guidance, /不含\s*trim|不支持\s*trim|严禁构造纯空格/u);
  }
  assert.ok(Buffer.byteLength(productDraftPrompt, 'utf8') < 1800);
});
