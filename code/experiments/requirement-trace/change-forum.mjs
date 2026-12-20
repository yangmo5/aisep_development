// Reproduce a change against an isolated copy of a completed replay-forum run.
// The changes and confirmations here are synthetic. No model or deployment is started.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {changes,exerciseChange} from './forum-changes.mjs';

const from=process.argv.find(arg=>arg.startsWith('--from='))?.slice(7);
if (!from) throw Error('Supply --from=<dataRoot> from replay-forum.mjs --bounds=aligned --check-dispatch');
const projects=path.join(path.resolve(from),'projects');
const ids=fs.readdirSync(projects).filter(name=>/^p_[a-z0-9_]+$/i.test(name));
assert.equal(ids.length,1);
const [projectId]=ids;
for (const kind of Object.keys(changes)) {
  const dataRoot=fs.mkdtempSync(path.join(os.tmpdir(),`aisep-plan-${kind}-`));
  const directory=path.join(dataRoot,'projects',projectId);
  fs.cpSync(path.join(projects,projectId),directory,{recursive:true});
  await exerciseChange({dataRoot,projectId,kind});
}
