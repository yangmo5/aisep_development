import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateUi } from '../../../../code/kernel/gen/pipeline.mjs';
import { validateUi } from '../../../../code/kernel/ui-check.mjs';

const hash = source => createHash('sha256').update(source).digest('hex');
const repair = process.argv.includes('--repair');
const cases = [
  ['practice', '../visual/second/recovery/practice-fence/snapshot/', [
    "form.addEventListener('submit', (event) => {\n    event.preventDefault();",
    "addBtn.addEventListener('click', (event) => {\n    event.preventDefault();\n    if (!form.reportValidity()) return;",
  ]],
  ['score', '../visual/second/runs/score/snapshot/', [
    'actions.forEach(a => view.run(a.btn, a.cmd, a.input, a.opts));',
    "actions.forEach(a => a.btn.addEventListener('click', () => view.run(a.btn, a.cmd, a.input, a.opts)));",
  ]],
];
const results = [];
for (const [name, relative, edit] of cases) {
  const archive = new URL(relative, import.meta.url);
  const source = readFileSync(new URL('contract.json', archive), 'utf8');
  const html = readFileSync(new URL('ui/index.html', archive), 'utf8');
  const corrected = html.replace(...edit);
  if (repair) assert.notEqual(corrected, html, 'the archived input must contain the expected binding');
  const dir = mkdtempSync(join(tmpdir(), 'aisep-first-action-'));
  const corrections = [];
  const report = { name, archive: relative, contractSha256: hash(source), htmlSha256: hash(html), corrections };
  try {
    const result = await generateUi({
      contract: JSON.parse(source), dir,
      inspect: (contract, page, options) => validateUi(contract, page, { ...options, checkCreate: true }),
      ask: async (stage, _prompt, data, retry) => {
        assert.equal(stage, 'ui');
        if (retry) {
          assert.equal(data.previousOutput, html);
          corrections.push(data.failure);
          if (repair) return corrected;
        }
        return html;
      },
    });
    const { entries, commands } = JSON.parse(readFileSync(join(dir, 'ui-check.json'), 'utf8'));
    Object.assign(report, { outcome: 'accepted', attempts: result.attempts, entries, initializationCommands: commands });
  } catch (error) {
    if (error.code !== 'UI_INVALID' || corrections.length !== 1) throw error;
    Object.assign(report, { outcome: 'rejected', code: error.code, attempts: error.attempts, failure: error.failure });
  } finally {
    report.pageWritten = existsSync(join(dir, 'ui', 'index.html'));
    rmSync(dir, { recursive: true, force: true });
  }
  if (repair) {
    assert.equal(report.outcome, 'accepted');
    assert.equal(report.attempts, 2);
    assert.ok(report.entries.every(entry => entry.status === 'actionable'));
    assert.deepEqual(report.initializationCommands, []);
  }
  results.push(report);
}
console.log(JSON.stringify({ modelCalls: 0, entryPoint: 'generateUi with Studio first-page validation', ...(repair && { repairedReplies: true }), results }, null, 2));
