import assert from 'node:assert/strict';
import {test} from 'node:test';
import {trialRoleChoices, trialRoleRequest} from '../ui/shared/trial-roles.js';

test('an unassigned trial actor is distinct from a member and survives a pending switch', () => {
  const data = {mode:'role', roles:[{id:'moderator',name:'Moderator'},{id:'member',name:'Member'}],roleId:'moderator'};
  const selected = (state, pending) => trialRoleChoices(state, pending).filter(role => role.selected).map(role => role.id);
  assert.deepEqual(selected(data), ['moderator']);
  const request = trialRoleRequest('');
  assert.deepEqual(request, {kind:'role',roleId:null});
  assert.deepEqual(selected(data,request), [null]);
  assert.deepEqual(selected({...data,roleId:null}), [null]);
  assert.deepEqual(selected(data,trialRoleRequest('member')), ['member']);
  assert.deepEqual(trialRoleChoices({...data,mode:'persona'}), []);
});

test('both trial views omit server-supplied inputs and keep ordinary query controls',async()=>{
  const {serverSuppliedInput} = await import('../ui/shared/trial-roles.js');
  const state={mode:'persona',bindings:[{resolvedInputFields:['creator']}]};
  assert.equal(serverSuppliedInput(state,'command')({id:'creator'}),true);
  assert.equal(serverSuppliedInput(state,'command')({id:'title'}),false);
  assert.equal(serverSuppliedInput(state,'query')({id:'creator'}),false);
  assert.equal(serverSuppliedInput({mode:'role'},'command')({id:'creator'}),false);
  assert.equal(serverSuppliedInput({mode:'role'},'command')({id:'serial',binding:{kind:'state'}}),true);
});
