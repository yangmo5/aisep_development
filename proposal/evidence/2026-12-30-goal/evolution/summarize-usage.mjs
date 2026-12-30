// Read-only usage summary for this isolated synthetic project.
// Example: node summarize-usage.mjs E:/AISEP_New/tmp/goal-20261230/qa/studio/projects/p_... out.json
import fs from 'node:fs';
import path from 'node:path';
const [project, output] = process.argv.slice(2);
if (!project || !output) throw Error('project directory and output file required');
const kernel = path.join(project, 'kernel');
const files = fs.readdirSync(kernel, { recursive: true, withFileTypes: true })
  .filter(e => e.isFile() && e.name === 'usage.jsonl')
  .map(e => path.join(e.parentPath, e.name));
const calls = [], stops = [];
for (const file of files) {
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean)) {
    const e = JSON.parse(line);
    const safe = Object.fromEntries(['mode','level','stage','group','retry','event','call','model','ms','promptTokens','completionTokens','reasoningTokens','tokens','finish','error','transport','responseFailure','status','stop'].filter(k => e[k] !== undefined).map(k => [k, e[k]]));
    safe.run = path.relative(kernel, path.dirname(file)).replaceAll('\\', '/');
    if (e.event === 'call') calls.push(safe);
    if (e.event === 'stop') stops.push(safe);
  }
}
const total = key => calls.reduce((s, c) => s + (typeof c[key] === 'number' ? c[key] : 0), 0);
const known = key => calls.filter(c => typeof c[key] === 'number').length;
const summary = { project: path.basename(project), files: files.length, calls, stops,
  totals: { calls: calls.length, observedMs: total('ms'), promptTokens: total('promptTokens'),
    completionTokens: total('completionTokens'), tokens: total('tokens'),
    unknownTokensCalls: calls.length - known('tokens'), retries: calls.filter(c => c.retry > 0).length },
  limitations: ['Call durations are summed, not wall-clock elapsed time.',
    'The usage ledger may not record cache splits or actual billed cost.',
    'Only calls recorded in usage.jsonl are counted; check run records for missing accounting.'] };
fs.writeFileSync(output, JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary.totals));


