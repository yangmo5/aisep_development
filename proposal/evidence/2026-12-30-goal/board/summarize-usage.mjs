// Read only the isolated synthetic project's usage ledger; never read configuration.
import fs from 'node:fs';
import path from 'node:path';
const [project, out] = process.argv.slice(2);
if (!project || !out) throw Error('project directory and output path required');
const root = path.resolve(project, 'kernel');
const files = fs.existsSync(root) ? fs.readdirSync(root, { recursive: true, withFileTypes: true })
  .filter(e => e.isFile() && e.name === 'usage.jsonl').map(e => path.join(e.parentPath, e.name)) : [];
const calls = [], stops = [];
for (const file of files) for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean)) {
  const e = JSON.parse(line);
  const safe = Object.fromEntries(['mode','level','stage','group','retry','event','call','model','ms','promptTokens','completionTokens','reasoningTokens','tokens','finish','transport','responseFailure','status','stop'].filter(k => e[k] !== undefined).map(k => [k, e[k]]));
  safe.run = path.relative(root, path.dirname(file)).replaceAll('\\', '/');
  if (e.event === 'call') calls.push(safe);
  if (e.event === 'stop') stops.push(safe);
}
const total = key => calls.reduce((sum, c) => sum + (typeof c[key] === 'number' ? c[key] : 0), 0);
const known = key => calls.filter(c => typeof c[key] === 'number').length;
const result = { at: new Date().toISOString(), project: path.basename(project), files: files.length, calls, stops,
  totals: { calls: calls.length, observedMs: total('ms'), promptTokens: total('promptTokens'), completionTokens: total('completionTokens'),
    tokens: total('tokens'), unknownTokenCalls: calls.length - known('tokens'), retries: calls.filter(c => c.retry > 0).length },
  limitations: ['Summed call duration is not elapsed wall time.', 'Cache split and actual cost are unknown unless independently recorded.', 'Only recorded calls are counted.'] };
fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result.totals));
