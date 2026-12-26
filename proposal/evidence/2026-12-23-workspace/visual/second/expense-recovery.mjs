import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { includeVisualFoundation } from '../../../../../code/kernel/gen/visual-foundation.mjs';
import { digest } from '../../../../../code/kernel/runtime/storage.mjs';
import { validateUi } from '../../../../../code/kernel/ui-check.mjs';
import { archived, json, local, read, repo, root, save, sha, snapshot } from '../cases.mjs';
import { composeFirstView } from './first-view.mjs';

const here = import.meta.dirname;
const rawPath = join(here, 'runs/expense/raw/01.txt');
const prior = join(root, 'runs/revision/expense-layout/snapshot/ui/index.html');
const cut = /\n\s*<p id="claimFeedback"[^>]*$/u;
const raw = read(rawPath);
assert.match(raw, cut);
const draft = raw.replace(cut, '');
const css = read(join(here, 'expense-recovery.css'));
const logic = read(join(here, 'expense-recovery.js'));

const completed = `${draft.replace('</style>', `${css}\n</style>`)
  .replace('本人登记 · 负责人点头', '')
  .replace('class="header-note"', 'class="header-note" id="identity" hidden')
  .replace('<p id="viewStatus" class="aisep-feedback notice" role="status"></p>',
    '<div class="read-feedback"><p id="viewStatus" class="aisep-feedback notice" role="status"></p><button id="retry" type="button" hidden>重试读取</button></div>')
  .replace(' id="claimForm" class="claim-form" hidden', ' id="claimForm" class="claim-form" data-aisep-command="submitClaim" hidden')
  .replace(' id="submitClaimBtn" type="submit"', ' id="submitClaimBtn" type="button"')
  .replace('提交报销</h2>', '新报销</h2>')
  .replace(/\s*<span class="tag role-tag">同事<\/span>/u, '')}
      <p id="claimFeedback" class="aisep-feedback notice" role="status"></p>
      <section class="list-block" aria-labelledby="mineTitle">
        <div class="list-head"><h3 id="mineTitle">我的记录</h3><span id="myCount" class="list-count"></span></div>
        <ul id="myList" class="claim-list"></ul>
        <p id="myEmpty" class="notice empty">提交后，可在这里查看处理状态。</p>
      </section>
    </section>
    <section id="managerSection" class="panel manager-panel" hidden aria-labelledby="managerTitle">
      <header class="panel-head">
        <div><h2 id="managerTitle" tabindex="-1">待审批</h2><p class="panel-sub">同一笔单据以首位负责人的审批为准。</p></div>
        <span id="pendingCount" class="list-count"></span>
      </header>
      <p id="pendingFeedback" class="aisep-feedback notice" role="status"></p>
      <ul id="pendList" class="claim-list"></ul>
      <p id="pendEmpty" class="notice empty">目前没有待审批的报销。</p>
    </section>
  </div>
</main>
<script>
${logic}
</script>`;
const html = includeVisualFoundation(composeFirstView(completed, 'zh-CN').html);
const candidate = archived('expense');

// These are the test archive's independent assertions for the unchanged contract.
const verifiedDir = join(repo, 'tmp/intent-ui/studio/projects/p_20261222_760775/kernel/578e0186-83e4-4acd-abff-71c8e64aa391');
const files = ['contract.json', 'expectations.json', 'comparison.json'].map(file => join(verifiedDir, file));
assert.equal(digest(json(files[0])), digest(candidate.contract));
const verification = { ...json(files[1]), ...json(files[2]) };
assert.ok(Array.isArray(verification.scenarios) && Array.isArray(verification.passedIds) && Array.isArray(verification.sources));

const attempt = process.argv[2];
assert.match(attempt, /^[a-z0-9-]+$/u);
const dir = join(here, 'recovery', attempt);
mkdirSync(join(here, 'recovery'), { recursive:true });
mkdirSync(dir);
const pageFile = join(dir, 'draft.html');
writeFileSync(pageFile, html, { flag:'wx' });
try {
  const check = await validateUi(candidate.contract, html, { checkCreate:true, sampleTargets:true });
  save(join(dir, 'ui-check.json'), check);
  snapshot(join(dir, 'snapshot'), { ...candidate, verification }, pageFile);
  save(join(dir, 'result.json'), { origin:'model-draft-recovery', modelCalls:0, result:'HTML_CHECKED',
    originalModelOutput:{ path:local(rawPath), sha256:sha(raw) },
    previousInteractionReference:{ path:local(prior), sha256:sha(read(prior)) },
    contract:digest(candidate.contract), html:sha(html),
    independentVerification:Object.fromEntries(files.map(file => [local(file), sha(readFileSync(file))])) });
} catch (error) {
  save(join(dir, 'result.json'), { result:'UI_INVALID', message:error.message, diagnostic:error.diagnostic });
  throw error;
}
