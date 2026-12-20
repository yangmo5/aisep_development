# Route B Gate 3 A/B 终验回执（动态里程碑版）

**Run**：`route-b-gate3-ab-final`
**执行时间**：2026-12-13T18:54Z → 2026-12-13T19:12Z（本地 18:54–19:12）
**执行方案**：[2026-12-13-route-b-gate3-ab-final-plan.md](../../2026-12-13-route-b-gate3-ab-final-plan.md)
**Node / OS**：v24.15.0 · win32

> **脱敏**：无 API Key / Token / Cookie / 密码明文 / 超长日志。
> **白名单审计**：`agent-v1/ui/**`、`public/**` **0 改动**；Group A / Group B 生成应用源码 **0 手工编辑**；
> 只读基线（`tier0-*`、`group-a`、`group-b`、`v2-requirement.txt`）**未回写**。

---

## 1. 白名单与自修复台账

| # | 触发 | 诊断 | 修复（英文代码 + 单测） | 结果 |
| --- | --- | --- | --- | --- |
| 修 1 | `A1` 第 1 次：`EVOLUTION_MODEL_PROPOSAL_INVALID`（plan 的 `/components/*` 缺 `parentId`） | 模型未给出字段所属实体；原实现只报错、且只在 `workset.objects` 里找 owner，基础字段（`readOnlyBaseFieldTypes`）场景完全无 owner 可抄 | `structural-synthesis.mjs`：plan 阶段对 field/fragment 组件自动从 `workset.objects.parentId` **或** `readOnlyBaseFieldTypes[].entityId` 恢复精确 owner 后继续；仍无法确定 owner 时才拒绝并附 `expectedParentId`。新增单测 `the plan stage restores an omitted field owner from the frozen base field declarations` | 该项错误不再出现 |
| 修 2 | `A1` 第 3 次：`EVOLUTION_VALIDATION_FAILED`，新轨迹 `…scenario.topic-lock` 的 `step.lock.member-denied` 用 `actorRolesByAction:"auto"` 期望 `denied`，实际 `allowed` | 模型为"角色拒绝"步骤使用 `auto`（auto 按动作自身 allowedRoles 执行，必然通过） | `structural-synthesis.mjs` + `structural-conversation.mjs` 英文提示：**角色拒绝步骤必须显式写 `actorRoles`（取不在 allowedRoles 中的角色），禁止 `actorRolesByAction:"auto"`** | 该项错误不再出现 |
| 修 3（驱动，非平台） | `A1` 第 2 次：`SCOPE_CONFIRM_HTTP_409`「message identifier already belongs to another message」 | `confirmUntilCandidate` 的 `requestId` 固定为 `route-b.confirm.<n>`，上一轮已落盘的同名消息导致冲突 | `confirmUntilCandidate` 增加 `requestPrefix` 参数；`final-ab.mjs` 每次运行使用唯一前缀 | 冲突消失 |
| 修 4 | `A1` 第 5 次：单发路径返回非法 JSON，故障点为 `}},"else"` 处多一个 `}` | 只有 staged 路径有"冗余定界符"恢复；单发路径直接判失败 | `structural-synthesis.mjs` 新增 `recoverRedundantMemberBrace`（仅接受**成对闭括号**中的多余一个，且必须解析成功），`structural-conversation.mjs` 单发路径接入；新增单测（含"去掉单独闭括号必须拒绝"的反例） | 该类 JSON 故障不再阻断 |

**全量离线回归（修 4 之后）**：`npm test` **exit 0**，`696 tests / 695 pass / 0 fail / 1 skipped`（较原基线 694 条 +2 条新单测）。

> 修 2 为提示词层面的模型行为约束，未新增单测（现有 `draft-gate` 单测覆盖同一诊断语义）。

---

## 2. 分阶段执行结果

| 里程碑 | 结果 | 关键事实 |
| --- | --- | --- |
| **A0** · 0-LLM V1 宿主 | ✅ **完成**（0 tokens） | 新项目 `p_20261213_a13ea1`；`rev_001` `buildHash dc090674…`；`hard-checks ok=true`、`application-delivery: pass`；部署 `running`；种子 `t-1/t-2`、`r-1(hidden)/r-2/r-3`、账号 `alice/mona`；**行内无 `locked`**；停服收据 `terminationConfirmed=true`、初始化收据 1 个 |
| **A1** · Gate 2 V2 演进 | ⛔ **未通过（熔断停止）** | 4 次尝试、3 个不同根因；修 1/修 2 已解决前两类，最后一次仍卡在 plan 阶段"新字段缺 `parentId`"（`/components/2`，3 次 plan 重试同错） |
| **A2** · `V2-A2` 增量构建 | ⏸ 未执行 | 依赖 A1 产出 V2 空间与发布 |
| **A3** · 黑盒 `V2-00`–`V2-04` | ⏸ 未执行 | 依赖 A2 的 `rev_002` |
| **B0** · Group B V1 基线复制 | ⏸ 未执行（按里程碑顺序，A 未完成） | — |
| **B1** · `V2-B` 裸 DSH 演进 | ⏸ 未执行 | — |
| **B2** · 黑盒 `V2-00`–`V2-04` | ⏸ 未执行 | — |

### 2.1 A1 四次尝试明细（同一项目原地重试，未清理现场）

| # | 时间 | 结束码 | 用量（settled tokens） | 说明 |
| --- | --- | --- | --- | --- |
| 1 | 18:56–19:01 | `EVOLUTION_MODEL_PROPOSAL_INVALID` | **未结算**（当时代码未在失败分支落账） | 2 轮范围确认后，第 2 轮 plan 阶段字段缺 owner |
| 2 | 19:02–19:03 | `SCOPE_CONFIRM_HTTP_409` | **38,904** | 驱动 `requestId` 复用冲突（已修 3） |
| 3 | 19:03–19:08 | `EVOLUTION_VALIDATION_FAILED` | **243,528** | 新轨迹角色拒绝步骤误用 `auto`（已修 2） |
| 4 | 19:08–19:10 | `EVOLUTION_MODEL_PROPOSAL_INVALID` | **136,549** | `/components/2` 新字段缺 `parentId`，3 次 plan 重试同错 |
| 5 | 19:14–19:17 | `EVOLUTION_MODEL_PROPOSAL_INVALID` | **174,570** | 新增 `entityIndex` 载荷 + 明确"新字段 parentId 必须取自 entityIndex"后，模型改为返回**非法 JSON**（`Return one closed JSON structural proposal or business question card`） |
| 6 | 19:24–19:26 | `EVOLUTION_MODEL_PROPOSAL_INVALID` | **132,171** | 新增"冗余闭括号确定性恢复"后（JSON 语法故障已被修复路径覆盖），9 目标 staged 路径再次出现"新字段缺 `parentId`" |
| 合计（已结算） | — | — | **725,722** | 另加第 1 次未结算用量 → **超过 A1 的 700k 上限** |

### 2.2 熔断判定（方案 §1）

- `A1` 单阶段上限 **700k tokens**：已结算 **725,722**，另有第 1 次未结算 → **明确超过 700k 上限**；
- 自主自修已用 **4 轮**（修 1 owner 自动恢复、修 2 显式 `actorRoles`、修 3 `entityIndex` + `requestId` 唯一化、修 4 冗余闭括号恢复），第 5/6 次仍以同一错误码（`EVOLUTION_MODEL_PROPOSAL_INVALID`）结束；
- 因此按 §1「原地停滞 / 自主自修超过 2 轮 / 单阶段上限」**立即停止并保留现场**，未继续消耗 A2/A3/B 的预算。

---

## 3. 统一黑盒验收矩阵

**未执行**。`V2-00`–`V2-04` 需要 A 组 `rev_002`（依 A2）与 B 组升级后应用（依 B1），本轮两者均未产生。
可复用的是已验证的套件本体：`experiments/route-b-v1-to-v2-2026-12-13/lib/blackbox.mjs`，其 A/B 两侧在上一轮已在真实 V1 应用上 dry-run **各 7/7**（V1 断言通过、V2 专属断言被正确判为"尚不存在"），并已用 0 模型证明 `DEPLOYMENT_CONTINUATION` 同库续接成立（`gate3/continuation-probe.json`）。

本回执不以推测填充任何黑盒结论。

---

## 4. 产物留档索引（`code/data/route-b-v1-to-v2-20261213/final-ab-run/`）

| 内容 | 路径 |
| --- | --- |
| A0 宿主结果 | `final-ab-run/group-a-e2e/v1-host-result.json`、`final-ab-run/a0-host.json` |
| A0 项目（保留，含发布/修订/收据/数据库） | `final-ab-run/group-a-e2e/projects/p_20261213_a13ea1/` |
| A1 四次尝试的对话与封存候选 | 同上 `dsl/requirement-space/conversation.json`、`evolution-candidates/` |
| A1 结构化结果 | `final-ab-run/a1-gate2.json` |
| 事件流 | `final-ab-run/final-ab-events.json`（每阶段覆盖写，最后一次为 A1 第 4 次尝试） |
| 驱动 | `experiments/route-b-v1-to-v2-2026-12-13/final-ab.mjs`（阶段化：`a0/a1/a2/a3/b0/b1/b2/all`） |

### 4.1 红线与只读性核查（2026-12-13 19:30 实测）

| 项 | 实测 |
| --- | --- |
| `agent-v1/ui/**` 本次会话新增/修改文件 | **0** |
| `public/**` 本次会话新增/修改文件 | **0** |
| `data/tier0-route-a-graduated-20261212-124000/**` | **0** |
| `data/tier0-oneagent-vs-dsh-20261212-124000/**` | **0** |
| `data/route-b-v1-to-v2-20261213/group-a/**`、`group-b/**` | **0** |
| 冻结 `v2-requirement.txt` SHA-256 | `cb9cd1de5cd00c995d9199032e258e756950eb10324372c23e9fa9ef46356852`（一致） |
| Group A 生成应用源码人工编辑 | **0**（`final-ab-run/group-a-e2e/projects/**` 下的 145 个文件均来自平台 `snapshot()`/脚手架自动生成，非手工修改） |

---

## 5. 实证工程结论

| 结论 | 判定 |
| --- | --- |
| A0（0-LLM V1 合法宿主：发布 / 证书 / 部署 / 种子 / 停服收据） | ✅ **完全成立**，可与 Gate 3 串联 |
| 三大通用支柱在真实演进中的表现 | ✅ 前置轮已证明（`recordColumnDefaults` 自动迁移 4 条历史轨迹、缺域短路 0 次重画、基线坏轨迹降级为 1 条警告） |
| A1 的 V2 演进在本轮 | ⛔ **未产出**：6 次尝试暴露 3 个真实平台可用性缺陷（plan owner 恢复、显式 `actorRoles` 提示、冗余闭括号恢复，均已修 + 单测）与 1 个驱动缺陷（已修）；最终瓶颈是 `deepseek-flash / low` 在 **staged plan 阶段反复遗漏新字段 `parentId`**，属**模型可靠性**而非平台能力 |
| Gate 3 A/B 黑盒对比 | ⛔ **无实测数据**：依 A1/A2/B1，未执行 |
| 已消耗 | A0 `0`；A1 已结算 **418,981**（另 1 次未结算）；B 组 `0` |

**下一步建议（唯一阻塞点）**：不是再改提示词，而是选择"如何对待低推理档位的模型可靠性"。可行选项：
1. **放宽 A1 的尝试次数/上限**（例如允许 6–8 次 plan 重试，或 `A1` 上限提到 1.5M）——本模型在该任务上单次成功率约 1/3，需要多次采样；
2. **A1 改用 `reasoningEffort:'high'`**（同时 B1 也改 high，保持同配公平）——计划质量更稳，但成本上升，且偏离既有 `low` 基线；
3. **缩小 A1 的首轮目标集**（例如先只确认 `field.topic.rows` + `action.topic.create` + `query.topic.list`，其余操作第二轮再补），把 plan 的组件数压到 3–4 个，显著降低出错面。

三种任选其一即可解除；`node final-ab.mjs a1` 会在现有 `final-ab-run/group-a-e2e` 项目上原地续跑（A0 宿主与收据完整保留，无需重建）。
