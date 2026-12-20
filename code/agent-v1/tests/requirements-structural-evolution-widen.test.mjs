// Deterministic record-column widening and monotonic trajectory gating.
import assert from 'node:assert/strict';
import test from 'node:test';

import {canonicalHash} from '../server/requirements/identity.mjs';
import {validateCompiledSpace} from '../server/requirements/space/drafting/draft-gate.mjs';
import {
  validateStructuralEvolutionRequest,
  validateStructuralEvolutionSpace,
} from '../server/requirements/space/hci/structural-evolution.mjs';
import {workingIdentity} from '../server/requirements/space/hci/governance.mjs';
import {
  TAG_FIELD_ID,
  TOPIC_FIELD_ID,
  forumWidenSpace,
  widenField,
  withLatentRoleDenialFailure,
} from './helpers/forum-widen-space.mjs';

const sourceText = 'Add a boolean hidden column to tag records with a raw default of false.';
const interpretation = (objectId) => ({
  text: 'Tag records gain a boolean hidden column whose raw default keeps historical rows unchanged.',
  kind: 'behavior',
  objectRefs: [objectId],
});
const provenance = (rationale = 'Store the requested boolean column.') => ({
  origin: 'ai-decided', basisType: 'engineering-choice', rationale, clauseIndexes: [0],
});
const working = (space) => {
  const {revision, hash} = workingIdentity(space);
  return {revision, hash};
};

function fieldChange(space, fieldId, {column, recordColumnDefaults, extra = {}}) {
  const {field, widened} = widenField(space, fieldId, column);
  return {
    id: 'change.' + fieldId, kind: 'field', objectId: fieldId,
    parentId: field.parentId ?? space.base.model.entities.find(entity => entity.fields.some(item => item.id === fieldId)).id,
    expectedObjectHash: canonicalHash(field), value: widened, provenance: provenance(),
    ...(recordColumnDefaults === undefined ? {} : {recordColumnDefaults}),
    ...extra,
  };
}

function request(space, changes, targets, text = sourceText, objectId = TAG_FIELD_ID) {
  return {
    candidateId: 'widen-fixture',
    expectedWorking: working(space),
    targets,
    source: {text, interpretations: [interpretation(objectId)]},
    changes,
  };
}

test('widening a record column migrates every stored row once and audits the migration', () => {
  const space = forumWidenSpace();
  const change = fieldChange(space, TAG_FIELD_ID, {column: {id: 'hidden', valueType: {kind: 'bool'}, nullable: false, nonEmpty: false},
    recordColumnDefaults: {hidden: false}});
  const result = validateStructuralEvolutionRequest(space, request(space, [change], [{kind: 'field', id: TAG_FIELD_ID}]));

  const widened = result.space.base.model.entities.find(entity => entity.id === 'entity.tag').fields[0];
  assert.deepEqual(widened.valueType.elementType.fields.map(field => field.id), ['tagId', 'label', 'hidden']);
  assert.deepEqual(result.space.base.defaults[TAG_FIELD_ID], [{tagId: 'G-0', label: 'Default', hidden: false}]);
  const rowsOf = (id) => result.space.trajectories.find(trajectory => trajectory.id === id).initial.values[TAG_FIELD_ID];
  assert.deepEqual(rowsOf('scenario.tag.seeded'), [{tagId: 'G-1', label: 'Seeded', hidden: false}]);
  assert.deepEqual(rowsOf('scenario.tag.empty'), []);
  assert.deepEqual(rowsOf('scenario.forum.main'), []);
  // Existing column values survive byte-exactly; only the new column appears.
  assert.deepEqual(Object.keys(result.space.base.defaults[TAG_FIELD_ID][0]), ['tagId', 'label', 'hidden']);
  assert.deepEqual(result.impact.migrations, [
    {fieldId: TAG_FIELD_ID, addedColumns: ['hidden'], migratedTrajectoryIds: ['scenario.tag.seeded']},
  ]);
  assert.deepEqual(result.warnings, []);
  // The untouched historical trajectories were never selected or rewritten.
  assert.deepEqual(result.changes.map(entry => entry.objectId), [TAG_FIELD_ID]);
});

test('recordColumnDefaults rejects existing columns, mistyped defaults and a missing non-null default', () => {
  const cases = [
    {name: 'existing column', defaults: {tagId: 'G-9'}, column: {id: 'hidden', valueType: {kind: 'bool'}, nullable: false, nonEmpty: false},
      message: /is not a new column/u},
    {name: 'wrong raw type', defaults: {hidden: 'false'}, column: {id: 'hidden', valueType: {kind: 'bool'}, nullable: false, nonEmpty: false},
      message: /does not match its declared type/u},
    {name: 'expression default', defaults: {hidden: {op: 'literal', valueType: {kind: 'bool'}, value: false}},
      column: {id: 'hidden', valueType: {kind: 'bool'}, nullable: false, nonEmpty: false}, message: /raw JSON value, not an expression/u},
    {name: 'missing non-null default', defaults: {}, column: {id: 'hidden', valueType: {kind: 'bool'}, nullable: false, nonEmpty: false},
      message: /must be a nonempty plain object/u},
    {name: 'no default for stored rows', column: {id: 'hidden', valueType: {kind: 'bool'}, nullable: false, nonEmpty: false},
      message: /no raw default; stored rows cannot be migrated without guessing/u},
  ];
  for (const entry of cases) {
    const space = forumWidenSpace();
    const change = fieldChange(space, TAG_FIELD_ID, {column: entry.column, recordColumnDefaults: entry.defaults});
    assert.throws(() => validateStructuralEvolutionRequest(space, request(space, [change], [{kind: 'field', id: TAG_FIELD_ID}])),
      error => {
        assert.equal(error.code, 'EVOLUTION_REQUEST_INVALID', entry.name);
        assert.match(error.message, entry.message, entry.name);
        return true;
      }, entry.name);
  }
  const space = forumWidenSpace();
  const change = fieldChange(space, TAG_FIELD_ID, {column: {id: 'hidden', valueType: {kind: 'bool'}, nullable: false, nonEmpty: false},
    recordColumnDefaults: {hidden: false}});
  // Only field changes may migrate record columns.
  assert.throws(() => validateStructuralEvolutionRequest(space, request(space, [{...change, kind: 'action', objectId: 'action.topic.create',
    parentId: undefined}], [{kind: 'action', id: 'action.topic.create'}], sourceText, 'action.topic.create')),
    error => error.code === 'EVOLUTION_REQUEST_INVALID');
});

test('a nullable record column omitted from recordColumnDefaults is filled with null', () => {
  const space = forumWidenSpace();
  const change = fieldChange(space, TAG_FIELD_ID, {column: {id: 'note', valueType: {kind: 'text'}, nullable: true, nonEmpty: false}});
  const result = validateStructuralEvolutionRequest(space, request(space, [change], [{kind: 'field', id: TAG_FIELD_ID}]));
  assert.deepEqual(result.space.base.defaults[TAG_FIELD_ID], [{tagId: 'G-0', label: 'Default', note: null}]);
  assert.deepEqual(result.space.trajectories.find(trajectory => trajectory.id === 'scenario.tag.seeded')
    .initial.values[TAG_FIELD_ID], [{tagId: 'G-1', label: 'Seeded', note: null}]);
  assert.deepEqual(result.impact.migrations, [
    {fieldId: TAG_FIELD_ID, addedColumns: ['note'], migratedTrajectoryIds: ['scenario.tag.seeded']},
  ]);
});

test('a latent baseline trajectory failure is downgraded to a warning while the evolution still succeeds', () => {
  const space = withLatentRoleDenialFailure(forumWidenSpace(), {trajectoryId: 'scenario.forum.main', stepId: 'step.create'});
  // The baseline itself is not valid: the latent V1 defect is real.
  const baseline = validateStructuralEvolutionSpace(space);
  assert.equal(baseline.valid, false);
  assert.ok(baseline.diagnostics.some(issue => issue.code === 'DRAFT_TRAJECTORY_EXPECTATION_FAILED'));

  const change = fieldChange(space, TAG_FIELD_ID, {column: {id: 'hidden', valueType: {kind: 'bool'}, nullable: false, nonEmpty: false},
    recordColumnDefaults: {hidden: false}});
  const result = validateStructuralEvolutionRequest(space, request(space, [change], [{kind: 'field', id: TAG_FIELD_ID}]));
  assert.deepEqual(result.warnings.map(warning => [warning.code, warning.trajectoryId, warning.stepId]), [
    ['EVOLUTION_PREEXISTING_TRAJECTORY_FAILURE', 'scenario.forum.main', 'step.create'],
  ]);
  assert.match(result.warnings[0].message, /already failed identically in the baseline Space/u);
});

test('a trajectory regression introduced by the request stays a hard block', () => {
  const space = forumWidenSpace();
  const action = space.base.model.actions.find(entry => entry.id === 'action.topic.create');
  const blocked = {...structuredClone(action), guard: {op: 'literal', valueType: {kind: 'bool'}, value: false}};
  const change = {
    id: 'change.action.topic.create', kind: 'action', objectId: action.id,
    expectedObjectHash: canonicalHash(action), value: blocked, provenance: provenance('Block topic creation.'),
  };
  assert.throws(() => validateStructuralEvolutionRequest(space,
    request(space, [change], [{kind: 'action', id: action.id}], sourceText, action.id)), error => {
    assert.equal(error.code, 'EVOLUTION_VALIDATION_FAILED');
    assert.ok(error.diagnostics.some(issue => issue.code === 'DRAFT_TRAJECTORY_EXPECTATION_FAILED'),
      JSON.stringify(error.diagnostics));
    return true;
  });
});

test('type damage from an unmigrated record writer is never downgraded', () => {
  const space = forumWidenSpace();
  const change = fieldChange(space, TOPIC_FIELD_ID, {
    column: {id: 'locked', valueType: {kind: 'bool'}, nullable: false, nonEmpty: false},
    recordColumnDefaults: {locked: false},
  });
  assert.throws(() => validateStructuralEvolutionRequest(space,
    request(space, [change], [{kind: 'field', id: TOPIC_FIELD_ID}], 'Add a locked column to topic records.', TOPIC_FIELD_ID)),
    error => {
      assert.equal(error.code, 'EVOLUTION_VALIDATION_FAILED');
      assert.ok(error.diagnostics.some(issue => ['DRAFT_CANDIDATES_UNSAT', 'DRAFT_SMOKE_BLOCKED'].includes(issue.code)),
        JSON.stringify(error.diagnostics));
      assert.ok(error.diagnostics.every(issue => issue.code !== 'EVOLUTION_PREEXISTING_TRAJECTORY_FAILURE'));
      return true;
    });
});

test('the draft gate names the auto-role pitfall for a denied step that ran as allowed', () => {
  const space = withLatentRoleDenialFailure(forumWidenSpace(), {trajectoryId: 'scenario.forum.main', stepId: 'step.create'});
  const gate = validateCompiledSpace(space, {includeComponentDiagnostics: true});
  const issue = gate.diagnostics.find(entry => entry.code === 'DRAFT_TRAJECTORY_EXPECTATION_FAILED');
  assert.ok(issue, JSON.stringify(gate.diagnostics));
  assert.match(issue.message, /Step step\.create expects status 'denied' while using actorRolesByAction: 'auto'/u);
  assert.match(issue.message, /specify explicit unauthorized actorRoles to verify role denial/u);
});
