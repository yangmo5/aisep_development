import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spaceDir} from '../server/requirements/space/space-store.mjs';
import {releasedProject} from './lifecycle-fixture.mjs';
import {readReleaseReview} from '../server/requirements/space/hci/release-workbench.mjs';
import {currentStudioRelease,projectStudioTasks} from '../ui/studio/workspace-state.js';

test('an unchanged working hash cannot present a historical validator or a missing review as ready to build',async t=>{
 const c=await releasedProject(t),read=()=>readReleaseReview(c.projectDir),view={workingDraft:c.working};
 assert.equal(currentStudioRelease(view,read())?.hash,c.releaseHash);
 const area=path.join(spaceDir(c.projectDir),'requirements-release');
 const file=path.join(area,'versions',c.baselineId+'.json'),original=fs.readFileSync(file,'utf8');
 const previous=JSON.parse(original);previous.bundle.working.specification.implementationHash='a'.repeat(64);
 fs.writeFileSync(file,JSON.stringify(previous));const saved=fs.readFileSync(file);
 const drift=read();assert.equal(drift.versions[0].needsReview,'validator');
 assert.equal(currentStudioRelease(view,drift),null);assert.ok(projectStudioTasks(view,drift).some(task=>task.route==='release'));
 assert.deepEqual(fs.readFileSync(file),saved);fs.writeFileSync(file,original);
 assert.equal(currentStudioRelease(view,read()).hash,c.releaseHash);
 const name=`${c.working.revision}.${c.working.hash}.json`,record=path.join(area,'contracts',name);
 fs.renameSync(record,record+'.prior');const stale=read();assert.equal(stale.versions[0].needsReview,'review');
 assert.equal(currentStudioRelease(view,stale),null);assert.equal(stale.contract,null);
});
