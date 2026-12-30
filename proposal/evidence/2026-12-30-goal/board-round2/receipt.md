# G4 留言板修复与独立复验回执

## 结果与边界

本轮实现显式 `trim` 表达式、补齐跨人权限分歧的首轮理解与追溯，并复现了旧模型曾输出但因运算符未声明而失败的规则。新项目 L0 **未通过独立验收**：另一身份已打开的页面在发布后 27 秒仍没有新记录，刷新后才读到；按要求未发送 L1、L2。旧档副本的自然纠错预览在拒绝空白、保留输入和保持有效正文原值方面通过，但拒绝提示没有要求用户补充正文，因此纠错请求整体也未完全满足。

真实 Studio/Chrome 测试使用 `snapshot-01`，它包含 `trim` 和初始权限理解修复，但早于随后对 `productDraftPrompt` 的精简、登录假设提示和权限标记行尾解析修复。后者只有定向测试和归档草案回放，**不是最终源码的真实模型复验**。所有业务数据、人物、答复、点击及预览操作均为模拟，未形成真人批准；没有对试用项目做工程导出、外部部署或推送。导出运行时仅用隔离的合成契约做定向测试，测试结束清理其临时产物。

## 实现

- `code/kernel/runtime/expression.mjs` 支持显式 `["trim", stringExpr]`，按 Unicode `White_Space` 与 BOM 去首尾，内部空白不变；非字符串须由调用方显式处理。`contract.schema.json`、生成和变更说明、共享规格显示同步。仅在规则显式使用时改变判断，不自动改写旧业务输入或旧契约。
- 初稿与复核对多人提交和读取同一记录的结果分歧做适用性检查；草案的 `[access]` 标记传为 `kind: "access"`，复核不能仅凭建议把该类分歧标为暂缓、范围外、设计项或可选题。已明确、充分推导或个人独用的情况不凭该规则额外追问。沿用现有复核与失败重试，未增加默认模型步骤。模型仍须正确理解原话；逐字引用校验不能独立证明引用在语义上足以决定权限。
- 真实 L0 初稿将 `[access]` 放在每行末尾，之前解析器只接受行首，导致两项分歧没有结构化标记。本次以真实输出补充失败测试，兼容行首、行尾；[原始草案离线回放](draft-suffix-replay.json)显示冻结解析器识别 0 项，修复后 3 项分歧中 2 项识别为权限分歧，其他不误标。该 L0 实际仍提出了权限题，不能据此声称当时出现了漏问。
- 草案和复核中明确“提供登录不等于必须登录”，避免把宿主有账号能力直接当成登录要求；这并不保证下游编译器或正式应用已经支持匿名访问。
- `productDraftPrompt` 由 2,160 精简至 **1,742 UTF-8 字节**，仍直接包含共享平台身份事实、`?`/`@` 标记、权限与累计结果等重点；原有 `< 1,800` 门槛未修改，也没有把正文移到隐藏字符串。`productReviewPrompt` 为 2,298 字符，低于现有 2,300 字符门槛。

最终范围内关键文件的 SHA-256 与快照对照见 [scope-hashes.json](scope-hashes.json)。多人工作区中其他组改动未纳入本次归属。

## 定向检查与归档回放

工作区根目录执行：

```powershell
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/internal-quality-upgrades.test.mjs code/kernel/test/product-review.test.mjs code/kernel/test/intake-outcomes.test.mjs code/kernel/test/g4-intake-access.test.mjs code/kernel/test/g4-text-expression.test.mjs code/kernel/test/expression.test.mjs code/kernel/test/contract.test.mjs code/kernel/test/contract-time.test.mjs code/kernel/test/domain-guard.test.mjs code/kernel/test/understanding-review.test.mjs code/kernel/test/short-prompt-stability.test.mjs
node proposal/evidence/2026-12-30-goal/board-round2/offline-replay.mjs
node proposal/evidence/2026-12-30-goal/board-round2/draft-suffix-replay.mjs
```

定向测试 **94/94 通过、0 跳过**，输出见 [targeted-tests.txt](targeted-tests.txt)；`git diff --check` 对本次涉及的已跟踪实现文件通过，PowerShell 显示了 `prompts.mjs` 的 CRLF 提醒。权限跨领域、中英文、明确与未明确范围及个人工具测试使用**模拟模型桩**，不是多次真实 DeepSeek 实验。表达式覆盖 Unicode 空白、合法内容两端空格、空值/缺字段、旧行为与导出运行时。

[offline-replay.mjs](offline-replay.mjs) 使用旧合成项目的真实失败模型输出在内存中重放，不请求模型、不写旧项目；[offline-replay.json](offline-replay.json) 记录原失败路径和输入哈希。旧 V1 接受三个空格；应用曾失败的真实 `ruleEdits` 后，空串、空格和 Unicode 空白均被 `GUARD` 拒绝且无写入，带两端空格的有效正文原样保存。此项只证明归档规则与运行时，不单独证明用户界面。

## 真实新项目 L0

本机项目：[新项目 Studio](http://127.0.0.1:4766/?project=p_20261229_758d69)。安装的 Chrome 以隔离 profile、1440×900 窗口运行，用户和记录均为合成。首句只有“我想做一个轻量的留言板软件。”；系统实际问发布者范围及读取范围，模拟自由回答“任何人都能发。”和“所有人立即可见。”，没有预告后续级次。问题、首版和回答留在 [截图 02–06](02-l0-question-1.png)、[项目请求](../../../../tmp/goal-20261230/board-round2/studio/projects/p_20261229_758d69/kernel/6179a764-0969-4071-b0cd-77151208c79d/request.json)。

林夏发布 #1 后，陈晨切换身份、刷新并在另一个独立浏览器上下文中读到该条；空字符串被表单阻挡。之后陈晨的上下文先保持打开，林夏发布 #2；陈晨在发布 **27 秒后、刷新前**仍只能看见 #1，刷新后才看到 #2：[发布](18-l0-second-created.png)、[刷新前](19-l0-other-without-refresh.png)、[刷新后](20-l0-other-after-refresh.png)，各截图同名 JSON 含可见页面文本和时间。浏览器驱动第一次切换身份后过早查找 frame 发生一次脚本错误，等待界面就绪后继续；失败和重试保留在 [commands.jsonl](commands.jsonl)，没有额外发送需求。

定位链：

1. 草案在问权限前已把使用者写成“已登录”；共享平台事实提供账号与登录能力，但不足以推出必须登录。实际两条自由回答被逐字保存在请求和契约来源中。
2. [契约](../../../../tmp/goal-20261230/board-round2/studio/projects/p_20261229_758d69/kernel/6179a764-0969-4071-b0cd-77151208c79d/contract.json) 的发布和查询都只授予 `member`，试用身份菜单只有“登录用户”，未提供游客；**未对真实匿名认证做测试**，因此不能断言正式应用的匿名访问行为。开发者规格同时显示原答复和 `member`，见 [规格截图](22-l0-developer-spec.png)。
3. 契约的 `everyoneSeesImmediately` 和[独立预期](../../../../tmp/goal-20261230/board-round2/studio/projects/p_20261229_758d69/kernel/6179a764-0969-4071-b0cd-77151208c79d/expectations.json) 通过提交后主动调用查询检查成员读回，没有检查另一个已打开页面的主动更新；[comparison.json](../../../../tmp/goal-20261230/board-round2/studio/projects/p_20261229_758d69/kernel/6179a764-0969-4071-b0cd-77151208c79d/comparison.json) 显示 `aligned: true`，同时标注成员边界 `unmeasured`。用户理解却显示“独立验收 4/4”与“所有人立即可见”，证据不足以支持页面即时同步或未登录访问的结论。
4. 生成页面的 `refreshAll()` 在初始化及本页面命令后调用；已打开的另一页面未观察到更新。项目理解、规格和执行截图分别为 [14](14-l0-understanding.png)、[22](22-l0-developer-spec.png)、[23](23-l0-developer-execution.png)。这些现象需要页面同步、公开身份和独立验收链路的负责人继续处理，本轮未越界修改。

## 旧档副本的唯一自然纠错

[旧档副本 Studio](http://127.0.0.1:4767/?project=p_20261229_f0e090) 由原合成档只读复制，35 个普通文件按哈希核对，两个 SQLite 经只读在线备份且 `quick_check=ok`，复制前后源哈希无变化，见 [old-copy-manifest.json](old-copy-manifest.json)。未对原项目点击或写入。

模拟者只提交一次原先失败的自然改口：“刚才只输入空格也发出了一条空留言。正文只有空白时不要发布，提示我补充内容并保留输入。” 模型产生预览候选，守卫使用显式 `trim`；预览仍未采用。三个 ASCII 空格和 Unicode 空白都拒绝，输入原样保留且表格行数不变：[ASCII](47-old-reject-ascii.json)、[Unicode](47-old-reject-unicode.json)。带前后空格的有效正文写入且底层行文本保留空格，见 [46](46-old-preview-valid-result.png) 与 [commands.jsonl](commands.jsonl)。

**未通过部分**：预览给出的实际提示是“不满足业务规则条件，操作已被拒绝，已保留您的输入”，并未告诉用户补充正文。当前通用 `GUARD` 映射位于 `code/kernel/render/native-runtime.js` 的 `formatError`，需要在保留真实拒绝原因和多语言的前提下接入具体、可验证的恢复提示；不能把所有 `GUARD` 都错误解释为空白输入。本轮没有修改渲染器。

## 用量、时间与环境

来源均为 Studio `usage.jsonl` 实际调用，分项见 [usage-round2.json](usage-round2.json)，可用 `node proposal/evidence/2026-12-30-goal/board-round2/summarize.mjs` 重算。旧档原有 7 次调用按副本清单剔除，未重复计量。

| 流程 | 真实调用 / 重试 | 输入 token | 输出 token | 合计 | 模型调用耗时之和 |
|---|---:|---:|---:|---:|---:|
| 新项目 L0 | 5 / 0 | 15,577 | 19,025 | 34,602 | 63.564 秒 |
| 旧副本纠错 | 2 / 0 | 6,125 | 2,510 | 8,635 | 8.866 秒 |
| 本轮合计 | 7 / 0 | 21,702 | 21,535 | 43,237 | 72.430 秒 |

模型耗时之和不等于墙钟：新项目首问的服务端工作台响应约 32 秒，提交答复后执行记录约 31 秒；旧副本纠错请求响应约 9.5 秒。截图采集与人工模拟间隔另计；价格与缓存拆分未知。生成端及预期端共享的平台指导意味着独立性有限，不应把 4/4 当作外部独立验收。

代码快照复制 12,383 个源码与依赖文件并逐项哈希核对，变化 0，排除配置和本机数据，见 [snapshot-manifest-01.json](snapshot-manifest-01.json)。4765 被其他进程占用，因此只启动自己的 4766、4767；其他服务未动。Studio 通过其 `loadEnvFile` 加载本机配置，未手动读取、打印或复制配置。Chrome 交互脚本与原动作见 [driver.mjs](driver.mjs)、[driver-old.mjs](driver-old.mjs)、[commands.jsonl](commands.jsonl)、[events.jsonl](events.jsonl)；重新操作应使用新的隔离副本，避免改写现有证据。

## 待其他范围接入

- `code/kernel/gen/platform-invariants.mjs` 中 `noTrimEmptyString` 仍错误称 RDL 不支持 `trim`，并禁止纯空格拒绝的验收；该共享指导进入 contract 与 expectation，可能抵消新能力并让生成和独立预期共同漏检。此文件不在本轮写入范围，需由负责人同步更正，并按适用业务规则检查空串、Unicode 空白、合法原文与旧行为。
- `code/server/core/kernel-visual-model.mjs` 的 `collectAiDefaults` 直接收集模型默认项；`code/studio-prototype/src/KernelProjectUnderstanding.jsx` 等展示位置需要关联可执行规则及独立行为证据，区分建议、待验证和已验证，不能仅凭模型自述展示为已落实。本轮未改服务端或前端。
- 跨身份实时刷新、匿名身份/权限、可恢复的具体拒绝提示，以及独立验收覆盖已打开页面和非成员边界，需要相应负责组处理。L1/L2、正式工程交付、用户批准和最终提示词的真实模型效果均未测。
