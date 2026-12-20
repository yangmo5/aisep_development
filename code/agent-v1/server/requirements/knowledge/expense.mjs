import {createRequirementModel} from '../model.mjs';
import {executeRequirementAction} from '../simulator.mjs';
import {executeQuery} from '../query-executor.mjs';
import {compileRequirementSpecification, SPECIFICATION_SCHEMA} from '../specification.mjs';
import {QUERY_MODULE_SCHEMA} from '../query-module.mjs';
import {PRESENTATION_BINDING_SCHEMA, validatePresentationBindings} from '../presentation-bindings.mjs';
import {canonicalHash} from '../identity.mjs';
import {rejectKnowledge} from './catalog.mjs';

export const ROLES = Object.freeze({employee: '员工', finance: '财务', manager: '主管'});
export const MAX_AMOUNT = 99999999;
const CHECKER_VERSION = 'expense-contract/2';
const SAMPLE_ID = 'BX-0241';
const SAMPLE_RECEIPT = 'PAY-0241';
const ENTITY = 'expense';
const PAYMENT_PIN = 'payment-readback';
const APPROVAL_PIN = 'approval-routing';
const INPUT_AMOUNT = 'submit.amount';
const READ_STATUS = 'payment.status';
const READ_RECEIPT = 'payment.receipt';
const IDS = {id: 'expense.id', amount: 'expense.amount', status: 'expense.status', assignee: 'expense.assignee', payments: 'expense.payments'};
const ENVIRONMENT = 'environment.offline-payment';
const PROJECT_POLICY = 'project.approval-policy';
const MODEL_SCHEMA = 'aisep-requirements-model/2';
const TEXT = {kind: 'text'};
const MONEY = {kind: 'integer', unit: 'CNY'};
const BOOL = {kind: 'bool'};

const typeField = (id, valueType) => ({id, valueType, nullable: false, nonEmpty: false});
const field = (id, name, valueType, sourceRefs) => ({...typeField(id, valueType), name, sourceRefs});
const read = id => ({op: 'field', id});
const literal = (valueType, value) => ({op: 'literal', valueType, value});
const text = value => literal(TEXT, value);
const amount = value => literal(MONEY, value);
const compare = (operator, left, right) => ({op: 'compare', operator, left, right});
const eq = (left, right) => compare('eq', left, right);
const get = fieldId => ({op: 'get', record: {op: 'variable', name: 'row'}, fieldId});
const all = (...args) => ({op: 'all', args});
const any = (...args) => ({op: 'any', args});
const hasRole = roleId => ({op: 'hasRole', roleId});
const effect = (fieldId, value) => ({fieldId, value});
const recordType = (...fields) => ({kind: 'record', fields});
const listType = elementType => ({kind: 'list', elementType});
const record = (valueType, fields) => ({op: 'record', valueType, fields});
const atStatus = status => eq(read(IDS.status), text(status));
const PAYMENT = recordType(typeField('claimId', TEXT), typeField('amount', MONEY), typeField('receipt', TEXT));
const validAmount = value => Number.isSafeInteger(value) && value >= 1 && value <= MAX_AMOUNT;

function readbackQuery({id, name, allowedRoles, fields, sourceRefs}) {
  const valueType = recordType(...fields.map(key => typeField(key, key === 'amount' ? MONEY : TEXT)));
  const expressions = Object.fromEntries(fields.map(key => [key, key === 'status' ? read(IDS.status) : get(key)]));
  return {id, name, inputFields: [], allowedRoles, sourceRefs, source: read(IDS.payments), rowVariable: 'row',
    visibility: atStatus('paid'), predicate: eq(get('claimId'), read(IDS.id)), projection: record(valueType, expressions),
    resultType: listType(valueType), orderBy: [], window: {offsetInputId: null, limitInputId: null}};
}

function command(id, name, allowedRoles, guard, effects, sourceRefs, inputFields = []) {
  return {id, name, entityId: ENTITY, allowedRoles, guard, effects, sourceRefs, inputFields, notices: []};
}

function expenseBindings(actions, queries) {
  const binding = (target, kind, fields) => ({schema: PRESENTATION_BINDING_SCHEMA, kind,
    id: `binding.expense.${target.id}`, controlId: `control.expense.${target.id}`, label: target.name,
    targetObjectId: target.id, actionId: kind === 'command-form' ? target.id : null,
    queryId: kind === 'query-list' ? target.id : null, inputFields: [], resultFields: [], columnFieldIds: [], messageEntries: [], ...fields});
  return [
    ...actions.map(action => binding(action, 'command-form', {inputFields: action.inputFields.map(field => ({
      controlId: `control.expense.${field.id}`, inputFieldId: field.id, control: 'number',
    }))})),
    ...queries.map(query => binding(query, 'query-list', {
      columnFieldIds: query.resultType.elementType.fields.map(field => field.id),
      resultFields: query.resultType.elementType.fields.map(field => ({controlId: `column.${query.id}.${field.id}`,
        fieldId: field.id, control: field.valueType.kind === 'integer' ? 'number' : 'text'})),
    })),
  ];
}

export function compileExpense(policy, pins, facts) {
  const approvalRelease = pins[APPROVAL_PIN];
  const paymentRelease = pins[PAYMENT_PIN];
  const approvalRefs = [PROJECT_POLICY, ...approvalRelease.sources.map(source => source.id)];
  const paymentRefs = [ENVIRONMENT, ...paymentRelease.sources.map(source => source.id)];
  const receiptEnabled = facts.recordsPayment && facts.financeReview && paymentRelease.value !== 'status-only';
  const model = createRequirementModel({id: 'expense-reimbursement', title: '差旅报销', sources: [
    {id: PROJECT_POLICY, kind: policy.decisionId ? 'user_answer' : 'imported',
      text: `${policy.decisionId || '试用提案'} · 阈值 ${policy.threshold} 元，等于阈值时由${ROLES[policy.boundary]}审批。`},
    {id: ENVIRONMENT, kind: 'imported', text: '样例环境中财务线下付款，系统登记付款结果。财务有权复核已登记的付款记录。'},
    ...new Map([...approvalRelease.sources, ...paymentRelease.sources].map(source => [source.id, {id: source.id, kind: 'imported', text: source.text}])).values(),
  ]});
  model.schema = MODEL_SCHEMA;
  model.roles = Object.entries(ROLES).map(([id, name]) => ({id, name, sourceRefs: approvalRefs}));
  model.entities = [{id: ENTITY, name: '报销单', sourceRefs: [...approvalRefs, ...paymentRefs], fields: [
    field(IDS.id, '单据号', TEXT, paymentRefs), field(IDS.amount, '金额', MONEY, approvalRefs),
    field(IDS.status, '状态', TEXT, approvalRefs), field(IDS.assignee, '审批人', TEXT, approvalRefs),
    field(IDS.payments, '付款记录', listType(PAYMENT), paymentRefs),
  ]}];
  const boundaryOperator = policy.boundary === 'finance' ? 'lte' : 'lt';
  model.actions = [
    command('submit', '提交报销', ['employee'], all(atStatus('draft'),
      compare('gte', read(INPUT_AMOUNT), amount(1)), compare('lte', read(INPUT_AMOUNT), amount(MAX_AMOUNT))), [
      effect(IDS.amount, read(INPUT_AMOUNT)), effect(IDS.status, text('submitted')),
      effect(IDS.assignee, {op: 'if', condition: compare(boundaryOperator, read(INPUT_AMOUNT), amount(policy.threshold)),
        then: text('finance'), else: text('manager')}),
    ], approvalRefs, [field(INPUT_AMOUNT, '金额', MONEY, approvalRefs)]),
    command('approve', '通过审批', ['finance', 'manager'], all(atStatus('submitted'), any(
      all(hasRole('finance'), eq(read(IDS.assignee), text('finance'))),
      all(hasRole('manager'), eq(read(IDS.assignee), text('manager'))),
    )), [effect(IDS.status, text('approved'))], approvalRefs),
    command('pay', '登记付款', ['finance'], atStatus('approved'), [effect(IDS.status, text('paid')),
      effect(IDS.payments, {op: 'concat', left: read(IDS.payments), right: {op: 'list', elementType: PAYMENT, items: [
        record(PAYMENT, {claimId: read(IDS.id), amount: read(IDS.amount), receipt: text(SAMPLE_RECEIPT)}),
      ]}}),
    ], paymentRefs),
  ];
  const queries = [readbackQuery({id: READ_STATUS, name: '查看付款状态', allowedRoles: ['employee', 'finance'],
    fields: ['claimId', 'status', 'amount'], sourceRefs: paymentRefs})];
  if (receiptEnabled) {
    queries.push(readbackQuery({id: READ_RECEIPT, name: '查看付款凭证',
      allowedRoles: paymentRelease.value === 'employee-finance' ? ['finance', 'employee'] : ['finance'],
      fields: ['claimId', 'status', 'amount', 'receipt'], sourceRefs: paymentRefs}));
  }
  const specification = {schema: SPECIFICATION_SCHEMA, model,
    queryModule: {schema: QUERY_MODULE_SCHEMA, id: 'expense-queries', imports: {modelId: model.id, schema: MODEL_SCHEMA}, queries},
    semanticPlans: [], scenarios: [], presentationBindings: expenseBindings(model.actions, queries), qualityMeasurements: [],
    provenance: {schema: 'aisep-rdl-provenance/1', obligations: null, interpretations: [], sourceRelations: []},
  };
  const bindings = validatePresentationBindings(specification.presentationBindings, {specification});
  if (!bindings.valid) throw new Error(`Expense presentation bindings invalid: ${JSON.stringify(bindings.diagnostics).slice(0, 3500)}`);
  const compiled = compileRequirementSpecification(specification);
  if (!compiled.valid) throw new Error(`Expense RDL invalid: ${JSON.stringify(compiled.diagnostics).slice(0, 3500)}`);
  return {specification, identity: compiled.identity, receiptEnabled, receiptValue: paymentRelease.value};
}

export const EXPENSE_FACTS = Object.freeze({recordsPayment: true, financeReview: true});

export function initialWorld(id = SAMPLE_ID) {
  return {[IDS.id]: id, [IDS.amount]: 0, [IDS.status]: 'draft', [IDS.assignee]: '', [IDS.payments]: []};
}

function doCommand(compiled, world, operation, role, input = {}) {
  return executeRequirementAction(compiled.specification.model, {
    entityId: ENTITY, state: world, actionId: operation, actorRoles: [role], input,
  });
}

function doQuery(compiled, world, queryId, role) {
  return executeQuery(queryId, {specification: compiled.specification, specIdentity: compiled.identity, world, actorRoles: [role]});
}

export function trialState(sampleAmount) {
  return {sampleAmount, world: initialWorld(), role: 'employee', outcome: null, submission: null, trace: []};
}

export function summarizeWorld(world) {
  return {id: world[IDS.id], amount: world[IDS.amount], status: world[IDS.status], assignee: world[IDS.assignee] || null};
}

export function trialView(trial) {
  const {world, submission, trace = [], ...view} = trial;
  return {...view, ...summarizeWorld(world), trace};
}

function advanceTrial(trial, compiled, role, outcome, world = trial.world, submission = trial.submission) {
  const trace = {target: outcome.target, role, result: outcome.status, specHash: compiled.identity.specHash,
    before: summarizeWorld(trial.world), after: summarizeWorld(world)};
  return {...trial, role, world, submission, outcome, trace: [...(trial.trace ?? []).slice(-31), trace]};
}

export function runTrial(trial, compiled, {operation, role, amount: inputAmount}) {
  if (!Object.hasOwn(ROLES, role)) rejectKnowledge(400, 'TRIAL_ROLE_INVALID', '请选择可试用的角色。');
  if (operation === 'reset') return {...trialState(trial.sampleAmount), trace: trial.trace ?? []};
  if (operation === 'read') {
    const receiptQuery = compiled.receiptEnabled && (role === 'finance' || compiled.receiptValue === 'employee-finance');
    const target = receiptQuery ? READ_RECEIPT : READ_STATUS;
    const result = doQuery(compiled, trial.world, target, role);
    return advanceTrial(trial, compiled, role, {operation, target, status: result.status, rows: result.rows, reasons: result.reasonCodes});
  }
  if (!['submit', 'approve', 'pay'].includes(operation)) rejectKnowledge(400, 'TRIAL_ACTION_INVALID', '找不到该业务操作。');
  if (operation === 'submit' && !validAmount(inputAmount)) rejectKnowledge(400, 'TRIAL_AMOUNT_INVALID', '金额须为 1 到 99,999,999 元的整数。');
  const input = operation === 'submit' ? {[INPUT_AMOUNT]: inputAmount} : {};
  const result = doCommand(compiled, trial.world, operation, role, input);
  if (result.status === 'blocked') throw new Error(`Expense action blocked: ${JSON.stringify(result.diagnostics)}`);
  const submission = operation === 'submit' && result.status === 'allowed' ? {
    origin: 'trial', specHash: compiled.identity.specHash, role, input: {amount: inputAmount}, initial: summarizeWorld(trial.world), result: summarizeWorld(result.state),
  } : trial.submission;
  const outcome = {operation, target: operation, status: result.status, rows: null, reasons: result.reasonCodes};
  return advanceTrial(trial, compiled, role, outcome, result.state, submission);
}

function check(id, title, expected, actual, scenario) {
  return {id, title, scenario, expected, actual, passed: canonicalHash(expected) === canonicalHash(actual)};
}

export function approvalChecks(compiled, policy) {
  const samples = [
    {id: 'below', amount: policy.threshold - 1, expected: 'finance'},
    {id: 'boundary', amount: policy.threshold, expected: policy.boundary},
    {id: 'above', amount: policy.threshold + 1, expected: 'manager'},
  ].filter(sample => validAmount(sample.amount));
  const checks = samples.map(sample => {
    const initial = initialWorld();
    const submitted = doCommand(compiled, initial, 'submit', 'employee', {[INPUT_AMOUNT]: sample.amount});
    return check(`approval.${sample.id}`, `¥${sample.amount} 的审批人`,
      {status: 'allowed', assignee: sample.expected}, {status: submitted.status, assignee: submitted.state[IDS.assignee]},
      {given: initial, when: 'submit', role: 'employee', input: {[INPUT_AMOUNT]: sample.amount}});
  });
  const initial = initialWorld();
  const submitted = doCommand(compiled, initial, 'submit', 'employee', {[INPUT_AMOUNT]: policy.threshold});
  const before = submitted.state;
  const unauthorized = policy.boundary === 'manager' ? 'finance' : 'manager';
  const deny = doCommand(compiled, before, 'approve', unauthorized);
  const allow = doCommand(compiled, before, 'approve', policy.boundary);
  checks.push(check('approval.guard', '只有指定审批人能通过，拒绝后单据状态不变',
    {unauthorized: 'denied', unmodified: true, authorized: 'allowed', final: 'approved'},
    {unauthorized: deny.status, unmodified: canonicalHash(deny.state) === canonicalHash(before), authorized: allow.status, final: allow.state[IDS.status]},
    {given: before, when: 'approve', denyRole: unauthorized, allowRole: policy.boundary, input: {}}));
  return {checks, observation: {origin: 'verification-replay', role: 'employee', input: {amount: policy.threshold},
    initial: summarizeWorld(initial), result: summarizeWorld(before)}};
}

export function paymentChecks(compiled) {
  const approved = {...initialWorld(), [IDS.status]: 'approved', [IDS.amount]: 300, [IDS.assignee]: 'finance',
    [IDS.payments]: [{claimId: 'BX-OTHER', amount: 300, receipt: 'PAY-OTHER'}]};
  const pay = doCommand(compiled, approved, 'pay', 'finance');
  const unpaid = doQuery(compiled, approved, READ_STATUS, 'employee');
  const employee = doQuery(compiled, pay.state, READ_STATUS, 'employee');
  const expected = {claimId: SAMPLE_ID, status: 'paid', amount: 300};
  const checks = [
    check('payment.status', '员工只看到本单的付款状态', {status: 'allowed', rows: [expected]},
      {status: employee.status, rows: employee.rows}, {given: pay.state, when: READ_STATUS, role: 'employee'}),
    check('payment.unpaid', '未付款时查不到付款记录', {status: 'allowed', rows: []},
      {status: unpaid.status, rows: unpaid.rows}, {given: approved, when: READ_STATUS, role: 'employee'}),
  ];
  if (compiled.receiptEnabled) {
    const finance = doQuery(compiled, pay.state, READ_RECEIPT, 'finance');
    const denied = doQuery(compiled, pay.state, READ_RECEIPT, 'employee');
    const beforePayment = doQuery(compiled, approved, READ_RECEIPT, 'finance');
    checks.push(
      check('payment.same-record', '财务读回本单凭证，排除同金额的另一张单据', {status: 'allowed', rows: [{...expected, receipt: SAMPLE_RECEIPT}]},
        {status: finance.status, rows: finance.rows}, {given: pay.state, when: READ_RECEIPT, role: 'finance'}),
      check('payment.role', '员工直接查询凭证时被拒绝', {status: 'denied', rows: null},
        {status: denied.status, rows: denied.rows}, {given: pay.state, when: READ_RECEIPT, role: 'employee'}),
      check('payment.no-receipt', '未付款时财务视图无凭证', {status: 'allowed', rows: []},
        {status: beforePayment.status, rows: beforePayment.rows}, {given: approved, when: READ_RECEIPT, role: 'finance'}),
    );
  }
  return checks;
}

export function evidenceDependency(area, compiled, pins) {
  const approval = area === 'approval';
  const {model, queryModule} = compiled.specification;
  const relevant = approval ? model.actions.filter(action => action.id !== 'pay')
    : {pay: model.actions.find(action => action.id === 'pay'), queries: queryModule.queries};
  const release = pins[approval ? APPROVAL_PIN : PAYMENT_PIN];
  const inputs = release.sources.map(({id, hash, sourceHash}) => ({id, hash, sourceHash}));
  // An equivalent publication can carry evidence across pins when the executable slice and its inputs match.
  return canonicalHash({area, relevant, inputs, roles: model.roles.map(role => role.id),
    fields: model.entities.flatMap(entity => entity.fields.map(({id, valueType, nullable, nonEmpty}) => ({id, valueType, nullable, nonEmpty}))),
    runtime: compiled.identity.implementationHash, checker: CHECKER_VERSION});
}

export function moduleChecks(id, value) {
  const policy = {threshold: 500, boundary: id === APPROVAL_PIN ? value : 'manager'};
  const pins = {
    [APPROVAL_PIN]: {value: policy.boundary, sources: []},
    [PAYMENT_PIN]: {value: id === PAYMENT_PIN ? value : 'finance', sources: []},
  };
  const compiled = compileExpense(policy, pins, EXPENSE_FACTS);
  return {
    checks: id === APPROVAL_PIN ? [...approvalChecks(compiled, policy).checks, ...paymentChecks(compiled)] : paymentChecks(compiled),
    checkerHash: canonicalHash({version: CHECKER_VERSION, scope: id, spec: compiled.identity}),
  };
}
