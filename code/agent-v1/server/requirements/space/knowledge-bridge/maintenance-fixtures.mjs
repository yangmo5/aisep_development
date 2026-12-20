// Controlled maintenance scenarios with explicit policy and expectations. Production projects supply their own policies.
import {canonicalHash} from '../../identity.mjs';
import {buildCandidates} from '../materialize.mjs';
import {describeSpaceRelatedReadbackRelation} from './relation-review.mjs';
import {buildSalesSpaceTemplate} from '../templates/sales-space.mjs';
import {SPACE_KNOWLEDGE_PINS} from './catalog.mjs';

export function fixture() {
  const space = buildSalesSpaceTemplate({now: '2026-11-18T00:00:00.000Z'});
  const sourceId = 'source.user.oversold-readback';
  const {id: scopeId} = space.scope;
  const stages = {behavior: 'stage.order-fulfillment-behavior', validation: 'stage.system-validation'};
  const finance = 'role.finance';
  const queryId = 'query.project.order-marker';
  space.base.model.roles.push({id: finance, name: '财务', sourceRefs: [sourceId]});
  const row = {kind: 'record', fields: [{id: 'value', valueType: {kind: 'bool'}, nullable: false, nonEmpty: false}]};
  const truth = {op: 'literal', valueType: {kind: 'bool'}, value: true};
  space.base.model.queries.push({id: queryId, name: '订单超卖事实', sourceRefs: [sourceId], allowedRoles: [finance], inputFields: [],
    source: {op: 'list', elementType: row, items: [{op: 'record', valueType: row, fields: {value: {op: 'field', id: 'field.order.oversold'}}}]},
    rowVariable: 'row', visibility: truth, predicate: truth, projection: {op: 'variable', name: 'row'},
    resultType: {kind: 'list', elementType: row}, orderBy: [], window: {offsetInputId: null, limitInputId: null}});
  space.base.capabilities.push({id: 'capability.marker.persist.independent', kind: 'fact.persist', fact: 'field.order.oversold', basis: ['source.policy.oversell']});
  const binding = {
    id: 'marker', scopeId, entityId: 'entity.order', fieldId: 'field.order.oversold', valueType: {kind: 'bool'},
    audienceId: 'audience.order-history', roleIds: [finance], stages,
    writeScenario: {trajectoryId: 'trajectory.oversell-demo', stepId: 'step.accept'},
  };
  return {space, bindings: [binding], pins: [SPACE_KNOWLEDGE_PINS.k1],
    get readbackGrants() {
      const {scopeId, entityId, fieldId, audienceId} = binding;
      const spaceHash = canonicalHash(space);
      const grants = {marker: {scopeId, entityId, fieldId, audienceId, roleIds: [finance], queryId, basis: [sourceId], spaceHash}};
      for (const reference of this.additionalGrants ?? []) grants[reference.bindingId] = {...reference.grant, spaceHash};
      return grants;
    }};
}

export function confirmFragment(space, holeId, value, id) {
  const hole = space.holes.find(entry => entry.id === holeId);
  const recordedAt = space.updatedAt;
  const decision = {id, op: 'confirm', holeId, value, authority: {source: 'user', role: hole.decisionRole, scopeId: space.scope.id},
    basisSourceIds: hole.basis, note: '明确采用当前履约和回看政策。', atRevision: space.revision, recordedAt};
  space.decisions.push(decision);
  Object.assign(hole, {status: 'resolved', resolution: {value, decisionId: id, recordedAt}});
  return decision;
}

export function projectReceivableFixture(input) {
  const {space} = input;
  const primary = input.bindings[0];
  const finance = ['role.finance'];
  const sourceId = 'source.user.shipment-receivable';
  const fieldId = 'field.receivable.entries';
  const entityId = 'entity.receivable';
  const cents = {kind: 'integer', unit: 'cent'};
  const textId = {kind: 'text'};
  const rowFields = ['orderRef', 'receivableId', 'amount'].map(id =>
    ({id, valueType: id === 'amount' ? cents : textId, nullable: false, nonEmpty: false}));
  const t = {kind: 'record', fields: rowFields};
  const valueType = {kind: 'list', elementType: t};
  const received = {orderRef: 'order-1', receivableId: 'ar-1', amount: 1250};
  space.sources.push({id: sourceId, kind: 'user_stated', clauseIds: [], text: '第一笔 1 件发货对应 1250 分应收。财务可以看到应收及原订单历史。'});
  space.base.model.entities.push({id: entityId, name: '应收', sourceRefs: [sourceId], fields: [
    {id: fieldId, name: '应收金额', valueType, nullable: false, nonEmpty: false, sourceRefs: [sourceId]},
  ]});
  space.base.defaults[fieldId] = [];
  space.base.capabilities.push({id: 'capability.project.receivable.persist', kind: 'fact.persist', fact: fieldId, basis: [sourceId]});
  const relatedRows = {op: 'list', elementType: t, items: [{op: 'record', valueType: t, fields: Object.fromEntries(rowFields.map(field =>
    [field.id, {op: 'literal', valueType: field.valueType, value: received[field.id]}]))}]};
  space.base.model.actions.find(action => action.id === 'action.order.ship').effects.push({fieldId, value: relatedRows});
  const historyQueryId = 'query.project.order-history';
  const relatedQueryId = 'query.project.receivable';
  const historyFieldId = 'field.order.fulfillment-history';
  const item = {kind: 'integer', unit: 'item'};
  const text = {kind: 'text'};
  const historyRow = {kind: 'record', fields: ['eventId', 'orderId', 'quantity'].map(id =>
    ({id, valueType: id === 'quantity' ? item : text, nullable: false, nonEmpty: false}))};
  const historyType = {kind: 'list', elementType: historyRow};
  const historyRows = (eventId, quantityId) => ({op: 'list', elementType: historyRow, items: [{op: 'record', valueType: historyRow, fields: {
    eventId: {op: 'literal', valueType: text, value: eventId}, orderId: {op: 'literal', valueType: text, value: 'order-1'},
    quantity: {op: 'field', id: quantityId},
  }}]});
  space.base.model.entities.find(entity => entity.id === primary.entityId).fields.push({id: historyFieldId, name: '订单履约历史',
    valueType: historyType, nullable: false, nonEmpty: false, sourceRefs: [sourceId]});
  space.base.defaults[historyFieldId] = [];
  space.base.capabilities.push({id: 'capability.project.history.persist', kind: 'fact.persist', fact: historyFieldId, basis: [sourceId]});
  for (const [actionId, eventId, quantity] of [['action.order.accept', 'accepted', 'accept.quantity'], ['action.order.ship', 'shipped', 'ship.quantity']]) {
    space.base.model.actions.find(action => action.id === actionId).effects.push({fieldId: historyFieldId,
      value: {op: 'concat', left: {op: 'field', id: historyFieldId}, right: historyRows(eventId, quantity)}});
  }
  const truth = {op: 'literal', valueType: {kind: 'bool'}, value: true};
  space.base.model.queries.push({id: historyQueryId, name: '财务读取订单历史', sourceRefs: [sourceId], allowedRoles: finance, inputFields: [],
    source: {op: 'field', id: historyFieldId}, rowVariable: 'row', visibility: truth, predicate: truth,
    projection: {op: 'variable', name: 'row'}, resultType: historyType,
    businessKey: {scope: historyFieldId, columns: ['orderId', 'eventId']},
    orderBy: [], window: {offsetInputId: null, limitInputId: null}});
  space.base.model.queries.push({id: relatedQueryId, name: '财务读取应收', sourceRefs: [sourceId], allowedRoles: finance, inputFields: [],
    source: {op: 'field', id: fieldId},
    rowVariable: 'row', visibility: truth, predicate: truth, projection: {op: 'variable', name: 'row'},
    resultType: {kind: 'list', elementType: t}, orderBy: [], window: {offsetInputId: null, limitInputId: null}});
  const seed = space.trajectories[0];
  const trajectoryId = 'trajectory.project.receivable';
  const read = (id, queryId) => ({id, label: '财务回看', kind: 'query', queryId, actorRoles: finance, input: {}});
  space.trajectories.push({id: trajectoryId, name: '发货前后回看及应收', description: '同单分批发货后保留历史并产生对应应收。',
    initial: {values: {...seed.initial.values, [fieldId]: []}}, steps: [seed.steps[0],
      read('step.project.before', historyQueryId), seed.steps[1], read('step.project.after', historyQueryId), read('step.project.receivable', relatedQueryId)]});
  const observerId = 'observe.project.receivable';
  space.observers.push({id: observerId, kind: 'trajectory', title: '分批发货及应收回看', includeIn: [primary.stages.behavior],
    projection: {kind: 'trajectory', trajectoryId, observes: [
      {stepId: 'step.ship-1', source: 'field', fieldId: primary.fieldId, as: 'orderMarker'},
      {stepId: 'step.ship-1', source: 'field', fieldId: historyFieldId, as: 'fulfillmentHistory'},
      {stepId: 'step.ship-1', source: 'field', fieldId, as: 'receivable'},
    ], queryIds: [historyQueryId, relatedQueryId]}});
  space.stageContracts.find(stage => stage.id === primary.stages.behavior).observerIds.push(observerId);
  const rows = [{orderId: 'order-1', eventId: 'accepted', quantity: 2}];
  const subsequentRows = [...rows, {orderId: 'order-1', eventId: 'shipped', quantity: 1}];
  Object.assign(primary, {historyBindingId: 'order-history', historyObserverId: observerId, relatedObserverId: observerId, relatedBindingId: 'receivable',
    historyChecks: {basis: [sourceId], keyFields: ['orderId', 'eventId'], objectKey: {orderId: 'order-1'}, queries: [
      {stepId: 'step.project.before', afterWriteStepId: 'step.accept', rows},
      {stepId: 'step.project.after', afterWriteStepId: 'step.ship-1', rows: subsequentRows},
    ]},
    relatedChecks: {basis: [sourceId], keyFields: ['orderRef', 'receivableId'], linkFields: {orderRef: 'orderId'},
      queries: [{stepId: 'step.project.receivable', afterWriteStepId: 'step.ship-1', rows: [received]}]}});
  input.bindings.push({id: 'order-history', referenceOnly: true, entityId: primary.entityId, fieldId: historyFieldId, valueType: historyType,
    scopeId: primary.scopeId, audienceId: primary.audienceId, roleIds: finance});
  input.additionalGrants = [{bindingId: 'order-history', grant: {scopeId: primary.scopeId, entityId: primary.entityId, fieldId: historyFieldId,
    audienceId: primary.audienceId, roleIds: finance, queryId: historyQueryId, basis: [sourceId]}}];
  input.bindings.push({id: 'receivable', referenceOnly: true, entityId, fieldId, valueType, scopeId: primary.scopeId,
    audienceId: primary.audienceId, roleIds: finance});
  input.additionalGrants.push({bindingId: 'receivable', grant: {scopeId: primary.scopeId, entityId, fieldId,
    audienceId: primary.audienceId, roleIds: finance, queryId: relatedQueryId, basis: [sourceId]}});
  input.applicabilityFacts = {marker: {continuityRequired: {value: true, basis: [sourceId]}}};
  const batch = confirmFragment(space, 'hole.fulfillment.structure', 'fulfillment.partial-allowed', 'decision.project.batch');
  const relationId = 'hole.project.receivable-order-relation';
  const queryHashes = buildCandidates(space).candidates.filter(candidate => candidate.valid).map(candidate =>
    canonicalHash(candidate.queryModule.queries.find(query => query.id === relatedQueryId)));
  space.sources.find(source => source.id === sourceId).text += ' 项目规定应收 orderRef 是指向订单 orderId 的外键。';
  const {keyFields, linkFields} = primary.relatedChecks;
  const {decisionValue} = describeSpaceRelatedReadbackRelation({space, relationId, primary: input.bindings[1], related: input.bindings[2],
    keyFields, linkFields, queryId: relatedQueryId, queryHashes, basis: [sourceId]});
  space.holes.push({id: relationId, kind: 'value', valueType: 'enum', status: 'undecided', title: '订单与应收外键',
    question: '确认应收 orderRef 引用订单 orderId？', basis: [sourceId], affects: [observerId],
    decisionRole: 'business_owner', targetStageId: primary.stages.behavior,
    domain: [{value: decisionValue, label: '确认同单关联', consequence: '应收 orderRef 引用订单 orderId。'}]});
  primary.relatedChecks.relationReviewId = relationId;
  confirmFragment(space, relationId, decisionValue, 'decision.project.receivable-order-relation');
  return batch;
}


export function crossOrderHistoryFixture(input) {
  const ship = input.space.base.model.actions.find(action => action.id === 'action.order.ship');
  const effect = ship.effects.find(item => item.fieldId === 'field.order.fulfillment-history');
  const fields = effect.value.right.items[0].fields;
  fields.orderId.value = 'order-2';
  fields.quantity = {op: 'literal', valueType: {kind: 'integer', unit: 'item'}, value: 2};
  const check = input.bindings[0].historyChecks;
  check.keyFields = ['quantity', 'eventId'];
  check.objectKey = {quantity: 2};
  check.queries[1].rows[1] = {orderId: 'order-2', eventId: 'shipped', quantity: 2};
}

export function substituteReceivableForeignKey(input) {
  const ship = input.space.base.model.actions.find(action => action.id === 'action.order.ship');
  const effect = ship.effects.find(item => item.fieldId === 'field.receivable.entries');
  const fields = effect.value.items[0].fields;
  fields.orderRef.value = 'order-2';
  fields.receivableId.value = 'order-1';
  const check = input.bindings[0].relatedChecks;
  check.linkFields = {receivableId: 'orderId'};
  check.queries[0].rows = [{orderRef: 'order-2', receivableId: 'order-1', amount: 1250}];
}
