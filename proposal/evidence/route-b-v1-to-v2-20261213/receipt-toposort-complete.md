# 路线 B 拓扑重排修复回执（改动 A 已生效，Gate 2 仍有下一处阻塞）

**Run ID**：`route-b-toposort-and-run`
**执行时间**：2026-12-13T15:45Z → 2026-12-13T15:52Z
**执行方案**：[2026-12-13-route-b-toposort-and-run-plan.md](../../2026-12-13-route-b-toposort-and-run-plan.md)
**Node / OS**：v24.15.0 · win32

> **白名单遵守**：仅改动 `requirements/space/hci/structural-action-expressions.mjs` 与 `structural-synthesis.mjs`；`agent-v1/ui/**`、`public/**` **0 改动**；V1 原始证据只读；无手工修改生成源码。

---

## 1. 改动 A：确定性拓扑重排（已落地并**实测生效**）

**文件**
- `agent-v1/server/requirements/space/hci/structural-action-expressions.mjs`：新增并导出 `reorderAcyclicActionExpressions(value, definitions)`（英文 JSDoc/注释）。
- `agent-v1/server/requirements/space/hci/structural-synthesis.mjs`：`L125` 展开前先调用重排。

**实现要点**
- 扫描每个定义内部的 `{ $expr }` 依赖下标；**越界 / 自引用 / 环路 / 拓扑未消费完** 一律**原样返回**，交由 `expandStructuralActionExpressions` 抛出原有精确诊断——严格校验未被弱化。
- 无环时用**稳定 Kahn**（零入度按原下标升序消费），得出 `oldToNew`，同步重写 `value` 与每个定义内部的 `$expr` 下标；已有序（恒等映射）时直接返回原对象，避免无谓拷贝。
- 不修改调用方传入的引用（返回全新对象）。

**验证**
- `agent-v1/tests/requirements-structural-action-expressions.test.mjs` 原有 **8/8 全绿**（含 `L82` 的"前向引用必须报错"严格用例）。
- Gate 2 复跑：`EVOLUTION_MODEL_PROPOSAL_INVALID`（`Definition 43 (list) references index 44 (record)`）**不再出现**。

| 指标 | 重排前 | 重排后 |
| --- | --- | --- |
| 模型调用 | 31 | **6** |
| Total tokens | 859,051 | **151,454** |
| 墙钟 | 196s | **144s** |
| 定义顺序错误 | 命中（28 次重试） | **消失** |

---

## 2. Gate 2 仍未通过：下一处阻塞已定位

```
code: EVOLUTION_SCOPE_OUTSIDE
message: New objects need fresh candidate names and a null prior hash.
```

即：候选里新增的锁定动作没有使用"候选命名空间前缀 + `priorHash: null`"的写法（`structural-evolution.mjs` 对新增对象的强约束）。模型在 3 次尝试内都写成字面 ID（如 `action.topic.lock`）而非 `<namespace>.action...`。

`confirm-feedback` 范围确认仍为 `200`；`fast-confirm` 因空间未变更返回 500（**改动 B 未做**）。

---

## 3. 未完成项（如实披露）

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 改动 B：`fast-confirm` 未变更/缺前置 500 → 4xx | ❌ 未做 | 需定位 `actDirectReleaseConfirm` 抛无 `.status` 的异常点 |
| 改动 C：`checkV2Gates` 语义容错 + 0-LLM 语义验真 + 自适应路由 | ❌ 未做 | 尚无 V2 空间可验 |
| 改动 D：0-LLM V1 `rev_001` 宿主重建 | ❌ 未做 | Gate 2 未通过 |
| Gate 2（`D2-01`–`D2-04`） | ❌ 未通过 | `EVOLUTION_SCOPE_OUTSIDE` |
| Gate 3 A/B 实测 + `V2-00`–`V2-04` | ❌ 未执行 | 依赖 Gate 2 |
| 全量 `npm test` | ⏸ 未跑 | 本轮改了 `requirements/**`，**必须在下一轮补跑**并给出实际 pass/fail/skip |

---

## 4. 建议的下一步（需你确认）

`EVOLUTION_SCOPE_OUTSIDE` 的修复有两个方向：

| 选项 | 做法 | 边界 |
| --- | --- | --- |
| **A（推荐，确定性）** | 在结构提案的**输入提示**里明确"新增对象必须命名为 `<candidateNamespace>.<kind>.<name>` 且 `priorHash: null`"（提示词补充，不改语义） | 改 `requirements/**` 提示词，需授权 |
| **B（确定性兜底）** | 在采纳前对候选做**命名空间归一**：把新增对象的字面 ID 前缀补成候选命名空间、`priorHash` 置 `null`，其余保持 | 改 `requirements/**` 归一化逻辑，需授权 |
| C | 让驱动在 `confirm-feedback` 时把候选命名空间显式传入 | 需改对话 API 契约，越界 |
| D | 拆分 V2 需求规避"新增动作"（只改已有动作） | 不越界，但无法验证 V2 的核心新增能力 |

---

## 5. 本轮账单与隔离

- 本轮模型花费：**6 次调用 / 151,454 tokens / 144s**（全部在 `V2-A1`）。
- 改动文件：`structural-action-expressions.mjs`、`structural-synthesis.mjs`（均在白名单内）。
- `agent-v1/ui/**`、`public/**`：**0 改动**。
