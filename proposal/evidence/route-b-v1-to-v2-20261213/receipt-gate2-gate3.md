# 路线 B · Gate 2 / Gate 3 执行回执（阶段状态）

**Run ID**：`route-b-gate2-gate3`
**执行时间**：2026-12-13T15:09Z → 2026-12-13T15:35Z
**执行方案**：[2026-12-13-route-b-gate2-gate3-plan.md](../../2026-12-13-route-b-gate2-gate3-plan.md)
**Node / OS**：v24.15.0 · win32

> **公平铁律**：`deepseek-v4-flash / low`（会话 3 次模型调用，`39,021` tokens）、`0` Multi-Agent、`0` 手动 Retry、`0` 手工修改生成应用源码；V1 原始证据未被修改。
> **脱敏**：只含结构化计数与结论，不含密钥、密码、Cookie 或原始模型输出。

---

## 0. 结论

| Gate | 状态 | 说明 |
| --- | --- | --- |
| **Gate 1.2** 离线 `DEPLOYMENT_CONTINUATION` 冒烟 | ❌ 未执行 | 需先有受认证的 `rev_002` 发布；本轮 V2 尚未成稿（见 Gate 2） |
| **Gate 2** `V2-A1` + `V2-S2` + `D2-01`–`D2-04` | ⚠️ **部分** | 演进入口已跑通、模型给出的**目标范围完全正确**，但原生流程要求**先确认结构范围**才生成候选；驱动尚未补上该确认步，`fast-confirm` 因此 500（工作空间未变更） |
| **Gate 3** A 组 `V2-A2` vs B 组 `V2-B` + `V2-00`–`V2-04` | ❌ 未执行 | 依赖 Gate 2 成稿 |

**本轮实际花费**：`3` 次模型调用 / `39,021` tokens / `30s`（全部在 `V2-A1` 会话）。未进入 Build，无 A2 成本。

---

## 1. 已完成的工程成果

### 1.1 新增驱动 `experiments/route-b-v1-to-v2-2026-12-13/route-b.mjs`
- 启动隔离 AISEP 入口（`port: 0`，动态端口），新建项目并**安装克隆的 V1 工作空间**（`space.llm.forum`，revision 1，hash `91614d18…`，2 实体 / 3 动作）；
- 通过原生入口 `POST /api/projects/:id/requirement-space/conversation` 提交**冻结 V2 原文**（SHA-256 `cb9cd1de…`）；
- 自动执行 `fast-confirm`（0 LLM）并读取空间/发布/Profile；
- 内置 `checkV2Gates(model, profile)`：`D2-01`–`D2-04` 四项硬门禁判定（字段/初始值/锁定动作/回复守卫/列表投影/存储一致性）；
- 产出 `code/data/route-b-v1-to-v2-20261213/gate2-data/gate2-result.json` 与 `gate2-events.json`。

### 1.2 两次尝试与修复
| # | 结果 | 根因 → 处理 |
| --- | --- | --- |
| 1 | 会话 200 但 `MODEL_REQUEST_FAILED` | 模型客户端的事件参数被传成函数（`events?.record is not a function`）→ 修为 `{record}` |
| 2 | 会话 200，状态 **`clarification`** | 原生流程要求先审阅并确认结构范围（`scopeProposal`），才生成结构候选；驱动未补确认步 |

### 1.3 模型对 V2 的理解（正面证据）

`scopeProposal.targets` 精确命中了 V2 需求要求的全部对象：

| target | 原生说明 |
| --- | --- |
| `field.topic.rows` | 主题记录需要新增 `locked` 字段 |
| `action.topic.create` | 新建主题时必须以 `locked = false` 构造记录 |
| `action.reply.post` | 回复守卫必须拒绝锁定主题（对所有角色），并保持未锁定主题的 V1 规则 |
| `query.topic.list` | 列表必须返回 `locked` |
| `scenario.forum.*`（3 条） | 受影响的既有场景 |

这证明"把冻结 V2 增量需求交给 One-Agent 原生演进入口"这条路径是可行的，缺的只是**范围确认 → 候选采纳**这两个原生步骤。

---

## 2. 下一步（精确到接口）

1. **补上范围确认**：以 `intent: 'confirm-feedback'` 再发一轮，字段为
   `{intent, requestId, feedbackRequestId: <turn.requestId>, expectedRevision: <working.revision>, scopeConfirmation: <确认 scopeProposal.targets>}`；
2. **采纳结构候选**：若返回 `candidateId`，以 `intent: 'adopt'` + `candidateId`（必要时带 `reviewedChanges`）采纳；
3. **再跑 `fast-confirm`**，随后执行 `D2-01`–`D2-04`；
4. Gate 1.2：用受认证的 `rev_002` 在临时克隆上验证 `DEPLOYMENT_CONTINUATION` 接管同一 `application.sqlite`；
5. Gate 3：A 组 `V2-A2`（复用 A-lite build/deploy 路径）+ B 组适配器 + 统一 `V2-00`–`V2-04` 验收。

另需修复一个**真实缺陷**：当工作空间未变更时 `fast-confirm` 返回 **HTTP 500**（应为可读的 4xx 诊断），已记录待修（属需求侧 API 的健壮性问题，按隔离铁律本轮不擅自改动 `requirements/**`）。

---

## 3. 隔离与回归

| 目录 | 文件数 | 今日修改 |
| --- | --- | --- |
| `agent-v1/server/requirements` | 235 | **0** |
| `agent-v1/ui` | 150 | **0** |
| `public` | 6 | **0** |

- 本轮**未改动** `code/agent-v1/**`（只新增实验驱动 `experiments/route-b-v1-to-v2-2026-12-13/route-b.mjs`），因此未重跑 `npm test`；上一轮全量回归为 **680 tests / 679 pass / fail 0**。
- V1 原始证据（A 组项目、B 组应用与库）**只读**；所有操作在 `code/data/route-b-v1-to-v2-20261213/` 的克隆与隔离 data root 上完成。
