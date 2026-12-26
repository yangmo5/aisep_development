// Run against the unedited Studio output, using fresh in-memory trials only.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openKernel } from '../../../code/kernel/runtime/runtime.mjs';
import { replay } from '../../../code/kernel/runtime/replay.mjs';
import { plans } from '../../../code/kernel/test/semantic-live.mjs';
import { strictDenial, winner } from '../../../code/kernel/test/semantic-check.mjs';
// The two models chose different public names. Only identifiers and display values differ here.
const latest=process.argv[2]!=='--first';
const file = new URL(latest?'./latest-contract.json':'./studio-contract.json',import.meta.url);
const binding=latest ? {query:'readBoard',first:['firstLeft','firstRight'],left:'left',right:'right',status:{L:'leftWin',R:'rightWin',open:'open'}}
  : {query:'currentBoard',first:['addLeftStart','addRightStart'],left:'leftScore',right:'rightScore',status:{L:'left_won',R:'right_won',open:'playing'}};
const contract = JSON.parse(readFileSync(file, 'utf8'));
const context = contract.scenarios.find(s=>!Object.values(s.initial ?? {}).some(rows=>rows.length));
assert.ok(context);
const fresh = ()=>openKernel(contract,{scenarioId:context.id});
const person = {id:'a',roles:['player']}, peer = {...person,id:'b'};
function rows(app,actor) {
  const result=app.query(binding.query,actor,{});
  assert.equal(result.status,'ok');
  return result.rows;
}
const self=replay(contract);
assert.ok(self.passed);
function play([sequence,end]) {
  using app=fresh();
  let left=0,right=0,id;
  const events=[];
  assert.deepEqual(rows(app,person),[]);
  function read() {
    const expected=binding.status[winner(left,right) ?? 'open'];
    const result=rows(app,person);
    assert.deepEqual(result,[{_id:id,[binding.left]:left,[binding.right]:right,status:expected}]);
    events.push([left,right,expected]);
  }
  function point(side) {
    const cmd=id ? (side==='L'?'addLeft':'addRight') : binding.first[side==='L'?0:1];
    const out=app.command(cmd,person,id?{id}:{});
    assert.equal(out.status,'ok');
    if (!id) id=out.id;
    assert.equal(out.id,id);
    if (side==='L') left++;else right++;
    read();
  }
  for (const side of sequence) point(side);
  assert.deepEqual([left,right],end);
  assert.ok(winner(left,right));
  const denied=[];
  for (const cmd of ['addLeft','addRight',...binding.first]) {
    const digest=app.stateDigest();
    const out=app.command(cmd,person,binding.first.includes(cmd)?{}:{id});
    strictDenial(out,'GUARD',cmd,digest,app.stateDigest());
    denied.push(cmd);
  }
  for (const side of ['L','R']) {
    assert.equal(app.command('reset',person,{id}).status,'ok');
    left=right=0;read();point(side);
  }
  return {sequence,end,denied,events};
}
function isolation() {
  using app=fresh();
  const start=app.command(binding.first[0],person,{});
  assert.equal(start.status,'ok');
  const peerReads=rows(app,peer).length;
  const second=app.command(binding.first[1],peer,{});
  const peerList=rows(app,peer).map(r=>r._id), originalList=rows(app,person).map(r=>r._id);
  const detail=app.query(binding.query,peer,{}, {id:start.id});
  const digest=app.stateDigest();
  const attempt=app.command('addRight',peer,{id:start.id});
  if (latest) {
    assert.equal(peerReads,0);
    assert.equal(second.status,'ok'); assert.notEqual(second.id,start.id);
    assert.deepEqual(peerList,[second.id]); assert.deepEqual(originalList,[start.id]);
    assert.deepEqual(detail,{status:'ok',rows:[]});
    strictDenial(attempt,'TARGET','addRight',digest,app.stateDigest());
  }
  return {peerReads,secondStart:second.status,peerList,originalList,foreignDetail:detail.rows?.length,peerWrite:attempt.status,unchanged:app.stateDigest()===digest,isolated:peerReads===0 && second.status==='ok' && detail.rows?.length===0 && attempt.code==='TARGET' && app.stateDigest()===digest};
}
const cases=plans.map(play);
console.log(JSON.stringify({selfTests:self.scenarios.length,scoreSequences:cases.length,denials:cases.reduce((n,c)=>n+c.denied.length,0),isolation:isolation(),cases},null,2));
