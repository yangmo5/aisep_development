# Tier 0 第一步回执 · DSL 查询过滤语义精准化与 `--dsl-only` 零构建可执行验收

**Run ID**：`20261212-124000`（标签 `tier0-step1-dsl`）
**执行时间**：2026-12-12T12:35:41.980Z → 2026-12-12T12:36:21.586Z
**执行方案**：[2026-12-12-step1-dsl-query-accuracy-plan.md](../../2026-12-12-step1-dsl-query-accuracy-plan.md)
**冻结需求 SHA-256**：`5ea149a9084845496d509fd52bb7eea3b47b3d4852bb46c240176760ee5d4a4b`（与方案锁定的冻结 Tier 0 规格一致）
**Node / OS**：v24.15.0 · win32

> **范围锁定**：只执行 Stage A1a（单 Agent 起草 + 原生原型试验）与**零 LLM** 的 D-01~D-04 可执行 DSL 黑盒验收。本轮未进入 S2 / A2 / Build / Deploy，B 组完全未运行，0 次人工 Retry、0 次预算追加。
> **脱敏**：本回执只包含结构化的 DSL 编译结果（predicate / inputFields / orderBy）、通过率与预算计量；不含任何凭据、完整提示词或原始模型输出。

## 1. 结论

- **D-01~D-04 通过率：4/4**；零 LLM（modelCalls=0）、零 Build（buildCalls=0）、零 Deploy（deployCalls=0）。
- **验收共 2 轮，均为零 LLM**：第 1 轮（首次） = 1/4；第 2 轮（修正 harness 后重放） = 4/4。第 1 轮的失败来自验收 harness 的命名假设，不是 DSL 缺失（见 §4.1）；该轮未产生任何模型调用，也未重跑 Stage A1a。
- **回复可见性查询编译后 AST**（方案中称 `query.reply.visible`，本轮实际 id 为 `query.replies.visible`）：predicate.op = `all`（filterCount=2）、inputFields = `query.replies.topicId`、orderBy = `replyId asc`。
- **上轮核心失败点对照**：20261212-173232 的同一查询 predicate = `literal true` 且 inputFields = `[]`；本轮 predicate = `all`，可见性过滤与 topicId 入参已真实进入编译产物。
- **第 1 轮阻断（已被第 2 轮零 LLM 重放清零）**：`DSL` / `DSL_ACCEPTANCE_FAILED` — D-01..D-04 passed 1/4
- **生产代码在本轮运行期间未被实验改动**：一致（baseline 校验通过）

## 2. 生产源码最小增量与离线单元测试

| 产物 | 改动 | 说明 |
| --- | --- | --- |
| `draft-prompt.mjs` | closed `queries` schema 增补 `businessKey` + `filters` | `filters:[{fieldId, inputFieldId \| equals}]`，两种形态互斥 |
| `draft-prompt.mjs` | Structural rule #3 增补过滤契约 | 入参过滤与固定可见性/状态过滤必须逐条声明；禁止无 filters 全量扫描 |
| `draft-prompt.mjs` | 查询示例区补 1 行示例 | `{"fieldId":"done","equals":false}` / `{"fieldId":"caseNumber","inputFieldId":"query.case.number"}` |
| `draft-schema.mjs` / `draft-compiler.mjs` / `query-executor.mjs` | **无需修改** | 离线与单测证明已支持混合 `inputFieldId` + `equals`：schema 校验通过、编译器产出 `all` 组合谓词、`executeQuery` 真实过滤并升序 |
| `agent-v1/tests/requirements-query-filters.test.mjs` | 新增 4 个用例 | Prompt 契约 / filters 校验（互斥、未知列、重复 input）/ 编译 AST / executeQuery 端到端 |
| `agent-v1/tests/requirements-workflow-v2-specialists.test.mjs` | 重钉 2 个提示词哈希 | 仅 `draftSemantics*`（含结构性规则段）变化，`semantics`/`declarationsContract`/`declarationMetadata` 未变 |

> 提示词契约自检：`queries[].filters`、`inputFieldId`、`equals` 三点在 default 与 compact（`assembleSources`）两条提示词路径中同时存在；`PROMPT_VERSION` 保持 `space-draft-prompt/15` 不变。叙事正则门槛（`draft-language.mjs`）未改动。

**全量回归门禁**：`npm test`（`code/`）exit 0，tests 646 / pass 645 / **fail 0** / skipped 1，墙钟 2m58s；含新增用例 agent-v1/tests/requirements-query-filters.test.mjs (4 cases)。

## 3. 离线预检 `--offline --dsl-only`

- 离线门禁：**PASSED**（exit 0），测试 18/18，fail 0，墙钟 0m10s；0 次真实模型请求。

| 离线夹具 | D-01 | D-02 | D-03 | D-04 | 通过率 |
| --- | --- | --- | --- | --- | --- |
| 旧 Space（无 filters，`predicate: literal true`） | ✅ | ✅ | ❌ | ❌ | `2/4` |
| 合规 Space（混合 filters） | ✅ | ✅ | ✅ | ✅ | `4/4` |

- 旧夹具编译产物：predicate.op = `literal`、inputFields = `[]`；直连执行器返回 `["r-1","r-2","r-t2"]`（含隐藏回复与跨主题回复），因此 D-03/D-04 真实失败。
- 合规夹具编译产物：predicate.op = `all`（filterCount=2）、inputFields = `["query.reply.topicId"]`；直连执行器返回 `["r-2"]`；模型调用 0 次、Build 0 次。

## 4. 单轮 `--dsl-only` 实测（1 轮，0 Build / 0 Retry）

| 阶段 | 模型与 effort | 终态 | 调用数 | Input / Output / Cache / Total Tokens | 墙钟 |
| --- | --- | --- | --- | --- | --- |
| Stage A1a（起草 + 原生原型试验） | deepseek-flash / low | `completed` | 2（HTTP 2） | 25,185 / 10,674 / 9,344 / 35,859 | 0m38s |
| D-01~D-04 可执行 DSL 验收（0 LLM） | 确定性模块 | `4/4` | 0 | 0 / 0 / 0 / 0 | 0m01s |
| **合计** | **`deepseek-flash / low` + 0 LLM 验收** | — | 2 | 25,185 / 10,674 / 9,344 / 35,859 | 0m39s |

| 预算项 | 上限 | 实际 | 熔断 |
| --- | --- | --- | --- |
| 调用数 | 6 | 2 | 未触发 |
| Tokens | 100,000 | 35,859 | 未触发 |
| 墙钟 | 3m00s | 0m38s | 未触发 |
| Build（A2） | 0 | 0 | 未进入 |
| Deploy | 0 | 0 | 未进入 |
| 人工 Retry | 0 | 0 | 未发生 |

### 4.1 零 LLM 验收轮次（同一份 model output）

| 轮次 | 类型 | 模型调用 | 结果 | 失败用例 | `query.reply.visible` predicate |
| --- | --- | --- | --- | --- | --- |
| 第 1 轮 | 首次 live 验收（harness v1） | 0 | `1/4` | D-02,D-03,D-04 | `all`（filters=2，inputs=1） |
| 第 2 轮 | 修正 harness 后零 LLM 重放 | 0 | `4/4` | — | `all`（filters=2，inputs=1） |

第 1 轮失败原因（逐条，均属验收 harness 的发现层，不是被策 DSL 的语义缺陷）：
- D-02：D-02 cannot run
- D-03：moderator hides r-1；moderator visible replies for t-1；member visible replies for t-1
- D-04：D-04 cannot run

修正项（仅改实验侧 `dsl-checks.mjs`，生产代码与模型输出均未改动，0 次模型调用）：
- 回复命令的“主题引用列”按列锚定识别：live 草稿把回复记录里的主题列命名为 `topicId`（不是 `replyTopicId`），旧发现层只认后者；
- 隐藏过滤的识别补 `columnRef`：`{equals:false}` 编译成 `compare(get(row,hidden), literal false)`，不含查询入参，旧扫描因此漏判；
- 验收探针夹具按真实列名构造世界，且每轮验收在隔离的 scratch 项目中从空注册表开始（避免 trial 会话跨轮污染）。

> 说明：第 1 轮与第 2 轮针对**同一份** A1a 产出的 space（model output 未变），第 2 轮 0 次模型调用、0 次 Build，因此不构成“重跑模型/追加预算”。

**A1a 起草元数据（脱敏）**：turnStatus=prototype · attempts=2 · validationOk=true · draftHash=4c4ff51dd438… · narrativeWarnings=2（DRAFT_CLAUSE_MEANING_INCOMPLETE） · narrativeGate=advisory

## 5. 回复可见性查询的编译后 AST（`query.replies.visible`）

| 项 | 值 |
| --- | --- |
| query id | `query.replies.visible` |
| source field | `field.forum.replies` |
| predicate.op | `all` |
| filter count | 2 |
| inputFields | `query.replies.topicId:text` |
| orderBy | `replyId asc nulls=last` |
| businessKey | `entity.forum:replyId` |

**predicate 原始 AST**：

```json
{
  "op": "all",
  "args": [
    {
      "op": "compare",
      "operator": "eq",
      "left": {
        "op": "get",
        "record": {
          "op": "variable",
          "name": "row"
        },
        "fieldId": "hidden"
      },
      "right": {
        "op": "literal",
        "valueType": {
          "kind": "bool"
        },
        "value": false
      }
    },
    {
      "op": "compare",
      "operator": "eq",
      "left": {
        "op": "get",
        "record": {
          "op": "variable",
          "name": "row"
        },
        "fieldId": "topicId"
      },
      "right": {
        "op": "field",
        "id": "query.replies.topicId"
      }
    }
  ]
}
```

**对照：话题列表查询** `query.topics.list` — predicate.op = `literal`、orderBy = `topicId asc`。

**DSL 表面发现（黑盒，不依赖硬编码 ID）**：

| 对象 | 发现结果 |
| --- | --- |
| member / moderator 角色 | `role.member` / `role.moderator` |
| 创建话题命令 | `action.topic.create`（输入 `create.topicId, create.topicTitle, create.topicBody, create.topicAuthor`） |
| 发表回复命令 | `action.reply.create`（输入 `create.replyId, create.replyTopicId, create.replyBody, create.replyAuthor`） |
| 隐藏回复命令 | `action.reply.hide`（角色 `role.moderator`） |
| 话题列表查询 | `query.topics.list` |
| 回复查询 + 入参 | `query.replies.visible` / `query.replies.topicId` |

**直连 `executeQuery` 探针**（合成世界：t-1 两条回复含 1 条 hidden、t-2 一条回复；入参 t-1）：status=`allowed`、rows=`["r-2"]`、reasonCodes=`[]`。该探针绕开原型会话，单独证明查询模块本身按入参与字面量过滤。

## 6. D-01~D-04 逐用例明细

| 用例 | 标题 |
| --- | --- |
| D-01 | Topic creation, duplicate rejection and ascending topic list |
| D-02 | Reply creation, reference validation and ascending visible-reply list |
| D-03 | RBAC hiding and visibility filtering of the reply list |
| D-04 | Cross-topic isolation of the visible reply list |

### D-01 · 通过

| # | 操作 | 目标 | 结果 | reasonCodes | 状态变化 |
| --- | --- | --- | --- | --- | --- |
| 1 | command | `action.topic.create` | ✅ allowed | `—` | 已改变 |
| 2 | command | `action.topic.create` | ✅ allowed | `—` | 已改变 |
| 3 | command | `action.topic.create` | ⛔ denied | `GUARD_DENIED` | 未改变 |
| 4 | query | `query.topics.list` | ✅ allowed | `—` | 未改变 |

### D-02 · 通过

| # | 操作 | 目标 | 结果 | reasonCodes | 状态变化 |
| --- | --- | --- | --- | --- | --- |
| 1 | command | `action.reply.create` | ⛔ denied | `GUARD_DENIED` | 未改变 |
| 2 | command | `action.reply.create` | ✅ allowed | `—` | 已改变 |
| 3 | command | `action.reply.create` | ✅ allowed | `—` | 已改变 |
| 4 | command | `action.reply.create` | ⛔ denied | `GUARD_DENIED` | 未改变 |
| 5 | query | `query.replies.visible` | ✅ allowed | `—` | 未改变 |

### D-03 · 通过

| # | 操作 | 目标 | 结果 | reasonCodes | 状态变化 |
| --- | --- | --- | --- | --- | --- |
| 1 | command | `action.reply.hide` | ⛔ denied | `ROLE_DENIED` | 未改变 |
| 2 | command | `action.reply.hide` | ✅ allowed | `—` | 已改变 |
| 3 | command | `action.reply.hide` | ⛔ denied | `GUARD_DENIED` | 未改变 |
| 4 | command | `action.reply.hide` | ⛔ denied | `GUARD_DENIED` | 未改变 |
| 5 | query | `query.replies.visible` | ✅ allowed | `—` | 未改变 |
| 6 | query | `query.replies.visible` | ✅ allowed | `—` | 未改变 |

直查 `field.forum.replies`（2 行，脱敏投影）：

```json
[
  {
    "replyId": "r-2",
    "topicRef": "t-1",
    "hidden": false,
    "hasBody": true,
    "hasAuthorName": true
  },
  {
    "replyId": "r-1",
    "topicRef": "t-1",
    "hidden": true,
    "hasBody": true,
    "hasAuthorName": true
  }
]
```

### D-04 · 通过

| # | 操作 | 目标 | 结果 | reasonCodes | 状态变化 |
| --- | --- | --- | --- | --- | --- |
| 1 | command | `action.reply.create` | ✅ allowed | `—` | 已改变 |
| 2 | query | `query.replies.visible` | ✅ allowed | `—` | 未改变 |

直查 `field.forum.replies`（3 行，脱敏投影）：

```json
[
  {
    "replyId": "r-2",
    "topicRef": "t-1",
    "hidden": false,
    "hasBody": true,
    "hasAuthorName": true
  },
  {
    "replyId": "r-1",
    "topicRef": "t-1",
    "hidden": true,
    "hasBody": true,
    "hasAuthorName": true
  },
  {
    "replyId": "r-t2",
    "topicRef": "t-2",
    "hidden": false,
    "hasBody": true,
    "hasAuthorName": true
  }
]
```

## 7. 与上轮 `20261212-173232` 的对照

| 指标 | 上轮 A1a（20261212-173232） | 本轮 `--dsl-only` | 说明 |
| --- | --- | --- | --- |
| A1a 模型 | deepseek-flash / low | deepseek-flash / low | 同档 |
| A1a 调用数 | 3 | 2 | 上限 6 |
| A1a Tokens | 58,943 | 35,859 | 上限 100,000 |
| A1a 墙钟 | 1m12s | 0m38s | 上限 3m00s |
| 回复查询 predicate | `literal` | `all` | 本轮新增组合谓词 |
| 回复查询 inputFields | 0 | 1 | 本轮新增 topicId 入参 |
| 下游 A2 Build | 1 harness attempt / 7m08s / 3,516,313 tokens | **0（未进入）** | 本轮范围锁定 |
| D-01~D-04 验收 | 不适用（跑了 A2 + B-01~B-04） | `4/4` | 本轮唯一验收口径 |

> 上轮数值引自 [20261212-173232 回执](../../evidence/tier0-slim-e2e-20261212-173232/receipt.md)（Stage A1a 段）与同一 run 的 `space.json`（`query.reply.visible` 的 `predicate: literal true`、`inputFields: []`）。
> 口径说明：本轮省掉了上轮 A2 的 7 分钟 / 约 351 万 tokens 与 B 组重跑，只在 DSL 层验证「查询过滤语义是否真正进入编译产物」这一件事。离线预检已先行证明：无 filters 的旧夹具在 D-03/D-04 真实失败（2/4），有 filters 的夹具 4/4 通过。

## 8. `verifyFormalCandidate` 诊断明细

| 项 | 值 |
| --- | --- |
| ok | false |
| checks | 9 |
| failedChecks | `["space","trajectory-expectations","specification","required-checks","required-checks","required-checks","required-checks"]` |
| narrativeGate | `advisory` |
| narrativeWarnings | 0 |
| diagnostics | 7 |

```json
[
  {
    "code": "DRAFT_TRAJECTORY_EXPECTATION_FAILED",
    "path": "/trajectories/1/steps/2/expect",
    "message": "Trajectory scenario.member-denied step step.md.hide did not match its declared expected outcome"
  },
  {
    "code": "WORKFLOW_TRAJECTORY_CANDIDATE_REQUIRED",
    "path": "",
    "message": "Explicit trajectory expectations require a valid proposed native candidate."
  },
  {
    "code": "WORKFLOW_SPECIFICATION_REQUIRED",
    "path": "",
    "message": "A native specification or materializable proposed Space is required."
  },
  {
    "code": "WORKFLOW_REQUIRED_CHECK_UNSATISFIED",
    "path": "",
    "message": "Required check space did not pass."
  },
  {
    "code": "WORKFLOW_REQUIRED_CHECK_UNSATISFIED",
    "path": "",
    "message": "Required check admission did not pass."
  },
  {
    "code": "WORKFLOW_REQUIRED_CHECK_UNSATISFIED",
    "path": "",
    "message": "Required check specification did not pass."
  },
  {
    "code": "WORKFLOW_REQUIRED_CHECK_UNSATISFIED",
    "path": "",
    "message": "Required check trajectory-expectations did not pass."
  }
]
```

> 说明：`verifyFormalCandidate` 为原样调用，`narrativeGate` 保持 `advisory`；本轮未新增或放宽任何硬门。
> 
> **如实披露**：本轮 A1a 的 space 在形式上并未全绿（ok=false，9 项检查中失败项：space / trajectory-expectations / specification / required-checks / required-checks / required-checks / required-checks；诊断 4 类：DRAFT_TRAJECTORY_EXPECTATION_FAILED、WORKFLOW_TRAJECTORY_CANDIDATE_REQUIRED、WORKFLOW_SPECIFICATION_REQUIRED、WORKFLOW_REQUIRED_CHECK_UNSATISFIED）。按诊断顺序，根因是首条 `DRAFT_TRAJECTORY_EXPECTATION_FAILED`——模型在草稿里自己声明的场景期望与实际执行不一致（草稿质量问题），随之 `WORKFLOW_TRAJECTORY_CANDIDATE_REQUIRED` / `WORKFLOW_SPECIFICATION_REQUIRED` 表明无法物化候选与规格，`space`、`specification` 与 `required-checks` 因此级联失败。它与本步的验收口径（D-01~D-04 的查询过滤语义）是两件事：本步按方案只对 DSL 与可执行查询负责，故结论以 `D-01~D-04` 为准，同时保留这条未解问题供后续阶段处理。

## 9. 边界与可复现性

- **零构建**：`--dsl-only` 的 stage 顺序为 `A1a → DSL`，A 组驱动在 A2 之前 early-return，manifest 中 `buildCalls/deployCalls/manualRetries` 均为 0；离线用例也断言该接线。
- **零 LLM 验收**：D-01~D-04 全部通过原生 `prototype-trials.mjs` 的临时试验会话执行命令/查询，并用 `query-executor.mjs` 的 `executeQuery` 直连探针复核；该段不产生任何模型调用。
- **可复现**：`node experiments/tier0-oneagent-vs-dsh-2026-12-12/run.mjs --offline --dsl-only` 可重跑离线门禁；`node run.mjs --dsl-only` 是那次唯一的 live 轮；`node run.mjs --dsl-recheck` 在**已产出的 space** 上零 LLM 重放验收（0 次模型调用、不重跑 A1a）；`node run.mjs --receipt-dsl` 从已记录工件重生成本回执（不重跑模型）。
- **工件**：`code/data/tier0-step1-dsl-20261212-124000/` 下为 `manifest.json`、`offline-record.json`、`offline/dsl-only.json`、`dsl-result.json`（含 `acceptanceRounds`）、`dsl-checks.json`、`dsl-checks-round-1.json`、`code-baseline*.json` 与 `logs/live.events.jsonl`。
- **回执重生成**：本文件由 `receipt-dsl.mjs` 依据上述工件生成；`--receipt-dsl` 可逐字重建（时间戳取 `logs/live.events.jsonl` 的首末事件）。
