// Copy only the synthetic round-3 project. SQLite files are backed up from
// read-only connections; the failed candidate and source project remain intact.
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { version } from '../../../../code/kernel/gen/change.mjs';

const root = resolve('tmp/goal-20261230/board-round3/studio/projects/p_20261229_758d69');
const targetRoot = resolve('tmp/goal-20261230/role-recovery');
mkdirSync(targetRoot, { recursive:true });
const target = join(targetRoot, `copy-${randomUUID()}`);
mkdirSync(target);
const databases = [], copied = [];
function copyTree(from, to) {
  for (const name of readdirSync(from)) {
    if (/^\.env(?:\.|$)/iu.test(name) || /\.sqlite-(?:wal|shm)$/iu.test(name)) continue;
    const source = join(from, name), destination = join(to, name);
    const stat = lstatSync(source);
    if (stat.isSymbolicLink()) throw Error(`Unexpected symbolic link: ${relative(root, source)}`);
    if (stat.isDirectory()) { mkdirSync(destination); copyTree(source, destination); }
    else if (name.endsWith('.sqlite')) databases.push({ source, destination });
    else if (stat.isFile()) { copyFileSync(source, destination); copied.push(relative(root, source)); }
  }
}
copyTree(root, target);
const dbs = [];
for (const { source, destination } of databases) {
  using db = new DatabaseSync(source, { readOnly:true, timeout:5000 });
  await backup(db, destination);
  using copy = new DatabaseSync(destination, { readOnly:true });
  dbs.push({ path:relative(root, source).replaceAll('\\','/'), integrity:copy.prepare('PRAGMA quick_check').get().quick_check,
    sha256:createHash('sha256').update(readFileSync(destination)).digest('hex') });
}
const previous = version(join(target, 'kernel', 'working.sqlite'));
const failure = join(target, 'kernel', '5ff79a3b-e9fd-40b7-a504-32ff1e2caa3a');
const candidate = JSON.parse(readFileSync(join(failure, 'contract.json'), 'utf8'));
const plan = JSON.parse(readFileSync(join(failure, 'expectations.json'), 'utf8'));
const input = JSON.parse(readFileSync(join(failure, 'preservation-expectation-input.json'), 'utf8'));
const result = { mode:'read-only SQLite backup and offline inspection; no model calls or user approval',
  copy:target.replaceAll('\\','/'), copiedFiles:copied.length, dbs,
  previousNumber:previous.number,
  previousCommand:previous.contract.commands.find(item => item.id === 'deleteMessage'),
  candidateCommand:candidate.commands.find(item => item.id === 'deleteMessage'),
  previousProof:{ aligned:previous.verification?.aligned, passedIds:previous.verification?.passedIds,
    sources:previous.verification?.sources,
    deleteScenarios:previous.verification?.scenarios?.filter(scene => scene.steps.some(step => step.command === 'deleteMessage')) },
  candidateProof:{ sources:plan.sources, scenarioIds:plan.scenarios?.map(scene => scene.id) }, focus:input.focus };
const output = join(dirname(new URL(import.meta.url).pathname.slice(1)), 'copy-inspection.json');
writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag:'wx' });
console.log(JSON.stringify({ copy:result.copy, dbs, previousNumber:result.previousNumber, focus:result.focus,
  priorDeleteScenarios:result.previousProof.deleteScenarios?.map(scene => scene.id) }));
