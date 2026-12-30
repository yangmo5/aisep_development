// Diagnostic copy of the existing synthetic test: retain its actual setup and
// assertions, only print a failing diagnostic in full. It does not alter source.
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';

const root='E:/AISEP_New';
const snap=`${root}/tmp/goal-20261230/evolution-v3/snapshot-01/code`;
const work=`${root}/tmp/goal-20261230/evolution-v3`;
const evidence=`${root}/proposal/evidence/2026-12-30-goal/evolution-v3`;
let test=fs.readFileSync(`${snap}/kernel/test/preview-chain.test.mjs`,'utf8');
const imports={
  '../../server/core/kernel-trial.mjs':`${snap}/server/core/kernel-trial.mjs`,
  '../gen/change.mjs':`${snap}/kernel/gen/change.mjs`,
  '../runtime/replay.mjs':`${snap}/kernel/runtime/replay.mjs`,
  '../runtime/runtime.mjs':`${snap}/kernel/runtime/runtime.mjs`,
  './database.mjs':`${snap}/kernel/test/database.mjs`,
  '../../studio-prototype/src/kernel-client.mjs':`${snap}/studio-prototype/src/kernel-client.mjs`,
  './fixtures/preview-replay/expense/':`${snap}/kernel/test/fixtures/preview-replay/expense/`,
};
for(const [rel,abs] of Object.entries(imports)) test=test.replaceAll(`'${rel}'`,`'file:///${abs}'`);
const needle="...(view().preview && {previewRequestId:view().preview.request}),...more});";
if(!test.includes(needle)) throw Error('Synthetic test signature changed');
test=test.replace(needle,"...(view().preview && {previewRequestId:view().preview.request}),...more}).catch(error=>{console.error('FULL_DIAGNOSTIC '+JSON.stringify({requestId,diagnostic:error.diagnostic}));throw error;});");
const file=`${work}/expense-inspected.test.mjs`;
fs.writeFileSync(file,test);
const result=spawnSync(process.execPath,['--test','--test-concurrency=1','--test-reporter=spec',
  '--test-name-pattern=eight-round expense replay',file],{encoding:'utf8',env:{...process.env,TMP:`${work}/tests`,TEMP:`${work}/tests`}});
fs.writeFileSync(`${evidence}/expense-diagnostic.txt`,`${result.stdout}${result.stderr}`);
console.log(`${result.stdout}${result.stderr}`);
if(result.status!==0) process.exitCode=result.status;
