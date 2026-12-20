// A candidate-namespaced operation and its namespaced input field exceed the native
// 128-character identifier bound when the deterministic release identity composes
// them. The release must keep every composed identifier valid instead of blocking.
import test from 'node:test';
import assert from 'node:assert/strict';

import {directPresentationBinding} from '../server/requirements/space/hci/direct-release-compiler.mjs';

const ID_PATTERN = /^[A-Za-z][A-Za-z0-9._:-]{0,127}$/u;
const namespace = 'evolution.change-9f9cad26c4d634bcc30ba078';
const operation = {
  id: `${namespace}.action.topic.lock`,
  name: 'Lock a topic',
  inputFields: [
    {id: `${namespace}.action.topic.lock.topicId`, name: 'Topic ID', valueType: {kind: 'text'}},
  ],
};

test('a namespaced candidate operation keeps every composed release identifier inside the native bound', () => {
  const binding = directPresentationBinding({kind: 'command', operation});
  assert.match(binding.id, ID_PATTERN);
  assert.match(binding.controlId, ID_PATTERN);
  assert.ok(binding.inputFields.length === 1);
  assert.match(binding.inputFields[0].controlId, ID_PATTERN);
  // The unbounded concatenation this guards against would be 142 characters.
  assert.ok(`${'control.direct.'}${operation.id}.${operation.inputFields[0].id}`.length > 128);
  assert.ok(binding.inputFields[0].controlId.length <= 128);
  // Deterministic: the same operation always yields the same bounded identities.
  assert.deepEqual(directPresentationBinding({kind: 'command', operation}), binding);
});

test('short operation identities are not rewritten by the bound', () => {
  const short = {id: 'action.topic.create', name: 'Start a topic',
    inputFields: [{id: 'create.topicId', name: 'Topic ID', valueType: {kind: 'text'}}]};
  const binding = directPresentationBinding({kind: 'command', operation: short});
  assert.equal(binding.id, 'bind.direct.action.topic.create');
  assert.equal(binding.controlId, 'control.direct.action.topic.create');
  assert.equal(binding.inputFields[0].controlId, 'control.direct.action.topic.create.create.topicId');
});
