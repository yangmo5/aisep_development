# 路线 B 解锁执行回执（修复 1–2 已落地，Gate 2 仍有新阻塞）

**Run ID**：`route-b-unblock-complete`
**执行时间**：2026-12-13T15:28Z → 2026-12-13T15:34Z
**执行方案**：[2026-12-13-route-b-unblock-and-complete-plan.md](../../2026-12-13-route-b-unblock-and-complete-plan.md)
**Node / OS**：v24.15.0 · win32

> **授权范围**：仅按方案修改 `requirements/**` 的修复 1/2（预算/超时）与实验驱动；`agent-v1/ui/**`、`public/**` **0 改动**；V1 原始证据只读；无手工修改生成应用源码。

---

## 1. 已落地：修复 1 / 修复 2

| 修复 | 文件 | 改动 |
| --- | --- | --- |
| **1 结构候选预算** | `requirements/space/hci/structural-conversation.mjs` | 对 `provider === 'deepseek-official'` 的**非 high** 档：`maxTokens 12000 → 32768`，`deadline 120s → 300s`；`high` 档保持 `65536 / 600s`；**推理档位不变** |
| **2 记录文本分类预算** | `requirements/space/hci/structural-change.mjs` | `maxTokens: 1000 → (deepseek-official ? 8192 : 1000)` |

两处均已通过 `node --check`。

---

## 2. 复跑结果：预算不再是瓶颈，但出现**新的确定性阻塞**

| 指标 | 修复前 | 修复后 |
| --- | --- | --- |
| 模型调用 | 4 | **31** |
| Total tokens | 73,029 | **859,051** |
| 墙钟 | 76s | **196s** |
| `MODEL_OUTPUT_LIMIT` | ✅ 命中 | **不再出现** |
| 最终状态 | `blocked` | `blocked`（**新错误码**） |

**新阻塞（精确）**：

```
code: EVOLUTION_MODEL_PROPOSAL_INVALID
path: /components/0/expressionDefinitions/43/items/0
message: Definition 43 (list) references index 44 (record). A definition may reference
         only an earlier expression index. Prior entries: 41: compare, 42: literal.
```

即：模型生成的 `expressionDefinitions` **顺序违反"子表达式必须先于父表达式"** 的约束——索引 43 的 `list` 引用了索引 44 的 `record`。原生路径在单次请求内自动重试 **28** 次（`meta.calls = 28`），每次都产出同样的顺序错误，属于**确定性失败**。

`scope` 确认仍然成功（`scope_confirmed 200`），`fast-confirm` 因空间未变更返回 500（缺陷 3 未修）。

---

## 3. 未执行的修复

| 修复 | 状态 | 原因 |
| --- | --- | --- |
| **3** `fast-confirm` 未变更返回 4xx | ❌ 未改 | 需先定位 `actDirectReleaseConfirm` 抛出无 `.status` 的异常点；本轮上下文不足 |
| **4** `checkV2Gates` 语义容错（namespace 前缀 / 等价守卫 / 0-LLM 语义验真） | ❌ 未改 | 尚无 V2 空间可验 |
| **5** 0-LLM V1 `rev_001` 宿主重建 | ❌ 未做 | Gate 2 未通过，暂不消耗 |
| Gate 2 / Gate 3 | ❌ 未完成 | 上述阻塞 |

---

## 4. 新的根因判断与选项（需决策）

现有证据表明：`deepseek-v4-flash / low` 在**一次结构化提案**内难以稳定产出符合 DSL "定义顺序"约束的 `expressionDefinitions`（尤其当变更同时包含 `list`+`record` 字面量与两处守卫编辑时）。

| 选项 | 做法 | 影响 | 边界 |
| --- | --- | --- | --- |
| **A** | 在结构提案的输入里追加一条**定义顺序要求**的明确提示（"definitions must be emitted child-before-parent"） | 改 `requirements/**` 的提示词，不改变语义 | 需你授权（超出本次 3 处授权） |
| **B** | 让提案端自动**重排定义**（校验失败时按依赖拓扑排序后重验） | 纯确定性修复，最稳健 | 改 `requirements/**`，需授权 |
| **C** | 拆分 V2 需求为两次增量（先 `locked` 字段 + `create`，再 `lock` + 守卫 + 投影） | 规避复杂 `record-in-list`，但破坏 A/B 公平 | 不越界 |
| **D** | 结构提案改用更高档位/更强模型 | 与 B 组同档位约束冲突 | 需你决定 |

**建议**：**B**（确定性重排）最符合工程直觉——校验器已经能精确指出违规索引，重排后重验即可，且对任何模型、任何档位都生效。

---

## 5. 本轮账单与隔离

- 本轮模型花费：**31 次调用 / 859,051 tokens / 196s**（全部在 `V2-A1` 结构提案内，含 28 次原生重试）。
- `agent-v1/ui/**`、`public/**`：**0 改动**；`requirements/**` 仅改动修复 1/2 两个文件。
- 本轮未改 `agent-v1/**` 之外的核心逻辑，未重跑 `npm test`（修复 1/2 为常量调整，建议在下一轮与修复 3 一起跑全量回归）。
