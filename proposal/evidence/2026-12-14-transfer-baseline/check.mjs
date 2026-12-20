// Read the saved warehouse definition, then run only the native trial service in an isolated directory.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {readPrototypeTrial,updatePrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const {space}=read(new URL('../../../code/data/studio-v21-showcase-fixed/projects/p_20261210_dd89a4/dsl/requirement-space/revisions/space-3.json',import.meta.url));
const archive=read(new URL('../../2026-12-10-v2.1-showcase-evidence/fixed/turn-2-prototype-trials.json',import.meta.url));
const temp=fs.realpathSync(os.tmpdir());
const root=fs.mkdtempSync(path.join(temp,'aisep-transfer-baseline-'));
process.once('exit',()=>{
  const target=fs.realpathSync(root);
  if(path.dirname(target)===temp && target===root && path.basename(target).startsWith('aisep-transfer-baseline-')){
    fs.rmSync(target,{recursive:true,force:true});
  }
});
const store=path.join(root,'dsl','requirement-space');
fs.mkdirSync(store,{recursive:true});
fs.writeFileSync(path.join(store,'space.json'),JSON.stringify(space));
let current=readPrototypeTrial(root,{});
assert.equal(current.working.hash,archive.working.hash);
const report={spaceId:space.id,revision:current.working.revision,hash:current.working.hash,mode:current.mode,queries:current.queries.map(q=>q.name),checks:[]};
const clerk=archive.receipts[8].operation.roleId;
const supervisor=archive.receipts[6].operation.roleId;
function step(index,expected,changes={},label=archive.receipts[index].label){
  const op=structuredClone(archive.receipts[index].operation);
  for(const [name,value] of Object.entries(changes)){
    const matches=Object.keys(op.input).filter(k=>k.endsWith('.'+name));assert.equal(matches.length,1);
    op.input[matches[0]]=value;
  }
  if(op.kind!=='role')op.roleId=current.roleId;
  const before=current.worldHash;
  current=updatePrototypeTrial(root,{},{...op,requestId:`probe.${report.checks.length}`,version:current.version,expectedRevision:current.revision});
  const actual=op.kind==='role'?current.roleId:current.last.status;
  assert.equal(actual,expected,label);
  const changed=current.worldHash!==before;
  assert.equal(changed,op.kind==='command'&&expected==='allowed',label);
  const rows=op.kind==='query'?current.last.rows.map(r=>[r.transferId,r.transferStatus]):undefined;
  report.checks.push({label,kind:op.kind,actual,changed,rows});
  return rows;
}
function verifyStock(source,destination){
  // This is an independent test observation. The saved model does not expose a balance query to the UI.
  const dir=path.join(store,'prototype-trials');const files=fs.readdirSync(dir);assert.equal(files.length,1);
  const world=read(path.join(dir,files[0])).world;
  const actual=world['field.stockBalance.rows'].map(r=>[r.warehouse,r.sku,r.availableBalance]).sort();
  const expected=[['V21-R3-A','V21-SKU',source]];
  if(destination!==null)expected.push(['V21-R3-B','V21-SKU',destination]);
  assert.deepEqual(actual,expected);
  report.checks.at(-1).stock={A:source,B:destination};
}
// Original sequence from a clean r3, with expected outcomes fixed independently of previous log statuses.
step(0,'allowed');step(1,'allowed');step(2,'allowed');verifyStock(300,null);
assert.deepEqual(step(3,'allowed'),[['V21-R3-99','approved']]);
assert.deepEqual(step(4,'allowed'),[['V21-R3-100','pending']]);
step(5,'denied');step(6,supervisor);step(7,'allowed');verifyStock(300,null);step(8,clerk);step(9,'allowed');verifyStock(200,100);
step(10,'denied');verifyStock(200,100);
assert.deepEqual(step(11,'allowed'),[['V21-R3-100','posted']]);
// Same SKU, route and quantity, distinct business IDs. Approve only the second one.
for(const id of ['T1','T2'])step(2,'allowed',{transferId:id},'Submit '+id);
step(2,'denied',{transferId:'T2'},'Reject duplicate T2 with a new request ID');
step(7,'denied',{transferId:'T2'},'Reject approval by clerk');
step(6,supervisor);step(7,'allowed',{transferId:'T2'},'Supervisor approves T2');
assert.deepEqual(step(4,'allowed',{},'Supervisor checks pending transfers'),[['T1','pending']]);
step(8,clerk);step(9,'denied',{transferId:'T1'},'T1 remains pending');verifyStock(200,100);
step(9,'allowed',{transferId:'T2'},'Post T2 only');verifyStock(100,200);
step(0,'allowed',{availableBalance:98},'Reduce stock below the approved 99');
step(9,'denied',{transferId:'V21-R3-99'},'Insufficient stock at posting');verifyStock(98,200);
assert.deepEqual(step(3,'allowed',{},'Verify 99 remains approved'),[['V21-R3-99','approved']]);
assert.equal(readPrototypeTrial(root,{}).worldHash,current.worldHash);
const count=kind=>report.checks.filter(r=>r.kind===kind).length;
const refused=report.checks.filter(r=>r.actual==='denied');
report.summary={steps:report.checks.length,commands:count('command'),queries:count('query'),roleSwitches:count('role'),
  refused:refused.length,unchangedOnRefusal:refused.filter(r=>!r.changed).length,readback:true};
console.log(JSON.stringify(report,null,2));
