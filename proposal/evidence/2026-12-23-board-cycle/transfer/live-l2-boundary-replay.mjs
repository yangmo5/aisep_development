import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyExpectations } from '../../../../code/kernel/gen/expectation.mjs';
import { replay, testContract } from '../../../../code/kernel/runtime/replay.mjs';

const root=fileURLToPath(new URL('../../../../',import.meta.url));
const [archivePath]=process.argv.slice(2);
assert.ok(archivePath,'Pass the frozen isolated Kernel turn directory.');
const archive=resolve(archivePath);
const files=['contract.json','expectation-input.json','expectations.json','comparison-1.json','comparison.json'];
const read=name=>readFileSync(join(archive,name));
const digest=data=>createHash('sha256').update(data).digest('hex');
const originalHashes=Object.fromEntries(files.map(name=>[name,digest(read(name))]));
const [contract,input,expectations,comparison]=files.map(name=>JSON.parse(read(name)));
const {scenarios,now}=expectations;
const before=replay(testContract(contract,expectations),undefined,{now});
assert.equal(before.passed,false);

const area=join(root,'tmp','board-cycle-transfer');
mkdirSync(area,{recursive:true});
const dir=mkdtempSync(join(area,'live-l2-boundary-'));
let calls=0, authorRevisions=0;
const result=await verifyExpectations({dir,candidate:{contract},sources:input.sources,
  ask:async(stage,_instruction,data,retry)=>{
    calls++;
    assert.equal(stage,'expectation');
    assert.equal(retry,0);
    assert.deepEqual(data,input);
    return JSON.stringify({scenarios});
  },
  revise:async()=>{
    authorRevisions++;
    return {error:'AUTHOR_CALL_DISABLED'};
  },
});
const {verification}=result;
assert.equal(result.contract,contract);
assert.equal(calls,1);
assert.equal(authorRevisions,0);
assert.deepEqual(JSON.parse(readFileSync(join(dir,'expectations.json'),'utf8')),expectations);
assert.equal(verification.aligned,true);
assert.equal(verification.strictAligned ?? true,true);
assert.equal(verification.denialDifferences,undefined);
assert.deepEqual(verification.disagreements,[]);
assert.equal(verification.sampleCorrections.length,1);
const [correction]=verification.sampleCorrections;
const {scenario,step,proof,kind,original,corrected,verified}=correction;
assert.equal(kind,'textLengthSample');
assert.equal(proof.originalLength,491);
assert.equal(proof.maxLength,500);
assert.equal(proof.correctedLength,501);
assert.equal(verified.unchanged,true);
assert.deepEqual(verified.actual,original.expect);
assert.deepEqual(verification.scenarios,scenarios.map(s=>s.id===scenario
  ? {...s,steps:s.steps.map((item,index)=>index===step-1
    ? {...item,input:{...item.input,[proof.field]:corrected.input[proof.field]}} : item)}
  : s));
const after=replay(testContract(contract,verification),undefined,{now});
assert.equal(after.passed,true);
assert.deepEqual(Object.fromEntries(files.map(name=>[name,digest(read(name))])),originalHashes);

const report={
  method:'Frozen product contract and authored normalized expectation artifact, replayed through verifyExpectations and the Kernel. The model author callback returns the frozen artifact.',
  dir,archive,originalHashes,modelRequests:0,fixtureReplies:calls,authorRevisions,
  originalDisagreements:comparison.disagreements.map(({scenario,step})=>({scenario,step})),
  decisiveStep:{scenario,step,...proof,expected:original.expect,actual:verified.actual,noWrite:verified.unchanged},
  originalStrict:{passed:before.scenarios.filter(s=>s.passed).length,total:before.scenarios.length},
  correctedStrict:{passed:after.scenarios.filter(s=>s.passed).length,total:after.scenarios.length},
};
writeFileSync(join(dir,'report.json'),JSON.stringify(report,null,2)+'\n');
process.stdout.write(JSON.stringify(report,null,2)+'\n');
