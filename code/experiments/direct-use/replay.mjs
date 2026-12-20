// Offline replay of the saved collection plan through Studio, using a disposable
// service and browser profile. No live model, saved projects or previous exports.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {startServer} from '../../agent-v1/server/index.mjs';
const source=JSON.parse(fs.readFileSync(new URL('../../../proposal/evidence/2026-12-14-direct-use/generation.json',import.meta.url)));
const root=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-direct-'));
const out=process.argv[2]||path.join(root,'results');
let calls=0;
const modelClient={defaultSelection:{},async chat(messages,tools){
  calls++;
  assert.equal(messages.at(-1).content,source.request);assert.equal(tools.length,0);
  return {content:JSON.stringify(source.meta.collection)};
}};
const server=await startServer({dataRoot:root,host:'127.0.0.1',port:0,env:{},loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,
  canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
try {
  const args=[path.join(import.meta.dirname,'accept.cjs'),new URL(server.baseUrl).port,out,'--generate','--exercise','--replay'];
  const child=spawn(process.execPath,args,{stdio:'inherit',windowsHide:true});
  const [status]=await once(child,'close');assert.equal(status,0);
  const replay=JSON.parse(fs.readFileSync(path.join(out,'generation.json')));
  assert.equal(replay.hash,source.hash);
  const runs=server.store.listRuns(replay.project).filter(run=>run.scope!=='requirements_candidate_only');
  assert.equal(calls,1,'Only the original plan request should reach the model stub');
  assert.equal(runs.length,0,'Prototype review must not start a software build');
  const {requestChecks}=JSON.parse(fs.readFileSync(path.join(out,'checks.json')));
  const receipt={sourceHash:source.hash,requestChecks,model:'archived collection response',stubCalls:calls,liveCalls:0,engineeringRuns:runs.length};
  fs.writeFileSync(path.join(out,'prototype-cost.json'),JSON.stringify(receipt,null,2)+'\n');
  console.log('Reproduced the recorded draft',receipt);
} finally {
  await server.close();
  if(path.dirname(root)===path.resolve(os.tmpdir())&&path.basename(root).startsWith('aisep-direct-'))fs.rmSync(root,{recursive:true,force:true});
}
