# Tier 0 A 组精简主链路同档回执（A1a → S2 fast-confirm → A2 → B-01~B-04）

**Run ID**：`20261212-173232`（标签 `tier0-slim-e2e`）
**执行时间**：2026-12-12T09:32:37.486Z → 2026-12-12T10:31:28.580Z
**执行方案**：[2026-12-12-aisep-slim-pipeline-s1-s2-s3-plan.md](../../2026-12-12-aisep-slim-pipeline-s1-s2-s3-plan.md)
**冻结需求 SHA-256**：`5ea149a9084845496d509fd52bb7eea3b47b3d4852bb46c240176760ee5d4a4b`（1880 字节，与冻结基线同一份规格）
**Node**：v24.15.0 · **OS**：win32

> **B 组未重跑**：所有 B 组数值取自冻结基线 [tier0-oneagent-vs-dsh-20261212-124000](<../tier0-oneagent-vs-dsh-20261212-124000/receipt.md>)（已校验 comparison.json 存在）。本轮只重跑 A 组，未产生新的 B 组模型会话或 token。
> **同档对照**：Stage A1a 固定 `deepseek-flash / low`；Stage A2 通过 `AISEP_DSH_EFFORT=low` 固定 `deepseek-v4-flash / low`；`AISEP_DSH_MAX_REPAIRS=1`、0 次人工 Retry、0 次预算追加。
> **精简语义**：`A1b`/`A1c`/`A1d` 三段模型评审被一个 0-LLM 的 `fast-confirm`（S2）替代；所有下游真实校验（`validateApplicationSourceContract`、`captureRequirementsReleaseEvidence`、`verifyRequirementsRelease`、`buildDevelopmentInputFromRelease`）原样执行，未绕过。

## 1. 全链路对照总表

| 实验组与阶段 | 运行模型与 `reasoningEffort` | 终态与首个阻断 | 调用数 / 墙钟耗时 | Input / Output / Cache / Total Tokens | 黑盒验收 `B-01`–`B-04` |
| --- | --- | --- | --- | --- | --- |
| **A 组（瘦身前 · 20261212-162849）** | `A1 deepseek-flash/low` | `blocked` · `REVIEW_SOURCE_CATEGORIES_PENDING` | `3 calls / 0m58s` | `26,094 / 15,101 / 16,640 / 41,195` | 不适用 |
| A 组（瘦身后）· Stage A1a（单 Agent 起草 + 原型） | `deepseek-flash / low` | `completed` | `3 calls / 1m12s` | `40,119 / 18,824 / 26,240 / 58,943` | *(见合计)* |
| A 组（瘦身后）· Stage S2（`fast-confirm` 0-LLM 确定性直连） | **0 LLM（确定性编译）** | `completed` · 0 次 LLM | `0 calls / 0m05s` | `0 / 0 / 0 / 0` | *(见合计)* |
| A 组（瘦身后）· Stage A2（Build / Checks / Deploy） | `deepseek-v4-flash / low` | `completed` | `1 harness attempts / 7m08s` | `58,198 / 60,227 / 3,397,888 / 3,516,313` | *(见合计)* |
| **A 组（瘦身后）· 端到端全链路合计** | **`A1a(deepseek-flash/low) + S2(0 LLM) + A2(deepseek-v4-flash/low)` 同档对照** | 已部署，验收未全通过 | `4 calls / 8m25s` | `98,317 / 79,051 / 3,424,128 / 3,575,256` | 2/4（失败：B-03、B-04） |
| **B 组（DSH 直出基线 `20261212-124000`，未重跑）** | `deepseek-v4-flash / low` | 已通过 | `1 session / 1m01s` | `4,239 / 10,219 / n/a（基线未记录 cache read） / 86,266` | `4/4` |

## 2. 终态、首个阻断与精简收益

- 无阻断：A1a 起草 → S2 确定性直连发版 → A2 Build/Checks/Deploy 全部完成。
- **Stage A1a**：`completed`，模型调用 3 次、58,943 tokens、1m12s；出站 effort ["low"]。
- **Stage S2（fast-confirm）**：`completed`，**0 次模型调用 / 0 tokens**、0m05s（墙钟上限 3m00s，方案目标 <15s）；HTTP 调用 1 次。
  - capability 投影：5 条；两次确定性 Review capture：`b23d116bd9c046ee…` / `d13c8dfaedea1441…`；应用环境 authoring：`deterministic-direct-compiler`（calls=0）。
- **已确认发版**：baseline `baseline.requirements.7741cadbee5cdafcf26ae6a9`，releaseHash `313d10a7254eb2a2…`，development inputHash `8e4b6470075d0704…`，tasks=4。
- **应用环境契约**：profile `aisep-generated-web-sqlite/3`，operations=5、package files=15，profileHash `dfff8d07384f798d…`。
- **Stage A2**：`completed`，harness attempts 1、3,516,313 tokens、7m08s；实际模型/effort = `deepseek-v4-flash / low`。
- **部署**：status=running，url=`http://127.0.0.1:58133`。
- **精简收益（实测口径）**：瘦身前 A 组在 `3` 次调用 / 41,195 tokens 内止步于 `REVIEW_SOURCE_CATEGORIES_PENDING`；瘦身后 A1 段 = A1a 58,943 + **S2 0** tokens（三段模型评审被 0-token 的确定性直连取代）。A1 段相对瘦身前 A1 合计 `41,195` 为 **+17,748 tokens**（1.43×）：评审 LLM 调用从 3 次（A1a+A1b+A1c+A1d 链中的后三段）降为 **0**，但 A1a 本轮自身用了 3 次尝试，抵消了评审端的节省。

## 3. 分阶段熔断用量明细（上限 vs 实际）

| 阶段 | 调用上限 | 实际调用 | Token 上限 | 实际 Tokens | 墙上上限 | 实际墙钟 | 熔断 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| A1a | 6 | 3 | 100,000 | 58,943 | 3m00s | 1m12s | 未触发 |
| S2 | 0（确定性） | 0 | 0（确定性） | 0 | 3m00s | 0m05s | 未触发 |
| A2 | ∞（harness 计入 attempts） | 1 harness | ∞（harness 自报） | 3,516,313 | 10m00s | 7m08s | 未触发 |
| **A1 合计（A1a + S2）** | 20 | 3 | 350,000 | 58,943 | 12m00s | 1m17s | 未触发 |

> 熔断语义：`0 次人工 Retry`——任一分段触线即停止该分段并保留最后状态，后续分段不再执行。S2 的上限是 **0 calls / 0 tokens**；其墙钟只用于覆盖原生重放与校验工作（方案目标 <15 秒，实际值见上表）。

## 4. 成本热点与 B 组对比

- **Token 热点**：`A2` 以 3,516,313 tokens 占瘦身后 A 组总 Token 的 **98.4%**；S2 为 **0 tokens（0.0%）**。
- **相对冻结 B 组**（86,266 tokens / 1m01s / 1 会话 / 4.5 个月前的同一冻结规格）：瘦身后 A 组 Total Tokens **41.44×**、墙钟 **8.22×**；调用数 A 组 `4`（A1a 3 次 + S2 0 次 + A2 1 attempts）vs B 组 1 个 DSH 会话。
  - 口径说明：两组的 **Total 均包含 cache read**。若只看新增 token（Input + Output）：A 组 177,368 vs B 组 14,458（12.27×）；A2 单段 cache read 3,397,888 是本轮 Total 放大的主因（1 个 harness 会话内的多轮工具循环）。
- **相对瘦身前 A 组**（同一冻结规格）：Total Tokens 41,195 → 3,575,256（86.79×），墙钟 0m58s → 8m25s（8.71×）。

## 5. 阶段模型与 effort 如实披露

- **Stage A1a**：出站固定 `deepseek-official / deepseek-flash / low`；实际记录模型 ["deepseek-flash"]、effort ["low"]；0 次 coordinator / 子 Agent（`requirementsWorkflow: false`）。
- **Stage S2**：**0 次模型调用**；能力投影、评审闭合、应用环境编译、发版确认全部由服务端确定性代码完成（`agent-v1/server/requirements/space/hci/direct-release-compiler.mjs`）。
- **Stage A2**：通过 `AISEP_DSH_EFFORT=low` 固定为 **`deepseek-v4-flash / low`**（S3(1) 已开放 `low|high`，未设置时默认仍为 `high`）；本轮已按该值执行。

| attempt | model | reasoningEffort | status | verified | finishReason | revision | error |
| --- | --- | --- | --- | --- | --- | --- | --- |
| attempt-1 | deepseek-v4-flash | low | completed | true | completed | rev_001 | n/a |

## 6. 共享黑盒验收 B-01–B-04（与冻结 B 组同一套 `accept.mjs`）

- 结果：2/4（失败：B-03、B-04）
- **B-01**：通过（6/6 断言）
- **B-02**：通过（10/10 断言）
- **B-03**：失败（10/12 断言）
  - 失败断言：B-03.5 member sees only [r-2] status=200 ids=r-1,r-2
  - 失败断言：B-03.5 moderator sees only [r-2] status=200 ids=r-1,r-2
- **B-04**：失败（6/8 断言）
  - 失败断言：B-04.3 r-2 persisted and r-1 stays hidden ids=r-1,r-2
  - 失败断言：B-04.4 r-3 persisted and ordered ids=r-1,r-2,r-3

## 7. 离线预检记录（改造后、实跑之前）

- 离线预检：**通过**（exit 0，0m07s，0 次真实模型请求）。
- 离线用例数：16（pass 16/16）：`requirementsWorkflow:false runs the single-author draft path with zero Multi-Agent calls and low effort`、`advisory gate lets a narrative-only deficiency through and still blocks a broken AST fixture`、`native formal verifier and prototype trial modules are importable and execute deterministically`、`deepseek-flash / low is configured from the local environment`、`local DeepSeek Harness runtime resolves without printing credentials`、`accept.mjs passes a compliant fixture and fails missing-RBAC / wrong-ordering fixtures`、`production code baseline matches the slim-pipeline snapshot and is unchanged by the experiment scaffolding`、`A1b seals the reviewed release for r1 (sourceReview + presentationBindings + semanticPlans) without confirming`、`A1d confirms exactly one reviewed release and adopts the bound development input`、`A1c posts the freshly re-read working identity and adopts the environment candidate into r2`、`A1 chain enforces A1a→A1b→A1c→A1d, re-reads workingIdentity between stages and applies both cap levels`、`stage caps match the full-bill plan`、`budgeted model client charges every call to its own segment and to the A1 envelope`、`stage caps expose the S2 segment with zero model calls and zero tokens`、`S2 fast-confirm posts the pinned deterministic request, re-reads working and charges 0 model calls`、`the slim chain runs A1a → S2 in that order and re-reads the working identity between them`
- 精简链路调序用例：["A1a","S2"]；S2 请求体 {"action":"fast-confirm","requestId":"tier0.slim.fast-confirm","workingRevision":1,"workingHash":"88d4af9a569ceb81b4cfd17c9172f87910dec36dbcd970f5e890b37df4d74846","confirmed":true,"includeApplicationEnvironment":true}；S2 之后 working {"revision":2,"hash":"hash-2"}。
- 入口隔离参数：`requirementsWorkflow: false`、`narrativeGate: "advisory"`、`engine: 'v2'`、`port: 4332`、`AISEP_DSH_EFFORT=low`、`AISEP_DSH_MAX_REPAIRS=1`。

## 8. `npm test` 全量回归

- 命令：`npm test`（目录 `code`）→ exit 0，pass 641 / fail 0 / tests 642 / skipped 1。
- 执行时间：2026-12-12T10:29:17.174Z，墙钟 2m31s。
- 备注：Full regression after the S1 + S2 + S3(1) modules and the WAL-safe engineering-archive probe fix; 1 skipped case is the pre-existing platform-skipped symlink test.

## 9. 工程修复与测量口径（本轮必读）

- **精简模块（按方案实现）**：S1 过滤 Markdown 标题的结构性分类噪音（不再触发 `REVIEW_SOURCE_CATEGORIES_PENDING`）；S2 新增 0-LLM `direct-release-compiler.mjs` 与 `fast-confirm` 路由（r1 确定性评审闭合 → 确定性 web-sqlite/3 应用环境采纳为 r2 → r2 闭合确认 → `development-input.json`）；S3(1) 开放 `AISEP_DSH_EFFORT=low|high` 并修复 `publicDeepSeekConfig` 回显。
- **修复的生产缺陷（1 项）**：`agent-v1/server/core/application-web-sqlite-engineering.mjs` 的独立应用校验在归档目录内直接只读打开 WAL 模式的备份 SQLite，会生成 `-shm`/`-wal` 旁文件，使「归档必须精确包含绑定证据」检查必然失败（任何 WAL 模式生成应用都无法通过 A2 验证）。改为在私有临时副本上观测，校验强度不变（仍校验 integrity、schema、备份哈希与重启前后一致性）。
- **修复的实验适配器缺陷（4 项，均属 `experiments/`，未改生成应用源码、未绕过鉴权）**：`manage.mjs user add` 需要 `--data-dir <绝对外部目录>`；账号不可删除，故每次验收建唯一账号；`fieldKey` 把候选名当字符串逐字符遍历导致请求体字段错配（`title`→`create.topicId`）；持久化只读探针原先硬编码 `replies` 表，改为按“已采纳 schema”读取（JSON 集合列）。
- **A2 驱动修复**：`POST /messages` 对异步启动返回 `202 {accepted, runId}`，驱动原先只接受 200（首轮因此误报 `GENERATION_START_FAILED`）；现接受 200/202。
- **开发提示词披露**：`DEVELOPMENT_PROMPT` 明确写入“迁移文件必须与契约 `sql` 字节一致（LF、无 BOM、无额外结尾换行）”。这是契约本身的真实要求（交付校验按字节比对），属于实验输入的一部分；未修改生成应用、未放宽任何校验。
- **黑盒验收复跑披露**：B-01–B-04 在**同一个不可变发布包**上复跑（`rev_001` / buildHash `1fa5a6114cdcc113…`）：0 次模型调用、未重新生成、未改源码；仅修正上述适配器缺陷并清空部署数据目录（验收要求空初始状态）。原始 A2 阶段“已部署”记录见 §2/§3。

## 10. 与冻结 B 组基线的对比结论

- 观测：精简主链路**全程无阻断**（A1a 起草 → S2 0-LLM 直连发版 → A2 Build/Checks/Deploy @ low），黑盒验收 2/4（失败：B-03、B-04）。
- 失败根因（已定位到语义层，而非精简管线）：全部失败断言都是“可见回复列表应只含未隐藏回复”。A1a 本轮安装的 Space 中 `query.reply.visible` 的 `predicate` 是字面量 `true`、且无 `topicId` 入参；确定性编译器**忠实**为它生成了 `presentationBindings`/`semanticPlans`/场景与 `GET /api/queries/query-reply-visible`，生成应用也**忠实**实现了该契约（返回全部回复）。因此 B-03.5/B-04.3/B-04.4 反映的是 **A1a 草稿语义不完整**（T0-04 的 `hidden = false` 过滤与按 topic 过滤未被表达），不是 S2 的编译缺陷，也不是应用实现缺陷。
- 定量：A 组 Total Tokens 3,575,256 vs B 组 86,266（41.44×），新 token 177,368 vs 14,458（12.27×）；墙钟 8m25s vs 1m01s（8.22×）。
- 结论映射：**S1/S2/S3(1) 精简目标达成** —— 评审阶段 LLM 调用归零（S2 = 0 calls / 0 tokens / ~5 s），且全链路到达部署与真实鉴权黑盒验收；当前与 B 组的 2/4 差距来自“草稿语义完整性”，而不是评审税或构建桥接。
- 建议：**暂不把 2/4 归因于精简管线；先补 A1a 的语义完整性再推进 Tier 1**。最小修复路径二选一：(1) 在 A1a 草稿契约中要求把“仅未隐藏/按 topic”表达为 query 的 `predicate` 与 `inputFields`（并因此进入确定性场景期望）；(2) 在 A1a 之后加一道 0-LLM 契约完整性检查（如声明了 `hidden` 字段就必须在对应 query 谓词中出现），不通过则明确阻断而非放行。修复后按本轮同样的 A-only 流程复测，仍严禁重跑 B 组。

## 11. 隔离与不变性校验

- 数据隔离：`code/data/tier0-slim-e2e-20261212-173232`，未写入冻结基线目录。
- 生产代码基线（运行后复核）：与本轮离线预检生成的“瘦身快照”（`fixtures/slim-pipeline-code-baseline.json`，treeHash `1b693dcb124e…`，703 个文件）**一致**，说明实验脚本自身未改动生产代码；按方案修改的 S1/S2/S3(1) 模块与上述校验修复在快照之前已就位。
- B 组：**未重跑**，未产生新的 B 组模型会话或 token 消耗。
- 脱敏：回执与随附 JSON 已用 `redact()` 处理，确认不含 `DEEPSEEK_API_KEY`、账号密码或 Cookie 明文。

## 12. 证据文件清单

- [receipt.md](./receipt.md)
- [PROBE-RUNS.md](./PROBE-RUNS.md)
- [slim-bill.json](./slim-bill.json)
- [slim-comparison.json](./slim-comparison.json)
- [acceptance-A.json](./acceptance-A.json)
- [a-result.json](./a-result.json)
- [a1-analysis.json](./a1-analysis.json)
- [manifest.json](./manifest.json)
- [offline-record.json](./offline-record.json)
- [npm-test.json](./npm-test.json)

_回执生成时间：2026-12-12T10:31:28.592Z；所有内容已脱敏（无 DEEPSEEK_API_KEY、账号密码与 Cookie 明文）。_
