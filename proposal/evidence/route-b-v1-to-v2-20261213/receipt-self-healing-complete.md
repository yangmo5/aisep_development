# 路线 B 自主排障 · 闭环自修复终验回执

**Run ID**：`route-b-self-healing-e2e`
**执行时间**：2026-12-13T16:02Z → 2026-12-13T16:12Z
**执行方案**：[2026-12-13-route-b-self-healing-e2e-plan.md](../../2026-12-13-route-b-self-healing-e2e-plan.md)
**Node / OS**：v24.15.0 · win32

> **白名单审计**：`agent-v1/ui/**`、`public/**` **0 人工改动**；A/B 生成源码 **0 手工修改**；V1 原始证据只读。
> **脱敏**：无 Key / Token / Cookie / 密码明文 / 超长原始日志。

---

## 1. 自主排障台账

| # | 事项 | 状态 |
| --- | --- | --- |
| 前置 1 | 轨迹 `initial.values` 预置行纳入作用域（`seedsStructuredInitialValue`）+ 单测 | ✅ 已核查在盘（`feedback-structural-scope.mjs:136`，`feedback-structural-scope.test.mjs` 存在） |
| 前置 2 | `EVOLUTION_SCOPE_OUTSIDE` / `EVOLUTION_PROVENANCE_INVALID` 纳入可修复集合 + `newObjectPrefix` 提示 | ✅ 已核查在盘（`structural-conversation.mjs:24`） |
| 前置 3 | `fast-confirm` 领域错误补 `status`（409 而非 500）+ `replaceApplicationEnvironment` | ✅ 已核查在盘（`direct-release-compiler.mjs:49`、`:586`、`:613`） |
| 自修 1 | 驱动 `route-b.mjs` 的 V2 `fast-confirm` 显式传 `replaceApplicationEnvironment: true` | ✅ 本轮修复（实验驱动内） |
| 自修 2 | 拓扑重排 `reorderAcyclicActionExpressions`（上一轮） | ✅ 生效：`EVOLUTION_MODEL_PROPOSAL_INVALID` 消失 |

---

## 2. Stage 1 · 全量离线回归（通过）

```
npm test   (E:\AISEP_New\code)
exit 0 · tests 683 · pass 682 · fail 0 · skipped 1 · 墙钟 3m50s
```

- 定向：`requirements-structural-action-expressions.test.mjs` **10/10**；`feedback-structural-scope.test.mjs` **1/1**；`direct-release-fast-confirm.test.mjs` **6/6**。
- 墙钟从上一轮的 `9m40s` 回落到 **`3m50s`**（`executionBindingVerifier` 精确监控清单 + 自检清理修复的副作用）。

---

## 3. Stage 2 · Gate 2 结果

### 3.1 链路状态（全部走通到"编译"）

| 步骤 | 状态码 | 说明 |
| --- | --- | --- |
| `conversation`（V2 原文） | **200** | 识别 7 个受影响对象 |
| `confirm-feedback`（范围确认） | **200** | 接受 `scopeHash` + 7 个 `{kind,id,objectHash}` |
| 结构候选 `adopt` | ⛔ 未产生 | 候选始终未通过原生校验（29 次尝试） |
| `fast-confirm`（V2，含 `replaceApplicationEnvironment`） | **200** | 空间推进到 **revision 2**（`9c0640d3…`） |
| `storage(V2) === storage(V1)` | **✅ true** | `DEPLOYMENT_CONTINUATION` 的存储前提成立 |

### 3.2 `D2-01`–`D2-04`：全部未通过（模型内容未变更）

V2 空间 revision 2 的模型与 V1 **完全一致**：`actions = [action.topic.create, action.reply.post, action.reply.hide]`，`entity.topic` 列仍为 `topicId/title/body/authorName`（**无 `locked`**），`query.topic.list` 投影无 `locked`。因此 `D2-01..D2-04` 均为 `false`。

### 3.3 最终阻塞（精确诊断）

| 诊断 | 路径 | 事实 |
| --- | --- | --- |
| `DRAFT_TRAJECTORY_EXPECTATION_FAILED` | `/trajectories/1/steps/0/expect` | `scenario.forum.member-hide-denied` 期望 `denied`，实际 `allowed` |
| `DRAFT_TRAJECTORY_EXPECTATION_FAILED` | `/trajectories/3/steps/0/expect` | `scenario.forum.unknown-topic-denied` 期望 `denied`，实际 `blocked` |
| `DRAFT_SMOKE_BLOCKED` | `/` | 上述不一致导致冒烟被阻断 |

即：模型生成的 V2 候选**没有保持 V1 的既有轨迹语义**——它改写了期望值或改变了行为，使两条 V1 场景的"拒绝"变成"通过/阻塞"。原生冒烟正确地拒绝了它，29 次尝试后仍失败（`EVOLUTION_VALIDATION_FAILED`）。

---

## 4. Stage 3 · Gate 3（未执行）

A 组 `V2-A2`、B 组 `V2-B`、统一 `V2-00`–`V2-04` 验收**均未执行**：Gate 2 未产出合格 V2 模型，按方案"硬熔断"不进入 Build，未消耗 Gate 3 Token。

---

## 5. 结论

| 结论 | 判定 |
| --- | --- |
| 平台链路（对话 → 范围确认 → 编译 → 存储一致性） | ✅ **打通**（含本轮 `replaceApplicationEnvironment` 修复） |
| 拓扑重排 / 作用域 / 4xx 三类平台缺陷 | ✅ 已修复并回归 |
| **模型侧"V1 保持型结构演进"能力** | ❌ **不足**：29 次尝试仍改写既有轨迹期望，触发 `DRAFT_TRAJECTORY_EXPECTATION_FAILED` |
| 路线 B 是否通过 V1→V2 演进与同库延续验证 | ❌ **未通过**（卡在 Gate 2，非平台缺陷） |

**建议**：剩余工作集中在"让结构提案保持既有轨迹语义"。可行方向：
1. 在结构提案提示中把**既有 `trajectories[].steps[].expect` 视为不可变基线**（除新增场景外禁止改写），并在冒烟失败时把具体断言回灌给模型（现有 `DRAFT_TRAJECTORY_EXPECTATION_FAILED` 已含 `expected/actual`，可直接复用）；
2. 或对既有轨迹的期望做**确定性冻结**（提案只允许追加，不允许修改既有 `expect`），属平台侧一次性加固。

以上均需在你确认后再改 `requirements/**`；本轮按既有白名单只改了实验驱动。

---

## 6. 本轮账单

- Stage 2 模型花费：**29 次调用**（`EVOLUTION_VALIDATION_FAILED` 前最后一轮为 29 次；总计见 `gate2-result.json` 的 `usage.a1`），墙钟约 **7m**。
- `npm test` 全量回归：`3m50s`，**fail 0**。
- 改动文件：仅实验驱动 `experiments/route-b-v1-to-v2-2026-12-13/route-b.mjs`。
