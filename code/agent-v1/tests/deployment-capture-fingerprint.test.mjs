// The deployment freshness memo must never outlive a changed byte: the fingerprint
// covers the project record, the whole evidence archive, the development input and
// the published package, and it disables itself when any input is unreadable.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {test} from 'node:test';

import {captureFingerprint} from '../server/core/project-generated-application-deployment.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-capture-fingerprint-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const projectDir = path.join(root, 'project');
  const packageDir = path.join(root, 'package');
  const evidence = path.join(projectDir, '.aisep', 'generated-application-delivery');
  fs.mkdirSync(evidence, {recursive: true});
  fs.mkdirSync(path.join(projectDir, 'development'), {recursive: true});
  fs.mkdirSync(packageDir, {recursive: true});
  fs.writeFileSync(path.join(projectDir, 'project.json'), JSON.stringify({id: 'p-1', title: 'Forum'}) + '\n');
  fs.writeFileSync(path.join(projectDir, 'development', 'development-input.json'), JSON.stringify({input: 1}) + '\n');
  fs.writeFileSync(path.join(packageDir, 'server.mjs'), 'export const server = 1;\n');
  fs.writeFileSync(path.join(packageDir, 'package.json'), '{"name":"app"}\n');
  const recordPath = path.join(evidence, 'publications', 'pub-1.json');
  fs.mkdirSync(path.dirname(recordPath), {recursive: true});
  const recordBytes = JSON.stringify({publicationId: 'pub-1', packageDirectory: packageDir}) + '\n';
  fs.writeFileSync(recordPath, recordBytes);
  fs.writeFileSync(path.join(evidence, 'current.json'), JSON.stringify({
    schema: 'aisep-generated-application-current/1', projectId: 'p-1', publicationId: 'pub-1',
    publicationRecordIdentity: {path: recordPath, sha256: sha(recordBytes), bytes: Buffer.byteLength(recordBytes)},
  }) + '\n');
  return {root, projectDir, packageDir, recordPath, evidence};
}

test('the fingerprint is stable for identical bytes and includes pins and epoch', t => {
  const box = fixture(t);
  const base = captureFingerprint({projectDir: box.projectDir, pins: {revision: 'rev_001'}, epoch: [0, 0]});
  assert.match(base ?? '', /^[a-f0-9]{64}$/u);
  assert.equal(captureFingerprint({projectDir: box.projectDir, pins: {revision: 'rev_001'}, epoch: [0, 0]}), base);
  assert.notEqual(captureFingerprint({projectDir: box.projectDir, pins: {revision: 'rev_002'}, epoch: [0, 0]}), base);
  assert.notEqual(captureFingerprint({projectDir: box.projectDir, pins: {revision: 'rev_001'}, epoch: [1, 0]}), base);
});

test('any changed evidence or package byte changes the fingerprint', t => {
  const box = fixture(t);
  const base = captureFingerprint({projectDir: box.projectDir});
  assert.match(base ?? '', /^[a-f0-9]{64}$/u);

  fs.appendFileSync(path.join(box.evidence, 'current.json'), '\n');
  const afterEvidence = captureFingerprint({projectDir: box.projectDir});
  assert.notEqual(afterEvidence, base, 'evidence bytes must invalidate the memo');

  const before = afterEvidence;
  fs.writeFileSync(path.join(box.packageDir, 'server.mjs'), 'export const server = 2;\n');
  assert.notEqual(captureFingerprint({projectDir: box.projectDir}), before, 'package bytes must invalidate the memo');

  const afterPackage = captureFingerprint({projectDir: box.projectDir});
  fs.writeFileSync(path.join(box.projectDir, 'development', 'development-input.json'), JSON.stringify({input: 2}) + '\n');
  assert.notEqual(captureFingerprint({projectDir: box.projectDir}), afterPackage, 'development input must invalidate the memo');

  const afterDevelopment = captureFingerprint({projectDir: box.projectDir});
  fs.writeFileSync(path.join(box.projectDir, 'project.json'), JSON.stringify({id: 'p-1', title: 'Forum 2'}) + '\n');
  assert.notEqual(captureFingerprint({projectDir: box.projectDir}), afterDevelopment, 'project record must invalidate the memo');
});

test('an unreadable or missing input disables memoization entirely', t => {
  const box = fixture(t);
  assert.match(captureFingerprint({projectDir: box.projectDir}) ?? '', /^[a-f0-9]{64}$/u);
  fs.rmSync(path.join(box.evidence, 'current.json'));
  assert.equal(captureFingerprint({projectDir: box.projectDir}), null, 'missing publication identity disables the memo');
  fs.rmSync(path.join(box.projectDir, 'project.json'));
  assert.equal(captureFingerprint({projectDir: box.projectDir}), null);
  assert.equal(captureFingerprint({projectDir: path.join(box.root, 'absent')}), null);
});

test('a package that changed size is still detected through its content digest', t => {
  const box = fixture(t);
  const base = captureFingerprint({projectDir: box.projectDir});
  // Same length, different bytes: a name-only digest would miss this.
  const original = fs.readFileSync(path.join(box.packageDir, 'server.mjs'));
  fs.writeFileSync(path.join(box.packageDir, 'server.mjs'), Buffer.from(original).fill(0x20));
  assert.notEqual(captureFingerprint({projectDir: box.projectDir}), base);
  // An added file also invalidates.
  const current = captureFingerprint({projectDir: box.projectDir});
  fs.writeFileSync(path.join(box.packageDir, 'extra-' + randomUUID() + '.mjs'), 'export {};\n');
  assert.notEqual(captureFingerprint({projectDir: box.projectDir}), current);
});

test('repeated certifications of a single build retain the exact publication which opened the database',async()=>{
  const {acceptedPredecessor}=await import('../server/core/project-generated-application-deployment.mjs');
  const {canonicalHash}=await import('../server/requirements/identity.mjs');
  const profile={profileHash:sha('profile'),source:{specHash:sha('source')}};
  const adoptedIdentity={inputHash:sha('same-input')};
  const publication={revision:'rev_001',buildHash:sha('same-build'),packageDirectory:'fixture-db'};
  const packageManifestHash=sha('same-package');
  const history=['third','second','initial'].map(id=>({publicationId:id,profile,adoptedIdentity,publication,packageManifestHash,
    processOptions:{authorization:{certificateHash:sha(id),mode:'deployment'}}}));
  const source={...profile.source,inputHash:adoptedIdentity.inputHash,verifiedPinsHash:null,profileHash:profile.profileHash};
  const semanticBinding={bindingHash:sha('same-model')};
  const identity={source,adoptedIdentity,...publication,packageManifestHash,authorization:history[2].processOptions.authorization,semanticBinding};
  const packageKey=canonicalHash({schema:'aisep-generated-application-project-package/1',...identity});
  const state={source,packageKey,semanticBinding,inputHash:source.inputHash,revision:publication.revision,buildHash:publication.buildHash};
  assert.equal(acceptedPredecessor(history,state),history[2]);
  assert.equal(acceptedPredecessor(history.slice(0,2),state),undefined);
  assert.equal(acceptedPredecessor(history,{...state,semanticBinding:{bindingHash:sha('different')}}),undefined);
  assert.equal(acceptedPredecessor(history,{...state,revision:'rev_002'}),undefined);
});

test('the deployment observation includes the reviewed state and its generated semantics, with no cross-request reuse', t=>{
  const box=fixture(t), read=()=>captureFingerprint({projectDir:box.projectDir});
  fs.writeFileSync(path.join(box.projectDir,'project.json'),JSON.stringify({previewRevision:'rev_001'}));
  for(const [folder,name] of [['dsl/requirement-space','current.json'],['revisions/rev_001/rdl/generated','domain.mjs']]){
    const dir=path.join(box.projectDir,folder);fs.mkdirSync(dir,{recursive:true});
    const file=path.join(dir,name);fs.writeFileSync(file,'before');const first=read();
    assert.match(first,/^[a-f0-9]{64}$/u);fs.writeFileSync(file,'second');
    assert.notEqual(read(),first,folder+' changes must force a new observation');
  }
});
