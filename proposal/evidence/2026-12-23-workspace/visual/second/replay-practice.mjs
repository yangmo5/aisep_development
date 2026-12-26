import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { generateUi } from '../../../../../code/kernel/gen/pipeline.mjs';
import { validateUi } from '../../../../../code/kernel/ui-check.mjs';
import { archived, json, local, read, save, sha, snapshot } from '../cases.mjs';
import { composeFirstView } from './first-view.mjs';

const original = join(import.meta.dirname, 'runs/practice');
const rawFile = join(original, 'raw/01.txt');
const raw = read(rawFile);
const usage = json(join(original, 'result.json'));
assert.equal(usage.result, 'INCOMPLETE_DOCUMENT');
assert.equal(usage.usage[0].finish, 'stop');
const lang = json(join(original, 'prompt.json')).data.lang;
const item = archived('practice');
const dir = join(import.meta.dirname, 'recovery/practice-fence');
mkdirSync(join(import.meta.dirname, 'recovery'), { recursive:true });
mkdirSync(dir);
let format;
try {
  const page = await generateUi({
    contract:item.contract, labels:item.labels, design:item.design, dir,
    inspect:(contract, html, options) => validateUi(contract, html, { ...options, checkCreate:true, sampleTargets:true }),
    ask(_stage, _instruction, _data, retry) {
      assert.equal(retry, 0, 'The replay uses exactly one original model candidate');
      const assembled = composeFirstView(raw, lang);
      format = assembled.format;
      return assembled.html;
    },
  });
  snapshot(join(dir, 'snapshot'), item, page.uiFile);
  save(join(dir, 'result.json'), { origin:'same-model-output', result:'HTML_CHECKED', format, modelCalls:0,
    originalModelOutput:{ path:local(rawFile), sha256:sha(raw) }, adjustment:'Extract a single complete HTML fence as in the ordinary full-HTML path. No changes to the authored sections.', html:sha(page.html) });
} catch (error) {
  save(join(dir, 'result.json'), { result:'UI_INVALID', message:error.message, diagnostic:error.diagnostic });
  throw error;
}
