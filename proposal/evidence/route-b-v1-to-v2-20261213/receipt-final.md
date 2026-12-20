# 路线 B 完整贯通 · 诊断回执（Gate 2 硬熔断）

**Run ID**：`route-b-complete-run`
**执行时间**：2026-12-13T15:16Z → 2026-12-13T15:20Z
**执行方案**：[2026-12-13-route-b-complete-run-plan.md](../../2026-12-13-route-b-complete-run-plan.md)
**Node / OS**：v24.15.0 · win32

> **硬边界遵守**：`code/agent-v1/**` **0 改动**（本轮只修改实验驱动 `experiments/route-b-v1-to-v2-2026-12-13/route-b.mjs`）；V1 原始证据 100% 只读；A/B 未进行任何源码手工修改。
> **脱敏**：只含结构化计数与结论，不含密钥、密码、Cookie 或原始模型输出。

---

## 0. 结论：按方案 §2「硬熔断」停在 Gate 2

Gate 2 的**范围确认步骤已成功**，但随后的**结构候选生成在需求侧模型预算内无法完成**，命中 `MODEL_OUTPUT_LIMIT` 且重试为确定性失败。按方案要求立即停止，**未消耗任何 Gate 3 Build Token**。

| 步骤 | 状态 | 证据 |
| --- | --- | --- |
| `V2-A1` 首轮（识别目标对象） | ✅ 成功 | `clarification` + `scopeProposal`，7 个目标对象 |
| `confirm-feedback` 范围确认 | ✅ **成功**（HTTP 200） | `scopeHash 44449c82…`，7 个 `{kind,id,objectHash}` 全量接受 |
| 结构候选生成 | ❌ **阻塞** | `MODEL_OUTPUT_LIMIT`（`maxTokens 12000`、`reasoningTokens 10685`、`completionTokens 12000`、`finishReason length`） |
| `adopt` | ⏸ 未到达（无 `candidateId`） | — |
| `fast-confirm` + `D2-01`–`D2-04` | ⏸ 未到达 | 空间未变更，`fast-confirm` 返回 500（缺陷，见 §3） |
| Gate 1.2 / Gate 3 | ⏸ 未执行 | 依赖 Gate 2 成稿 |

---

## 1. Gate 2 账单（本轮）

| 项 | 值 |
| --- | --- |
| 模型调用 | **4** 次（1 次首轮识别 + 1 次结构提案 + 2 次恢复重试未产生新调用） |
| Input / Output / Cache / Total tokens | `55,430` / `17,599` / `36,864` / **`73,029`** |
| 墙钟 | `76s`（`07:16:39 → 07:17:55`） |
| 模型 / 档位 | `deepseek-flash` / `low` |
| Multi-Agent | `0` |

**三次尝试累计**：`39,021 + 71,080 + 73,029 ≈ 183,130` tokens。

---

## 2. 模型对 V2 的理解仍然正确（正面证据）

`scopeProposal` 精确列出 7 个受影响对象并经原生校验接受：

| # | target | 含义 |
| --- | --- | --- |
| 1 | `field.topic.rows` | 主题记录新增 `locked` |
| 2 | `action.topic.create` | 新建时写入 `locked=false` |
| 3 | `action.reply.post` | 回复守卫拒绝锁定主题（全角色） |
| 4 | `query.topic.list` | 列表返回 `locked` |
| 5–7 | `scenario.forum.*` | 受影响的既有场景 |

即：**需求理解、范围选择、原生确认协议全部工作正常**，唯一失败点是"把这份结构变更写成候选 JSON"的输出预算。

---

## 3. 根因与两个可选项（需人工决策，均触及硬边界）

**根因**：需求侧结构提案调用的输出上限是**硬编码 `maxTokens: 12000`**（`meta.maxTokens`），而本次 V2 变更有 4 个对象编辑 + 3 个场景，模型在 `low` 档位先花掉 `10,685` reasoning tokens，剩余不足以写完 12k 内的完整候选 → `finishReason: length`，`responseChars` 仅 4,879。重试复用同一已保存消息，预算不变，因此**确定性失败**。

| 选项 | 做法 | 代价/影响 | 是否越界 |
| --- | --- | --- | --- |
| **A. 提高结构提案输出预算** | 把结构提案的 `maxTokens` 提到 ~24k（或按对象数自适应） | 需要改 `agent-v1/server/requirements/**` | **越界**（需用户授权） |
| **B. 把 V2 拆成两次增量** | 第一次只加 `locked` + `create` 初始化；第二次加 `lock` 动作 + 回复守卫 + 列表投影 | 对 A 组更有利，破坏 A/B 公平（B 组一次拿到完整需求） | 不越界，但公平性受损 |
| **C. 提高档位** | `low → high` 给结构提案更多推理预算 | 与 B 组同档位的公平约束冲突 | 需用户决定 |

**建议**：优先 A（一次小改动即可解锁全部路线 B 验证），并在回执中记录"该预算对复杂的多对象结构变更是瓶颈"这一实测结论。

---

## 4. 另发现的需求侧缺陷（未修复，仅记录）

当工作空间**未变更**时，`POST /requirement-space/releases` 的 `fast-confirm` 返回 **HTTP 500 `internal-error`**，而不是可读的 4xx（例如 `REQUIREMENTS_WORK_STALE`）。这会让上层驱动误判为服务器故障。按硬边界本轮未改动 `requirements/**`。

---

## 5. 隔离与回归

| 目录 | 今日修改 |
| --- | --- |
| `code/agent-v1/**`（含 `requirements/`、`ui/`、`public/`、`harness/`、`core/`） | **0** |
| V1 原始证据（`tier0-route-a-graduated-…`、`tier0-oneagent-vs-dsh-…`） | **0**（只读） |

本轮未改动 `agent-v1/**`，因此未重跑 `npm test`；最近一次全量回归为 **680 tests / 679 pass / fail 0**。

---

## 6. 驱动已就绪部分（可复用）

`experiments/route-b-v1-to-v2-2026-12-13/route-b.mjs` 已完成并验证：

1. 隔离入口（`port: 0`）+ 新建项目 + 装入冻结 V1 空间；
2. 原生对话提交冻结 V2 原文；
3. **自动解析 `scopeProposal` 并构造合法的 `scopeConfirmation`（`scopeHash` + 7 个 `{kind,id,objectHash}`）并确认成功**；
4. 结构候选 `adopt` 分支（拿到 `candidateId` 即自动采纳）；
5. `fast-confirm` + `checkV2Gates()`（`D2-01`–`D2-04`）；
6. 失败诊断落盘（`gate2-result.json` / `gate2-events.json`）。

一旦 §3 的预算问题获准处理，本驱动可直接续跑到 `D2` 与 Gate 3。
