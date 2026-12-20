import {test} from 'node:test';import assert from 'node:assert/strict';
import {createApplicationModelRuntime} from '../server/core/application-model-runtime.mjs';
const profile=(projectId,letter)=>({projectId,profileHash:letter.repeat(64),bindings:[],connector:null});
function service(){return createApplicationModelRuntime({getRegistry(){throw Error('no model dependency');},getSelection(){throw Error('no model dependency');}});}

test('an installed desktop application stays current while a new approved profile is only being inspected',()=>{
 const api=service(),first=api.resolve(profile('one','a')),next=api.resolve(profile('one','b'));
 assert.equal(first.kind,'none');assert.equal(next.kind,'none');assert.notEqual(first.snapshot,next.snapshot);
 assert.ok(api.isCurrent(first.snapshot),'reading a second publication cannot change the installed process');
 assert.ok(api.isCurrent(next.snapshot),'a health read on the first application cannot change a second publication');
 assert.equal(api.resolve(profile('one','a')),first);assert.equal(api.resolve(profile('one','b')),next);
});

test('different projects and profiles are isolated while explicit runtime changes still invalidate their own installations',()=>{
 const api=service(),first=api.resolve(profile('one','a')),next=api.resolve(profile('one','b')),other=api.resolve(profile('two','a'));
 api.invalidate('one');assert.equal(api.isCurrent(first.snapshot),false);assert.equal(api.isCurrent(next.snapshot),false);assert.equal(api.isCurrent(other.snapshot),true);
 const later=api.resolve(profile('one','a'));assert.notEqual(later.snapshot,first.snapshot);assert.equal(api.isCurrent(first.snapshot),false);
 const changed=api.resolve({...profile('one','a'),bindings:[{id:'changed',operationIds:['apply']}]});assert.equal(api.isCurrent(later.snapshot),false);assert.equal(api.isCurrent(changed.snapshot),true);
 api.invalidate();assert.equal(api.isCurrent(changed.snapshot),false);assert.equal(api.isCurrent(other.snapshot),false);
});
