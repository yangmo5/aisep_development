// Isolated injected probe of the shared checked() retry interface; no model call.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checked } from '../../../../code/kernel/gen/contract-helpers.mjs';

const dir = join(import.meta.dirname, 'locked-helper-probe');
mkdirSync(dir, { recursive:true });
const attempts = [];
let stopped;
try {
  await checked({ stage:'contract', prompt:'synthetic', dir, data:{}, maxRetries:1,
    extraOptions:{ effort:'high', lockEffort:true }, check:value => value,
    async ask(_stage, _prompt, _data, retry, options) {
      attempts.push({ retry, effort:options.effort, lockEffort:options.lockEffort });
      if (!retry) throw Object.assign(new Error('clipped'), {
        code:'OUTPUT_TRUNCATED', previousOutput:'{', diagnostic:{ code:'OUTPUT_TRUNCATED' },
      });
      throw Object.assign(new Error('probe complete'), { code:'PROBE_COMPLETE' });
    },
  });
} catch (error) { stopped = error.code; }
const result = { mode:'injected', actualModelCalls:0, expectedLockedEffort:'high', attempts, stopped,
  preserved:attempts.length === 2 && attempts.every(item => item.effort === 'high' && item.lockEffort) };
writeFileSync(join(dir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
