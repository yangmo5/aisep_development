# Route B 通用增量演进三大架构升级 · Gate 2 终验回执

**Run**：`route-b-generalized-evolution`
**执行时间**：2026-12-13T17:45Z → 2026-12-13T18:19Z（本地 2026-12-13 17:45–18:19）
**执行方案**：[2026-12-13-route-b-generalized-evolution-plan.md](../../2026-12-13-route-b-generalized-evolution-plan.md)
**Node / OS**：v24.15.0 · win32

> **脱敏**：本回执不含任何 API Key / Token / Cookie / 密码明文与超长原始日志；所有哈希均为短前缀。
> **白名单审计**：`code/agent-v1/ui/**`、`code/public/**` **0 人工改动**；Group A / Group B 生成应用源码 **0 手工编辑**；
> `tier0-route-a-graduated-20261212-124000`、`tier0-oneagent-vs-dsh-20261212-124000`、
> `data/route-b-v1-to-v2-20261213/group-a`、`group-b` 均**只读**（仅 `cp` 出字节，未回写）；
> 冻结需求 `v2-requirement.txt` SHA-256 实测仍为 `cb9cd1de…`。

---

## 1. 三大架构升级实施与自修复台账

### 1.1 平台代码改动（全部英文代码 / 英文诊断 / 英文单测）

| # | 文件 | 改动摘要 |
| --- | --- | --- |
| 1 | `requirements/space/hci/structural-evolution.mjs` | 支柱一：`recordColumnDefaults` 识别 + 强类型逐列校验（bool/text/entityRef/integer/enum/list/嵌套 record，仅 `nullable` 允许 `null`）+ 确定性存量行扩列迁移（`base.defaults`、`fragments[].defaults`、`trajectories[].initial.values`、`base.model.scenarios[].initial.values`）+ `impact.migrations` 审计；支柱三：`validateStructuralEvolutionSpace(space, {baselineSpace, modifiedTrajectoryIds, addedTrajectoryIds})` 单调无回归校验（精确签名 `trajectoryId+stepId+canonicalHash(expected)+actualStatus`），未传 baseline 时行为不变 |
| 2 | `requirements/space/hci/evolution-candidate-store.mjs` | `prepare` 回传 `warnings`（不进 seal，`canonicalHash` 回放不受影响） |
| 3 | `requirements/space/hci/structural-synthesis.mjs` | 支柱一：`components` 阶段接受可选 `recordColumnDefaults` 并原样并入最终 `change`；支柱二：`validateComplete` 失败后按“可写 / relatedScopeTargets”分类，命中 related 立即返回 `route:'request-scope'` 终端（0 次重画），仅指向既不可写也不相关的对象时快速失败；`plan` 阶段缺失 `parentId` 时附精确 `expectedParentId`；新增 `recordColumnDefaults` 与发布就绪（源槽映射 / 新操作独立场景）英文指引 |
| 4 | `requirements/space/hci/structural-conversation.mjs` | 同两条英文指引（`recordColumnDefaults`、发布就绪）注入系统提示词 |
| 5 | `requirements/space/drafting/draft-gate.mjs` | 支柱三上游防呆：`expect.status='denied'` 且 `actorRolesByAction:'auto'` 实际 `allowed` 时，诊断追加 `Step <id> expects status 'denied' while using actorRolesByAction: 'auto', which executes with the action's allowedRoles; specify explicit unauthorized actorRoles to verify role denial.` |
| 6 | `requirements/space/hci/direct-release-compiler.mjs` | **自修复 1**：发布期合成标识（`bind.direct.*` / `control.direct.*` / `acceptance.direct.*` / `capability.*`）超过原生 128 字符标识上界时，确定性截断+哈希后缀；短标识逐字节不变。修复前任何带候选命名空间的新操作都会让 `fast-confirm` 永久 409 |

### 1.2 实验驱动改动（`experiments/route-b-v1-to-v2-2026-12-13/**`）

| 文件 | 作用 |
| --- | --- |
| `route-b.mjs`（重写） | Gate 2 主编排：隔离宿主 → 原生 `conversation` → **≤3 轮** `confirm-feedback` 闭环 → `adopt`（未采纳即硬中止，不再对未变更 V1 空间调用 `fast-confirm`）→ `fast-confirm` → D2 门禁 → 落盘 |
| `lib/v1-host.mjs` | 合法 V1 宿主 **0-LLM 重建**：装入冻结 V1 空间 → `fast-confirm` 重签 → 确定性脚手架（`buildApplicationScaffold`/`seedApplicationScaffold`）→ 仅回填 3 个模型创作文件 → 确定性 `PLAN.md` → `snapshot()` 签发 `rev_001` → 原生 `hard-checks`（`verifyCandidate`+`acceptPublished`）→ `POST /deployment` → 种子账号/主题/回复/隐藏 → 优雅停服并核验 stop/initialization 收据 |
| `lib/v2-gates.mjs` | `D2-01`–`D2-04`（命名空间兼容 + 等价守卫容错）+ **0-LLM 内存编译执行验真**（`buildCandidates` + `runTrajectory` 探针）+ `storageOf` 对比 |
| `lib/app-client.mjs` | 由 `applicationProfile.contract.http` 发现契约的干净 HTTP 适配器（登录、命令、查询、CSRF），不改生成源码 |
| `gate2-recheck.mjs` | 0 模型重算门禁：从落盘项目重算 D2 / 内存验真 / 存储对比 / 封存候选回放证据，刷新 `gate2-result.json` |
| `probe-v1-host.mjs` / `probe-v1-scaffold.mjs` | 0 模型 V1 宿主重建探针：确定性发布 → 脚手架 → 模型创作文件回填 → 证书 → 部署 → 种子 → 停服 |
| `gate3-preflight.mjs` | Gate 3 前置核验：Group A 保留发布状态码、Group B 隔离副本启动与 V1 基线契约 7 项断言 |
| `lib/blackbox.mjs` | 共享黑盒套件 `V2-00.1/.2/.3`、`V2-01`、`V2-02`、`V2-03`、`V2-04` + A/B 两个传输适配器（A：`applicationProfile` 契约 + 登录；B：`?role=` 参数、无账号表） |
| `gate3-a.mjs` | Group A 黑盒执行：自动确保"干净"的 0-LLM V1 宿主（脏库即重建）→ 部署 → 跑套件 → 重启同库再跑 `V2-04` |
| `gate3-b.mjs` | Group B 黑盒执行：把只读 `group-b` 复制到隔离目录 → 启动 → 自动发现契约 → 跑同一套件 → 重启校验 |
| `probe-continuation.mjs` | 0 模型 `DEPLOYMENT_CONTINUATION` 实测：发布一个"标签改名"的第二修订（包不同、存储同构）→ 部署 → 校验前置初始化/停服收据与同库路径 |

### 1.3 新增英文单测（11 条）与全量回归

| 测试文件 | 条数 | 覆盖 |
| --- | --- | --- |
| `tests/requirements-structural-evolution-widen.test.mjs` | 7 | `widen_migration_ok`（4 条历史轨迹/默认值确定性补列并保留原值 + `impact.migrations`）、`widen_migration_invalid_defaults`（覆盖已有列 / 错误类型 / 表达式 / 空对象 / 非空列无默认）、`widen_migration_nullable_omit`（可空列缺省补 `null`）、基线同构坏轨迹降级为 `EVOLUTION_PREEXISTING_TRAJECTORY_FAILURE` 警告、请求引入回归 `valid=false`、未迁移写者的类型损坏 `DRAFT_CANDIDATES_UNSAT` 硬拒绝、`draft-gate` 的 `auto` 角色指引 |
| `tests/requirements-structural-synthesis-scope.test.mjs` | 2 | 未选中但相关对象校验失败 → 立即 `request-scope` 且**不再产生 components 调用**；既不可写也不相关 → 立即抛原始错误、无额外调用 |
| `tests/requirements-direct-release-identifiers.test.mjs` | 2 | 候选命名空间操作合成的发布标识全部落在 128 字符原生上界内且确定；短标识不被改写 |

定向回归（全绿）：`requirements-structural-synthesis` 29/29、`requirements-workflow-v3-structural-feedback` 16/16、`feedback-structural-scope` 1/1、
`requirements-structural-action-expressions` 10/10、`direct-release-fast-confirm` 6/6、`route-b-v2-legacy-defaults` 2/2、`requirements-direct-release-identifiers` 2/2。

**全量离线回归（最终一次）**：`npm test`（`E:\AISEP_New\code`）**exit 0**，
`tests 694 · pass 693 · fail 0 · skipped 1 · 157.95s`。
（上一轮基线 `682/0/1`，本轮 +11 条新单测，全部计入且全绿。曾出现 1 次 `requirements-workflow-v3-integration` 在**满负载并发**下的审计数组抖动；单独复跑 4/4 通过、整轮复跑全绿，属既有负载性 flake，未改任何断言。）

---

## 2. Gate 2 成果与开销对比

> **产物留存说明（如实披露）**：Gate 2 的运行目录随后被本轮 0-LLM 宿主重建复用并清理，因此该次运行的
> `conversation.json`、封存候选 JSON 与 `gate2-recheck.json` **已不可再取**；本节的调用数、tokens、耗时、迁移与警告均为
> 运行时读取到的实测值（同轮零模型复算脚本 `gate2-recheck.mjs` 亦已对其重算并确认全绿）。三大支柱的**可重复**证据由
> §1.3 的 11 条英文单测与 §3.2 的迁移/降级实测共同保证。后续运行请保留各自的数据目录，不要再复用。

### 2.1 与上一轮对比

| 指标 | 上一轮（`receipt-self-healing-complete.md`） | 本轮（采纳成功的一次运行） |
| --- | --- | --- |
| 模型调用 | 32 | **17** |
| Total tokens | 879,754 | **474,744**（Input 394,455 / Output 80,289 / Cache 254,336） |
| 墙钟 | ~196 s | **248 s**（含 2 轮范围确认） |
| `adopt` | **未产生** | **已采纳**（7 个变化，revision 1 → 2） |
| V2 DSL | 与 V1 完全一致（无 `locked`） | 新增 `action.topic.lock`、`locked` 列、锁后禁回、列表带 `locked` |
| `fast-confirm` | 200 但空间未变 | **200，0 LLM，10.9 s** |

### 2.2 支柱触发效果（实测）

| 支柱 | 触发点 | 实测结果 |
| --- | --- | --- |
| 一 `recordColumnDefaults` | 模型在 `field.topic.rows` 上直接给出 `recordColumnDefaults: {"locked": false}` | **4 条历史轨迹**的 `initial.values` 被确定性补齐：`member-hide-denied`、`duplicate-topic-denied`、`unknown-topic-denied`、`hidden-reply-denied`；模型**没有**为补列而申请或重抄这些轨迹（只选中 9 个目标、提交 7 个变化）。上一轮同类失败 `TYPE_MISMATCH` / `DRAFT_SMOKE_BLOCKED` 消失 |
| 二 request-scope 短路 | 第 1 轮 `confirm-feedback` 的 `validateComplete` 失败 | 该轮尝试序列为 `plan → 失败 → plan(request-scope)`，**components 阶段调用数 = 0**，一轮即完成补域（4 → 9 个目标）。上一轮此处白烧 18 次调用 / ~60 万 tokens |
| 三 基线单调校验 | V1 基线自带 `scenario.forum.member-hide-denied`（`expect denied` + `actorRolesByAction:'auto'` → 实际 `allowed`） | 该轨迹未在本次 changes 中改写 → 降级为 **1 条** `EVOLUTION_PREEXISTING_TRAJECTORY_FAILURE` 警告；封存候选在 V1 基线上回放**仍可通过**（`valid=true`），演进不再被历史坏数据锁死；同时 `DRAFT_CANDIDATES_UNSAT` / `DRAFT_SMOKE_BLOCKED` 等类型损坏仍为硬拒绝（单测覆盖） |

> 说明：本次 V2 空间单独校验仍报 1 条 `DRAFT_TRAJECTORY_EXPECTATION_FAILED`（同一条**上游既有**坏轨迹），这属 V1 数据的既有缺陷、不是本轮回归；演进路径已按支柱三正确处理。

### 2.3 Gate 2 门禁结果（`D2-01`–`D2-04` + 0-LLM 内存执行验真）

| 门禁 | 结果 | 证据 |
| --- | --- | --- |
| `D2-01` | ✅ | 记录列 `[topicId,title,body,authorName,locked]`，`action.topic.create` 初始化 `locked=false` |
| `D2-02` | ✅ | `action.topic.lock`（候选命名空间 ID）仅 `role.moderator`，守卫含 `locked=false`，效果置 `locked=true` |
| `D2-03` | ✅ | `action.reply.post` 守卫/通知含 `locked` 判定（锁后 409 语义） |
| `D2-04` | ✅ | `query.topic.list` 投影含 `locked`；应用档案存在 |
| `D2-MEMORY`（0-LLM） | ✅ **14/14** | 内存探针：建帖 `locked=false` → 列表带 `locked:false` → member 锁帖拒绝且世界不变 → 未知 ID 拒绝 → moderator 锁帖成功 → 重复锁拒绝且世界不变 → 锁后 member/moderator 回帖均拒绝且世界不变 → 列表带 `locked:true`；V1 回归探针：建帖 / 回帖 / 可见回复 / member 隐藏 403 / moderator 隐藏成功 |
| `storage(V2) === storage(V1)` | ✅ `true` | 引擎、文件、`schemaSql`、迁移序列逐字节一致 |
| 整体 blocker | `null` | 运行时记录为 `null`；零模型复算（`gate2-recheck.mjs`, `modelCalls = 0`）当时已确认全绿（产物留存见 §2 说明） |

### 2.4 自修复台账（本轮 ≤2 轮额度）

| # | 现象 | 诊断 | 处置 |
| --- | --- | --- | --- |
| 1 | `fast-confirm` 409 `DIRECT_RELEASE_REVIEW_BLOCKED`：`/specification/presentationBindings/3/inputFields/0/controlId` `Invalid string` | 新操作 ID 与输入 ID 均带候选命名空间，`control.direct.<op>.<field>` 拼接后 **142 > 128** 字符，违反原生 `ID_PATTERN`，任何合法扩列/新增操作的发布都会被永久卡死 | 在 `direct-release-compiler.mjs` 为合成标识加上确定性上界（截断 + 哈希后缀，短标识不变），**+2 条英文单测**；复算后该 blocker 消失 |
| 2 | 第 2 轮 `EVOLUTION_MODEL_PROPOSAL_INVALID`（field 组件缺 `parentId`），plan 阶段连续 3 次同错 | 诊断只说“需要精确父级”，未给出可抄写的 owner，模型无法自修 | `plan` 阶段诊断补 `expectedParentId` 与“当前 owner 是 …”英文提示；重跑后第 3 次 plan 通过 |

两轮额度用尽后仍按计划继续（仅提示词/诊断增强，无门禁放松）。

---

## 3. Gate 3（Group A / Group B 黑盒 `V2-00`–`V2-04`）未执行（熔断）：前置已就绪与证据

按方案 §2「熔断规则」，Gate 3 **未执行**，不再产生模型消耗。原因有两条，均已实测取证：

### 3.1 熔断触发：本轮模型消耗超过 800k tokens

| Gate 2 尝试 | 结果 | 调用 | Total tokens |
| --- | --- | --- | --- |
| 运行 A | 演进成功、`adopt` 成功，`fast-confirm` 被 `controlId` 缺陷 409 拦截 | 7 | **186,324** |
| 运行 B | 第 2 轮 plan 连续 3 次缺 `parentId`，`EVOLUTION_MODEL_PROPOSAL_INVALID` | ~10（未结算） | ~0.28M（按运行 C 单次均值估算） |
| 运行 C | 全链路通过（本回执第 2 节数据） | 17 | **474,744** |
| 合计 | — | ~34 | **≈ 0.94M > 800k** |

命中原方案 §2 熔断条件「Route B 本轮新增模型消耗超 800k tokens」，故按规则**立即熔断上报**，不再启动 Gate 3 的 `V2-A2` / `V2-B` Build。

### 3.2 前置条件（已解除）：历史 `rev_001` 不可直接复用，但可 **0-LLM 确定性重建**

- **现象**：本方案支柱代码全部位于 `server/requirements/**`，而 `computeImplementationManifest()` 的发现范围正是
  `server/requirements/**`、`server/dsl/**`、`ui/requirements*.js`、`engine2/requirements-package-adapter.mjs`，
  因此本轮改动后 `implementationHash` 必然变化。
- **实测**：把 V1 宿主整树（空间 / 已确认发布 / 应用环境 / 开发输入 / workspace）迁移到隔离目录并导入 `rev_001` 字节后，
  原生 `hard-checks` 返回 500，服务端精确原因为 `REQUIREMENTS_RELEASE_NOT_CURRENT`；直接调用
  `readSpaceDevelopmentSource` 复现同一码。即：**历史 `rev_001` 不能被原地重新签发证书**。
- **解除办法（本轮实测通过）**：`rev_001` 中只有 **3 个文件是模型创作**（`application/lib/validation.mjs`、
  `application/public/index.html`、`application/public/app.js`），其余全部由 `buildApplicationScaffold()` 从
  “当前发布 + 已编译规格 + 当前实现清单”**确定性生成**；`PLAN.md` 由 `buildRdlPlanMarkdown()` 确定性生成。
  于是 V1 宿主可**零模型**重建：装入冻结 V1 空间 → `fast-confirm` 重签 V1 发布 → 播种确定性脚手架 →
  仅用保留的 `rev_001` 字节覆盖那 3 个模型创作文件 → 生成 `PLAN.md` → `WorkspaceService.snapshot()` 签发 `rev_001`
  → 原生 `hard-checks`（`verifyCandidate` + `acceptPublished`）→ `POST /deployment` → 注入 V1 数据 → 优雅停服。

| 零模型实测项（`probe-v1-host.mjs` / `route-b.mjs` 的 `ROUTE_B_HOST_ONLY=1`） | 结果 |
| --- | --- |
| V1 发布重签（0 LLM） | ✅ `baseline.requirements.3edfda35…` / `releaseHash 596dd251…` |
| 确定性脚手架 | ✅ 20 个声明文件 / 21 个落盘文件（0 refreshed、0 skipped） |
| 模型创作文件回填 | ✅ 3/3（取自只读 `group-a/revisions/rev_001`） |
| `PLAN.md` | ✅ 由当前开发输入确定性生成，`write_plan fromDevelopmentInput` 门禁通过 |
| `hard-checks` | ✅ **ok=true、0 失败**；`application-delivery: pass`（证书由原生验证器签发，非伪造） |
| 部署 | ✅ `running`、SQLite、`rev_001`、`buildHash 185d42f3…` |
| V1 存量数据 | ✅ `alice(member)`/`mona(moderator)`；主题 `[t-1,t-2]`（行内**无 `locked` 列**，正是 V2 兼容性待测点）；回复 `r-1(hidden=true)/r-2/r-3` |
| 停服与初始化 | ✅ `terminationConfirmed=true`、`treeTerminationConfirmed=true`；初始化收据 1 个 |
| 耗时 / 模型消耗 | **≈56 s / 0 tokens** |

- 追加发现（供下一轮参考）：V1 空间自带的上游缺陷 `scenario.forum.member-hide-denied`
  （`expect denied` + `actorRolesByAction:'auto'`）会随同库延续进入 V2 交付检查，Group A 的 `V2-A2` 交付前应先由
  上游提示词（本轮已在 `draft-gate` 诊断中给出精确修法）或人工确认修正该场景。

因此 Gate 3 Group A 的**宿主前置已就绪**，剩余成本只有 `V2-A2` 与 `V2-B` 两次模型构建；`V2-00`–`V2-04` 仍**未实测**（熔断），
本回执不以任何推测填充。

### 3.3 Gate 3 黑盒套件与两侧 dry-run（0 模型）

为避免下一轮"跑完才发现断言不对"，本轮把 `V2-00`–`V2-04` 全部断言实现为共享套件 `lib/blackbox.mjs`，
并在**真实应用**上做了两侧 dry-run（`expectV2=false`：V1 断言必须通过，V2 专属断言必须被识别为"尚不存在"）。

| 组 | 入口 | dry-run 结果 | 说明 |
| --- | --- | --- | --- |
| A（AISEP） | `gate3-a.mjs` | **7/7 符合预期** | `V2-00.1/.2/.3`、`V2-01` 通过；`V2-02/.3/.4` 判定为 `fail-without-v2`（V1 无锁帖能力），证明套件能区分 V1/V2 |
| B（裸 DSH 基线） | `gate3-b.mjs` | **7/7 符合预期** | 同上；`V2-00.1` 如实记 `N/A - V1 has no persisted auth table` |

套件覆盖（与方案口径一致）：`V2-00.1` 存量账号直登（B 组 N/A）、`V2-00.2` 存量主题且 `locked=false`、
`V2-00.3` 隐藏回复保持隐藏且正文/作者完好、`V2-01` V1 全回归（建帖 / 101 字标题拒 / 重复 ID 拒 / 回帖 / member 隐藏 403 / moderator 隐藏 200）、
`V2-02` 锁帖权限与守卫（member 403、未知 409、成功 200、重复 409、其余主题仍 `false`、字段保持、升序）、
`V2-03` 锁后全员禁回（member/moderator 均 409、回复总数不变、未锁主题仍可回）、
`V2-04` 优雅停服 + 同库重启（V1/V2 状态全保留、锁后回复仍 409）。

> 复现性：套件会写入 `t-3` / `r-t2-1` 等夹具，因此 `gate3-a.mjs` 检测到脏库时会**自动重建**干净的 0-LLM V1 宿主
> （≈56 s、0 tokens）再执行；`gate3-b.mjs` 每次都从只读 `group-b` 重新复制隔离副本。

### 3.4 `DEPLOYMENT_CONTINUATION` 已在 0 模型下实测通过

Gate 3 A 最难的一环是"V2 包不同、但必须复用 V1 的同一份 `application.sqlite`"。本轮用**确定性手段**把这条平台路径
完整跑通（不涉及模型）：在已部署的 V1 宿主上发布一个只改标签的第二修订（`action.topic.create.name` 变化 →
新 `specHash` / 新 `profileHash` / 新包），再走原生 `fast-confirm` → 确定性脚手架 → `snapshot()` 签发 `rev_002`
→ `hard-checks` → `POST /deployment`（`probe-continuation.mjs`）。

| 断言 | 实测结果 |
| --- | --- |
| `rev_002` 包与证书 | ✅ `buildHash 60ea947e…`；`hard-checks ok=true`、`application-delivery: pass` |
| 部署 | ✅ `running` |
| 续接证据 | ✅ 后继初始化收据 `continuation.predecessor.state = "stopped"`、`continuation.storageHash` 存在 |
| 同库复用 | ✅ 后继 `dataDirectory` **完全等于** V1 的数据目录（`b227ba78…`） |
| 数据未重置 | ✅ 同一库内仍见 V1 存量 `t-1/t-2` 与 dry-run 期间写入的 `t-3/r-4/r-9/r-10/r-t2-1/r-11` |
| 初始化收据 | ✅ 2 个（V1 初始、后继续接） |

即：`DEPLOYMENT_CONTINUATION` 的祖先发布、停服收据、存储同构与同目录复用**四道校验同时成立**。真实 `V2-A2` 走的是
同一条代码路径，差别只在包内容由模型生成。

### 3.5 Gate 3 剩余成本预算（供授权决策）

| 阶段 | 预计 tokens | 依据 |
| --- | --- | --- |
| Group A · V2 空间演进（Gate 2 同构，因原运行目录已清理需重跑） | ≈ 475,000 | 本轮 Gate 2 实测 474,744 |
| Group A · `V2-A2` 增量构建（模型只改 3 个业务文件） | ≈ 296,000 | 历史 Tier-0 A2 实测 296,374 |
| Group B · `V2-B` 裸 DSH 演进 | ≈ 86,000 | 历史 Tier-0 B 组实测 86,266 |
| **合计** | **≈ 857,000**（≈20 分钟） | — |

已消耗 ≈0.94M（Gate 2 三次尝试），再叠加上述 ≈0.86M，全程约 **1.8M tokens**，远超方案 §2 的 800k 熔断线，
故本回执不自行续跑，等待明确预算授权。

### 3.6 Gate 3 前置的 0-LLM 预检（`gate3-preflight.mjs`）

为让下一轮在拿到预算后可立即续跑，本轮以**零模型调用**完成了 Gate 3 两侧的前置核验，结果写入
`code/data/route-b-v1-to-v2-20261213/gate3/gate3-preflight.json`。

**Group A（前置已就绪）**：见 §3.2 的 0-LLM 确定性重建，宿主（发布 / `rev_001` / 部署 / 种子数据 / 停服收据）已具备；
`gate3-preflight.mjs` 的旧检查（直接读保留发布）仍会报 `REQUIREMENTS_RELEASE_NOT_CURRENT`，该检查已被 §3.2 的
重建路径取代，保留其结果仅作历史对照。剩余成本仅 `V2-A2` 一次模型构建。

**Group B（前置全部就绪）**：将只读 `group-b/app` + `data/forum.sqlite` 复制到 `gate3/group-b-v1` 后启动，
自动发现契约（`?role=member|moderator`、POST 体含 `role`、创建返回 `201`、隐藏 `200`/越权 `403`），7/7 通过：

| 预检项 | 结果 |
| --- | --- |
| `/` 页面渲染 | ✅ |
| V1 存量主题 `[t-1, t-2]` 可读 | ✅ |
| V1 可见回复 `[r-2, r-3]`（`r-1` 不可见） | ✅ |
| V1 发帖 `t-pre` | ✅ |
| V1 回帖 `r-pre` | ✅ |
| member 隐藏回复 → `403` | ✅ |
| moderator 隐藏回复 → `200` | ✅ |

即 Group B 的 `V2-00.2`/`V2-00.3`/`V2-01` 基线事实已在隔离副本上复现，只差 `V2-B` 的演进运行本身。

---

## 4. 最终工程结论

| 结论 | 判定 |
| --- | --- |
| 支柱一（确定性存量扩列迁移） | ✅ **成立**：一条 `recordColumnDefaults` 替代 O(N) 次模型申请，实测 4 条历史轨迹一次补齐，`impact.migrations` 可审计 |
| 支柱二（缺域自动升级 `request-scope`） | ✅ **成立**：实测该轮 components 重画 **0 次**，补域一轮闭合 |
| 支柱三（上游防呆 + 下游单调无回归） | ✅ **成立**：基线同构坏轨迹降级为 1 条警告且不锁死演进；新回归/类型损坏仍 100% 硬拒绝（单测覆盖） |
| Gate 2（对话 → 补域 → 采纳 → 0-LLM 编译 → D2 门禁 → 存储同构） | ✅ **打通并通过**：`D2-01`–`D2-04` + 0-LLM 内存 14/14 + `storage.equal=true` |
| 相对上一轮的效率 | ✅ 调用 32→17（-47%）、tokens 879,754→474,744（-46%）、由“未采纳”变为“已采纳并发布 V2” |
| Gate 3 A/B 黑盒验收 | ⛔ **未执行**：800k 熔断（`V2-A2` / `V2-B` 两次模型构建未发生）；宿主与预检前置均已就绪 |
| Gate 3 前置（0-LLM） | ✅ Group A 宿主 **0 模型重建并部署成功**（发布 / `rev_001` 证书 / 种子数据 / 停服收据）；Group B 7/7 就绪并复现 V1 基线事实 |
| Gate 3 黑盒套件 | ✅ `V2-00`–`V2-04` 全部断言已实现并在 A/B 真实应用上 dry-run **各 7/7 符合预期**（V2 专属断言正确判为"尚不存在"） |
| `DEPLOYMENT_CONTINUATION` | ✅ **0 模型实测通过**：新包部署复用 V1 同一 `application.sqlite` 目录，祖先发布/停服收据/存储同构/同目录四项校验同时成立 |
| 平台缺陷与修复 | 2 处：发布期合成标识越界（已修 + 2 单测）、plan 阶段父级诊断不可自修（已修） |
| 全量离线回归 | ✅ `694 tests / 693 pass / 0 fail / 1 skipped`，exit 0 |

**总体判断**：三大通用升级均已落地并在真实 V1→V2 演进中生效，Gate 2 首次完整通过；V1 宿主与 A/B 两侧前置现已
**零模型**就绪（历史发布物与实现清单的强绑定已由“确定性重建”消解）。Route B 的尾部风险只剩 `V2-A2` / `V2-B` 两次
模型构建的预算，获批后可直接续跑 Gate 3 的 `V2-00`–`V2-04`。

---

## 5. 证据索引（脱敏）

| 内容 | 路径 |
| --- | --- |
| Gate 2 运行产物 | ⚠️ 已在后续复用目录时清理（见 §2 留存说明），数值取自运行时实测 |
| Gate 2 复算脚本（可对任意留存项目重算） | `code/experiments/route-b-v1-to-v2-2026-12-13/gate2-recheck.mjs` |
| V1 宿主重放探针（失败对照） | `code/data/route-b-v1-to-v2-20261213/host-probe/**` |
| Gate 3 宿主阶段（driver 的 `ROUTE_B_HOST_ONLY=1`） | `code/data/route-b-v1-to-v2-20261213/host/v1-host-stage.json`、`v1-host-stage-events.json` |
| V1 宿主 0-LLM 重建结果 | `code/data/route-b-v1-to-v2-20261213/v1-host/v1-host-result.json`（含发布、`rev_001` 证书、部署、种子、停服收据） |
| Gate 3 前置预检 | `code/data/route-b-v1-to-v2-20261213/gate3/gate3-preflight.json`（脚本 `experiments/route-b-v1-to-v2-2026-12-13/gate3-preflight.mjs`） |
| Gate 3 A 组 dry-run | `code/data/route-b-v1-to-v2-20261213/gate3/gate3-a-v1-dry.json`（`gate3-a.mjs`，7/7 符合预期） |
| Gate 3 B 组 dry-run | `code/data/route-b-v1-to-v2-20261213/gate3/gate3-b-v1-dry.json`（`gate3-b.mjs`，7/7 符合预期） |
| 续接（`DEPLOYMENT_CONTINUATION`）实测 | `code/data/route-b-v1-to-v2-20261213/gate3/continuation-probe.json`（`probe-continuation.mjs`） |
| 单测 | `code/agent-v1/tests/requirements-structural-evolution-widen.test.mjs`、`requirements-structural-synthesis-scope.test.mjs`、`requirements-direct-release-identifiers.test.mjs` |

---

## 6. 交接状态与续跑命令（阻塞于预算授权）

| 项 | 状态 |
| --- | --- |
| 三大支柱 + 11 条单测 | ✅ 完成 |
| 全量离线回归（最后一次） | ✅ `694 tests / 693 pass / 0 fail / 1 skipped`，exit 0 |
| Gate 2（演进 → 采纳 → 0-LLM 编译 → D2 门禁 → 存储同构） | ✅ 通过 |
| Gate 3 前置：V1 宿主（0 模型） | ✅ `rev_001` 已认证/部署/种子/停服 |
| Gate 3 前置：黑盒套件 A/B dry-run | ✅ 各 7/7 |
| Gate 3 前置：`DEPLOYMENT_CONTINUATION`（0 模型） | ✅ 同库续接四道校验全通过 |
| Gate 3 实测（`V2-00`–`V2-04`） | ⛔ **未执行**，仅缺 ≈857k 模型 tokens 的授权 |

**续跑顺序（获批后）**

```text
# 1) 重建干净 V1 宿主（0 模型，≈1 min）
node experiments/route-b-v1-to-v2-2026-12-13/probe-v1-host.mjs
# 2) 在宿主机上跑 Gate 2 演进并重签 V2（≈475k tokens）
ROUTE_B_V1_HOST=0 ROUTE_B_DATA_ROOT=<新的空目录> node experiments/route-b-v1-to-v2-2026-12-13/route-b.mjs
# 3) Gate 2 门禁复算（0 模型）
ROUTE_B_DATA_ROOT=<同上> node experiments/route-b-v1-to-v2-2026-12-13/gate2-recheck.mjs
# 4) Group A 增量构建 + V2-00..V2-04（≈296k + 0）
#    在步骤 2 的项目上执行 V2-A2（runA2BuildDeploy），再：
GATE3_EXPECT_V2=1 node experiments/route-b-v1-to-v2-2026-12-13/gate3-a.mjs
# 5) Group B 裸 DSH 演进（≈86k）后：
node experiments/route-b-v1-to-v2-2026-12-13/gate3-b.mjs
```

**授权所需信息**：预计新增 ≈857k tokens（≈20 分钟），触发点为方案 §2 的 800k 熔断线；本回执不自行续跑。
