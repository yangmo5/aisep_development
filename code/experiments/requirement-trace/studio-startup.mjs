// Measure the supported local path without sending any model request. Run in a fresh process.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {registerHooks} from 'node:module';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

const root = path.resolve(import.meta.dirname,'../..');
const loads = new Set();
const hooks = registerHooks({load(url,context,next) {
  if (url.startsWith('file:')) loads.add(path.relative(root,fileURLToPath(url)).replaceAll('\\','/'));
  return next(url,context);
}});
const snapshot = () => ({modules:loads.size, phone:[...loads].filter(file=>/phone-inspection|fullcase-|operational-runtime-evidence/u.test(file)).sort()});
const start = performance.now();
const {startServer} = await import('../../agent-v1/server/index.mjs');
const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(),'aisep-startup-'));
const app = await startServer({dataRoot,host:'127.0.0.1',port:0,engine:'v2',env:{},loadEnv:false,canonicalNarrative:true,
  narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},enableTitleGeneration:false,modelClient:null});
const started = performance.now();
const report = {node:process.version,startMs:Math.round(started-start),start:snapshot()};
try {
  const request = async (route,body) => {
    const response = await fetch(app.baseUrl+route,body?{method:'POST',body:JSON.stringify(body),headers:{'content-type':'application/json'}}:{});
    assert.equal(response.ok,true,`${route} ${response.status}`);
    return response.json();
  };
  const {project} = await request('/api/projects',{title:'Empty library'});
  const base = `/api/projects/${project.id}`;
  assert.equal((await request(base+'/lifecycle')).projectId,project.id);
  await request(base+'/requirement-space/conversation');
  report.empty = snapshot();
  const draft = JSON.parse(fs.readFileSync(path.join(root,'agent-v1/tests/fixtures/space/library-draft.json')));
  const install = await request(base+'/requirement-space',{action:'install-draft',draft});
  assert.equal(install.result.installed,true);
  const view = await request(base+'/requirement-space/workbench');
  assert.equal(view.sourceCatalog.working.hash,view.workingDraft.hash);
  assert.ok(view.sourceCatalog.entries.length);
  assert.ok((await request(base+'/requirement-space/trials')).commands.length);
  await request(base+'/lifecycle');
  report.library = snapshot();
  report.totalMs = Math.round(performance.now()-start);
  report.sourceEntries = view.sourceCatalog.entries.length;
  console.log(JSON.stringify(report,null,2));
  assert.deepEqual(report.library.phone,[]);
} finally {
  hooks.deregister();
  await app.close();
  fs.rmSync(dataRoot,{recursive:true,force:true});
}
