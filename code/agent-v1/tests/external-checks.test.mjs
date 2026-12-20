import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {archiveExternalChecks, readExternalChecks} from '../server/core/external-checks.mjs';
import {fileHash} from '../server/core/publication-record.mjs';
import {externalVerdict} from '../server/core/requirement-evidence.mjs';

const digest = 'a'.repeat(64);
const binding = {projectId:'p',runId:'r',attempt:1,revision:'rev_001',buildHash:digest,inputHash:'i',releaseHash:'rel',
  baselineId:'b',planHash:'plan',scenarioId:'scenario',stepId:'s',basisHash:'basis'};
const basis = {origin:'model_draft',operationId:'action.hide',actorRoles:['member'],expected:{status:'denied',worldUnchanged:true}};
const observation = {operationId:'action.hide',actorRoles:['member'],status:'denied',beforeHash:digest,afterHash:digest,changedFields:[]};

test('independent observations require an exact frozen assertion and an intact archived result',t=>{
  const directory = createTempDir('external-checks-');t.after(()=>removeTempDir(directory));
  const run = {id:'r',publishedDecision:{attempt:1,revision:binding.revision,buildHash:digest}};
  const store = {runDir:()=>directory,projectDir:()=>directory,readRun:()=>run,updateRun:(_pid,_rid,patch)=>Object.assign(run,patch)};
  const launch = '12345678-1234-1234-1234-123456789abc';
  const launchFile = path.join(directory,'deployment-application-launches',launch+'.json');
  fs.mkdirSync(path.dirname(launchFile));fs.writeFileSync(launchFile,'{}');
  const state = {operationId:launch,launchReceiptSha256:fileHash(launchFile),status:'running',projectId:'p',revision:binding.revision,buildHash:digest,inputHash:'i'};
  fs.writeFileSync(path.join(directory,'deployment-application-state.json'),JSON.stringify(state));
  const published = {...binding,status:'published',applicationCertified:true,source:{inputHash:'i',baselineId:'b',releaseHash:'rel'}};
  const args = {store,published,caseHash:digest,operationId:launch,report:{checks:[{ok:true}]},
    rows:[{binding,expected:basis.expected,actorRoles:basis.actorRoles,operationId:basis.operationId,observation,httpStatus:403}]};
  assert.throws(()=>archiveExternalChecks({...args,rows:[{...args.rows[0],binding:{...binding,attempt:2}}]}));
  const pin = archiveExternalChecks(args);
  const read = () => readExternalChecks({store,published});
  const [receipt] = read().rows;
  assert.equal(receipt.httpStatus,403);
  const check = (patch,overrides={})=>externalVerdict({basis:{...basis,...patch},receipt,binding,current:true,applicable:true,...overrides});
  assert.equal(check({}).status,'passed');
  assert.equal(check({expected:{status:'allowed'}}).status,'failed');
  assert.equal(check({},{binding:{...binding,attempt:2}}).status,'stale');
  assert.equal(check({},{receipt:{...receipt,observation:{...observation,afterHash:'b'}}}).status,'failed');
  assert.equal(readExternalChecks({store,published:{...published,buildHash:'changed'}}),null);
  fs.appendFileSync(path.join(directory,'external-acceptance',pin.id+'.json'),' ');
  assert.equal(read(),null);

  const sample = {id:'padded',field:'order.note',inputHash:digest,clause:'source.1',
    expected:{status:'allowed',http:200,before:digest,after:'b'.repeat(64)},
    prototype:{status:'allowed',after:'b'.repeat(64),ok:true},generated:{status:'allowed',after:digest,ok:true},
    application:{http:400,before:digest,after:digest,expected:'c'.repeat(64),ok:true}};
  const comparison = {binding,caseHash:'d'.repeat(64),actor:'shipper',rows:[sample],total:1,
    passed:{prototype:1,generated:1,application:1}};
  for (const change of [{binding:{...binding,attempt:2}},{rows:[sample,sample],total:2},{total:0},
    {caseHash:'broken'},{rows:[{...sample,inputHash:null}]},{rows:[]},{rows:[{...sample,application:null}]}]) {
    assert.throws(()=>archiveExternalChecks({...args,inputComparison:{...comparison,...change}}),{code:'EXTERNAL_BINDING_INVALID'});
  }
  const current = archiveExternalChecks({...args,inputComparison:comparison});
  const result = read();
  assert.deepEqual(result.inputComparison.passed,{prototype:1,generated:0,application:0});
  assert.equal(result.inputComparison.reportHash,current.sha256);
  assert.equal(result.inputComparison.caseHash,comparison.caseHash);
  assert.equal(result.inputComparison.rows[0].http,400);
  assert.equal(result.inputComparison.rows[0].stateChanged,false);
  assert.equal(result.rows.length,1);
  assert.equal(result.rows[0].caseHash,digest);
  assert.equal(readExternalChecks({store,published:{...published,runId:'other'}}),null);
  fs.appendFileSync(path.join(directory,'external-acceptance',current.id+'.json'),' ');
  assert.equal(read(),null);
});
