import assert from 'node:assert/strict';
import test from 'node:test';
import {canonicalHash} from '../server/requirements/identity.mjs';
import {recoverRedundantMemberBrace, synthesizeStructuralProposal} from '../server/requirements/space/hci/structural-synthesis.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateExpressionV2} from '../server/requirements/value-language-v2.mjs';
import {validateCompiledSpace} from '../server/requirements/space/drafting/draft-gate.mjs';
import {readStructuralBaseFieldTypes} from '../server/requirements/space/hci/structural-dependency-context.mjs';
import {validateStructuralEvolutionSpace} from '../server/requirements/space/hci/structural-evolution.mjs';
import {libraryConversationDraft} from './fixtures/space/library-conversation-draft.mjs';
import {trustedActorDraft} from './helpers/trusted-actor-draft.mjs';
import {withLibraryTrajectoryExpectations} from './helpers/library-trajectory-expectations.mjs';

const trajectory = {
  id: 'trajectory.library.borrow-limit',
  name: 'Borrow copies within the limit',
  description: 'Attempt a second loan after reaching the existing limit.',
  initial: {values: {'field.book.stock': 5}},
  steps: [
    {id: 'step.borrow.first', label: 'Borrow three copies', kind: 'action', actionId: 'action.book.borrow',
      actorRolesByAction: 'auto', input: {'borrow.quantity': 3}, expect: {status: 'allowed', state: {'field.book.stock': 2}}},
    {id: 'step.borrow.repeat', label: 'Attempt a repeat loan', kind: 'action', actionId: 'action.book.borrow',
      actorRoles: ['role.reader'], input: {'borrow.quantity': 1}, expect: {status: 'denied', worldUnchanged: true}},
  ],
};
const target = {kind: 'trajectory', id: trajectory.id, objectHash: canonicalHash(trajectory)};
const source = 'Describe the second loan as rejected while keeping the existing limit and inventory unchanged.';
const component = {id: 'change.borrow-limit', kind: target.kind, objectId: target.id,
  intent: 'Clarify the repeat-loan rejection in the trial.', provenance: {origin: 'ai-decided',
    basisType: 'engineering-choice', rationale: 'Match the requested rejection to the existing trial.', clauseIndexes: [0]}};
const reply = value => ({content: JSON.stringify(value)});

test('staged trajectory drafting regenerates a malformed JSON reply from the same frozen work item', async () => {
  const payload = {
    newObjectPrefix: 'candidate.revision.', sourceClauses: [source],
    workset: {targets: [target], objects: [{...target, ast: trajectory}], index: []},
  };
  const revised = {...trajectory, name: 'Reject the repeat loan at the existing limit'};
  const attempts = [];
  let validated;
  const result = await synthesizeStructuralProposal({
    payload, selection: {}, maxTokens: 2000, timeoutMs: 5000, deadline: Date.now() + 5000,
    checkWorking() {}, resultingObjects: changes => changes.map(change => change.value),
    validateComplete(raw) {validated = raw;},
    async chat(messages) {
      const packet = JSON.parse(messages[1].content);
      const {bindingHash} = packet;
      if (packet.stage === 'plan') return reply({route: 'structural-plan', bindingHash, targets: [{
        kind: target.kind, id: target.id, disposition: 'change', rationale: 'Clarify the repeat-loan rejection.',
      }], components: [component]});
      if (packet.stage === 'components') {
        attempts.push({packet, system: messages[0].content});
        const output = reply({bindingHash, components: [{id: component.id, value: revised}]});
        if (attempts.length === 1) return {content: output.content.replace('"worldUnchanged":true}', '"worldUnchanged":true]')};
        return output;
      }
      return reply({bindingHash, interpretations: [{sourceIndex: 0, text: source, kind: 'behavior', objectRefs: [target.id]}]});
    },
  });

  assert.equal(attempts.length, 2);
  const [first, retry] = attempts;
  assert.ok(!retry.packet.previousResponse, 'the retry must not replay the complete malformed trajectory');
  assert.match(retry.system, /regenerate/i);
  assert.match(retry.packet.diagnostics[0].message, /Untouched JSON fault:/);
  assert.equal(retry.packet.bindingHash, canonicalHash(payload));
  for (const key of ['bindingHash', 'sourceClauses', 'workset', 'plan', 'components', 'draftedComponents']) {
    assert.deepEqual(retry.packet[key], first.packet[key]);
  }
  assert.deepEqual(validated, result.raw);
  assert.deepEqual(result.raw.changes[0].value, revised);
  assert.deepEqual(result.meta.attempts.map(attempt => [attempt.stage, attempt.ok]), [
    ['plan', true], ['components', false], ['components', true], ['interpretations', true],
  ]);
});

test('staged component drafting keeps container fields frozen and regenerates only the requested batch', async () => {
  const field = {id: 'field.book.stock', name: 'Stock on hand'};
  const entity = {id: 'entity.book', name: 'Book', fields: [field]};
  const targets = [{kind: 'entity', id: entity.id, objectHash: canonicalHash(entity)},
    {kind: 'field', id: field.id, objectHash: canonicalHash(field)}];
  const payload = {
    newObjectPrefix: 'candidate.revision.', sourceClauses: ['Rename the book and clarify its stock balance label.'],
    workset: {targets, objects: [{...targets[0], ast: entity}, {...targets[1], parentId: entity.id, ast: field}], index: []},
  };
  const revisedField = {...field, name: 'Available stock'};
  const revisedEntity = {...entity, name: 'Book title'};
  const requested = [
    {...component, id: 'change.book', kind: 'entity', objectId: entity.id, intent: 'Rename the book entity.'},
    {...component, id: 'change.stock', kind: 'field', objectId: field.id, parentId: entity.id, intent: 'Clarify the stock field label.'},
  ];
  const stages = [];
  let componentAttempts = 0;
  const result = await synthesizeStructuralProposal({
    payload, selection: {}, maxTokens: 2000, timeoutMs: 5000, deadline: Date.now() + 5000,
    checkWorking() {}, resultingObjects: changes => changes.map(change => change.value),
    validateComplete(raw) {assert.deepEqual(raw.changes.map(change => change.value), [revisedEntity, revisedField]);},
    async chat(messages) {
      const packet = JSON.parse(messages[1].content);
      const {bindingHash} = packet;
      stages.push(packet.stage);
      if (packet.stage === 'plan') return reply({route: 'structural-plan', bindingHash, targets: targets.map(({kind, id}) => ({
        kind, id, disposition: 'change', rationale: 'Apply the requested label change.',
      })), components: requested});
      if (packet.stage === 'interpretations') return reply({bindingHash, interpretations: [{sourceIndex: 0,
        text: payload.sourceClauses[0], kind: 'scope', objectRefs: [entity.id, field.id]}]});
      componentAttempts++;
      const components = [{id: requested[0].id, value: revisedEntity}, {id: requested[1].id, value: revisedField}];
      if (componentAttempts === 1) return reply({bindingHash, components: [
        {...components[0], value: {...revisedEntity, fields: [revisedField]}}, components[1],
      ]});
      assert.equal(packet.previousResponse, undefined);
      assert.match(messages[0].content, /regenerate.*requested/i);
      if (componentAttempts === 2) {
        assert.equal(packet.diagnostics[0].path, '/components/0/value/fields');
        return reply({bindingHash, components: [...components, {id: 'change.unrequested', value: {id: 'candidate.revision.extra'}}]});
      }
      assert.equal(packet.diagnostics[0].path, '/components');
      assert.deepEqual(packet.diagnostics[0].expectedWorkItemIds, requested.map(change => change.id));
      return reply({bindingHash, components});
    },
  });

  assert.deepEqual(stages, ['plan', 'components', 'components', 'components', 'interpretations']);
  assert.deepEqual(result.meta.attempts.map(attempt => [attempt.stage, attempt.ok]), [
    ['plan', true], ['components', false], ['components', false], ['components', true], ['interpretations', true],
  ]);
});

test('staged action drafting retries new input IDs that omit the candidate namespace', async () => {
  const existingInput = {id: 'input.loan.quantity', name: 'Quantity'};
  const action = {id: 'action.loan.submit', name: 'Submit a loan', inputFields: [existingInput]};
  const target = {kind: 'action', id: action.id, objectHash: canonicalHash(action)};
  const payload = {
    newObjectPrefix: 'candidate.revision.', sourceClauses: ['Record a note when the loan is submitted.'],
    workset: {targets: [target], objects: [{...target, ast: action}], index: []},
  };
  const requested = {...component, id: 'change.loan', kind: 'action', objectId: action.id, intent: 'Record the note.'};
  const note = {id: 'candidate.revision.input.note', name: 'Loan note'};
  const revised = {...action, inputFields: [existingInput, note]};
  const stages = [];
  let actionAttempts = 0;
  await synthesizeStructuralProposal({
    payload, selection: {}, maxTokens: 2000, timeoutMs: 5000, deadline: Date.now() + 5000,
    checkWorking() {}, resultingObjects: changes => changes.map(change => change.value),
    validateComplete(raw) {assert.deepEqual(raw.changes[0].value, revised);},
    async chat(messages) {
      const packet = JSON.parse(messages[1].content);
      const {bindingHash} = packet;
      stages.push(packet.stage);
      if (packet.stage === 'plan') return reply({route: 'structural-plan', bindingHash, targets: [{kind: target.kind,
        id: target.id, disposition: 'change', rationale: 'Record the requested note.'}], components: [requested]});
      if (packet.stage === 'interpretations') return reply({bindingHash, interpretations: [{sourceIndex: 0,
        text: payload.sourceClauses[0], kind: 'behavior', objectRefs: [action.id]}]});
      const value = ++actionAttempts === 1 ? {...action, inputFields: [existingInput, {...note, id: 'input.loan.note'}]} : revised;
      if (actionAttempts === 2) {
        assert.equal(packet.diagnostics[0].path, '/components/0/value/inputFields/1/id');
        assert.match(packet.diagnostics[0].message, /candidate\.revision\./);
        assert.equal(packet.previousResponse, undefined);
      }
      return reply({bindingHash, components: [{id: requested.id, value}]});
    },
  });
  assert.deepEqual(stages, ['plan', 'components', 'components', 'interpretations']);
});

test('staged drafting recovers one extra component envelope brace without changing the native value', async () => {
  const payload = {
    newObjectPrefix: 'candidate.revision.', sourceClauses: [source],
    workset: {targets: [target], objects: [{...target, ast: trajectory}], index: []},
  };
  const revised = {...trajectory, name: 'Reject the repeat loan at the existing limit'};
  let damaged;
  const result = await synthesizeStructuralProposal({
    payload, selection: {}, maxTokens: 2000, timeoutMs: 5000, deadline: Date.now() + 5000,
    checkWorking() {}, resultingObjects: changes => changes.map(change => change.value),
    validateComplete(raw) {assert.deepEqual(raw.changes[0].value, revised);},
    async chat(messages) {
      const packet = JSON.parse(messages[1].content);
      const {bindingHash} = packet;
      if (packet.stage === 'plan') return reply({route: 'structural-plan', bindingHash, targets: [{
        kind: target.kind, id: target.id, disposition: 'change', rationale: 'Clarify the repeat-loan rejection.',
      }], components: [component]});
      if (packet.stage === 'components') {
        assert.equal(damaged, undefined, 'the repeated trailing delimiter can be handled without another model call');
        const valid = JSON.stringify({bindingHash, components: [{id: component.id, value: revised}]});
        damaged = valid.slice(0, -2) + '}]}';
        return {content: damaged, finishReason: 'stop'};
      }
      return reply({bindingHash, interpretations: [{sourceIndex: 0, text: source, kind: 'behavior', objectRefs: [target.id]}]});
    },
  });
  assert.deepEqual(result.raw.changes[0].value, revised);
  assert.deepEqual(result.meta.attempts[1].syntaxRecovery, {kind: 'extra-component-envelope-brace', position: damaged.length - 3});
  assert.equal(result.meta.calls, 3);
});

test('staged invariant drafting restores the only missing comparison operand from its quantifier', async t => {
  const integer = {kind: 'integer', unit: '1'};
  const symbol = {id: 'field.stock.counts', kind: 'field', valueType: {kind: 'list', elementType: integer}, nullable: false, nonEmpty: false};
  const right = {op: 'literal', valueType: integer, value: 1};
  const predicate = {op: 'compare', operator: 'lte', left: {op: 'variable', name: 'quantity'}};
  const quantifier = {op: 'every', collection: {op: 'field', id: symbol.id}, as: 'quantity'};
  const misplaced = {...quantifier, predicate, right};
  const expected = {...quantifier, predicate: {...predicate, right}};
  const text = 'Every stock count must be at most one unit.';
  const invariant = {id: 'invariant.stock.bound', text, entityId: 'entity.stock', sourceRefs: ['source.stock'], condition: expected};
  const changes = {id: 'change.stock.bound', kind: 'model-constraint', objectId: invariant.id,
    intent: 'Check the stated bound on each stock count.', provenance: {origin: 'ai-decided',
      basisType: 'engineering-choice', rationale: 'Implement the declared stock bound.', clauseIndexes: [0]}};
  const target = {kind: changes.kind, id: invariant.id, objectHash: canonicalHash(invariant)};
  const payload = {newObjectPrefix: 'candidate.revision.', sourceClauses: [text],
    workset: {targets: [target], objects: [{...target, ast: invariant}], index: []}};
  for (const [name, duplicate] of [['one outer operand', false], ['duplicate outer operands', true]]) {
    await t.test(name, async () => {
      const componentPackets = [];
      const result = await synthesizeStructuralProposal({payload, selection: {}, maxTokens: 2000,
        timeoutMs: 5000, deadline: Date.now() + 5000, checkWorking() {},
        resultingObjects: components => components.map(component => component.value),
        validateComplete(raw) {
          const condition = raw.changes[0].value.condition;
          assert.deepEqual(validateExpressionV2(condition, {symbols: [symbol]}).diagnostics, []);
          assert.deepEqual(condition, expected);
        },
        async chat(messages) {
          const packet = JSON.parse(messages[1].content);
          const {stage, bindingHash} = packet;
          if (stage === 'plan') return reply({route: 'structural-plan', bindingHash,
            targets: [{kind: target.kind, id: target.id, disposition: 'change', rationale: 'Record the exact bound.'}], components: [changes]});
          if (stage === 'components') {
            componentPackets.push(packet);
            const value = componentPackets.length === 1 ? {...invariant, condition: misplaced} : invariant;
            const response = reply({bindingHash, components: [{id: changes.id, value}]});
            if (duplicate && componentPackets.length === 1) {
              const conflicting = JSON.stringify({...right, value: 2});
              response.content = response.content.replace('"right":', `"right":${conflicting},"right":`);
            }
            return response;
          }
          return reply({bindingHash, interpretations: [{sourceIndex: 0, text, kind: 'policy', objectRefs: [invariant.id]}]});
        },
      });
      assert.equal(componentPackets.length, duplicate ? 2 : 1);
      if (duplicate) {
        const [first, retry] = componentPackets;
        assert.equal(result.meta.attempts[1].ok, false);
        assert.equal(retry.bindingHash, first.bindingHash);
        assert.deepEqual(retry.components, first.components);
        assert.match(retry.diagnostics[0].message, /Duplicate JSON object keys are forbidden/);
      }
      assert.deepEqual(result.raw.changes[0].value, invariant);
    });
  }
});
test('staged action drafting recovers a redundant delimiter between complete effects only', async t => {
  const action = {id: 'action.transfer.post', inputFields: [], effects: [
    {fieldId: 'field.stock.rows', value: {op: 'list', items: [{op: 'field', id: 'field.stock.sample'}]}},
    {fieldId: 'field.transfer.rows', value: {op: 'field', id: 'field.transfer.rows'}},
  ]};
  const target = {kind: 'action', id: action.id, objectHash: canonicalHash(action)};
  const requested = {...component, kind: target.kind, objectId: target.id};
  const payload = {newObjectPrefix: 'candidate.revision.', sourceClauses: [source],
    workset: {targets: [target], objects: [{...target, ast: action}], index: []}};
  for (const [name, damage, recovered, forceRetry] of [
    ['effect delimiter', valid => valid.replace(',{"fieldId":"field.transfer.rows"', '},{"fieldId":"field.transfer.rows"'), true, false],
    ['reversed property order', valid => valid.replace(',{"fieldId":"field.transfer.rows","value":{"op":"field","id":"field.transfer.rows"}}', '},{"value":{"op":"field","id":"field.transfer.rows"},"fieldId":"field.transfer.rows"}'), true, false],
    ['later syntax fault', valid => valid.replace(',{"fieldId":"field.transfer.rows"', '},{"fieldId":"field.transfer.rows"').slice(0,-1), false, false],
    ['sentinel outside effects', valid => valid.replace('}]}}]}', '},null],"notices":[{"fieldId":"notice.first","value":null}},{"fieldId":"notice.next","value":null}]}}]}'), false, false],
    ['nested expression delimiter', valid => valid.replace('"field.stock.sample"}]', '"field.stock.sample"}}]'), false, false],
    ['duplicate JSON keys', valid => valid.replace(',{"fieldId":"field.transfer.rows"', '},{"fieldId":"field.unplanned","fieldId":"field.transfer.rows"'), false, false],
    ['wrong binding', valid => valid.replace('"bindingHash":"', '"bindingHash":"unbound').replace(',{"fieldId":"field.transfer.rows"', '},{"fieldId":"field.transfer.rows"'), true, true],
  ]) {
    await t.test(name, async () => {
      let componentCalls = 0;
      const result = await synthesizeStructuralProposal({
        payload, selection: {}, maxTokens: 2000, timeoutMs: 5000, deadline: Date.now() + 5000,
        checkWorking() {}, resultingObjects: changes => changes.map(change => change.value),
        validateComplete(raw) {assert.deepEqual(raw.changes[0].value, action);},
        async chat(messages) {
          const {stage, bindingHash} = JSON.parse(messages[1].content);
          if (stage === 'plan') return reply({route: 'structural-plan', bindingHash, targets: [{kind: target.kind,
            id: target.id, disposition: 'change', rationale: 'Post the transfer.'}], components: [requested]});
          if (stage === 'interpretations') return reply({bindingHash, interpretations: [{sourceIndex: 0,
            text: source, kind: 'behavior', objectRefs: [target.id]}]});
          const valid = JSON.stringify({bindingHash, components: [{id: requested.id, value: action}]});
          return {content: ++componentCalls === 1 ? damage(valid) : valid, finishReason: 'stop'};
        },
      });
      assert.equal(result.meta.attempts[1].syntaxRecovery?.kind, recovered ? 'extra-action-effect-brace' : undefined);
      assert.equal(result.meta.attempts[1].ok, recovered && !forceRetry);
      assert.equal(componentCalls, recovered && !forceRetry ? 1 : 2);
    });
  }
});

test('staged action drafting expands ordered expression references before native candidate validation', async () => {
  const nativeId = 'candidate.revision.action.transfer.post';
  const fieldRead = {op: 'field', id: 'field.transfer.rows'};
  const guard = {op: 'some', collection: fieldRead, as: 'row', predicate: {op: 'literal', valueType: {kind: 'bool'}, value: true}};
  const notice = {op: 'literal', valueType: {kind: 'text'}, value: 'Posted'};
  const native = {id: nativeId, name: 'Post transfer', entityId: 'entity.transfer', sourceRefs: ['source.seed'],
    inputFields: [], allowedRoles: ['role.warehouse'], guard, effects: [{fieldId: 'field.transfer.rows', value: fieldRead}],
    notices: [{status: 'allowed', condition: null, message: notice}]};
  const requested = {...component, kind: 'action', objectId: nativeId};
  const payload = {newObjectPrefix: 'candidate.revision.', sourceClauses: [source], workset: {targets: [], objects: [], index: []}};
  let componentCalls = 0;
  const response = await synthesizeStructuralProposal({
    payload, selection: {}, maxTokens: 2000, timeoutMs: 5000, deadline: Date.now() + 5000,
    checkWorking() {}, resultingObjects: changes => changes.map(change => change.value),
    validateComplete(raw) {assert.deepEqual(raw.changes[0].value, native);},
    async chat(messages) {
      const {stage, bindingHash} = JSON.parse(messages[1].content);
      if (stage === 'plan') return reply({route: 'structural-plan', bindingHash, targets: [], components: [requested]});
      if (stage === 'interpretations') return reply({bindingHash, interpretations: [{sourceIndex: 0,
        text: source, kind: 'behavior', objectRefs: [nativeId]}]});
      assert.match(messages[0].content, /expressionDefinitions/);
      return reply({bindingHash: ++componentCalls === 1 ? 'wrong-binding' : bindingHash, components: [{id: requested.id,
        value: {...native, guard: {$expr: 2}, effects: [{fieldId: 'field.transfer.rows', value: {$expr: 0}}],
          notices: [{status: 'allowed', condition: null, message: {$expr: 3}}]},
        expressionDefinitions: [fieldRead, guard.predicate, {...guard, collection: {$expr: 0}, predicate: {$expr: 1}}, notice, {op: 'actorId'}]}]});
    },
  });
  assert.equal(response.meta.calls, 4);
  assert.equal(response.meta.attempts[1].diagnostics[0].path, '/components');
  assert.deepEqual(response.raw.changes[0].value, native);
  assert.equal(Object.hasOwn(response.raw.changes[0], 'expressionDefinitions'), false);
});

test('staged specialists receive only their own work item IDs in a 25-component plan', async () => {
  const newObjectPrefix = 'candidate.revision.';
  const sourceText = 'Extend procurement, inventory and finance while preserving the existing book and stock fields.';
  const stock = {id: 'field.book.stock', name: 'Stock'};
  const book = {id: 'entity.book', name: 'Book', fields: [stock]};
  const targets = [{kind: 'entity', id: book.id, objectHash: canonicalHash(book)},
    {kind: 'field', id: stock.id, objectHash: canonicalHash(stock)}];
  const payload = {newObjectPrefix, sourceClauses: [sourceText], workset: {targets,
    objects: [{...targets[0], ast: book}, {...targets[1], parentId: book.id, ast: stock}], index: []}};
  const items = [{kind: 'entity', objectId: book.id},
    ...Array.from({length: 5}, (_, index) => ({kind: 'entity', objectId: `${newObjectPrefix}entity.${index}`})),
    {kind: 'field', objectId: stock.id, parentId: book.id},
    ...Array.from({length: 9}, (_, index) => ({kind: 'action', objectId: `${newObjectPrefix}action.${index}`})),
    ...Array.from({length: 4}, (_, index) => ({kind: 'query', objectId: `${newObjectPrefix}query.${index}`})),
    ...Array.from({length: 4}, (_, index) => ({kind: 'role', objectId: `${newObjectPrefix}role.${index}`})),
    {kind: 'trajectory', objectId: `${newObjectPrefix}trajectory.end`}];
  const planned = items.map((item, index) => ({...item, id: `change.item.${index + 1}`,
    intent: `Draft the complete ${item.kind} for the requested change.`, provenance: component.provenance}));
  const textType = {kind: 'text'}, integerType = {kind: 'integer', unit: 'copy'};
  const auditFieldId = 'field.book.audit';
  const statusFieldId = 'field.book.status';
  const auditField = {id: 'entry.comment', valueType: textType, nullable: false, nonEmpty: false};
  const auditRowType = {kind: 'record', fields: [auditField]};
  const auditRow = {op: 'record', valueType: auditRowType, fields: {
    [auditField.id]: {op: 'literal', valueType: textType, value: 'Preserve the original audit result. '.repeat(8)},
  }};
  const actionValue = item => {
    const input = {id: `${item.objectId}.quantity`, name: 'Quantity', valueType: integerType,
      nullable: false, nonEmpty: false, sourceRefs: ['source.feedback']};
    return {id: item.objectId, name: 'Record the stock update', entityId: book.id, sourceRefs: ['source.feedback'],
      inputFields: [input], allowedRoles: ['role.librarian'],
      guard: {op: 'all', args: [
        {op: 'compare', operator: 'gte', left: {op: 'field', id: stock.id}, right: {op: 'field', id: input.id}},
        {op: 'compare', operator: 'eq', left: {op: 'field', id: statusFieldId},
          right: {op: 'literal', valueType: textType, value: 'reserved'}},
      ]},
      effects: [{fieldId: statusFieldId, value: {op: 'literal', valueType: textType, value: 'checked'}},
        {fieldId: auditFieldId, value: {op: 'list', elementType: auditRowType, items: Array.from({length: 82}, () => auditRow)}}],
    };
  };
  const revised = new Map(planned.map(item => [item.id, item.objectId === book.id ? {...book, name: 'Book title'}
    : item.objectId === stock.id ? {...stock, name: 'Available stock'} : item.kind === 'action' ? actionValue(item)
      : {id: item.objectId, name: `Proposed ${item.kind}`} ]));
  const transportLimit = 240_000;
  let largestRequest = 0;
  const batches = [], interpretationPackets = [];
  const actionItem = planned.find(item => item.kind === 'action');
  const action = revised.get(actionItem.id);
  const fullBehavior = planned.filter(item => item.kind === 'action').map(item => revised.get(item.id));
  assert.ok(JSON.stringify(fullBehavior).length > transportLimit, 'The complete expanded behavior alone exceeds the transport budget.');
  let validated, serverPlan;
  const result = await synthesizeStructuralProposal({
    payload, selection: {}, maxTokens: 2000, timeoutMs: 5000, deadline: Date.now() + 5000,
    checkWorking() {}, resultingObjects: changes => changes.map(({kind, objectId, value}) => ({kind, id: objectId, label: value.name})),
    onPlan({plan}) {serverPlan = plan;},
    validateComplete(raw) {validated = raw;},
    async chat(messages, tools, options) {
      const packet = JSON.parse(messages[1].content);
      const requestChars = JSON.stringify({messages, tools, options}).length;
      largestRequest = Math.max(largestRequest, requestChars);
      if (requestChars > transportLimit) throw Object.assign(new Error('Complete workflow request exceeds its character allowance.'),
        {code: 'WORKFLOW_REQUEST_BUDGET_EXCEEDED'});
      const {bindingHash} = packet;
      if (packet.stage === 'plan') return reply({route: 'structural-plan', bindingHash,
        targets: targets.map(({kind, id}) => ({kind, id, disposition: 'change', rationale: 'Apply the requested change.'})),
        components: planned});
      if (packet.stage === 'interpretations') {
        interpretationPackets.push(packet);
        return reply({bindingHash, interpretations: [{sourceIndex: 0, text: sourceText, kind: 'behavior', objectRefs: [book.id]}]});
      }
      batches.push(packet);
      return reply({bindingHash, components: packet.components.map(item => ({id: item.id, value: revised.get(item.id)}))});
    },
  });

  assert.equal(planned.length, 25);
  assert.equal(batches[0].components.length, 4);
  for (const packet of batches) {
    const requested = new Set(packet.components.map(item => item.id));
    const visibleWorkItemIds = planned.filter(item => JSON.stringify(packet).includes(JSON.stringify(item.id))).map(item => item.id);
    assert.deepEqual(visibleWorkItemIds.sort(), [...requested].sort(), 'Only the current batch may expose returnable work item IDs.');
    assert.deepEqual(packet.workset, payload.workset);
    assert.equal(packet.bindingHash, canonicalHash(payload));
    const expectedDependencies = serverPlan.components.filter(item => !requested.has(item.id)).map(({kind, objectId, parentId, intent}) =>
      ({kind, objectId, intent, ...(parentId === undefined ? {} : {parentId})}));
    assert.deepEqual(packet.plan.dependencies, expectedDependencies);
    assert.deepEqual(packet.plan.targets, serverPlan.targets);
  }
  assert.ok(batches[1].draftedComponents.some(item => item.objectId === book.id && item.ast?.name === 'Book title'));
  for (const packet of batches) for (const dependency of packet.draftedComponents) {
    const item = planned.find(item => item.objectId === dependency.objectId);
    assert.equal(dependency.kind, item.kind);
    assert.equal(dependency.parentId, item.parentId);
    if (['field', 'entity'].includes(item.kind)) assert.deepEqual(dependency.ast, revised.get(item.id));
  }
  assert.ok(largestRequest < transportLimit);
  const trajectoryBatch = batches.find(packet => packet.components.some(item => item.kind === 'trajectory'));
  const operation = trajectoryBatch.draftedComponents.find(item => item.objectId === action.id);
  assert.equal(operation.ast, undefined);
  assert.equal(operation.signature.entityId, book.id);
  assert.deepEqual(operation.signature.inputFields, action.inputFields);
  assert.deepEqual(operation.signature.allowedRoles, action.allowedRoles);
  assert.ok(operation.signature.readFieldIds.includes(stock.id));
  assert.deepEqual(operation.signature.writeFieldIds, [statusFieldId, auditFieldId]);
  assert.ok(operation.signature.literalChecks.some(check => check.fieldId === statusFieldId && check.value === 'reserved'));
  assert.ok(operation.signature.literalWrites.some(write => write.fieldId === statusFieldId && write.value === 'checked'));
  assert.equal(interpretationPackets.length, 1);
  assert.deepEqual(interpretationPackets[0].sourceClauses, [{sourceIndex: 0, text: sourceText}]);
  assert.ok(interpretationPackets[0].resultingObjects.some(item => item.id === action.id));
  const interpretedAction = interpretationPackets[0].draftedComponents.find(item => item.objectId === action.id);
  assert.deepEqual(interpretedAction, operation);
  assert.equal(interpretedAction.signature.effects, undefined);
  assert.equal(serverPlan.components.length, 25);
  assert.deepEqual(validated, result.raw);
  assert.deepEqual(result.raw.changes, serverPlan.components.map(({intent, ...item}) => ({...item, value: revised.get(item.id)})));
});

const stagedRepairId = 'candidate.revision.action.approve';

for (const formalRepairs of [0, 2]) {
  const description = formalRepairs ? 'allows a bounded unit review repair after all formal repairs'
    : 'reads exact previous ASTs for the implicated operations';
  test(`targeted structural repair ${description}`, async () => {
    const actionIds = [stagedRepairId, 'candidate.revision.action.submit', 'candidate.revision.action.record'];
    const requested = actionIds.map((objectId, index) => ({...component, id: `change.action.${index}`, kind: 'action', objectId}));
    const payload = {newObjectPrefix: 'candidate.revision.', sourceClauses: ['Use the same approval status in submission and approval.'],
      workset: {targets: [], objects: [], index: []}};
    const entityId = 'entity.transfer';
    const ownedInputId = `${actionIds[0]}.input.transferId`;
    const originals = new Map(actionIds.map((id, index) => [id, {id, name: `Operation ${index}`, entityId, allowedRoles: ['role.requester'],
      inputFields: index === 0 ? [{id: ownedInputId, name: 'Transfer ID', valueType: {kind: 'text'}, nullable: false}] : [], guard: null, effects: [{fieldId: 'field.transfer.state', value: {op: 'literal', valueType: {kind: 'text'}, value: 'pending'}}]}]));
    const draft = id => ({...originals.get(id), name: `Corrected ${originals.get(id).name}`});
    const repairPackets = [];
    let validations = 0;
    const result = await synthesizeStructuralProposal({
      payload, selection: {}, maxTokens: 1000, timeoutMs: 5000, deadline: Date.now() + 5000,
      checkWorking() {}, resultingObjects: changes => changes.map(({kind, objectId}) => ({kind, id: objectId})),
      validateComplete() {
        const stage = validations++;
        if (stage < formalRepairs) throw Object.assign(new Error('The unrelated operation failed formal validation.'), {
          code: 'EVOLUTION_VALIDATION_FAILED', diagnostics: [{code: 'INVALID_ACTION', path: '', objectId: actionIds[2]}],
        });
        if (stage === formalRepairs) throw Object.assign(new Error('Approval status differs between the operations.'), {code: 'WORKFLOW_REVIEW_REJECTED',
          diagnostics: [{code: 'APPROVAL_STATE_LITERAL_MISMATCH', path: '', repairScope: 'unit', objectIds: [...actionIds.slice(0, 2), ownedInputId]}]});
      },
      async chat(messages) {
        const packet = JSON.parse(messages[1].content);
        const {bindingHash} = packet;
        if (packet.stage === 'plan') return reply({route: 'structural-plan', bindingHash, targets: [], components: requested});
        if (packet.stage === 'interpretations') return reply({bindingHash, interpretations: [{sourceIndex: 0,
          text: payload.sourceClauses[0], kind: 'behavior', objectRefs: actionIds.slice(0, 2)}]});
        const [{id, objectId}] = packet.components;
        if (packet.diagnostics?.some(issue => issue.repairScope === 'unit')) repairPackets.push(packet);
        return reply({bindingHash, components: [{id, value: packet.diagnostics?.some(issue => issue.repairScope === 'unit') ? draft(objectId) : originals.get(objectId)}]});
      },
    });
    assert.equal(repairPackets.length, 2);
    assert.deepEqual(repairPackets.map(packet => packet.components[0].objectId), actionIds.slice(0, 2));
    for (const [index, packet] of repairPackets.entries()) {
      const [approval, submission, unrelated] = actionIds.map(id => packet.draftedComponents.find(item => item.objectId === id));
      assert.deepEqual(approval.ast, index === 0 ? originals.get(actionIds[0]) : draft(actionIds[0]));
      assert.deepEqual(submission.ast, originals.get(actionIds[1]));
      assert.equal(unrelated.ast, undefined);
      assert.deepEqual(unrelated.signature.writeFieldIds, ['field.transfer.state']);
      assert.deepEqual(packet.workset, payload.workset);
      assert.equal(packet.bindingHash, canonicalHash(payload));
    }
    assert.equal(validations, formalRepairs + 2);
    assert.deepEqual(result.raw.changes.map(change => change.value), [...actionIds.slice(0, 2).map(draft), originals.get(actionIds[2])]);
  });
}
for (const extraDiagnostic of [false, true]) {
  const name = extraDiagnostic ? 'native repair does not discard diagnostics without a planned owner'
    : 'native step input diagnostics repair only the owning planned trajectory';
  test(name, async () => {
    const draft = withLibraryTrajectoryExpectations(libraryConversationDraft());
    const clauses = ['Readers can borrow and return books.', 'The limit is 3 copies and enforcement is undecided.'];
    draft.inputText = clauses.join('\n');
    draft.sources = [{id: 'source.user.1', kind: 'user_stated', text: draft.inputText}];
    draft.clauses = draft.clauseKinds.map((clause, index) => ({text: clauses[index], ...clause}));
    delete draft.clauseKinds;
    const compiled = compileDraft(draft);
    assert.ok(compiled.space, JSON.stringify(compiled.diagnostics));
    const {space} = compiled;
    const [trajectory, otherTrajectory] = space.trajectories;
    const changed = {...trajectory, steps: trajectory.steps.map((step, index) => index ? step
      : {...step, input: {...step.input, 'input.unregistered': 'Unregistered request'}})};
    const valid = validateStructuralEvolutionSpace({...space, trajectories: [changed, otherTrajectory]});
    assert.equal(valid.valid, false);
    const [issue] = valid.diagnostics;
    assert.equal(issue.path, '/trajectories/0/steps/0/input');
    assert.equal(issue.objectId, trajectory.steps[0].id);
    const action = space.base.model.actions.find(entry => entry.id === trajectory.steps[0].actionId);
    const entries = [{kind: 'trajectory', ast: otherTrajectory}, {kind: 'trajectory', ast: trajectory}, {kind: 'action', ast: action}];
    const targets = entries.map(({kind, ast}) => ({kind, id: ast.id, objectHash: canonicalHash(ast)}));
    const work = targets.map(({kind, id}, index) => ({...component, kind, id: `change.part.${index}`, objectId: id}));
    const payload = {newObjectPrefix: 'candidate.revision.', sourceClauses: [source],
      workset: {targets, objects: targets.map((item, index) => ({...item, ast: entries[index].ast})), index: []}};
    const values = new Map(entries.map(({ast}) => [ast.id, ast]));
    const repairs = [];
    let verified = false;
    const result = await synthesizeStructuralProposal({
      payload, selection: {}, maxTokens: 1000, timeoutMs: 5000, deadline: Date.now() + 5000,
      checkWorking() {}, resultingObjects: () => targets,
      validateComplete(raw) {
        const proposed = new Map(raw.changes.map(change => [change.objectId, change.value]));
        const {valid, diagnostics} = validateStructuralEvolutionSpace({...space,
          trajectories: space.trajectories.map(entry => proposed.get(entry.id))});
        if (!valid) throw Object.assign(new Error('The native trajectory proposal is invalid.'), {code: 'EVOLUTION_VALIDATION_FAILED',
          diagnostics: extraDiagnostic ? [...diagnostics, {code: 'DRAFT_COMPILE_FAILED', path: '', message: 'Another unlocated compiler diagnostic.'}] : diagnostics});
        verified = true;
      },
      async chat(messages) {
        const packet = JSON.parse(messages[1].content), {bindingHash} = packet;
        if (packet.stage === 'plan') return reply({route: 'structural-plan', bindingHash, components: work,
          targets: targets.map(({kind, id}) => ({kind, id, disposition: 'change', rationale: 'Exercise the selected behavior.'}))});
        if (packet.stage === 'interpretations') return reply({bindingHash, interpretations: [{sourceIndex: 0, text: source,
          kind: 'behavior', objectRefs: [trajectory.id]}]});
        const isRepair = packet.diagnostics?.length > 0;
        if (isRepair) repairs.push(packet);
        return reply({bindingHash, components: packet.components.map(({id, objectId}) => ({id,
          value: !isRepair && objectId === trajectory.id ? changed : values.get(objectId)}))});
      },
    });
    assert.ok(verified);
    const expected = extraDiagnostic ? targets.map(item => item.id) : [trajectory.id];
    assert.deepEqual(repairs.flatMap(packet => packet.components.map(item => item.objectId)).sort(), expected.sort());
    assert.equal(issue.trajectoryId, trajectory.id);
    const ownRepair = repairs.find(packet => packet.components.some(item => item.objectId === trajectory.id));
    assert.deepEqual(ownRepair.diagnostics[0], issue);
    assert.equal(ownRepair.diagnostics.length, extraDiagnostic ? 2 : 1);
    assert.deepEqual(ownRepair.draftedComponents.find(item => item.objectId === trajectory.id).ast, changed);
    assert.deepEqual(ownRepair.draftedComponents.find(item => item.objectId === action.id).signature?.inputFields
      ?? ownRepair.draftedComponents.find(item => item.objectId === action.id).ast.inputFields, action.inputFields);
    assert.deepEqual(result.raw.changes.map(({value}) => canonicalHash(value)).sort(), entries.map(({ast}) => canonicalHash(ast)).sort());
  });
}

test('native action type errors retain their owner for targeted structural repair', async () => {
  const {space, diagnostics} = compileDraft(trustedActorDraft());
  assert.ok(space, JSON.stringify(diagnostics));
  const [action] = space.base.model.actions;
  const [existingTrajectory] = space.trajectories;
  const invalidAction = structuredClone(action);
  invalidAction.guard.arg.predicate.left.fieldId = 'missingAuthor';
  const entries = [{kind: 'trajectory', ast: existingTrajectory}, {kind: 'action', ast: action}];
  const targets = entries.map(({kind, ast}) => ({kind, id: ast.id, objectHash: canonicalHash(ast)}));
  const work = targets.map(({kind, id}, index) => ({...component, kind, id: `change.review.${index}`, objectId: id}));
  const values = new Map(entries.map(({ast}) => [ast.id, ast]));
  const repairs = [];
  const result = await synthesizeStructuralProposal({
    payload: {newObjectPrefix: 'candidate.revision.', sourceClauses: [source],
      workset: {targets, objects: targets.map((item, index) => ({...item, ast: entries[index].ast})), index: []}},
    selection: {}, maxTokens: 1000, timeoutMs: 5000, deadline: Date.now() + 5000,
    checkWorking() {}, resultingObjects: () => targets,
    validateComplete(raw) {
      const changes = new Map(raw.changes.map(({objectId, value}) => [objectId, value]));
      const proposed = {...space, base: {...space.base, model: {...space.base.model, actions: [changes.get(action.id)]}},
        trajectories: [changes.get(existingTrajectory.id)]};
      const native = validateCompiledSpace(proposed);
      const structural = validateStructuralEvolutionSpace(proposed);
      assert.equal(structural.valid, native.ok);
      if (structural.valid) return;
      assert.deepEqual(native.diagnostics.map(issue => issue.code), ['DRAFT_CANDIDATES_UNSAT']);
      throw Object.assign(new Error('The native structural proposal is invalid.'),
        {code: 'EVOLUTION_VALIDATION_FAILED', diagnostics: structural.diagnostics});
    },
    async chat(messages) {
      const packet = JSON.parse(messages[1].content), {bindingHash} = packet;
      if (packet.stage === 'plan') return reply({route: 'structural-plan', bindingHash, components: work,
        targets: targets.map(({kind, id}) => ({kind, id, disposition: 'change', rationale: 'Keep the selected trial aligned.'}))});
      if (packet.stage === 'interpretations') return reply({bindingHash, interpretations: [{sourceIndex: 0, text: source,
        kind: 'behavior', objectRefs: [existingTrajectory.id]}]});
      const isRepair = packet.diagnostics?.length > 0;
      if (isRepair) repairs.push(packet);
      return reply({bindingHash, components: packet.components.map(({id, objectId}) => ({id,
        value: !isRepair && objectId === action.id ? invalidAction : values.get(objectId)}))});
    },
  });
  assert.deepEqual(repairs.flatMap(packet => packet.components.map(item => item.objectId)), ['action.review.vote']);
  assert.ok(repairs[0].diagnostics.some(issue => issue.code === 'TYPE_MISMATCH' && issue.objectId === 'action.review.vote'
    && issue.path === '/arg/predicate/left' && typeof issue.message === 'string' && issue.message.length > 0));
  assert.deepEqual(result.raw.changes.find(change => change.objectId === action.id).value, action);
});

test('component identity repair names the work item and its distinct native ID', async () => {
  const result = await synthesizeStructuralProposal({
    payload: {newObjectPrefix: 'candidate.revision.', sourceClauses: [source],
      workset: {targets: [target], objects: [{...target, ast: trajectory}], index: []}},
    selection: {}, maxTokens: 1000, timeoutMs: 5000, deadline: Date.now() + 5000,
    checkWorking() {}, resultingObjects: () => [target], validateComplete() {},
    async chat(messages) {
      const packet = JSON.parse(messages[1].content), {bindingHash} = packet;
      if (packet.stage === 'plan') return reply({route: 'structural-plan', bindingHash, components: [component],
        targets: [{kind: target.kind, id: target.id, disposition: 'change', rationale: 'Clarify the trial.'}]});
      if (packet.stage === 'interpretations') return reply({bindingHash, interpretations: [{sourceIndex: 0, text: source,
        kind: 'behavior', objectRefs: [target.id]}]});
      if (!packet.diagnostics?.length) return reply({bindingHash, components: [{id: component.id, value: {...trajectory, id: component.id}}]});
      assert.deepEqual(packet.diagnostics.map(issue => [issue.path, issue.workItemId, issue.expectedObjectId, issue.receivedObjectId]),
        [['/components/0/value/id', component.id, target.id, component.id]]);
      return reply({bindingHash, components: [{id: component.id, value: trajectory}]});
    },
  });
  assert.deepEqual(result.raw.changes.map(change => change.value), [trajectory]);
});


test('duplicate input IDs route structural repair to the owning action', async () => {
  const draft = trustedActorDraft();
  const related = structuredClone(draft.actions[0]);
  related.id = 'action.review.secondVote';
  related.name = 'Record further opinion';
  related.inputFields[0].id = 'input.secondReviewerId';
  related.inputFields[1].id = 'input.secondResult';
  related.effects[0].expr.appendRecord.result.input = 'input.secondResult';
  draft.actions.push(related);
  const {space, diagnostics} = compileDraft(draft);
  assert.ok(space, JSON.stringify(diagnostics));
  const [first, second] = space.base.model.actions;
  const invalid = structuredClone(second);
  invalid.inputFields[0].id = first.inputFields[0].id;
  const targets = space.base.model.actions.map(ast => ({kind: 'action', id: ast.id, objectHash: canonicalHash(ast)}));
  const work = targets.map(({kind, id}, index) => ({...component, kind, id: `change.review.${index}`, objectId: id}));
  const actions = new Map(space.base.model.actions.map(action => [action.id, action]));
  const repairs = [];
  const result = await synthesizeStructuralProposal({
    payload: {newObjectPrefix: 'input.', sourceClauses: [source], workset: {targets,
      objects: targets.map(item => ({...item, ast: actions.get(item.id)})), index: []}},
    selection: {}, maxTokens: 1000, timeoutMs: 5000, deadline: Date.now() + 5000,
    checkWorking() {}, resultingObjects: () => targets,
    validateComplete(raw) {
      const proposed = {...space, base: {...space.base, model: {...space.base.model, actions: raw.changes.map(change => change.value)}}};
      const native = validateStructuralEvolutionSpace(proposed);
      if (!native.valid) throw Object.assign(new Error('The native structural proposal is invalid.'),
        {code: 'EVOLUTION_VALIDATION_FAILED', diagnostics: native.diagnostics});
    },
    async chat(messages) {
      const packet = JSON.parse(messages[1].content), {bindingHash} = packet;
      if (packet.stage === 'plan') return reply({route: 'structural-plan', bindingHash, components: work,
        targets: targets.map(({kind, id}) => ({kind, id, disposition: 'change', rationale: 'Keep the action input bindings distinct.'}))});
      if (packet.stage === 'interpretations') return reply({bindingHash, interpretations: [{sourceIndex: 0, text: source,
        kind: 'behavior', objectRefs: [second.id]}]});
      const isRepair = packet.diagnostics?.length > 0;
      if (isRepair) repairs.push(packet);
      return reply({bindingHash, components: packet.components.map(({id, objectId}) => ({id,
        value: !isRepair && objectId === second.id ? invalid : actions.get(objectId)}))});
    },
  });
  assert.deepEqual(repairs.flatMap(packet => packet.components.map(item => item.objectId)), [second.id]);
  assert.ok(repairs[0].diagnostics.some(issue => issue.code === 'DRAFT_SPACE_INVALID' && issue.innerCode === 'DUPLICATE_ID'
    && issue.path === '/base/model/actions/1/inputFields' && issue.objectId === first.inputFields[0].id && issue.actionId === second.id));
  assert.deepEqual(repairs[0].draftedComponents.find(item => item.objectId === second.id).ast, invalid);
  assert.deepEqual(result.raw.changes.map(change => change.value), [first, second]);
});


test('duplicate query inputs retain their owning query and repair only that component', async () => {
  const {space, diagnostics} = compileDraft(trustedActorDraft());
  assert.ok(space, JSON.stringify(diagnostics));
  const original = space.base.model.queries[0];
  const input = {id: 'queryInput.review.first', name: 'First reviewer', sourceRefs: original.sourceRefs,
    valueType: {kind: 'text'}, nullable: false, nonEmpty: false};
  const first = {...original, inputFields: [input]};
  const second = {...first, id: 'query.review.followUp', name: 'Follow-up opinions',
    inputFields: [{...input, id: 'queryInput.review.second'}]};
  const invalid = {...second, inputFields: [input]};
  const queries = new Map([first, second].map(query => [query.id, query]));
  const targets = [...queries.values()].map(ast => ({kind: 'query', id: ast.id, objectHash: canonicalHash(ast)}));
  const work = targets.map(({kind, id}, index) => ({...component, kind, id: 'change.query.' + index, objectId: id}));
  const repairs = [];
  const result = await synthesizeStructuralProposal({
    payload: {newObjectPrefix: 'queryInput.', sourceClauses: [source], workset: {targets,
      objects: targets.map(item => ({...item, ast: queries.get(item.id)})), index: []}},
    selection: {}, maxTokens: 1000, timeoutMs: 5000, deadline: Date.now() + 5000,
    checkWorking() {}, resultingObjects: () => targets,
    validateComplete(raw) {
      const proposed = {...space, base: {...space.base, model: {...space.base.model, queries: raw.changes.map(change => change.value)}}};
      const native = validateStructuralEvolutionSpace(proposed);
      if (!native.valid) throw Object.assign(new Error('The native structural proposal is invalid.'),
        {code: 'EVOLUTION_VALIDATION_FAILED', diagnostics: native.diagnostics});
    },
    async chat(messages) {
      const packet = JSON.parse(messages[1].content), {bindingHash} = packet;
      if (packet.stage === 'plan') return reply({route: 'structural-plan', bindingHash, components: work,
        targets: targets.map(({kind, id}) => ({kind, id, disposition: 'change', rationale: 'Keep the query input bindings distinct.'}))});
      if (packet.stage === 'interpretations') return reply({bindingHash, interpretations: [{sourceIndex: 0, text: source,
        kind: 'behavior', objectRefs: [second.id]}]});
      const isRepair = packet.diagnostics?.length > 0;
      if (isRepair) repairs.push(packet);
      return reply({bindingHash, components: packet.components.map(({id, objectId}) => ({id,
        value: !isRepair && objectId === second.id ? invalid : queries.get(objectId)}))});
    },
  });
  assert.deepEqual(repairs.flatMap(packet => packet.components.map(item => item.objectId)), [second.id]);
  assert.ok(repairs[0].diagnostics.some(issue => issue.code === 'DUPLICATE_ID' && issue.path === '/queries/1/inputFields/0/id'
    && issue.objectId === input.id && issue.queryId === second.id));
  assert.deepEqual(repairs[0].draftedComponents.find(item => item.objectId === second.id).ast, invalid);
  assert.deepEqual(result.raw.changes.map(change => change.value), [first, second]);
});

test('unselected base fields carry exact bounded record types without granting write authority', () => {
  const {space, diagnostics} = compileDraft(trustedActorDraft());
  assert.ok(space, JSON.stringify(diagnostics));
  const [entity] = space.base.model.entities;
  const field = entity.fields[0];
  field.valueType.elementType.fields.push({id: 'review.score', valueType: {kind: 'integer', unit: 'review points'},
    nullable: false, nonEmpty: false});
  entity.fields.push(...Array.from({length: 100}, (_, index) => ({...field, id: 'field.review.extra.' + index})));
  const workset = {targets: [{kind: 'role', id: 'role.reviewer'}], objects: []};
  const before = canonicalHash(workset);
  const entries = readStructuralBaseFieldTypes(space, workset);
  assert.deepEqual(entries[0], {id: field.id, entityId: entity.id, valueType: field.valueType, nullable: false, nonEmpty: false});
  assert.ok(entries.length < entity.fields.length);
  assert.ok(JSON.stringify(entries).length <= 4096);
  assert.equal(canonicalHash(workset), before);
  assert.ok(entries.every(entry => !Object.hasOwn(entry, 'writable') && !Object.hasOwn(entry, 'default')));
});


test('a large native type-error cascade keeps bounded diagnostics for every affected owner', () => {
  const {space, diagnostics} = compileDraft(trustedActorDraft());
  assert.ok(space, JSON.stringify(diagnostics));
  const action = space.base.model.actions[0];
  const query = space.base.model.queries[0];
  action.guard = {op: 'all', args: Array.from({length: 40}, (_, index) => ({op: 'compare', operator: 'eq',
    left: {op: 'variable', name: 'unbound.' + index}, right: {op: 'literal', value: 1, valueType: {kind: 'integer', unit: '1'}}}))};
  query.projection = {op: 'variable', name: 'unboundQueryRow'};
  const gate = validateStructuralEvolutionSpace(space);
  assert.equal(gate.valid, false);
  assert.ok(gate.diagnostics.length <= 32);
  assert.deepEqual([...new Set(gate.diagnostics.map(issue => issue.queryId ?? issue.objectId))], [action.id]);
  assert.ok(gate.diagnostics.some(issue => issue.code === 'SYMBOL_UNKNOWN' && issue.path.includes('/args/0/left')));
  action.guard = {op: 'literal', value: true, valueType: {kind: 'bool'}};
  const remaining = validateStructuralEvolutionSpace(space);
  assert.equal(remaining.valid, false);
  assert.ok(remaining.diagnostics.some(issue => issue.objectId === query.id && issue.code === 'SYMBOL_UNKNOWN'));
});


test('structural validation retains the domain failure summary for multiple invalid assignments', () => {
  const draft = withLibraryTrajectoryExpectations(libraryConversationDraft());
  const clauses = ['Readers can borrow and return books.', 'The limit is 3 copies and enforcement is undecided.'];
  draft.inputText = clauses.join('\n');
  draft.sources = [{id: 'source.user.1', kind: 'user_stated', text: draft.inputText}];
  draft.clauses = draft.clauseKinds.map((clause, index) => ({text: clauses[index], ...clause}));
  delete draft.clauseKinds;
  const {space, diagnostics} = compileDraft(draft);
  assert.ok(space, JSON.stringify(diagnostics));
  space.base.model.actions.find(action => action.id === 'action.book.return').guard.args[0].left.id = 'input.missing';
  const result = validateStructuralEvolutionSpace(space);
  assert.equal(result.valid, false);
  assert.deepEqual(result.diagnostics.map(issue => [issue.code, issue.objectId]), [['DRAFT_CANDIDATES_UNSAT', undefined]]);
  assert.match(result.diagnostics[0].message, /2 assignments/);
});

test('staged source repair requests only over-length interpretations and preserves the accepted rows', async () => {
  const sourceClauses = [source, 'Readers cannot change the inventory when a repeat loan is rejected.',
    'Keep the repeat-loan message visible to the reader.'];
  const payload = {newObjectPrefix: 'candidate.revision.', sourceClauses,
    workset: {targets: [target], objects: [{...target, ast: trajectory}], index: []}};
  const revised = {...trajectory, name: 'Reject the repeat loan at the existing limit'};
  const valid = sourceClauses.map((text, sourceIndex) => ({sourceIndex, text, kind: 'behavior', objectRefs: [target.id]}));
  const longText = '🚀'.repeat(300) + 'A';
  const packets = [];
  let complete;
  const result = await synthesizeStructuralProposal({
    payload, selection: {}, maxTokens: 2000, timeoutMs: 5000, deadline: Date.now() + 5000,
    checkWorking() {}, resultingObjects: changes => changes.map(change => change.value),
    validateComplete(raw) {complete = raw;},
    async chat(messages) {
      const packet = JSON.parse(messages[1].content);
      const {bindingHash} = packet;
      if (packet.stage === 'plan') return reply({route: 'structural-plan', bindingHash, targets: [{
        kind: target.kind, id: target.id, disposition: 'change', rationale: 'Clarify the repeat-loan rejection.',
      }], components: [component]});
      if (packet.stage === 'components') return reply({bindingHash, components: [{id: component.id, value: revised}]});
      packets.push(packet);
      if (packets.length === 1) return reply({bindingHash, interpretations: [valid[2], {...valid[1], text: longText}, valid[0]]});
      return reply({bindingHash, interpretations: [valid[1]]});
    },
  });
  assert.equal(packets.length, 2);
  assert.equal(packets[0].bindingHash, packets[1].bindingHash);
  assert.deepEqual(packets[1].sourceClauses, [{sourceIndex: 1, text: sourceClauses[1]}]);
  assert.deepEqual(packets[1].diagnostics, [{code: 'EVOLUTION_SOURCE_INVALID', path: '/interpretations/1/text',
    message: 'The interpretation has 301 characters. Use one to 300 English characters.', sourceIndex: 1}]);
  assert.equal(packets[1].previousResponse, undefined);
  assert.deepEqual(complete, result.raw);
  assert.deepEqual(result.raw.interpretations, valid.map(({sourceIndex, ...row}) => row));
});

test('the plan stage restores an omitted field owner from the frozen base field declarations', async () => {
  const field = {id: 'field.book.stock', name: 'Stock on hand'};
  const entity = {id: 'entity.book', name: 'Book', fields: [field]};
  const target = {kind: 'field', id: field.id, objectHash: canonicalHash(field)};
  const payload = {
    newObjectPrefix: 'candidate.revision.', sourceClauses: ['Clarify the stock field label.'],
    workset: {targets: [{kind: 'field', id: field.id}], objects: [{...target, parentId: entity.id, ast: field}], index: []},
    readOnlyBaseFieldTypes: [{id: field.id, entityId: entity.id,
      valueType: {kind: 'integer', unit: '1'}, nullable: false, nonEmpty: false}],
    entityIndex: [{entityId: entity.id, fieldIds: [field.id]}],
  };
  const revised = {...field, name: 'Available stock'};
  const requested = {...component, id: 'change.stock', kind: 'field', objectId: field.id,
    intent: 'Clarify the stock field label.'};
  assert.equal(Object.hasOwn(requested, 'parentId'), false);
  let planPacket;
  const result = await synthesizeStructuralProposal({
    payload, selection: {}, maxTokens: 2000, timeoutMs: 5000, deadline: Date.now() + 5000,
    checkWorking() {}, resultingObjects: changes => changes.map(change => change.value),
    validateComplete(raw) {
      assert.equal(raw.changes[0].parentId, entity.id);
      assert.deepEqual(raw.changes[0].value, revised);
    },
    async chat(messages) {
      const packet = JSON.parse(messages[1].content);
      const {bindingHash} = packet;
      if (packet.stage === 'plan') {
        planPacket = packet;
        return reply({route: 'structural-plan', bindingHash,
          targets: [{kind: 'field', id: field.id, disposition: 'change', rationale: 'Clarify the field label.'}],
          components: [requested]});
      }
      if (packet.stage === 'components') {
        assert.equal(packet.components[0].parentId, entity.id);
        return reply({bindingHash, components: [{id: requested.id, value: revised}]});
      }
      return reply({bindingHash, interpretations: [{sourceIndex: 0, text: payload.sourceClauses[0],
        kind: 'scope', objectRefs: [field.id]}]});
    },
  });
  assert.equal(planPacket.stage, 'plan');
  // The entity index must reach the plan packet so a new field can copy its owner.
  assert.deepEqual(planPacket.entityIndex, payload.entityIndex);
  assert.equal(result.raw.changes[0].parentId, entity.id);
});

test('one redundant closing brace before a following member is recovered deterministically', () => {
  const intended = {route: 'structural', changes: [{id: 'c1', value: {op: 'if',
    then: {op: 'literal', valueType: {kind: 'bool'}, value: true},
    else: {op: 'variable', name: 'topicRow'}}}]};
  const text = JSON.stringify(intended);
  const marker = '},"else"';
  const at = text.indexOf(marker);
  assert.ok(at > 0);
  const broken = text.slice(0, at + 1) + '}' + text.slice(at + 1);
  let message = null;
  assert.throws(() => JSON.parse(broken), error => { message = error.message; return true; });
  const recovered = recoverRedundantMemberBrace(broken, message);
  assert.ok(recovered, 'the single redundant closer must be recoverable');
  assert.deepEqual(recovered.value, intended);
  // A closer that is not followed by a sibling member is never removed.
  const trailing = `${JSON.stringify(intended)}}`;
  let trailingMessage = null;
  assert.throws(() => JSON.parse(trailing), error => { trailingMessage = error.message; return true; });
  assert.equal(recoverRedundantMemberBrace(trailing, trailingMessage), null);
});
