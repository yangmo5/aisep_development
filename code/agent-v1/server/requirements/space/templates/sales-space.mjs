// space/templates/sales-space.mjs — 种子空间：销售接单与履约（CONTRACT §12 贯穿实例）。
//
// 本文件同时提供两份种子，兼容策略见下：
//
// 1. buildSalesSpaceTemplate（v2 legacy demo，默认）：**冻结**。ID、洞、片段、阶段契约、
//    义务与知识模块实例的命名由 CONTRACT §12 固定，测试与前端依赖这些字面值，不能改名。
//    它仍是 `initialize` 的唯一默认路径，输出必须逐字节不变（基线 sha256 固定在
//    tests/space-v4-seed.test.mjs）；其中“实物库存非负”只作为**冻结演示**保留，
//    不是 AISEP/Odoo 的默认事实（v5 FD-03 已推翻，见文件末尾 v4.1 种子）。
// 2. buildSalesSpaceV41Template（v4.1 种子，可选）：与 legacy demo 同一决策宇宙（64 个
//    候选），但带 v4.1 语义：Role 扩展（odooGroups/userType/privilege/recordRules）、
//    entity.odooModel、presentation.odoo；并移除固定库存非负政策，改为
//    policyFact negative-stock-policy=deployment-config。默认路径切换到 v4.1 需要改
//    service.mjs 的模板注册表/actionInitialize（不在本文件写作用域），见
//    experiments/studio-2026-11-21/template-seed-report.md。
//
// 所有 overlay 都是 `aisep-requirements-model/2` 的 partial model；候选数由洞域推导：
//
//   fulfillment.structure (2) × capacity.accounting (2) × marker.meaning (2)
//   × access.policy (2) × external-payment-effect (2)
//   × (external=false → repeat-semantics 不激活：1；external=true → 3)
//   = 16 × (1 + 3) = 64 个完整赋值。
//
// 表达式保持“未解析 slot”形式（例如 `{op:'slot',name:'marker.atAccept'}`），由
// materialize.mjs 按 CONTRACT §5.2 解析；本文件不包含任何已实例化候选。
import {SPACE_SCHEMA, SPACE_KERNEL} from '../schema.mjs';

const SOURCE = Object.freeze({
  scope: 'source.scope.sales',
  oversell: 'source.policy.oversell',
  readback: 'source.user.oversold-readback',
  replenish: 'source.environment.replenish',
  persistedReadback: 'source.knowledge.persisted-readback',
  resourceCommitment: 'source.knowledge.resource-commitment',
  repeatedEffect: 'source.knowledge.repeated-effect',
});

const integer = () => ({kind: 'integer', unit: 'item'});
const boolType = () => ({kind: 'bool'});
const textType = () => ({kind: 'text'});
const historyRecordType = () => ({
  kind: 'record',
  fields: [
    {id: 'orderId', valueType: textType(), nullable: false, nonEmpty: true},
    {id: 'quantity', valueType: integer(), nullable: false, nonEmpty: false},
    {id: 'marker', valueType: boolType(), nullable: false, nonEmpty: false},
  ],
});
const historyListType = () => ({kind: 'list', elementType: historyRecordType()});
const field = (id, name, valueType, sourceRefs) => ({id, name, valueType, nullable: false, nonEmpty: false, sourceRefs});
const read = id => ({op: 'field', id});
const slot = name => ({op: 'slot', name});
const literal = (valueType, value) => ({op: 'literal', valueType, value});
const compare = (operator, left, right) => ({op: 'compare', operator, left, right});
const arithmetic = (operator, left, right) => ({op: 'arithmetic', operator, left, right});
const get = (record, fieldId) => ({op: 'get', record, fieldId});
const variable = name => ({op: 'variable', name});
const historyList = items => ({op: 'list', elementType: historyRecordType(), items});
const recordExpression = fields => ({op: 'record', valueType: historyRecordType(), fields});

const TRAJECTORY_ID = 'trajectory.oversell-demo';
const STAGE = Object.freeze({
  interaction: 'stage.interaction-shape',
  behavior: 'stage.order-fulfillment-behavior',
  validation: 'stage.system-validation',
});

const capability = (id, kind, extra, basis) => ({id, kind, ...extra, basis});
const policyFact = (name, value, sourceId, basis) => ({name, value, sourceId, basis: basis ?? [sourceId]});

const baseEntityStock = () => ({
  id: 'entity.stock',
  name: '库存',
  sourceRefs: [SOURCE.oversell, SOURCE.replenish],
  fields: [
    field('field.stock.onhand', '实物库存', integer(), [SOURCE.oversell, SOURCE.replenish]),
    field('field.stock.available', '可承诺量', integer(), [SOURCE.oversell]),
  ],
});
const baseEntityOrder = () => ({
  id: 'entity.order',
  name: '订单',
  sourceRefs: [SOURCE.oversell, SOURCE.readback],
  fields: [
    field('field.order.quantity', '订单数量', integer(), [SOURCE.oversell]),
    field('field.order.fulfilled', '已履约数量', integer(), [SOURCE.oversell]),
    field('field.order.remaining', '剩余待履约数量', integer(), [SOURCE.oversell]),
    field('field.order.oversold', '超卖标记', boolType(), [SOURCE.readback]),
    field('field.order.history', '订单历史', historyListType(), [SOURCE.readback]),
  ],
});

const baseModel = () => ({
  goals: [{id: 'goal.oversell', text: '缺货仍可接单、实物库存非负', sourceRefs: [SOURCE.oversell]}],
  roles: [],
  entities: [baseEntityStock(), baseEntityOrder()],
  actions: [
    {
      id: 'action.order.accept',
      name: '接单',
      entityId: 'entity.order',
      sourceRefs: [SOURCE.oversell, SOURCE.readback],
      inputFields: [field('accept.quantity', '接单数量', integer(), [SOURCE.oversell])],
      allowedRoles: [],
      guard: null,
      effects: [
        {fieldId: 'field.order.quantity', value: read('accept.quantity')},
        {fieldId: 'field.order.fulfilled', value: literal(integer(), 0)},
        {fieldId: 'field.order.remaining', value: read('accept.quantity')},
        {fieldId: 'field.order.oversold', value: slot('marker.atAccept')},
        {fieldId: 'field.order.history', value: {
          op: 'concat',
          left: read('field.order.history'),
          right: historyList([recordExpression({
            orderId: literal(textType(), 'order-1'),
            quantity: read('accept.quantity'),
            marker: slot('marker.atAccept'),
          })]),
        }},
        {fieldId: 'field.stock.available', value: slot('capacity.availableAfterAccept')},
      ],
    },
    {
      id: 'action.order.ship',
      name: '发货',
      entityId: 'entity.order',
      sourceRefs: [SOURCE.oversell, SOURCE.replenish],
      inputFields: [field('ship.quantity', '发货数量', integer(), [SOURCE.oversell])],
      allowedRoles: [],
      guard: compare('lte', read('ship.quantity'), read('field.stock.onhand')),
      effects: [
        {fieldId: 'field.stock.onhand', value: arithmetic('subtract', read('field.stock.onhand'), read('ship.quantity'))},
        {fieldId: 'field.order.fulfilled', value: arithmetic('add', read('field.order.fulfilled'), read('ship.quantity'))},
        {fieldId: 'field.order.remaining', value: arithmetic('subtract', read('field.order.quantity'),
          arithmetic('add', read('field.order.fulfilled'), read('ship.quantity')))},
        {fieldId: 'field.stock.available', value: slot('capacity.availableAfterShip')},
      ],
    },
    {
      id: 'environment.stock.replenish',
      name: '补货',
      entityId: 'entity.stock',
      sourceRefs: [SOURCE.replenish],
      inputFields: [field('replenish.quantity', '补货数量', integer(), [SOURCE.replenish])],
      allowedRoles: [],
      guard: null,
      effects: [
        {fieldId: 'field.stock.onhand', value: arithmetic('add', read('field.stock.onhand'), read('replenish.quantity'))},
        {fieldId: 'field.stock.available', value: slot('capacity.availableAfterReplenish')},
      ],
    },
  ],
  constraints: [
    {
      id: 'constraint.stock.nonnegative',
      text: '实物库存不能为负',
      entityId: 'entity.stock',
      condition: compare('gte', read('field.stock.onhand'), literal(integer(), 0)),
      sourceRefs: [SOURCE.oversell],
    },
    {
      id: 'constraint.order.fulfilled-nonnegative',
      text: '已履约数量不能为负',
      entityId: 'entity.order',
      condition: compare('gte', read('field.order.fulfilled'), literal(integer(), 0)),
      sourceRefs: [SOURCE.oversell],
    },
  ],
  queries: [{
    id: 'query.order.history',
    name: '订单历史',
    sourceRefs: [SOURCE.readback, SOURCE.scope],
    inputFields: [],
    allowedRoles: [],
    source: read('field.order.history'),
    rowVariable: 'row',
    visibility: literal(boolType(), true),
    predicate: literal(boolType(), true),
    projection: recordExpression({
      orderId: get(variable('row'), 'orderId'),
      quantity: get(variable('row'), 'quantity'),
      marker: get(variable('row'), 'marker'),
    }),
    resultType: historyListType(),
    businessKey: {scope: 'entity.order', columns: ['orderId']},
    orderBy: [{fieldId: 'orderId', direction: 'asc', nulls: 'last'}],
    window: {offsetInputId: null, limitInputId: null},
  }],
});

const fragmentMarkerAtAccept = () => compare('gt', read('accept.quantity'), slot('capacity.available'));

const knowledgeModuleInstances = () => [
  {
    id: 'module.marker.readback',
    moduleId: 'knowledge.persisted-fact.readback',
    title: '持久事实回读',
    version: '0.1.0',
    sourceRefs: [SOURCE.persistedReadback],
    bindings: {F: 'field.order.oversold', A: 'audience.order-history', C: 'entity.order', R: 'entity.stock'},
    requires: [
      {kind: 'capability', capabilityKind: 'fact.persist', factBinding: 'F'},
      {kind: 'capability', capabilityKind: 'fact.promised-later-observation', factBinding: 'F', audienceBinding: 'A'},
    ],
    rules: [{
      id: 'rule.persisted-fact.readback',
      title: '持久事实需要读路径与回读验证',
      produces: [
        {kind: 'observation', id: 'obligation.marker.persist-readback', targetId: 'observe.marker.history',
          discharge: 'stable-read-path-plus-persist-and-readback-trace', targetStageId: STAGE.behavior},
        {kind: 'validation', id: 'obligation.marker.restart-continuity', targetId: 'observe.marker.restart',
          discharge: 'executed-isolated-process-persist-restart-readback', targetStageId: STAGE.validation},
      ],
    }],
  },
  {
    id: 'module.resource.commitment',
    moduleId: 'knowledge.resource.commitment',
    title: '资源承诺与实物守恒',
    version: '0.1.0',
    sourceRefs: [SOURCE.resourceCommitment],
    bindings: {C: 'entity.order', R: 'entity.stock'},
    requires: [
      {kind: 'capability', capabilityKind: 'commitment.accept', targetBinding: 'C'},
      {kind: 'capability', capabilityKind: 'resource.consume', targetBinding: 'R'},
      {kind: 'policy', name: 'allow-order-beyond-capacity', value: true},
      {kind: 'policy', name: 'physical-stock-nonnegative', value: true},
    ],
    rules: [{
      id: 'rule.resource.commitment',
      title: '超出容量接受承诺需要未履约表示并在行为阶段决定履约政策',
      produces: [
        {kind: 'decision', id: 'obligation.fulfillment.policy', targetId: 'hole.fulfillment.structure',
          discharge: 'explicit-fulfillment-policy-confirmation', targetStageId: STAGE.behavior},
        {kind: 'structure', id: 'obligation.capacity.representation', targetId: 'hole.capacity.accounting',
          discharge: 'committed-outstanding-representation-in-all-valid-candidates', targetStageId: STAGE.behavior},
      ],
    }],
  },
  {
    id: 'module.repeated.effect',
    moduleId: 'knowledge.repeated-effect',
    title: '重复外部效果语义',
    version: '0.1.0',
    sourceRefs: [SOURCE.repeatedEffect],
    bindings: {C: 'entity.order'},
    requires: [
      {kind: 'capability', capabilityKind: 'external.effect', targetBinding: 'C'},
      {kind: 'policy', name: 'external-payment-effect', value: true},
    ],
    rules: [{
      id: 'rule.repeated-effect.external',
      title: '外部付款副作用需要决定重复操作语义',
      conditionalOn: {holeId: 'hole.external-payment-effect', equals: true},
      produces: [{
        kind: 'decision', id: 'obligation.external-effect.repeat', targetId: 'hole.repeat-semantics',
        discharge: 'explicit-repeat-semantics-confirmation', targetStageId: STAGE.behavior,
      }],
    }],
  },
];

const fragments = () => [
  {
    id: 'fragment.wait-all',
    nonterminal: 'FulfillmentPolicy',
    productionId: 'fulfillment.wait-all/1',
    label: '整单等待',
    consequence: '库存不足时拒绝发货，必须整单齐备才可发出。',
    introducedObjectIds: [],
    model: {actions: [{id: 'action.order.ship', guard: compare('eq', read('ship.quantity'), read('field.order.remaining'))}]},
    defaults: {}, slots: {}, capabilities: [], policyFacts: [],
  },
  {
    id: 'fragment.partial-allowed',
    nonterminal: 'FulfillmentPolicy',
    productionId: 'fulfillment.partial-allowed/1',
    label: '允许部分履约',
    consequence: '库存允许时可先发一部分，剩余数量继续保留。',
    introducedObjectIds: [],
    model: {actions: [{id: 'action.order.ship', guard: compare('lte', read('ship.quantity'), read('field.order.remaining'))}]},
    defaults: {}, slots: {}, capabilities: [], policyFacts: [],
  },
  {
    id: 'fragment.capacity.physical-only',
    nonterminal: 'CapacityAccounting',
    productionId: 'capacity.physical-only/1',
    label: '只按实物库存计算可承诺量',
    consequence: '可承诺量等于实物库存；未履约承诺不占用可承诺量。',
    introducedObjectIds: [],
    model: {},
    defaults: {},
    slots: {
      'capacity.available': read('field.stock.onhand'),
      'capacity.availableAfterAccept': read('field.stock.onhand'),
      'capacity.availableAfterShip': arithmetic('subtract', read('field.stock.onhand'), read('ship.quantity')),
      'capacity.availableAfterReplenish': arithmetic('add', read('field.stock.onhand'), read('replenish.quantity')),
    },
    capabilities: [], policyFacts: [],
  },
  {
    id: 'fragment.capacity.commitment-aware',
    nonterminal: 'CapacityAccounting',
    productionId: 'capacity.commitment-aware/1',
    label: '扣除已有未履约承诺',
    consequence: '可承诺量等于实物库存减未履约承诺；允许为负以表示超卖缺口。',
    introducedObjectIds: ['field.stock.outstanding'],
    model: {
      entities: [{
        id: 'entity.stock',
        fields: [field('field.stock.outstanding', '未履约承诺量', integer(), [SOURCE.oversell])],
      }],
      actions: [
        {id: 'action.order.accept', effects: [
          {fieldId: 'field.stock.outstanding', value: arithmetic('add', read('field.stock.outstanding'), read('accept.quantity'))},
        ]},
        {id: 'action.order.ship', effects: [
          {fieldId: 'field.stock.outstanding', value: arithmetic('subtract', read('field.stock.outstanding'), read('ship.quantity'))},
        ]},
      ],
    },
    defaults: {'field.stock.outstanding': 0},
    slots: {
      'capacity.available': arithmetic('subtract', read('field.stock.onhand'), read('field.stock.outstanding')),
      'capacity.availableAfterAccept': arithmetic('subtract', read('field.stock.onhand'),
        arithmetic('add', read('field.stock.outstanding'), read('accept.quantity'))),
      'capacity.availableAfterShip': arithmetic('subtract',
        arithmetic('subtract', read('field.stock.onhand'), read('ship.quantity')),
        arithmetic('subtract', read('field.stock.outstanding'), read('ship.quantity'))),
      'capacity.availableAfterReplenish': arithmetic('subtract',
        arithmetic('add', read('field.stock.onhand'), read('replenish.quantity')),
        read('field.stock.outstanding')),
    },
    capabilities: [], policyFacts: [],
  },
  {
    id: 'fragment.marker.event-time-fact',
    nonterminal: 'MarkerMeaning',
    productionId: 'marker.event-time-fact/1',
    label: '保存接单时的事实',
    consequence: '标记表示接单当时是否超出可承诺量；补货与发货不改变已保存标记。',
    introducedObjectIds: [],
    model: {},
    defaults: {},
    slots: {'marker.atAccept': fragmentMarkerAtAccept()},
    capabilities: [], policyFacts: [],
  },
  {
    id: 'fragment.marker.current-state-fact',
    nonterminal: 'MarkerMeaning',
    productionId: 'marker.current-state-fact/1',
    label: '保存当前未履约缺口',
    consequence: '标记随补货更新为“当前未履约量是否仍超过可用量”，历史行同步更新。',
    introducedObjectIds: [],
    model: {
      actions: [{
        id: 'environment.stock.replenish',
        effects: [
          {fieldId: 'field.order.oversold', value: slot('marker.currentAtReplenish')},
          {fieldId: 'field.order.history', value: {
            op: 'map',
            collection: read('field.order.history'),
            as: 'row',
            value: recordExpression({
              orderId: get(variable('row'), 'orderId'),
              quantity: get(variable('row'), 'quantity'),
              marker: slot('marker.currentAtReplenish'),
            }),
          }},
        ],
      }],
    },
    defaults: {},
    slots: {
      'marker.atAccept': fragmentMarkerAtAccept(),
      'marker.currentAtReplenish': compare('gt', read('field.order.remaining'), slot('capacity.availableAfterReplenish')),
    },
    capabilities: [], policyFacts: [],
  },
  {
    id: 'fragment.access.single-operator',
    nonterminal: 'AccessPolicy',
    productionId: 'access.single-operator/1',
    label: '单一操作员',
    consequence: '接单、发货与订单历史查询由同一个操作员角色完成。',
    introducedObjectIds: ['role.operator'],
    model: {
      roles: [{id: 'role.operator', name: '操作员', sourceRefs: [SOURCE.scope]}],
      actions: [
        {id: 'action.order.accept', allowedRoles: ['role.operator']},
        {id: 'action.order.ship', allowedRoles: ['role.operator']},
        {id: 'environment.stock.replenish', allowedRoles: ['role.operator']},
      ],
      queries: [{id: 'query.order.history', allowedRoles: ['role.operator']}],
    },
    defaults: {}, slots: {}, capabilities: [], policyFacts: [],
  },
  {
    id: 'fragment.access.separate-duties',
    nonterminal: 'AccessPolicy',
    productionId: 'access.separate-duties/1',
    label: '销售与仓库分工',
    consequence: '销售接单，仓库发货与补货，订单历史两者都可回看。',
    introducedObjectIds: ['role.sales', 'role.warehouse'],
    model: {
      roles: [
        {id: 'role.sales', name: '销售', sourceRefs: [SOURCE.scope]},
        {id: 'role.warehouse', name: '仓库', sourceRefs: [SOURCE.scope]},
      ],
      actions: [
        {id: 'action.order.accept', allowedRoles: ['role.sales']},
        {id: 'action.order.ship', allowedRoles: ['role.warehouse']},
        {id: 'environment.stock.replenish', allowedRoles: ['role.warehouse']},
      ],
      queries: [{id: 'query.order.history', allowedRoles: ['role.sales', 'role.warehouse']}],
    },
    defaults: {}, slots: {}, capabilities: [], policyFacts: [],
  },
];

const holes = () => [
  {
    id: 'hole.fulfillment.structure',
    kind: 'fragment',
    nonterminal: 'FulfillmentPolicy',
    status: 'undecided',
    title: '履约结构：整单等待还是允许部分履约？',
    question: '库存不足时，订单应整单等待齐备后一次发出，还是允许先发一部分、剩余继续保留？',
    alternatives: [
      {id: 'fulfillment.wait-all', fragmentId: 'fragment.wait-all', label: '整单等待',
        consequence: '库存不足时拒绝发货，必须整单齐备才可发出。'},
      {id: 'fulfillment.partial-allowed', fragmentId: 'fragment.partial-allowed', label: '允许部分履约',
        consequence: '库存允许时先发一部分，剩余数量继续保留。'},
    ],
    basis: [SOURCE.oversell, SOURCE.replenish],
    affects: ['observe.ship.outcome', 'observe.order.remaining'],
    decisionRole: 'business_owner',
    targetStageId: STAGE.behavior,
    note: '整单等待与部分履约都已声明在当前宇宙；确认其中一个不会删除另一个候选。',
  },
  {
    id: 'hole.capacity.accounting',
    kind: 'fragment',
    nonterminal: 'CapacityAccounting',
    status: 'undecided',
    title: '容量口径：可承诺量如何计算？',
    question: '可承诺量只按实物库存计算，还是扣除既有未履约承诺？',
    alternatives: [
      {id: 'capacity.physical-only', fragmentId: 'fragment.capacity.physical-only', label: '只按实物库存计算可承诺量',
        consequence: '可承诺量等于实物库存；未履约承诺不占用可承诺量。'},
      {id: 'capacity.commitment-aware', fragmentId: 'fragment.capacity.commitment-aware', label: '扣除已有未履约承诺',
        consequence: '可承诺量等于实物库存减去未履约承诺；接受超出容量时它可为负。'},
    ],
    basis: [SOURCE.oversell],
    affects: ['observe.capacity.accounting', 'observe.marker.history'],
    decisionRole: 'business_owner',
    targetStageId: STAGE.behavior,
    note: '两种容量口径同时在当前宇宙内声明；只有提出第三种方案才扩展宇宙。',
  },
  {
    id: 'hole.marker.meaning',
    kind: 'value',
    valueType: 'enum',
    status: 'undecided',
    title: '超卖标记的时间含义？',
    question: '超卖标记表示接单当时的事实，还是随补货更新的当前未履约缺口？',
    domain: [
      {value: 'event-time-fact', label: '保存接单时的事实',
        consequence: '标记在接单时确定，后续补货与发货不改变已保存标记。',
        fragmentId: 'fragment.marker.event-time-fact'},
      {value: 'current-state-fact', label: '保存当前未履约缺口',
        consequence: '补货后按当前剩余数量与可承诺量重算标记，订单历史行同步更新。',
        fragmentId: 'fragment.marker.current-state-fact'},
    ],
    basis: [SOURCE.readback],
    affects: ['observe.marker.history'],
    decisionRole: 'business_owner',
    targetStageId: STAGE.behavior,
    note: '两种含义都指“承诺量超过可用量”；实际库存为负不是任何候选定义。',
  },
  {
    id: 'hole.access.policy',
    kind: 'fragment',
    nonterminal: 'AccessPolicy',
    status: 'undecided',
    title: '角色与权限如何划分？',
    question: '接单、发货与订单历史查询由单一操作员完成，还是由销售与仓库分工？',
    alternatives: [
      {id: 'access.single-operator', fragmentId: 'fragment.access.single-operator', label: '单一操作员',
        consequence: '全部动作与查询由一个操作员角色完成。'},
      {id: 'access.separate-duties', fragmentId: 'fragment.access.separate-duties', label: '销售与仓库分工',
        consequence: '销售接单，仓库发货与补货，订单历史两者都可回看。'},
    ],
    basis: [SOURCE.scope],
    affects: ['observe.order.input-shape', 'observe.order.list-shape', 'observe.access.contract', 'observe.ship.outcome'],
    decisionRole: 'business_owner',
    targetStageId: STAGE.interaction,
    note: '角色、动作权限与订单可见范围都是待确认的演示候选。',
  },
  {
    id: 'hole.external-payment-effect',
    kind: 'applicability',
    status: 'undecided',
    title: '是否存在外部付款副作用？',
    question: '本例是否存在外部付款副作用（例如支付网关），需要决定重复操作语义？',
    domain: [
      {value: false, label: '不存在外部付款副作用',
        consequence: '本例只有接单、发货和库存，没有外部付款。'},
      {value: true, label: '存在外部付款副作用',
        consequence: '存在外部付款副作用，需要决定重复操作语义。'},
    ],
    facts: {
      false: {capabilities: [], policyFacts: []},
      true: {
        capabilities: [capability('capability.payment.external', 'external.effect', {targetId: 'entity.order'}, [SOURCE.repeatedEffect])],
        policyFacts: [policyFact('external-payment-effect', true, SOURCE.repeatedEffect)],
      },
    },
    basis: [SOURCE.repeatedEffect],
    affects: [],
    decisionRole: 'business_owner',
    targetStageId: STAGE.behavior,
    note: '未决时该知识规则保留为条件义务；只有证明触发前提不成立才解除。',
  },
  {
    id: 'hole.repeat-semantics',
    kind: 'value',
    valueType: 'enum',
    status: 'undecided',
    title: '重复外部效果的语义？',
    question: '同一外部付款请求重复执行时应如何处理？',
    domain: [
      {value: 'repeat.idempotent', label: '幂等处理',
        consequence: '同一请求重复执行只生效一次。'},
      {value: 'repeat.reconcile', label: '对账补偿',
        consequence: '事后与外部系统核对并修正。'},
      {value: 'repeat.allow-duplicates', label: '明确允许重复',
        consequence: '明确允许重复外部效果，需要在下游验证。'},
    ],
    basis: [SOURCE.repeatedEffect],
    affects: ['observe.marker.restart'],
    decisionRole: 'business_owner',
    targetStageId: STAGE.behavior,
    activeWhen: {holeId: 'hole.external-payment-effect', equals: true},
    note: '仅当存在外部付款副作用时才需要决定重复效果语义。',
  },
];

const observers = () => [
  {
    id: 'observe.order.input-shape', kind: 'interface-shape', title: '接单输入形状',
    includeIn: [STAGE.interaction],
    projection: {kind: 'interface', actions: ['action.order.accept'], queries: [], fields: ['accept.quantity'], includeRoles: true, includeFieldTypes: true},
  },
  {
    id: 'observe.order.list-shape', kind: 'interface-shape', title: '订单历史列表形状',
    includeIn: [STAGE.interaction],
    projection: {kind: 'interface', actions: [], queries: ['query.order.history'], fields: ['field.order.history', 'field.order.oversold'], includeRoles: true, includeFieldTypes: true},
  },
  {
    id: 'observe.access.contract', kind: 'interface-shape', title: '角色与权限契约',
    includeIn: [STAGE.interaction],
    projection: {kind: 'interface', actions: ['action.order.accept', 'action.order.ship', 'environment.stock.replenish'], queries: ['query.order.history'], fields: [], includeRoles: true, includeFieldTypes: true},
  },
  {
    id: 'observe.ship.outcome', kind: 'trajectory', title: '发货结果与实物库存',
    includeIn: [STAGE.behavior],
    projection: {
      kind: 'trajectory', trajectoryId: TRAJECTORY_ID,
      observes: [
        {stepId: 'step.ship-1', source: 'status', as: 'ship1Status'},
        {stepId: 'step.ship-1', source: 'reasonCodes', as: 'ship1Reasons'},
        {stepId: 'step.ship-1', source: 'field', fieldId: 'field.stock.onhand', as: 'onhandAfterShip1'},
        {stepId: 'step.ship-rest', source: 'status', as: 'shipRestStatus'},
        {stepId: 'step.ship-rest', source: 'field', fieldId: 'field.stock.onhand', as: 'onhandAfterShipRest'},
      ],
    },
  },
  {
    id: 'observe.order.remaining', kind: 'trajectory', title: '订单剩余数量',
    includeIn: [STAGE.behavior],
    projection: {
      kind: 'trajectory', trajectoryId: TRAJECTORY_ID,
      observes: [
        {stepId: 'step.ship-1', source: 'field', fieldId: 'field.order.remaining', as: 'remainingAfterShip1'},
        {stepId: 'step.ship-rest', source: 'field', fieldId: 'field.order.remaining', as: 'remainingAfterShipRest'},
      ],
    },
  },
  {
    id: 'observe.marker.history', kind: 'trajectory', title: '超卖标记与订单历史',
    includeIn: [STAGE.behavior],
    projection: {
      kind: 'trajectory', trajectoryId: TRAJECTORY_ID, queryIds: ['query.order.history'],
      observes: [
        {stepId: 'step.accept', source: 'field', fieldId: 'field.order.oversold', as: 'markerAfterAccept'},
        {stepId: 'step.replenish', source: 'field', fieldId: 'field.order.oversold', as: 'markerAfterReplenish'},
      ],
    },
  },
  {
    id: 'observe.capacity.accounting', kind: 'trajectory', title: '容量口径与可承诺量',
    includeIn: [STAGE.behavior],
    projection: {
      kind: 'trajectory', trajectoryId: TRAJECTORY_ID,
      observes: [
        {stepId: 'step.accept', source: 'field', fieldId: 'field.stock.available', as: 'availableAfterAccept'},
        {stepId: 'step.replenish', source: 'field', fieldId: 'field.stock.available', as: 'availableAfterReplenish'},
        {stepId: 'step.accept', source: 'field', fieldId: 'field.stock.outstanding', as: 'outstandingAfterAccept'},
      ],
    },
  },
  {
    id: 'observe.marker.restart', kind: 'system-validation', title: '持久事实重启回读',
    includeIn: [STAGE.validation],
    projection: {kind: 'system-validation', trajectoryId: TRAJECTORY_ID, checks: ['persistence-readback']},
  },
  {
    id: 'observe.access.runtime-refusals', kind: 'system-validation', title: '角色拒绝执行',
    includeIn: [STAGE.validation],
    projection: {kind: 'system-validation', trajectoryId: TRAJECTORY_ID, checks: ['role-refusals']},
  },
];

const trajectories = () => [{
  id: TRAJECTORY_ID,
  name: '超卖演示轨迹',
  description: '共享初态（实物库存 1、无订单）：接单 2 件、尝试发 1 件、补货 3 件、再发 2 件，最后查询订单历史。所有候选使用同一初态与同一操作序列。',
  initial: {
    values: {
      'field.stock.onhand': 1,
      'field.stock.available': 1,
      'field.order.quantity': 0,
      'field.order.fulfilled': 0,
      'field.order.remaining': 0,
      'field.order.oversold': false,
      'field.order.history': [],
    },
  },
  steps: [
    {id: 'step.accept', label: '接单 2 件', kind: 'action', actionId: 'action.order.accept', entityId: 'entity.order', actorRolesByAction: 'auto', input: {'accept.quantity': 2}},
    {id: 'step.ship-1', label: '尝试发出 1 件', kind: 'action', actionId: 'action.order.ship', entityId: 'entity.order', actorRolesByAction: 'auto', input: {'ship.quantity': 1}},
    {id: 'step.replenish', label: '补货 3 件', kind: 'action', actionId: 'environment.stock.replenish', entityId: 'entity.stock', actorRolesByAction: 'auto', input: {'replenish.quantity': 3}},
    {id: 'step.ship-rest', label: '再发 2 件', kind: 'action', actionId: 'action.order.ship', entityId: 'entity.order', actorRolesByAction: 'auto', input: {'ship.quantity': 2}},
    {id: 'step.query-history', label: '查询订单历史', kind: 'query', queryId: 'query.order.history', actorRolesByAction: 'auto', input: {}},
  ],
}];

const stageContracts = () => [
  {
    id: STAGE.interaction,
    title: '交互结构',
    order: 1,
    deliveryTask: '编译订单交互结构：接单输入、订单历史列表与角色权限。',
    scopeId: 'scope.sales.single-product',
    requiredStageIds: [],
    observerIds: ['observe.order.input-shape', 'observe.order.list-shape', 'observe.access.contract'],
    mandatoryObligationIds: ['obligation.order.input-shape', 'obligation.order.list-shape', 'obligation.access.policy'],
    deferrableObligationIds: [],
    evidencePolicy: 'nonempty-plus-shared-semantic-slice-plus-source-review',
    decisionAuthorityRole: 'business_owner',
    deliveryOutputs: ['stage.interaction-shape.output.specification', 'stage.interaction-shape.output.projection'],
  },
  {
    id: STAGE.behavior,
    title: '接单与履约行为',
    order: 2,
    deliveryTask: '确定接单与履约行为：履约政策、容量口径、标记时间含义与重复效果语义。',
    scopeId: 'scope.sales.single-product',
    requiredStageIds: [STAGE.interaction],
    observerIds: ['observe.ship.outcome', 'observe.order.remaining', 'observe.marker.history', 'observe.capacity.accounting'],
    mandatoryObligationIds: [
      'obligation.marker.persist-readback',
      'obligation.fulfillment.policy',
      'obligation.capacity.representation',
      'obligation.marker.meaning',
      'obligation.external-effect.repeat',
    ],
    deferrableObligationIds: [],
    evidencePolicy: 'nonempty-plus-complete-domain-projection-check-plus-source-review',
    decisionAuthorityRole: 'business_owner',
    deliveryOutputs: ['stage.order-fulfillment-behavior.output.specification', 'stage.order-fulfillment-behavior.output.projection'],
  },
  {
    id: STAGE.validation,
    title: '系统验证',
    order: 3,
    deliveryTask: '在独立执行环境中验证持久事实回读与角色拒绝。',
    scopeId: 'scope.sales.single-product',
    requiredStageIds: [STAGE.behavior],
    observerIds: ['observe.marker.restart', 'observe.access.runtime-refusals'],
    mandatoryObligationIds: ['obligation.marker.restart-continuity', 'obligation.access.runtime-refusals'],
    deferrableObligationIds: [],
    evidencePolicy: 'independent-executed-evidence-with-command-observed-output-and-bound-model-identity',
    decisionAuthorityRole: 'business_owner',
    deliveryOutputs: ['stage.system-validation.output.evidence', 'stage.system-validation.output.artifact'],
  },
];

const seedObligations = () => [
  {
    id: 'obligation.order.input-shape', kind: 'observation', targetId: 'observe.order.input-shape',
    discharge: 'interface-shape-projection-stable', targetStageId: STAGE.interaction, basis: [SOURCE.scope],
  },
  {
    id: 'obligation.order.list-shape', kind: 'observation', targetId: 'observe.order.list-shape',
    discharge: 'list-projection-and-marker-visibility-stable', targetStageId: STAGE.interaction, basis: [SOURCE.readback],
  },
  {
    id: 'obligation.access.policy', kind: 'decision', targetId: 'hole.access.policy',
    discharge: 'explicit-access-policy-confirmation', targetStageId: STAGE.interaction, basis: [SOURCE.scope],
  },
  {
    id: 'obligation.marker.meaning', kind: 'decision', targetId: 'hole.marker.meaning',
    discharge: 'explicit-marker-time-meaning-confirmation', targetStageId: STAGE.behavior, basis: [SOURCE.readback],
  },
  {
    id: 'obligation.access.runtime-refusals', kind: 'validation', targetId: 'observe.access.runtime-refusals',
    discharge: 'executed-role-refusal-evidence', targetStageId: STAGE.validation, basis: [SOURCE.scope],
  },
];

const spaceConstraints = () => [
  {
    id: 'constraint.allow-order-beyond-capacity', kind: 'business-policy', authority: 'source-policy',
    basis: [SOURCE.oversell], predicate: {op: 'policy-fact', name: 'allow-order-beyond-capacity', equals: true},
  },
  {
    id: 'constraint.physical-stock-nonnegative', kind: 'business-policy', authority: 'source-policy',
    basis: [SOURCE.oversell], predicate: {op: 'model-constraint', constraintId: 'constraint.stock.nonnegative'},
  },
  {
    id: 'constraint.persist-shortage-marker', kind: 'user-requirement', authority: 'user-confirmation',
    basis: [SOURCE.readback], predicate: {op: 'capability-required', capabilityKind: 'fact.persist', fact: 'field.order.oversold'},
    requiresCapabilityIds: ['capability.marker.persist'],
  },
];

/**
 * Build a fresh `aisep-rdl-space/1` demo space.
 * @param {{now?: string}} [options] ISO timestamp used for createdAt/updatedAt (deterministic tests pass a fixed value).
 */
export function buildSalesSpaceTemplate({now} = {}) {
  const at = typeof now === 'string' && now.length ? now : new Date().toISOString();
  return {
    schema: SPACE_SCHEMA,
    id: 'space.sales.demo',
    revision: 1,
    title: '销售接单与履约：需求空间',
    createdAt: at,
    updatedAt: at,
    kernel: {...SPACE_KERNEL},
    scope: {
      id: 'scope.sales.single-product',
      description: '单商品、顺序操作：接单、发货、库存与订单历史查询；支付、税费、采购与运输不在本轮交付范围。',
      sourceIds: [SOURCE.scope, SOURCE.oversell, SOURCE.readback, SOURCE.replenish],
      deliveryCapabilityIds: ['capability.order.accept', 'capability.order.ship', 'capability.order.read'],
      environmentSourceIds: [SOURCE.replenish],
    },
    sources: [
      {id: SOURCE.scope, kind: 'illustrative_policy', clauseIds: [],
        text: '演示单商品销售订单、正整数数量、顺序接单与出库，以及订单历史查询；角色与权限保留为显式待决项。'},
      {id: SOURCE.oversell, kind: 'illustrative_policy', clauseIds: [],
        text: '缺货也要能接单，但实际库存不能出现负数。'},
      {id: SOURCE.readback, kind: 'user_answer', clauseIds: [],
        text: '订单也保存超卖标记，列表可回看'},
      {id: SOURCE.replenish, kind: 'illustrative_policy', clauseIds: [],
        text: '补货作为环境输入，用于观察库存与标记变化。'},
      {id: SOURCE.persistedReadback, kind: 'knowledge', clauseIds: [],
        text: '持久事实在后续可观察时，需要读路径与持久化回读验证。'},
      {id: SOURCE.resourceCommitment, kind: 'knowledge', clauseIds: [],
        text: '允许超出容量接受承诺时，需要表示未履约义务并决定履约政策。'},
      {id: SOURCE.repeatedEffect, kind: 'knowledge', clauseIds: [],
        text: '存在外部副作用时，需要决定重复效果语义。'},
    ],
    universe: {
      id: 'universe.sales.v1',
      grammarVersion: 'sales-fulfillment-productions/1',
      maxCandidates: 4096,
      productions: [
        {id: 'fulfillment.wait-all/1', nonterminal: 'FulfillmentPolicy', fragmentId: 'fragment.wait-all'},
        {id: 'fulfillment.partial-allowed/1', nonterminal: 'FulfillmentPolicy', fragmentId: 'fragment.partial-allowed'},
        {id: 'capacity.physical-only/1', nonterminal: 'CapacityAccounting', fragmentId: 'fragment.capacity.physical-only'},
        {id: 'capacity.commitment-aware/1', nonterminal: 'CapacityAccounting', fragmentId: 'fragment.capacity.commitment-aware'},
        {id: 'access.single-operator/1', nonterminal: 'AccessPolicy', fragmentId: 'fragment.access.single-operator'},
        {id: 'access.separate-duties/1', nonterminal: 'AccessPolicy', fragmentId: 'fragment.access.separate-duties'},
      ],
    },
    base: {
      model: baseModel(),
      defaults: {
        'field.stock.onhand': 1,
        'field.stock.available': 1,
        'field.stock.outstanding': 0,
        'field.order.quantity': 0,
        'field.order.fulfilled': 0,
        'field.order.remaining': 0,
        'field.order.oversold': false,
        'field.order.history': [],
      },
      slots: {},
      capabilities: [
        capability('capability.order.accept', 'commitment.accept', {targetId: 'entity.order'}, [SOURCE.oversell]),
        capability('capability.order.ship', 'resource.consume', {targetId: 'entity.stock'}, [SOURCE.oversell]),
        capability('capability.order.read', 'fact.observe', {targetId: 'entity.order'}, [SOURCE.scope]),
        capability('capability.marker.persist', 'fact.persist', {fact: 'field.order.oversold'}, [SOURCE.readback]),
        capability('capability.marker.later-observation', 'fact.promised-later-observation',
          {fact: 'field.order.oversold', audience: 'audience.order-history'}, [SOURCE.readback]),
        capability('capability.stock.conserve', 'quantity.conserve', {targetId: 'entity.stock'}, [SOURCE.oversell]),
      ],
      policyFacts: [
        policyFact('allow-order-beyond-capacity', true, SOURCE.oversell),
        policyFact('physical-stock-nonnegative', true, SOURCE.oversell),
        policyFact('persist-shortage-marker', true, SOURCE.readback),
        policyFact('list-reads-shortage-marker', true, SOURCE.readback),
      ],
      knowledgeModuleInstances: knowledgeModuleInstances(),
    },
    fragments: fragments(),
    holes: holes(),
    constraints: spaceConstraints(),
    seeds: {obligations: seedObligations()},
    observers: observers(),
    trajectories: trajectories(),
    stageContracts: stageContracts(),
    finalDeliveryChecklist: {
      scopeId: 'scope.sales.single-product',
      requiredStageIds: [STAGE.interaction, STAGE.behavior, STAGE.validation],
      unconditionalObligationIds: [
        'obligation.order.input-shape',
        'obligation.order.list-shape',
        'obligation.access.policy',
        'obligation.marker.meaning',
        'obligation.access.runtime-refusals',
        'obligation.marker.persist-readback',
        'obligation.marker.restart-continuity',
        'obligation.fulfillment.policy',
        'obligation.capacity.representation',
      ],
      conditionalObligationIds: ['obligation.external-effect.repeat'],
      coveragePolicy: '通过早期阶段不解除后续阶段义务；最终清单保留全部无条件义务与条件义务，条件义务按其触发条件核对。',
    },
    presentation: {historyColumns: ['orderId', 'quantity', 'marker']},
    decisions: [],
    evidence: [],
    artifacts: [],
    events: [],
  };
}

// ---------------------------------------------------------------------------
// v4.1 种子（TA-03）
// ---------------------------------------------------------------------------
// 证据：experiments/studio-2026-11-21/v4_1-experiment-report.md §5（Role/Presentation
// 三路投影）、v5-experiment-report.md §2/§4（FD-03 删除 onHand>=0 不变量、负库存改为
// deployment-config；presentation.odoo 12 条保留）。schema 支持位置：schema.mjs
// L267-310（Role 扩展）、L557-562（entity.odooModel）、L1101-1187（presentation.odoo）。
//
// 与 legacy demo 的差异（其余内容逐字节继承，候选数仍为 64）：
// - base.model.roles 增加 role.sales / role.warehouse 的 v4.1 扩展；access.policy 的
//   两个候选片段在 overlay 中声明同一扩展，保证每个候选的投影都带 V2 绑定；
// - entity.order/odooModel=sale.order、entity.stock/odooModel=product.product；
// - presentation.odoo：sale 系菜单/动作/视图/报表（pinned manifest xmlid，仅 V1/V2）；
// - 删除 constraint.stock.nonnegative、constraint.physical-stock-nonnegative 与
//   policyFact physical-stock-nonnegative，改为 policyFact
//   negative-stock-policy=deployment-config（v5 FD-03：负库存取决于 Odoo 部署配置）；
// - access 矩阵不写死：访问策略仍是候选洞，access 是 draft 编译期推导结果，候选级
//   V2 证据由 roleBindings + allowedRoles 提供；不声称 recordRules 已执行。
export const SALES_SPACE_V41_TEMPLATE_ID = 'space.sales.demo.v4-1';
export const SALES_SPACE_V41_VERSION = 'v4.1';

/** v4.1 Role 扩展（每次调用重新构造，避免共享可变引用）。 */
const roleExtensions = () => ({
  'role.sales': {
    odooGroups: ['sales_team.group_sale_salesman'],
    userType: 'internal',
    privilege: 'Sales',
    recordRules: [
      {entityId: 'entity.order', operations: ['read', 'create', 'update'], scope: {kind: 'all'}},
      {entityId: 'entity.stock', operations: ['read'], scope: {kind: 'all'}},
    ],
  },
  'role.warehouse': {
    odooGroups: ['stock.group_stock_user'],
    userType: 'internal',
    privilege: 'Inventory',
    recordRules: [
      {entityId: 'entity.order', operations: ['read'], scope: {kind: 'all'}},
      {entityId: 'entity.stock', operations: ['read', 'update'], scope: {kind: 'all'}},
    ],
  },
  'role.operator': {
    odooGroups: ['base.group_user'],
    userType: 'internal',
    privilege: 'User',
    recordRules: [{entityId: 'entity.order', operations: ['read', 'create', 'update'], scope: {kind: 'all'}}],
  },
});

const roleWithExtension = (id, name, extensions) => ({
  id,
  name,
  sourceRefs: [SOURCE.scope],
  ...structuredClone(extensions[id]),
});

/** v4.1 Presentation 绑定：xmlid 全部来自 pinned odoo-binding-manifest/1（V1 静态一致性）。 */
const v41Presentation = () => ({
  menus: [{
    id: 'presentation.menu.quotations',
    ref: 'sale.menu_sale_quotations',
    entityId: 'entity.order',
    roles: ['role.sales'],
    actionRef: 'sale.action_quotations_with_onboarding',
  }],
  actions: [
    {id: 'presentation.action.quotations', ref: 'sale.action_quotations_with_onboarding',
      entityId: 'entity.order', variant: 'quotations', mode: 'list', roles: ['role.sales']},
    {id: 'presentation.action.orders', ref: 'sale.action_orders',
      entityId: 'entity.order', variant: 'orders', mode: 'list', roles: ['role.sales']},
  ],
  views: [
    {id: 'presentation.view.order.form', ref: 'sale.view_order_form', entityId: 'entity.order', type: 'form', primary: true},
    {id: 'presentation.view.order.list', ref: 'sale.view_quotation_tree_with_onboarding', entityId: 'entity.order', type: 'list', primary: true},
  ],
  reports: [{
    id: 'presentation.report.saleorder',
    ref: 'sale_pdf_quote_builder.action_report_saleorder_raw',
    entityId: 'entity.order',
    format: 'pdf',
    roles: ['role.sales'],
  }],
});

/**
 * Build the v4.1 seed of the frozen sales space (opt-in; `initialize` still serves the
 * legacy v2 demo by default). Adds optional Role/Presentation Odoo bindings and
 * entity.odooModel, and replaces the fabricated physical-stock-nonnegative policy with
 * policyFact negative-stock-policy=deployment-config (v5 FD-03).
 * @param {{now?: string}} [options] ISO timestamp used for createdAt/updatedAt.
 */
export function buildSalesSpaceV41Template({now} = {}) {
  const space = structuredClone(buildSalesSpaceTemplate({now}));
  space.id = SALES_SPACE_V41_TEMPLATE_ID;
  space.title = '销售接单与履约：需求空间（v4.1 种子）';

  // Role 扩展（V2 声明）：base 声明角色目录，access 候选片段声明各自绑定的角色。
  const extensions = roleExtensions();
  space.base.model.roles = [
    roleWithExtension('role.sales', '销售', extensions),
    roleWithExtension('role.warehouse', '仓库', extensions),
  ];
  for (const fragment of space.fragments) {
    if (fragment.id === 'fragment.access.single-operator') {
      fragment.model.roles = [roleWithExtension('role.operator', '操作员', extensions)];
    } else if (fragment.id === 'fragment.access.separate-duties') {
      fragment.model.roles = [
        roleWithExtension('role.sales', '销售', extensions),
        roleWithExtension('role.warehouse', '仓库', extensions),
      ];
    }
  }

  // entity.odooModel（V2 映射声明，不声称 Odoo 侧已执行）。
  space.base.model.entities.find(entity => entity.id === 'entity.order').odooModel = 'sale.order';
  space.base.model.entities.find(entity => entity.id === 'entity.stock').odooModel = 'product.product';

  // v5 FD-03：库存非负不是 DSL 不变量。删除固定政策三处来源，改为部署配置事实。
  space.base.model.constraints = space.base.model.constraints.filter(constraint => constraint.id !== 'constraint.stock.nonnegative');
  space.base.model.goals[0].text = '缺货仍可接单；实物库存是否可为负由部署配置决定，不作为 DSL 不变量';
  space.base.policyFacts = space.base.policyFacts.filter(fact => fact.name !== 'physical-stock-nonnegative');
  space.base.policyFacts.push(policyFact('negative-stock-policy', 'deployment-config', SOURCE.oversell));
  space.constraints = space.constraints.filter(constraint => constraint.id !== 'constraint.physical-stock-nonnegative');
  for (const source of space.sources) {
    if (source.id === SOURCE.oversell) {
      source.text = '缺货也要能接单；实物库存是否允许为负由 Odoo 部署配置决定，DSL 不将其固定为不变量。';
    }
  }
  // 知识模块原先要求 physical-stock-nonnegative=true；该政策已被 v5 否定，移除该要求
  // （负库存是部署配置事实，不是模块前置条件，且 policy 要求只接受布尔值）。
  const resourceModule = space.base.knowledgeModuleInstances.find(module => module.id === 'module.resource.commitment');
  resourceModule.requires = resourceModule.requires.filter(requirement => requirement.name !== 'physical-stock-nonnegative');
  const markerHole = space.holes.find(hole => hole.id === 'hole.marker.meaning');
  markerHole.note = '两种含义都指“承诺量超过可用量”；负库存由部署配置决定（v5 FD-03），本演示的发货守卫仍禁止发出超过在手量的数量。';

  // presentation.odoo（与 historyColumns 并列；编译/投影可读，仅 V1/V2）。
  space.presentation = {
    historyColumns: [...space.presentation.historyColumns],
    odoo: v41Presentation(),
  };
  return space;
}
