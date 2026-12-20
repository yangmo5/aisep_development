# 需求交接接口

入口为 `agent-v1/server/requirements/space/requirements-release.mjs`。函数只消费 JSON 并返回派生结果。服务端取得当前 `Space`、选定工作候选及持久化扩展声明，在用户授权及 CAS 事务中保存确认版本和包。

```js
const input = {space, candidate, handoff};
// 当前工作版扩展声明已经保存。独立期望先于执行固定。
const captured = captureRequirementsReleaseEvidence(input);
if (captured.ok) {
  // 服务端授权后，用 CAS 重新读取这些输入并构造 confirmation。
  const result = prepareRequirementsRelease({...input, evidence: captured.evidence, confirmation});
  if (result.ok) {
    // 同一事务追加基线并固定原始 result.bundle，同时保存 bundle.hash 供日后比对。
  }
}
const check = verifyRequirementsRelease(exportedJson, {expectedHash, expectedBaselineId});
```

- `captureRequirementsReleaseEvidence({space, candidate, handoff})` 返回 `{ok, evidence, blockers}`。记录实际隔离场景报告和工作身份。候选、声明、决定、来源审阅、知识或呈现身份改变后重跑。
- `prepareRequirementsRelease({space, candidate, handoff, evidence, confirmation})` 返回 `{ok, bundle, blockers}`。`buildRequirementsRelease` 是同一入口。`candidate` 至少含 `id`、完整 `assignment`、`specHash`，用 Space 重新物化。`confirmation` 为 `{id, acceptedBy, confirmedAt, workingRevision, workingHash}`，`workingHash` 为 `spaceIdentity(space).spaceHash`。调用方同时在 CAS 中比对用户已审阅的 `handoff` 和候选的固定身份。`bundle.working` 固定整份 handoff、范围依赖、源台账、候选和组合规格的版本关系。外层是需求确认记录，内置 v4 的 `draft` 只是既有 v4 容器阶段语义；该容器的 `ready` 值不代表外层需求确认。
- `verifyRequirementsRelease(bundle, {expectedHash, expectedBaselineId, allowLegacy} = {})` 返回 `{valid, blockers, identity}`，使用给定 JSON 和已安装版本的校验器。它重算 Space、物化、场景报告、规格/知识/来源映射和残余义务，同时独立校验 v4。保存时另外固定 `bundle.hash` 并在核验时提供，可检测整包替换。独立校验没有受信外部身份时只校验内容自洽。

## 扩展声明

```js
const handoff = {
  capabilityIds: ['capability.receivable.post', 'capability.receivable.query'],
  capabilityBindings: {
    'capability.receivable.post': ['action.receivable.post'],
    'capability.receivable.query': ['query.receivable.details'],
  },
  sourceInputText, // 若 Space.sources 中已有与 inputTextHash 相同的全文，此项可省
  specification: {semanticPlans, scenarios, presentationBindings, qualityMeasurements, provenance},
  presentationReference: {id, version, content, hash: canonicalHash(content)},
  qualityStages: {'measure.receivable.details-latency': 'actual-system-validation'},
};
```

- `capabilityIds` 来自当前 `space.scope.deliveryCapabilityIds`。Space 原生能力的 `targetId` 常只指向实体；`capabilityBindings` 用有原生语义对象 ID 的列表补足命令、查询或相关数据。以 RDL 依赖索引收集传递依赖，包含实体字段、不变量、绑定到相同依赖的能力及 Space 约束声明的相关能力。显式记录根、依赖及排除项。
- `specification` 只传现有 RDL 规格的扩展模块。模型、查询取重新物化的候选。真实 v2 场景要引用候选 `model.acceptance` 中先保存的独立验收条目；Space 可容纳该条目，草稿编译器当前默认留空。每个范围内操作需有独立的允许结果预期及适用呈现绑定；现有轨迹的观察点也需被对应场景覆盖。场景预期从需求和用户确认获得。回放只证明隔离 DSL 语义，在同一版本上记录报告。
- `semanticPlans` 的 `obligationIds` 在 `provenance.obligations === null` 时使用 `space.sourceLedger.obligations[].id`。若传入已有原生 RDL 来源义务 ledger，则以固定的原文、同一来源和 typed plan 映射连接两个 ledger。每项本期来源义务要求分句原文、精确 `sourceSpans`、相应槽位的可解析类型映射及已记录的用户审阅。明确范围外的来源义务可保留已有确认，也可用 `deferred` 用户审阅和理由，延期映射不得进入本期依赖闭包。
- 质量契约用 `qualityMeasurements` 的 RDL 定义保存指标、阈值、单位、负载、设置、方法和来源；阶段可继承 `model.qualities[].validationStage === 'stage.system-validation'`，也可在 `qualityStages` 显式绑定。当前独立校验器保留实际系统测量与原生系统验证为待执行义务。行为阶段度量需要另有可回放机制，目前给出 `RELEASE_QUALITY_STAGE_INVALID`。变更 hole 阶段不解除本期业务决定门槛。
- 带来的活动未决洞需要确定的用户决定，或具备正式授权的延期/排除且所有合法分支的本期规范、默认值、观察和闭包保持一致。证明超过现有候选预算、未知或有影响时阻塞。本期必须使用现有类型与引用编译。无法与同名 RDL 不变量或守卫对接的 Space 级谓词会阻塞。

## 一次明确确认一个来源清单

后端可在一次明确确认用户已查看的来源及映射摘要中建立批次授权。`sourceReview` 保留逐项授权及共同审阅身份，原生 Space 台账保留历史原样，无需逐句修改。摘要/CAS 令牌应包含 `requirementsReleaseSourceReviewBasis({space, candidate, handoff})`，录入凭据前后此函数返回同一值。服务端由用户实际选择构造 `reviewed`，并留存事件。批次已包含在回放身份中，若审阅与本期确认同一事务，事务可以在授权后捕获回放并封包。

```js
handoff.sourceClassifications = {
  'clause.3': {kind: 'process-instruction', recordIds: ['interaction.preview']},
  'clause.4': {kind: 'question-answer', recordIds: ['interaction.explain']},
  'clause.5': {kind: 'scenario-example', recordIds: ['scenario.receivable.post-readback']},
};
handoff.interactionRecords = [
  {id: 'interaction.preview', kind: 'process-instruction', sourceIds, clauseIds: ['clause.3'], detail: '收到原型优先指令'},
  {id: 'interaction.explain', kind: 'question-answer', sourceIds, clauseIds: ['clause.4'], detail: '解释响应时间单位'},
];
handoff.sourceReview = {
  id, acceptedBy, acceptedAt, workingRevision, workingHash,
  basisHash: requirementsReleaseSourceReviewBasis({space, candidate, handoff}),
  reviewed: [{obligationId: 'source-obligation.1', disposition: 'confirmed'}], // 实际摘要中的所有已授权项
};
```

已分类元话语沿用原文和分句身份，连到实际交互或可执行独立场景。非业务分类需要同一版本批次明确审阅，旧 `behavior` 或 `observation` 占位可通过侧录修正。`policy`、`quality`、`scope`、`goal`、`exception` 需要先更新已录业务解释。`{kind:'unclassified', recordIds:[]}` 原样保留并阻止确认。调用服务负责保存真实交互记录、形成用户可审阅摘要、验证用户授权并写入事务。仅凭导出文件，校验器可以重算绑定，认证身份依靠服务端记录或外部固定包身份。

## 固定桥接知识

通过 `handoff.knowledge` 直接携带，用桥接真正采用的**未投影空间**和输入重算。`space` 应为调用 `evaluateSpaceKnowledge` 后提交的工作空间，语义与重算相同。若采用操作同时产生新决定、增加验收条目或更新来源评审，从包含这些修改的未投影 Space 重跑桥接，再保存快照。

```js
const bridgeInput = {space: inputSpace, pins, bindings, applicabilityFacts, capabilityScopes, readbackGrants, catalog};
const evaluated = evaluateSpaceKnowledge(bridgeInput);
const {baseline, applicability, contributions, supports, policies, residual, verification} = evaluated;
const knowledge = {
  inputSpace, bindings, applicabilityFacts, capabilityScopes, readbackGrants,
  releases: baseline.pins.map(pin => catalog.resolve(pin)),
  baseline, applicability, contributions, supports, policies, residual, verification,
  // 可选，把采用历史里已解决的迁移做成固定引用
  migration: {oldPins, newPins: baseline.pins, retainedDecisionIds, conflicts: []},
};
```

`readbackGrants` 和 `budgets` 可随桥接调用固定，提供时重算会使用相同输入。`releases` 使用 `catalog.resolve(pin)` 返回的**带条款原文与规则/检查哈希的解析对象**。独立校验用包内发布重建只读解析器，核验原文片段/规则/检查身份后运行现有桥接。它保留同一候选与闭包义务身份以及支持、贡献、三值适用性和残余状态。已有、非桥接的原生 Space 模块实例由 Space 注册定义直接冻结版本、绑定和内容哈希。桥接产生的 `source.kb.*` 或 `instance.kb.*` 缺快照会返回 `RELEASE_KNOWLEDGE_PIN_REQUIRED`。生效且影响当前切片的知识残余仍需处置，实际系统证据残余可以交接。本期 `authorized-query` 和带访问凭证的历史贡献必须通过桥接回放，并绑定同一工作版的服务端 `sourceReview` 与 `permissionAcceptance`。缺已确认来源、查询语义、绑定或授权依据会阻断发布。列表或行过滤需要桥接支持的独立回看证据；仍出现 `READBACK_EXPECTATION_REQUIRED` 时保留阻断。

### 工作台权限接线

1. 先取得[独立业务访问授权](#独立业务访问授权)，再从当前工作候选读取原始查询并展示查询 ID、完整角色集合、作用域、行可见性/过滤及来源。采用最终查询对象的 `canonicalHash(query)`，其中含 `allowedRoles`、`visibility`、`predicate`、投影和窗口。把 `queryPolicyHash` 和对应 `readbackBindingIds` 加到现有 `permissionAcceptance[]` 条目。
2. 调用 `requirementsReleaseReadbackGrants({inputSpace, bindings, permissionAcceptance, assignment})` 生成桥接求值输入。`inputSpace` 为投影前的项目空间，`assignment` 为有效工作候选赋值。助手函数生成预览值，服务端仍需验证用户审阅，不能从请求接收信任标记或直接采信用户提交的 grant。
3. 用 `requirementsReleaseSourceReviewBasis` 固定投影后工作身份、候选、完整授权声明与桥接快照。在使用相同 basis 的服务器确认事件中逐项确认 `permissionAcceptance[].obligationId` 对应来源。发布会重算 grant、桥接、查询完整哈希及其同源的允许/拒绝预期。离线校验验证包内内容自洽，外部固定包哈希或服务端确认记录用于锚定授权事件。

## 范围外场景初态

隔离执行器需要完整模型初态。对只执行本期操作的场景，固定包用已选候选的默认值补齐未给出且未列入预期的范围外字段。采用前仍需通过范围证明。用户提交的 `handoff.specification.scenarios` 保留原样，运行用初态固定在 `packageV4.specification.scenarios`，独立核验重复同样派生。本期字段需要场景明确给出，无合法默认值的范围外字段仍由场景提供。

## 条件场景

从 `requirements-release/scenario-applicability.mjs` 导入：

```js
const basis = requirementsScenarioApplicabilityBasis({
  space, candidate, scenario, trajectoryId, sourceObligationIds,
});
const projection = resolveScenarioApplicability({space, candidate, scenarios, bindings});
```

`requirementsScenarioApplicabilityBasis` 返回 `{ok,basis,diagnostics}`。成功时另返回派生的 `affectedOperationIds`。`basis` 固定 `scenarioId`、`declarationHash`、`trajectoryId`、`trajectoryHash`、轨迹的 `applicableAssignment`、`sourceObligationIds`、派生的 `sourceClauseIds` 和 `sourceBasisHash`、`scopeId`，以及 `working:{revision,spaceHash,candidateId,specHash}`。按此依据向用户展示完整场景、原话及条件。正式预检还核对每条精确分句是否分类为此场景的原话示例，或是否通过类型化语义计划的同源命令与验收关联到该场景。每个场景都需直接依据。若两条受审场景对应同一政策及受影响命令，一个场景可引用另一场景通过精确验收关联的共同政策分句。同一文档的来源 ID 本身不足以证明这项关联。独立审阅时由工作台重算并比对 `canonicalHash(basis)`，在当前工作与候选身份上构造并持久化以下受审记录。

```js
const binding = {
  schema: 'aisep-release-scenario-binding/1',
  ...basis,
  review: {id: reviewId, acceptedBy: 'user', acceptedAt, basisHash: canonicalHash(basis)},
};
```

先保存业务政策及轨迹和本期独立验收，取得新的工作版本和候选身份，再审阅场景关联。关联记录保存为工作台旁车，写入时无需再改变 Space。之后在同一工作身份上审阅原话与查询权限，采集回放并确认发布。

可信元数据单独存放，按工作身份和声明哈希读取。工作台将记录数组写入外层 `handoff.scenarioApplicabilityBindings`，并将同一数组作为 `prepareRequirementsReviewSuggestion({space,candidate,suggestion,scenarioApplicabilityBindings})` 的独立参数。`handoff.specification.scenarios` 含原场景的完整声明。禁止使用模型、浏览器或 HTTP 请求提交的凭据作为受审记录。缺少对应受审记录时，候选场景仍按普通场景校验和回放。

`resolveScenarioApplicability` 返回 `{ok,diagnostics,entries,activeScenarios,retainedScenarios}`。每条 `entries` 含 `scenarioId`、`declarationHash`、`status`（`applicable`、`not_applicable` 或 `pending_review`），条件项另含 `bindingReviewId`、`applicableAssignment`、`affectedOperationIds`、`decisions` 及 `differing`。调用者只在 `ok:true` 时使用活动投影。`retainedScenarios` 是已确认不适用的原场景，包含全部原输入和预期。不适用场景只用于外层来源追溯。切换工作或采用新政策时，按新身份重新审阅关联并回放原声明。

含条件关联的交接启用 `aisep-space-requirements-release/3`。V4 规格仍使用闭合 `scenario/2`，只接收活动投影。外层 `working.scenarioApplicability` 包含 `bindingsHash`、`declarationsHash`、`activeScenariosHash` 与逐场景 `entries`，这些值纳入 `/3` 采证的 `workingHash`。原话示例可引用外层保留声明。由归档示例留下的当前请求义务需要独立回放。异载荷冲突按候选命令守卫与追加记录的类型化映射取得请求身份，要求同身份异业务载荷拒绝且保持状态，并在相同前态以新身份提交相同业务载荷、成功保存。当前语义观察、权限、闭包和知识回看只认可活动声明。知识快照中已有的 `collectionReadback.cases` 若引用归档或不同版本的场景，需要按活动契约重做关联审阅。`/2` 继续读写省略 `scenarioApplicabilityBindings` 的交接，`/1` 的显式历史模式照旧。

## 后续环境契约

`handoff.futureValidation` 可保存范围内实际系统验证契约。每项使用 `{id, kind, targetIds, sourceIds, environment, method, criterion}`，`kind` 为 `production-persistence`、`external-integration`、`concurrent-load` 或 `deployment-performance`。目标须解析到本期范围，状态由交接模块派生为待完成。生产集成环境条款可作为已映射业务要求的后续验证部分，并保留业务操作语义及其预期。可测量的量化质量走 `qualityMeasurements`。现有 Space 系统观察者闭包也保留为待验证。已确认本期分句中明确出现的重启回看、外部联调/对账等受支持信号会独立派生覆盖锚点。每个锚点需要同类验证条目、同源与已映射的语义目标或其依赖。量化质量映射优先使用 `qualityMeasurements`。固定包中的后续义务保留原文锚点、环境、方法、完成条件和目标。一个契约匹配多个义务时，使用 `sourceObligationIds` 指定实际覆盖的条目。

## 独立示例

从仓库根目录运行应收账款示例及交接回归。

```powershell
node --test agent-v1/tests/requirements-space-release.test.mjs agent-v1/tests/requirements-space-release-preflight.test.mjs
```

测试用例将草稿编译为应收 Space，提供独立授权和验收，执行采证、发布及离线重验。公开替代用例固定原受限政策、新业务来源和替代决定。工作台另行承担授权存档和本期确认 CAS。

## 正式质量条件与权限验收

质量 sidecar 的 `setup` 与 `workload` 依次构成已接受的 `model.qualities[].condition`，`procedure` 与已接受的 `verification.procedure` 对齐。比较忽略空白和标点格式差异，数值、小数点、单位、文字和符号语义保留。补充质量条件时先更新并重新审阅模型、来源映射与测量声明。

对每项本期查询，后端从用户已确认的权限语义、来源义务及验收条目生成 `handoff.permissionAcceptance`。绑定也可用于受限命令。不要从当前实现结果生成接受的权限或拒绝预期。

```js
handoff.permissionAcceptance = [{
  operationId: 'query.dispatch.receivable',
  obligationId: 'source-obligation.1',
  acceptanceId: 'acceptance.dispatch.financial',
  allowedRoleIds: ['role.finance'],
  deniedActorRoles: [['role.warehouse']],
}];
```

权限契约需绑定同一来源义务、语义计划映射中列出的验收身份，以及引用该验收的独立场景。允许角色集合必须与候选声明一致；每个列出的负例需要独立 `denied` + `ROLE_DENIED` 预期，查询须核对 `rows:null` 与状态不变。项目只有唯一获准角色时可用 `[[]]` 覆盖无角色拒绝。候选缺少权限契约给出 `RELEASE_PERMISSION_ACCEPTANCE_REQUIRED`，负例缺失给出 `RELEASE_PERMISSION_DENIAL_REQUIRED`。同版本回放与哈希固定这些条款。来源到角色绑定需由受信工作版本保存，并经授权 CAS 固定。

## 模型建议静态预检

`review-preflight.mjs` 导出 `prepareRequirementsReviewSuggestion({space, candidate, suggestion})`。`space` 和已物化的 `candidate` 由服务器取自同一当前工作版，`suggestion` 为模型 JSON 对象。返回 `{ok, contract, diagnostics, reviewRequired}`。`ok` 表示可呈现可审的业务摘要，`contract` 在失败时为 `null`。`diagnostics` 的项含 `{code,path,message,objectId?}`，`path` 为相对建议 JSON 的指针，其他字段可携带来源/角色等静态标识。`reviewRequired` 单列真实用户确认、权限确认和已建模的待决事项。预检在内存中组合拟议验收条目以核对静态引用，按测量 ID 生成服务端 `qualityStages`，并把候选查询的既有受限声明规范化为显式 `access: "restricted"`，从不调用场景执行器、改写 `expect`、持久化建议或制造审阅凭据。通过预检的建议仍由工作台执行真实审阅、同版校验、独立回放及正式发布。

每个本期查询都需要一个 `permissionAcceptance` 条目，即使 DSL 的角色数组为空。显式 `access: "public"` 需要空 `allowedRoleIds` 和 `deniedActorRoles`、同源验收映射、一项 `actorRoles:[]` 的独立允许预期。受限条目需要完整且非空的角色集合及独立拒绝预期。正式发布另行校验下面的业务访问授权。执行器对 `allowedRoles:[]` 的含义维持原样。

### 独立业务访问授权

新发布包为 `aisep-space-requirements-release/2`。服务器从独立持久化的追加历史读取 `handoff.permissionPolicies`，按当前范围与候选执行校验。模型建议和普通来源审阅只处理验收结构与原话解释。专门的业务权限确认动作应向有权用户展示查询身份、业务角色、行范围表达式及原始来源，再由服务端根据同一工作版和上一次权限记录执行 CAS 追加。

```js
import {
  requirementsQueryAccessPolicyBasis,
  validateRequirementsQueryAccessPolicies,
} from '../requirements-release/access-policy.mjs';

const basis = requirementsQueryAccessPolicyBasis({space, query, obligationId});
// 服务端在收到独立用户授权后，比对用户确认的策略与当前 basis，随后构造记录。
const entry = {
  ...basis,
  schema: 'aisep-query-access-policy/1',
  id: policyId,
  decision: 'confirm-source-policy',
  supersedes: null,
  authority: {source: 'user', role: 'business_owner', scopeId: space.scope.id},
  receipt: {id: receiptId, acceptedBy: 'user', acceptedAt},
};
const checked = validateRequirementsQueryAccessPolicies({space, policies: [...savedHistory, entry]});
```

`basis` 为 `{operationId, queryPolicyHash, access, roleIds, rowRangeHash, obligationId, sourcePins, scope, baseWorking}`。`sourcePins` 是按 `sourceId` 排序的 `{sourceId, sourceHash}` 列表，每项固定实际来源类别、完整原文与义务分句。`scope` 为 `{id,hash}`，`baseWorking` 为 `{revision,hash}`。`queryPolicyHash` 固定完整查询，`rowRangeHash` 固定查询数据来源、行可见性与过滤。缺少可解析的候选或真实来源义务时返回 `null`。`basis` 提供核对数据，业务用户须独立确认其授权范围。

同一查询在历史中形成一条链。初次 `confirm-source-policy` 必须基于用户单独确认的同源权限，可以确认全角色集合的受限查询，也可以确认明确允许的初始公开查询。随后记录必须通过 `supersedes` 指向前一有效记录，可用 `confirm-source-policy` 重审同源、同业务范围和同访问条件的查询。角色、公开性、行范围、来源或适用范围变化使用 `decision:'replace-policy'`，必填 `reason` 和此查询从未授权过的新来源 ID。新来源须作为当前查询及同源验收所引用的新业务授权，`supersedes` 固定被替代的原限制记录及其来源。客户端上传的历史和收据不能用于签包。

若仅在既有范围末尾追加此次采用的业务反馈，且角色、公开性、行范围、义务及其授权来源完全相同，则重新展示原授权供用户确认。服务器生成 `scopeReview` 保存当次业务范围。离线重放根据两次工作版之间的采用事件，核对追加前后两个摘要与来源身份。其余访问变更仍须使用新的授权来源。

`validateRequirementsQueryAccessPolicies({space, policies})` 返回 `{valid, blockers, effective, historyHash, effectiveHash}`，`effective` 为查询 ID 排序的链头数组。正式采证和发布要求链头与当前查询、角色、行范围、来源和义务一致，错误码为 `RELEASE_QUERY_ACCESS_AUTHORITY_REQUIRED`、`RELEASE_QUERY_ACCESS_AUTHORITY_MISMATCH` 或 `RELEASE_QUERY_ACCESS_HISTORY_INVALID`。发布前比对保存的历史，历史变化后重新核对来源摘要与采证。来源审阅摘要、回放身份和包哈希都固定该历史。离线校验核对结构、哈希、来源绑定和替代链。独立审阅的真实性由服务器记录或外部固定包哈希锚定。

每个 `/2` 本期查询还须在本次 `sourceReview.reviewed` 中确认其 `permissionAcceptance.obligationId`。受限查询可省略 `permissionAcceptance.access`，省略时按 `restricted` 解释，仍须满足当前来源摘要审阅。已生效的权限链头可以复用于查询、角色、行范围和来源仍匹配的新工作版。若追加同策略刷新，权限业务语义沿链继承，当前发布摘要仍需一次确认。摘要哈希固定当前工作版、完整交接内容和授权历史，旧来源凭据及回放按各自的身份校验失效。缺少有效的当前来源审阅会返回 `RELEASE_PERMISSION_POLICY_REVIEW_REQUIRED`（受限）或 `RELEASE_PERMISSION_PUBLIC_REVIEW_REQUIRED`（公开）。

已归档的 `/1` 包通过历史模式核验时，`allowLegacy` 必须是布尔值 `true`，并提供匹配的独立固定 `expectedHash`。新发布使用 `/2` 的独立授权和当前来源审阅门槛。

### 调用例

```js
import {prepareRequirementsReviewSuggestion} from '../requirements-release/review-preflight.mjs';

// space 和 candidate 由服务端从待核对的同一工作修订读取。
const checked = prepareRequirementsReviewSuggestion({space, candidate, suggestion: parsedResponse});
if (!checked.ok) {
  // 返回原 JSON 及这些静态问题给有次数限制的修复循环，之后再运行预检。
  const repairIssues = checked.diagnostics.map(({code, path, message, objectId}) => ({code, path, message, objectId}));
  return {repairIssues};
}
// 重新检查当前工作修订，再保存这个待审建议。真实审阅事件在用户确认后生成。
return {contract: checked.contract, reviewRequired: checked.reviewRequired};
```

修复请求可把原始需求、有效决定、可信声明表和静态诊断作为数据传回。实际执行结果、行或状态差异只留给用户核对。工作台保存 `checked.contract` 中派生的 `qualityStages`，从当前候选确定查询哈希，在用户审阅并确认相同工作摘要后构造 `sourceReview`。需要知识回看的已审绑定由服务端另行加入。应按 `reviewRequired` 呈现来源、角色、行范围与待决影响，模型修复循环无需代办这些确认。

### 验收建议模型的格式参考

在 HCI 的模型系统提示中引入 `compactRequirementsReviewFormatReference`。需要给模型展示完整结构时，可同时附上 `requirementsReviewFormatExampleJson`。

```js
import {
  compactRequirementsReviewFormatReference,
  requirementsReviewFormatExampleJson,
} from '../requirements-release/review-format-reference.mjs';

const instruction = [
  projectInstructions,
  compactRequirementsReviewFormatReference,
  '以下完整 JSON 对应独立示例。实际建议使用当前项目提供的原话、有效决定和稳定 ID。',
  requirementsReviewFormatExampleJson,
].join('\n\n');
```

[完整 JSON 示例](review-format-example.json)使用独立的应收账款测试模型。财务人员登记 `AR-001` 后可回看该单号，仓库角色无法读取，实际系统重启后仍须回看同一笔应收。质量目标是在固定 4 核 CPU、8 GiB 内存的验证环境中，使用 100000 条应收记录和 20 个并发只读用户，每页 50 条的明细查询 P95 响应时间不超过 2 秒。实际系统验证阶段使用固定数据集和负载脚本测量并保存报告。示例测试安装对应的来源文本、台账与角色，使用静态预检校验本文件导出的 JSON。业务状态和查询结果按示例原话填写，实际项目由工作台提供事实与有效决定，并经真实用户审阅确认权限和来源。

预检的来源片段使用 `{sourceId,start,end,text}`，坐标对应原文的 UTF-16 左闭右开索引。组合场景通过 `specification.scenarios[].acceptanceIds` 绑定验收。`acceptance[].scenarioIds` 可为 `[]`，其中的 ID 只引用 `model.scenarios` 中已声明的原生场景。

从仓库根目录验证示例。

```sh
node --test agent-v1/tests/requirements-space-release-format-reference.test.mjs
```
