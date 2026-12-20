import assert from 'node:assert/strict';import path from 'node:path';import fs from 'node:fs';import {file,read,put,sha} from './shared.mjs';
import {readReleasedRequirements} from '../../../tmp/cross-engineering5/code/agent-v1/server/requirements/space/hci/release-workbench.mjs';
import {buildDevelopmentInputFromRelease} from '../../../tmp/cross-engineering5/code/agent-v1/server/engine2/requirements-package-adapter.mjs';
import {buildApplicationScaffold,MODEL_AUTHORED_FILES} from '../../../tmp/cross-engineering5/code/agent-v1/server/harness/application-scaffold-seeder.mjs';
for(const run of ['build-price2','build-expense3']){
 const {dataDir,project,runId}=read(run+'.json'),root=file(`../../../code/data/${dataDir}/projects/${project}`),inputs=path.join(root,'runs',runId,'harness','attempt-1','inputs');
 const {previous}=read(path.join(inputs,'change-plan.json')),next=read(path.join(inputs,'development-input.json')).packageIdentity;
 const load=({baselineId,releaseHash})=>{const bundle=readReleasedRequirements(root,baselineId);const developmentInput=buildDevelopmentInputFromRelease({bundle,expectedHash:releaseHash,expectedBaselineId:baselineId});return {developmentInput,profile:developmentInput.applicationProfile,specification:bundle.packageV4.specification};};
 const baseManifest=read(path.join(inputs,'base-manifest.json')),workspaceDir=path.join(root,'workspace');
 const scaffold=buildApplicationScaffold({...load(next),priorFixture:load(previous),workspaceDir,baseManifest});
 const out={run,files:MODEL_AUTHORED_FILES.map(n=>({name:n,prior:sha(fs.readFileSync(path.join(workspaceDir,n))),next:scaffold.prefilled?sha(scaffold.files.find(f=>f.path===n).bytes):null})),verified:scaffold.starterProof?.size,prefilled:scaffold.prefilled};
 console.log(out);assert.equal(out.verified,3);put(run+'-dry.json',out);
}
