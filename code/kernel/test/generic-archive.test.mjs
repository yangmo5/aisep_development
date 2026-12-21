import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dirname } from 'node:path';
import { runLadder } from '../ladder/run.mjs';
import { tempFile } from './database.mjs';
import { archivedTopics, archivedAdapters, compareArchive } from './ladder-archives.mjs';

for (const topic of archivedTopics) {
  test(`K5 ${topic.id} archive preserves each observation with simulated independent probes`,async t=>{
    const out=dirname(tempFile(t));
    const report=await runLadder({out,suite:topic.id,to:topic.levels.at(-1).id,...archivedAdapters({topic})});
    assert.ok(report.levels.every(l=>l.verification?.aligned));
    const checks=compareArchive(topic,out);
    assert.ok(checks.every(c=>c.matched===c.passed));
  });
}
