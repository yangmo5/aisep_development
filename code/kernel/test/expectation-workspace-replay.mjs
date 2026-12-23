// Explicit local replay. The December 23 archive is read-only and no service or
// model outside this process is used. Run from the repository root.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../agent-v1/server/index.mjs';
import { version } from '../gen/change.mjs';
import { verifyExpectations } from '../gen/expectation.mjs';
import { replay, testContract } from '../runtime/replay.mjs';

const workspace='proposal/evidence/2026-12-23-workspace';
const projects='tmp/workspace-4386/studio/projects';
const kernel=join(projects,'p_20261223_b010f7','kernel');
const output=join(workspace,'expectations');
const json=path=>JSON.parse(readFileSync(path,'utf8'));
const live=name=>json(join(workspace,'live',`${name}.json`));
const sha=contents=>createHash('sha256').update(contents).digest('hex');
const hash=path=>sha(readFileSync(path));
const write=(name,data)=>writeFileSync(join(output,`${name}.json`),JSON.stringify(data,null,2)+'\n');
const archived={
  threshold:{run:'c847e363-38af-475c-bd5b-183e7c9271ba',raw:'d53358c1-5e9b-4a07-a623-2b98cf40b351',responses:[1,2,3]},
  note:{run:'79f4853b-41be-48c9-8286-1570dab187d8',raw:'fc0bbea5-2d6f-4625-a6b7-b29d7a5803ce',responses:[1,2,3]},
  clarified:{run:'176ebfc4-0db0-4054-a2d3-8ed2dd373ded',raw:'fc0bbea5-2d6f-4625-a6b7-b29d7a5803ce',responses:[4,5,6]},
};

function archive(name) {
  const {run,raw,responses}=archived[name], dir=join(kernel,run);
  const paths=responses.map(n=>join(kernel,raw,'raw',`${String(n).padStart(2,'0')}.txt`));
  const [contractOutput, expectationOutput, revisionOutput]=paths.map(path=>readFileSync(path,'utf8'));
  const original=join(dir,'contract-before-alignment.json');
  return { contractOutput,expectationOutput,revisionOutput,dir,
    contract:json(existsSync(original) ? original : join(dir,'contract.json')),
    publicInput:json(join(dir,'expectation-input.json')),plan:json(join(dir,'expectations.json')),
    original:json(join(dir,'comparison-1.json')),
    responseHashes:Object.fromEntries(paths.map(path=>[path,hash(path)])),
  };
}

async function independent(name, fixture, mutate = ()=>{}, replacement={fixes:[]}) {
  using temp=mkdtempDisposableSync(join(tmpdir(),'aisep-expectation-'));
  const contract=structuredClone(fixture.contract);
  mutate(contract);
  const calls=[];
  const result=await verifyExpectations({dir:temp.path,candidate:{contract},sources:fixture.publicInput.sources,
    ask:async (stage,_prompt,data,retry)=>{
      calls.push({stage,retry});
      if (retry===0) return fixture.expectationOutput;
      assert.ok(data.correction?.probes?.length, 'unexpected format retry');
      return JSON.stringify(replacement);
    },
    revise:async issue=>{
      calls.push({stage:'contract',retry:1,issue});
      return {error:'ARCHIVE_NEGATIVE_CONTROL'};
    },
  });
  const original=json(join(temp.path,'expectations.json'));
  assert.deepEqual(original,fixture.plan);
  assert.equal(result.contract,contract);
  const v=result.verification;
  const strict=replay(testContract(contract,v),undefined,{now:v.now});
  return { name, aligned:v.aligned, strict:strict.passed, total:v.scenarios.length, passed:v.passedIds.length,
    totalSteps:v.scenarios.reduce((count,s)=>count+s.steps.length,0),
    calls, original:fixture.original.disagreements, checks:v.sampleCorrections, diagnostics:v.sampleDiagnostics,
    remaining:v.disagreements, strictFailures:strict.scenarios.filter(s=>!s.passed),
  };
}

async function thresholdPreview(fixture) {
  using temp=mkdtempDisposableSync(join(tmpdir(),'aisep-threshold-'));
  const sourceFile=join(kernel,'working.sqlite'), sourceHash=hash(sourceFile);
  const recordedPage=live('fixed-preview.result');
  const priorPage=version(sourceFile).html;
  assert.equal(sha(priorPage),recordedPage.layoutHash);
  // Reconstruct the archived page only. The fixed replay's own preview journal is mutable.
  const fixedPage=priorPage.replace('200 元以内提交即通过，超过 200 元进入待负责人点头。',
    '新单 500 元以内提交即通过，超过 500 元进入待负责人点头。')
    .replace('金额超过 200 元的报销由负责人点头；先点头者即生效。','已在待点头的旧单仍由负责人处理；先点头者即生效。');
  assert.equal(sha(fixedPage),recordedPage.pageHash);
  const calls=[], requestId='archived-threshold-preview';
  const result={networkModelCalls:0,ledgerMode:'simulated stub usage',userConfirmation:false,
    sourceHash,pageFixtureHash:sha(fixedPage),calls};
  let app;
  try {
    const text=json(join(fixture.dir,'request.json')).text;
    const modelClient={ async chat(turns) {
      const data=JSON.parse(turns.at(-1).content);
      let content;
      if (data.sources) {
        calls.push('recorded independent expectations');
        assert.deepEqual(data,fixture.publicInput);
        content=fixture.expectationOutput;
      } else if (data.failure) {
        calls.push('recorded contract correction');
        content=fixture.revisionOutput;
      } else if (data.previousHtml) {
        calls.push('fixed archived page');
        assert.equal(sha(data.previousHtml),live('future.result').after.currentPageHash);
        content=fixedPage;
      } else {
        calls.push('recorded first contract');
        assert.equal(data.text,text);
        content=fixture.contractOutput;
      }
      return {content,usage:{total_tokens:1}};
    }};
    app=createApp({dataRoot:temp.path,loadEnv:false,newTrialBackend:'kernel',modelClient});
    await app.listen();
    async function api(path,body) {
      const response=await fetch(app.baseUrl+path,body===undefined ? undefined : {
        method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),
      });
      return {http:response.status,data:await response.json()};
    }
    const created=await api('/api/projects',{title:'隔离归档重放'});
    assert.equal(created.http,200);
    const project=created.data.project.id, root=join(app.store.projectDir(project),'kernel');
    mkdirSync(root);
    const working=join(root,'working.sqlite');
    copyFileSync(sourceFile,working);
    assert.equal(hash(working),sourceHash);
    const route=`/api/projects/${project}/requirement-space`;
    const view=async ()=>(await api(route+'/workbench')).data.kernel;
    let state=await view();
    const original=state.working;
    assert.equal(original.hash,live('future.result').base.hash);
    const operation=(method,id,actor,input={})=>api(route+'/kernel',{method,id,actor,input,session:state.session})
      .then(response=>response.data.result ?? response.data);
    const pending=actor=>operation('query','pendingApprovals',actor);
    const mine=actor=>operation('query','myClaims',actor);
    const submit=(actor,amount)=>operation('command','submitClaim',actor,{reason:`隔离重放 ${amount}`,amount});
    const approve=(actor,claimId)=>operation('command','approveClaim',actor,{claimId});
    const allReads=()=>Promise.all([mine('colleague-1'),mine('colleague-2'),pending('manager-1'),pending('manager-2')]);
    const baselineRows=await allReads();
    result.baselineZero=await submit('colleague-1',0);
    assert.deepEqual(result.baselineZero,{status:'denied',code:'GUARD',ruleId:'submitClaim'});
    assert.deepEqual(await allReads(),baselineRows);
    assert.equal(hash(working),sourceHash);
    const before=await api(route+'/conversation',{requestId,text,session:state.session,base:original});
    result.route={http:before.http, error:before.data.error, turn:before.data.turn?.result};
    const run=readdirSync(root).find(name=>existsSync(join(root,name,'comparison.json')));
    if (run) {
      for (const name of ['comparison-before-sample-correction','comparison','preservation-failure','ui-check','alignment-failure']) {
        const file=join(root,run,`${name}.json`);
        if (existsSync(file)) result[name]=json(file);
      }
    }
    assert.equal(before.http,200,JSON.stringify(result.route));
    assert.deepEqual(calls,['recorded first contract','recorded independent expectations','fixed archived page']);
    state=await view();
    assert.equal(state.preview?.request,requestId);
    assert.deepEqual(state.preview.contract,fixture.contract);
    assert.ok(state.preview.verification.aligned);
    assert.ok(state.preview.verification.total>fixture.plan.scenarios.length);
    assert.deepEqual(state.working,original);
    assert.deepEqual(version(working).appearances,['expense-live-remove']);

    const rowsBefore=await allReads();
    assert.deepEqual(rowsBefore,baselineRows);
    assert.equal(rowsBefore[0].rows.length,2);
    assert.deepEqual(rowsBefore[2].rows.map(row=>[row._id,row.amount]),[[2,300],[3,422]]);
    assert.deepEqual(rowsBefore[3],rowsBefore[2]);
    const rejected=[await submit('colleague-1',0),await approve('colleague-1',2),await submit('manager-1',200)];
    assert.deepEqual(rejected.map(r=>[r.status,r.code]),[['denied','GUARD'],['denied','ROLE'],['denied','ROLE']]);
    assert.deepEqual(await allReads(),rowsBefore);
    const amounts=[200,201,300,500,501], writes=[];
    for (const amount of amounts) writes.push(await submit('colleague-1',amount));
    assert.deepEqual(writes.map(r=>[r.status,r.id]),amounts.map((_a,i)=>['ok',4+i]));
    const rowsAfter=await allReads();
    assert.deepEqual(rowsAfter[0].rows.slice(2).map(row=>[row.amount,row.status]),
      amounts.map(a=>[a,a<=500 ? 'approved' : 'pending']));
    assert.deepEqual(rowsAfter[0].rows.slice(0,2),rowsBefore[0].rows);
    assert.deepEqual(rowsAfter[1],rowsBefore[1]);
    assert.deepEqual(rowsAfter[2].rows.map(row=>[row._id,row.amount]),[[2,300],[3,422],[8,501]]);
    assert.deepEqual(rowsAfter[3],rowsAfter[2]);
    assert.deepEqual(await operation('query','pendingApprovals','colleague-1'),{status:'denied',code:'ROLE',ruleId:'pendingApprovals'});
    assert.deepEqual(await approve('manager-2',2),{status:'ok',id:2});
    const approvalReadback=await allReads();
    assert.equal(approvalReadback[0].rows.find(r=>r._id===2).status,'approved');
    assert.ok(approvalReadback.slice(2).every(r=>r.rows.every(row=>row._id!==2)));
    assert.equal(hash(working),sourceHash);
    const after=await view();
    assert.deepEqual(after.working,original);
    result.preview={number:state.preview.number, request:state.preview.request, preservedRows:state.preview.preservedRows,
      verification:state.preview.verification, rowsBefore,rejected,writes,rowsAfter,approvalReadback};
  } catch (error) {
    result.failure={code:error.code, detail:error.message};
  } finally {
    await app?.close();
    result.sourceUntouched=hash(sourceFile)===sourceHash;
    write('threshold-preview',result);
  }
  assert.equal(result.failure,undefined,JSON.stringify(result.failure));
  assert.equal(result.sourceUntouched,true);
}

function omitPositiveGuard(contract) {
  const command=contract.commands.find(c=>c.id==='submitClaim');
  command.guard=command.guard.filter(term=>JSON.stringify(term)!=='["gt",["input","amount"],0]');
  delete contract.entities.find(e=>e.id==='claim').fields.find(f=>f.id==='amount').min;
}

mkdirSync(output,{recursive:true});
const fixtures=Object.fromEntries(Object.keys(archived).map(name=>[name,archive(name)]));
write('archive-hashes',Object.fromEntries(Object.entries(fixtures).map(([name,fixture])=>[name,fixture.responseHashes])));
const results=[
  await independent('threshold',fixtures.threshold),
  await independent('different rejection from the invariant',fixtures.threshold,omitPositiveGuard),
  await independent('zero admitted',fixtures.threshold,contract=>{
    omitPositiveGuard(contract);
    contract.invariants=contract.invariants.filter(rule=>rule.id!=='amountPositive');
  }),
  await independent('old pending loses visibility',fixtures.threshold,contract=>{
    const query=contract.queries.find(q=>q.id==='pendingApprovals');
    query.where=['and',query.where,['gt',['row','amount'],500]];
  }),
  await independent('clarified optional field',fixtures.clarified),
  await independent('read granted to the wrong role',fixtures.clarified,contract=>{
    contract.queries.find(q=>q.id==='pendingApprovals').roles.push('colleague');
  }),
  await independent('optional field without a recorded correction',fixtures.note),
  await independent('optional field with a synthetic scalar correction',fixtures.note,undefined,
    {fixes:[{scenario:'scenario_3',step:6,field:'note',value:false}]}),
];
write('independent-replay',results);
for (const [i,expected] of [true,false,false,false,true,false,false,true].entries()) {
  assert.equal(results[i].aligned,expected,results[i].name);
  assert.equal(results[i].strict,expected,results[i].name);
}
assert.equal(results[1].remaining[0].actual.code,'INVARIANT');
assert.equal(results[2].remaining[0].actual.status,'ok');
assert.equal(results[2].strictFailures[0].steps[0].unchanged,false);
console.log(JSON.stringify(results.map(({name,passed,total})=>({name,passed,total}))));
await thresholdPreview(fixtures.threshold);
console.log('Archived first draft installed an isolated Kernel preview after the real Studio checks.');
