# AISEP 业务内核

[runtime/](runtime/) 可整体复制，支持六份手写 JSON 契约与 K2 的 `extern` 测试，并提供 K7 的独立应用导出、K8 的正式库停服升级和 K9 的独立预期核对。使用 Node.js 24 的 `node:sqlite`。在 `code/` 运行 `npm run test:kernel`，非浏览器全量回归运行 `npm test`，桌面用例另运行 `npm run test:browser`。从原话生成的独立入口见下文。[React Studio](../README.md) 全部项目默认使用内核；架构路由与阶梯验收见[架构与自主路由规范](../../proposal/docs/02-architecture-and-routing.md)和[递进案例与验收](../../proposal/docs/03-cases-and-acceptance.md)。

## 论文定义与工程入口

以[论文](../../paper/AISEP.pdf)图 2、§3 和[现行架构映射](../../proposal/docs/02-architecture-and-routing.md)为准。`rdl-k/1` 表达可执行业务契约。AISEP-RDL 的完整研究模型为 `M = ⟨R, S, C, Q, I, K, A, P⟩`。下列代码体现了不同职责，实际运行范围取决于选用的路径。

- **A 需求编译。** `contract` 中的 `roles`、`entities`、`commands`、`queries`、`invariants`、`qualityContracts`、`scenarios` 对应 R、S、C、Q、I、K、A。[原生 P](dsl/presentation.mjs)描述输入、动作和视图的绑定。来源、未落实项和适配材料单列。场景的执行结果与预期分存，[质量契约](runtime/quality.mjs)须在目标实现及声明条件下测量。
- **B 过程规划。** [过程规划器](orchestration/process-planner.mjs)结合项目特征、方法目录与适用实践，形成过程计划。对话里的 `plan` 只处理本轮修改审阅。
- **C 任务编排。** [任务拆解](orchestration/task-decomposer.mjs)、[依赖解析](orchestration/dependency-resolver.mjs)、[能力路由](orchestration/capability-router.mjs)和[工作流编译](orchestration/workflow-compiler.mjs)将规格与过程计划映射到可调度的交付任务。计划中的引用范围和实际完成情况分别核对。
- **执行与证据。** [内核导出](export/index.mjs)、[交接包](export/handoff.mjs)与[外部执行](adapters/harness-adapter.mjs)各有适用范围。记录采用的规格与计划版本、交付物、独立行为、质量测量和批准来源。

## Studio 首轮理解

[试用服务](../server/core/kernel-trial.mjs)进入[生成管线](gen/pipeline.mjs)。常规首轮用 [productDraft 与 productReview](gen/product-review.mjs)从原话构想第一笔操作，再结合适用实践复核分歧。问题卡每轮零至四题。已有回答按原请求与卡片恢复。用户原话和澄清回答决定业务政策，建议、默认和诊断保持可区分。具体推理档位与请求内容按当次记录核对。

[项目指导包](../server/knowledge/guidance-pack.mjs)可以同时影响契约、预期、界面和工程规划。排查时对照原话、实际模型输入、[指导片段](gen/guidance-prompt.mjs)、解析后的契约及界面读回。只看到相同的提示不能推断模型采纳了它。参见[提示对照与工作区核对](../../proposal/evidence/2026-12-29-workspace-review/receipt.md)。

[用量记录](gen/usage.mjs)对每个计量实例统一控制 20 次调用及 400,000 token 的上限。并行调用预留额度并分别落账，进程重启后另起计量。不同阶段、页面复杂度和重试条件会影响推理档位。报告实际用量时区分计量上限、请求配置和模型返回的统计值。独立预期可省略场景编号和部分固定系统值，单实体在紧凑格式下可直接提供初始行数组。业务字段、来源和检查结果仍须逐个校验。

[2026 年 12 月 22 日实测与局限](../../proposal/evidence/2026-12-22-design-review/receipt.md)包括分阶段用量、双人领取、两种终局和失败记录。[同期首轮对照](../../proposal/evidence/2026-12-22-understanding-first/receipt.md)保留旧路径结果。下文的 K 系列说明保留各阶段的命令和实现背景，阶梯运行器单独衡量契约生成、绑定和交付。K 后跟数字表示工程任务卡，质量契约单独记作 K。

## 跑一份契约

以下示例在 `code/` 作为 ES 模块运行，可交给 `node --input-type=module` 的标准输入。

```js
import { readFileSync } from 'node:fs';
import { openKernel } from './kernel/runtime/runtime.mjs';
import { replay } from './kernel/runtime/replay.mjs';

const contract = JSON.parse(readFileSync('kernel/test/fixtures/board/L2.json', 'utf8'));
const now = '2026-12-21T00:00:00.000Z';
console.log(replay(contract, contract.scenarios, { now }));

using k = openKernel(contract, { now });
const a = { id: 'a', roles: ['student'] };
const b = { id: 'b', roles: ['student'] };
const t = { id: 't', roles: ['teacher'] };
const { id } = k.command('post', a, { body: '图书馆见' }, { idempotencyKey: 'first' });
console.log(k.query('feed', b, {}, { id })); // 审核前为空
console.log(k.caps(t).commands.find(x => x.id === 'approve').ids);
console.log(k.command('approve', t, { id }));
console.log(k.query('feed', b, {}, { id })); // 只返回查询声明的列
```

`openKernel` 默认使用内存库，可传 `filename` 使用独立 SQLite 文件。`now` 可传 UTC 时间字符串或返回该字符串的函数。`using` 在作用域结束时关闭数据库，也可显式调用 `close()`。身份由调用方提供，`actor.id` 是稳定标识，`roles` 由可信宿主分配，`attrs` 是可选属性。K3 的测试宿主在本地绑定会话，K7 的正式应用改用本地账号、服务端会话和 `scrypt` 密码哈希。

## 读写与回放

- [Schema](runtime/contract.schema.json) 约束结构。[编译器](runtime/contract.mjs) 检查来源、字段、外键、操作引用和表达式类型。表达式用 JSON 标量或前缀数组，例如 `["eq",["row","_createdBy"],["actor.id"]]`。`count`、`exists` 在指定实体上计算条件，`sum` 再给出求和项。聚合内的 `row` 指向当前被统计的记录。
- `command(id, actor, input, { idempotencyKey })` 成功返回 `{status:'ok', id}`。有目标时返回所选记录编号，否则返回最后插入的编号。同一身份、命令和幂等键重试会复用已提交的结果，参数改变会拒绝。失败返回 `{ status, code, ruleId }`。`modifies` 列出业务字段，新增和删除覆盖整行，包括带默认值的字段。`ensures` 读取写入后状态，全部通过才提交。
- `query(id, actor, input, { id })` 在同一查询上加编号条件，按可见性过滤，再排序、限量和投影。目标命令须有至少一个授权查询能看到该行。
- `caps(actor)` 提供**守卫级可用性，提交时内核仍完整检查**。一次读取一个快照，同一时刻按角色、目标可见性和 `guard` 在内存中判断。查询型 `extern` 仍限定可见范围。投影不执行命令效果、命令型 `extern`、`ensures` 或不变量。缺少必填参数时标记 `needs-input`。行级操作仍给出可见且已知守卫条件允许的候选 `ids`，依赖未填值的判断留到提交。无目标操作不看 `ids`。可用 `caps(actor, { ids: [2, 7] })` 仅计算指定编号，空数组不返回可操作编号。该可选参数只用于内核调用。
- `replay(contract, scenarios, { now })` 每个场景使用独立内存库。可在 `initial` 中提供含系统列的完整初始记录。步骤逐个记录 `expected`、`actual`、`passed`，不改写期望。磁盘库不加载场景初始数据。已有表结构不兼容时停止打开，避免猜测迁移。

## 执行 extern

`openKernel(contract, { externDir })` 和 `replay(contract, scenarios, { now, externDir })` 接受宿主指定的本地 `extern/` 目录路径或文件 URL。启动时读取 `impl.extern` 指定的 `<name>.mjs`，模块导出 `export default function (ctx)`。缺少实现返回 `EXTERN`。在 `code/` 运行 `node --test kernel/test/extern.test.mjs` 可重现[热度回放](test/fixtures/board/ranking.mjs)、[算法](test/fixtures/board/extern/heat.mjs)与拒绝用例。

- `ctx` 包含本次 `input`、`actor`、`now` 与 `queries`。查询只收到自己按角色和 `where` 过滤、按 `fields` 投影的数组。命令取得目标或 `modifies` 所涉实体上，本人有权、能用当前输入执行的查询结果。没有数据库句柄。
- 查询可返回不重复的编号数组或完整投影行数组。内核核对可见集合、字段和值，检查 `order` 声明的顺序，同值时允许算法自定次序。按编号读取在算法筛选后、`limit` 前执行。夹具独立核对置顶与完整排列，通用查询也允许子集。
- 命令返回一份 `{op, entity, id?, set}` 补丁。新增省略编号，更新和删除必须匹配命令选中的目标。删除可省略 `set`。内核按原事务审计实际写入，核对类型、后置断言和不变量。没有目标的新增命令可从 `modifies` 唯一确定实体时，后置断言能引用 `row`。
- [每次执行](runtime/extern.mjs)使用独立工作线程和 [VM 模块](runtime/extern-worker.mjs)，线程有资源上限，等待上限为 1 秒。禁用模块导入，未提供宿主函数或环境变量。异常、超时和不合规结果分别返回 `EXTERN_THROW`、`EXTERN_TIMEOUT`、`EXTERN_RESULT`。这是本地测试隔离，未验证为运行任意不可信代码的生产安全边界。同步等待会占用调用线程。

## 在浏览器复验 L2

在 `code/` 运行 `npm run test:browser`，串行执行[内核 L2](test/http.browser.mjs)、[模拟生成阶梯](test/ladder.browser.mjs)、[生成界面校验](test/ui.browser.mjs)、[配置隔离](test/model-config.browser.mjs)、原型视图和时间关系测试。[HTTP 接口用例](test/http.test.mjs)留在内核测试中。测试通过 Node 的 `createRequire` 查找 Playwright。使用已有安装时，可将 `NODE_PATH` 指向其所在的 `node_modules`，`CHROME_PATH` 指向本机 Chrome。Windows 默认尝试 `C:/Program Files/Google/Chrome/Application/chrome.exe`。浏览器条件不齐时会明确跳过，必须看见 `desktop Chrome runs the L2 flow` 通过才有页面证据。`KERNEL_SCREENSHOTS` 可指向存放截图的现有目录。

- [HTTP 服务](http.mjs)由受信调用方用 `createKernelHttp({ contract, uiFile, actors, filename, now, externDir })` 创建，`await app.listen()` 监听本机随机端口，`app.url()` 返回宿主页地址，结束时 `await app.close()`。测试用 `app.sessionCookie(actor)` 为每个独立的浏览器上下文设置 HttpOnly 会话。服务没有供页面签发身份的接口。
- `GET /api/caps` 返回本身份的命令、查询和可操作编号。`GET /api/q/:id` 从查询串读取契约参数，`_id` 指定详情。`POST /api/cmd/:id` 接受 JSON 输入。调用方可发送 `Idempotency-Key`。没有有效会话会收到 401，拒绝命令时保留错误码和规则编号。
- [客户端](client/aisep-client.js)提供 `aisep.caps()`、`aisep.query(id, params)`、`aisep.command(id, input)` 和 `aisep.onChange(fn)`。订阅函数返回取消订阅的函数。当前页面成功提交后通知订阅者，其他页面刷新后读取新状态。沙箱页面通过 `postMessage` 与[宿主](client/host.js)通信，顶层客户端走同源 `fetch`。
- [HTTP 服务](http.mjs)与[初始化校验](ui-check.mjs)共用原型的样式顺序。在 `<head>` 开头内联[基础样式](client/aisep-base.css)，随后保留 `hidden` 的隐藏行为，最后应用页面的局部样式。服务端为每个样式块分别计算 CSP 哈希。宿主和生成原文不写入这些样式。基础样式与[参考文件](../docs/ui/reference/aisep-base.css)逐字节一致，更新时同步两份。
- [手写 L2 页面](test/fixtures/board/ui/index.html)使用内联脚本和样式。宿主装载时检查外部资源，注入客户端，按实际内容生成 CSP 哈希。记录元素同时带 `data-aisep-entity`、`data-aisep-id`。服务端逐次核对权限。

在 `code/` 分别运行 `node kernel/test/observe-l2.mjs 1000` 和 `node kernel/test/observe-l2.mjs 10000`。脚本在独立临时 SQLite 库观测学生乙和老师的 `caps`、`feed`，核对返回编号和观测前后逐行哈希。[耗时测试](test/caps.test.mjs)只要求 1,000 行时老师的内核 `caps` 低于 200 毫秒。见 [K3 基线](../../proposal/evidence/2026-12-21-K3/receipt.md)和[复测回执](../../proposal/evidence/2026-12-21-K3-perf/receipt.md)。

## 通用检查与稳定性评测

[题目格式、检查语义与复现方法](ladder/README.md)说明外部 JSON 题库如何经 [bench.mjs](ladder/bench.mjs) 逐题独立运行、统计单次通过率和三次全过率，以及怎样区分模拟、归档和真实运行。内置阶梯与外部题共用检查、绑定和桌面执行器。

## 从原话运行 L0–L3

下列界面格式说明适用于阶梯运行器的 HTML 路径。Studio 原生 P 另由[表现层生成](gen/presentation-gen.mjs)和[渲染器](render/)处理。

在仓库根目录执行下列命令。第一条用于单轮观察，第二条独立运行三次并汇总 K4 验收，第三条单轮运行至 K5 的 L3。每条命令都需要新的空输出目录。用本机已安装的 Playwright 和 Chrome，配置方法同上。真实运行与 [Studio](../studio-config.mjs) 共用[模型配置加载器](../server/model.mjs)。`loadEnvFile` 在进程环境的副本上从 `code/.env` 补齐缺项，再由 `resolveModelConfig` 解析。已有环境变量优先。注入模拟客户端时跳过加载。缺少配置会在发出请求前记录 `MODEL_NOT_CONFIGURED` 并退出。

```powershell
node code/kernel/ladder/run.mjs --suite board --to L2 --out tmp/ladder-one
node code/kernel/ladder/run.mjs --suite board --to L2 --runs 3 --out tmp/ladder-k4
node code/kernel/ladder/run.mjs --suite board --to L3 --out tmp/ladder-k5
```

- 每轮从空项目出发，[运行器](ladder/run.mjs)逐级发送[冻结原话](ladder/board/levels.json)，只在收到问题卡后提交本级自由回答。下一轮对话带上当前契约与外部实现。L0–L2 各级检查和桌面操作隔离，L0 刷新在原库重开。[L3](ladder/board/L3.json) 从 L2 的真实检查库和记录编号继续，桌面操作使用采用后的工作库副本。
- [生成管线](gen/pipeline.mjs)允许直接交契约，或先返回一至四题的 `decisions`，每题提供 `text`、`options` 和 `reason`。第一项为建议，可自由填写。系统将每题的 `source` 设为本轮完整原话。模型可省略来源。若给出 `source` 或 `quote`，仅将与本轮原话连续匹配的非空片段另存为 `quote`，其余忽略。`questions.json`、答题、契约生成与评测绑定共用这份问题卡。
- [提示示例](gen/prompts.mjs)只用[图书借阅](gen/library.json)，[守卫测试](test/generation.test.mjs)将每段示例输出按对应原话直接送入生成管线。在冻结的留言板首句案例中，写入资格和发布后可见性是待澄清的业务选择。其他场景根据原话与实际后果判断。问题卡结构不合格时，模型根据原始输出和具体错误修正一次，用量记为 `stage=question`、`retry=1`。再次失败则停止，不计作契约样本。契约通过结构、类型与非空自带场景回放后才生成界面。宿主负责认证、会话切换与角色指派。`gaps` 只记录用户明确要求且 `rdl-k/1` 与 `extern` 都无法本地实现的承诺，非空时停止。
- [界面提示](gen/prompts.mjs)用图书借阅页面示范语义 HTML、基础类和 `type="button"` 的点击事件。沙箱不允许原生表单提交。页面特定 CSS 只补布局，合计不超过 40 行，不重复全局重置或配色。此限制写在提示中，保留原运行校验与修复次数。[领域守卫](test/domain-guard.test.mjs)检查指定目录的词汇、夹具引用与依赖。它覆盖 `runtime/`、`gen/`、`client/`、`export/`、`dsl/`、`render/` 与 `orchestration/` 中的规定范围。指导包还需另查业务假设。
- 界面直接返回以 `<!doctype html` 或 `<html` 开头的纯 HTML 文档，样式与脚本保持紧凑精简，不使用 JSON 字符串包装。系统直接提取回复中唯一的 `html` 代码块，即使围栏外有文字也不占修复次数。仍接受只包一层无标签围栏的整页。多个 HTML 块不猜选。问题卡、契约和界面各最多修正一次。`finishReason=length` 时保留正文前缀，记录 `OUTPUT_TRUNCATED` 并提示大幅精简，消耗该阶段已有的修正机会。评测绑定仍只调用一次。失败输出和诊断留在该级目录。
- [界面校验](ui-check.mjs)只用正则预检外部资源。无头 Chrome 在无会话的新页面中拦截外部请求，先注入 `aisep` 替身再初始化。`caps` 使用空内存库和契约全部角色的能力，查询只返回按投影合成的一行数据，命令只记录调用，不写业务库。加载后等待查询、记录元素和 150 毫秒的稳定期，最多观察 3 秒。实际调用的查询与命令编号必须分别属于契约，至少查询一次，并出现同时有 `data-aisep-entity`、`data-aisep-id` 的元素。通过后，`ui-check.json` 保存调用编号、记录元素数量和渲染后可见按钮的无障碍名称。初始化未触发的操作仍由后续检查验证。
- [评测绑定](ladder/bind.mjs)每级独立调用一次，读取分角色 `caps`、查询投影、命令目标和上述按钮名称。列表和按编号详情按 `queries: [{id, fields}]` 执行同一实体的所有绑定查询。`fields` 从业务名映射到投影字段，历史单字段题兼容 `query` 和 `queries: [{id, field}]`。按 `_id` 合并读取结果，桌面操作后的详情复核也使用这一规则。仅跳过 `ROLE` 拒绝，执行读取检查的普通身份至少有一条对应查询可用。标为 `outside` 的身份可对应无查询权限的角色或 `null`，每条查询都须返回空结果或 `ROLE`。其他绑定缺失或歧义均失败。`bindings.json` 保存处理后的绑定，模型原文另存。`checks.json` 保存[冻结检查](ladder/checks.mjs)的预期与实际。
- [正式浏览器操作](ladder/browser.mjs)独立启动 1440×900 Chrome，使用真实内核、客户端与隔离数据库切换身份，实际填写和点击，核对命令响应、该条记录的属性与正文、服务端详情并截图到 `desktop.png`。每轮在第一个失败级停止。
- 每轮 `raw/NN.txt` 只保存第 NN 次调用的模型回复正文。`usage.jsonl` 的 `output` 指向相对该轮目录的原文，结合 `level`、`stage` 和 `retry` 定位问题卡、候选、修复和绑定。配置对象、请求头与传输错误正文不写入证据。检测到密钥回显时记录 `PRIVATE_OUTPUT` 并停止，不保存该回复。
- 每轮单独的 [usage.jsonl 记账逻辑](gen/usage.mjs)把产品与绑定分别计量，累计上限为 20 次调用和 400,000 token。传输层不自动重试。请求前按输入 UTF-8 字节和封装余量保守限制最大输出，单次最多保留 32,768 个输出 token。界面阶段请求 `reasoningEffort=low` 并使用纯文本，契约、独立预期与绑定保持 JSON 模式。返回后按提供方用量记账，同时记录 `reasoningTokens`，它属于 completion token 的子集，不重复计费。预算不足、实报超限、用量无法核对或请求失败会记录原因并停止。未知 token 记为 `null`，已知小计为 `knownTokens`。
- `summary.json` 保留每级检查数、问题数、耗时、人工干预、用量与连续最高级。三轮模式下，每轮证据在各自的 `run-N/`。首次契约通过率按实际取得的首份候选计，每级至多一次修正计在同一样本中。三次真实运行中至少两次连续通过 L2，用量完整，且首次契约通过率至少 80% 才达标。零样本记为 `null`。模拟和脚本操作均不能作为真实生成成绩或用户批准。

### K5 改口与业务版本

[改口模块](gen/change.mjs)只接收当前可试工作版与候选。`startTrial(filename, initial)` 在现有试用库建立 V1。`version(filename)` 读取当前业务版，传第二个数字参数可只读查看旧版。版本保存完整契约、界面、外部函数源码和选中引用。`rdl-k/1` 是契约格式，SQLite 的 `user_version` 是存储布局版本，两者都不随业务版本递增。

1. [独立检查](ladder/change-checks.mjs)先以旧规则试发，记录选中元素的 `entity` 和 `id`。生成只接收原话、上一份契约与外部实现、当前引用及实际问答。`diffRules` 按稳定编号列出新增、删除和变更，不把来源或自测改写单独计为业务变化。实体结构、命令输入或目标、查询投影或输入变化，命令或查询增删，以及用户明确要求修改界面时，都重新生成界面。其他情况沿用原 HTML 并在 Chrome 重新验证。
2. `previewChange` 在 SQLite 一致副本上用同一时刻和各试用身份运行前后全部查询。`impact` 保留每条查询可见的编号及增减，`visibility` 按身份、实体合并后计算实际可见变化。`ROLE` 视为不可读，其他错误如缺失必填查询参数会停止预览。实体布局摘要变化时，`layoutChanged` 为真，`clearedRows` 统计所有旧业务表的行数。预览按新契约初始化隔离空库，`impact`、`visibility` 为空。没有隐式旧值迁移。未实现的承诺和不变量冲突会阻止切换。
3. 预览的 `filename` 只用于试填。`discard()` 删除副本。`adopt(request)` 在 `BEGIN IMMEDIATE` 中校验当前基版和数据戳。同结构只更新契约哈希，跨结构重建业务表、清空 `_requests` 并更新 `_meta`。两者都保留 `_versions` 并追加一版。预览期间其他写入会使候选过期。试填内容不带回工作库。旧版本只读，不通过旧契约重开当前库。预览、影响计算、放弃、采用和查看历史均不请求模型。
4. 每轮 `L3/change.json` 记录差异、按身份的查询结果、两次预览前后工作库哈希和版本变化。`L3/checks.json` 逐项记录编号、完整存量行哈希、预览试发、放弃与采用后的独立实测。首次预览失败即停止，不采用未通过检查的候选。脚本点击与采用仅作为技术验收。

### K6 的 Studio 入口

- [服务](../server/core/kernel-trial.mjs)按项目复用对话和问题卡。项目目录下的 `kernel/working.sqlite` 保存工作数据与版本。`conversation.json` 保存问答和待决候选，独立运行目录记录 `usage.jsonl` 与模型原文。在同一服务进程内，一个项目共用一个计量器，限 20 次调用、400,000 token。卡片作答直接从保存的问题继续。
- [宿主](../shared/studio/kernel-trial.js)在脚本沙箱内加载生成界面。每个契约角色提供甲、乙两个试用身份。页面不能选择身份，宿主验证窗口和会话后转发能力、查询与命令。引用按当前身份重查记录，选择本身不执行业务动作。重置只清空当前工作版的试用记录与幂等请求，保留契约和版本历史。
- [项目理解](../shared/studio/kernel-understanding.js)根据角色、表达式、写入效果、查询投影和 `diffRules` 直接渲染。没有本地译词的标识符保留原名。旧版只读。跨结构预览须点击「清空并采用」。放弃后可重新预览同一候选，重新按工作库现状计算影响。浏览器刷新保留当前副本。服务正常关闭时释放副本，重启后可重新预览，试填不回写。
- 项目工具 `node trial-backend.mjs --project <项目编号> --data-dir <数据目录>` 可只读核对执行器与业务版。`--contract` 输出当前契约，可能含私有原话，只在本机使用。验证方法与失败批次见 [K6 回执](../../proposal/evidence/2026-12-21-K6/receipt.md)。

### K7 导出独立应用

`kernel` 项目有已采用版本、无待决预览且生成结束时，可点右上角「生成应用」。在[审阅窗口](../shared/studio/kernel-export.js)核对版本、契约哈希、规则摘要和交付内容。返回或按 Esc 直接回到试用。点「确认导出」后，[服务](../server/core/kernel-trial.mjs)复核会话、版本与哈希，调用[导出器](export/index.mjs)生成项目目录下的 `exports/V<版本号>-<UUID>/`。审阅与返回不请求模型。此处的 `kernel-native` 本地打包可复用现有产物，外部 Harness 执行另计用量。导出与启动分别记录。

**使用独立目录。** 复制整个新目录后可关闭 Studio。按随包 [README](export/README.md) 里的角色列表建号，运行 `node app/cli.mjs add <账号> <角色>` 后在终端输入不回显的密码。用 `node app/server.mjs` 启动本机服务。首次使用时新建 `data/app.sqlite`，无试用记录和默认账号。只需 Node.js 24.15 或兼容版本，无需安装 npm 包。契约含原话和验收样例，备份含账号与业务数据，均应妥善保管。备份或恢复前停服并停止建号，恢复只适用于同一契约，会整库替换。

登录后的业务接口与原型共用能力协议。除登录外，匿名访问 `/api/*` 被拒。会话身份由服务端绑定，Cookie 带 `HttpOnly`、`SameSite=Strict` 和 `Path=/`，POST 上限为 64 KiB。[服务](export/server.mjs)异步等待 [Worker](export/worker.mjs)，一条写入队列保证事务顺序，两条读取队列可在慢 `extern` 执行期间读取已提交记录。沙箱限时仍为 1 秒。`node tests/acceptance.mjs` 在临时库经 HTTP 回放契约场景和通过的独立预期，并另查匿名访问、角色能力、读取与退出。成功或失败都有机器可读结果。

**复验 L4。** 在仓库根目录指定新空目录，按上文配置 Playwright 与 Chrome。这些工具只供仓库内的桌面验收使用。

```powershell
node code/kernel/ladder/run.mjs --suite board --to L4 --out tmp/ladder-k7
```

[运行器](ladder/l4/delivery.mjs)用 K6 `live-2` 的 8 条回复和 K9 `independent-2` 的 5 条独立预期回复（含一次重试），在独立 Studio 项目中复现 V1 至 V4，自动点击确认。该进程退出后，只复制导出包到仓库外。按[冻结检查](ladder/board/L4.json)和此版接口映射复验四个新账号、HTTP、1440×900 Chrome、重启、备份、恢复及随包验收。结果见 [K7 回执](../../proposal/evidence/2026-12-21-K7/receipt.md)。回放不产生新模型用量，自动点击无真人批准效力。

### K8 正式库升级与 L5

从旧独立应用升到相邻新版时，在全新的新版目录内按[随包操作说明](export/README.md)先运行 `node app/cli.mjs preview ../previous`。检查返回的行数、序列、账号数、迁移映射与契约版本，确认后再运行 `node app/cli.mjs upgrade ../previous <proof>`。停服期间旧目录保留，新版在本目录原子发布已核验的 `data/`，升级后只启动新版。预演不引入试用数据，正式库不走试用库的清空逻辑。备份须用匹配的旧应用恢复，恢复前另存并处理新版增量。

[迁移器](export/migration.mjs)复用 `rdl-k/1` 的字段校验与表达式。支持一对一实体映射、保留同名兼容列、新列取默认值或由旧行计算、空的新实体。原列改名、删除或改类型会被拒绝。[切换流程](export/upgrade.mjs)校验原库与候选库的摘要、版本、账号、记录、序列、引用和不变量。使用本机 SQLite DELETE 日志模式，存在日志文件或写锁时停止。预演与复验在内存中检查全表，尚未评估大库容量。

在仓库根目录使用新空输出目录，按上文准备 Playwright 和桌面 Chrome。第一条重放已记录的回复，不发模型请求。第二条从已验证 V4 真正生成新版本，计入产品与评测调用。可用 `--base <目录>` 传入 K7 原包，否则须保留 `073af59` 的 Git 历史以重建原包。两条路径都以 [K7 的 24 份摘要](../../proposal/evidence/2026-12-21-K7/verified/files.json)逐一核对，只在仓库外临时库中建号和预置数据。

```powershell
node code/kernel/ladder/run.mjs --suite board --to L5 --archive proposal/evidence/2026-12-21-K8 --out tmp/l5-replay
node code/kernel/ladder/run.mjs --suite board --to L5 --out tmp/l5-live
```

[冻结规格](ladder/board/L5.json)覆盖原编号逐条读回、历史审批、旧待审处理、原密码登录、修订保密、拒绝无写入及失败不切换。V4 接口固定，新增动作和读取由[独立绑定](ladder/l5/binding.mjs)对应到具体接口与按钮。结果与限制见 [K8 回执](../../proposal/evidence/2026-12-21-K8/receipt.md)。

### K9 独立预期与三方对照

K9 的[独立预期](gen/expectation.mjs)用于核对已通过自测且无缺口的候选。系统从已采用版本与本轮收集原话、已确认的问题和答案，重新编号为 `sources`。`expectation-input.json` 只附角色、实体字段、命令的 `id/roles/input/target` 和查询的 `id/roles/entity/input/fields`。该接口投影省略规则实现与自测结果。当前生成路径还可能拼入增量说明和 `formatVerificationGuidance`，不能仅凭 `expectation-input.json` 判断预期与生成提示完全独立。`stage=expectation` 计入 `product`，与其余调用共用预算。

1. 模型写带依据的正反例。结构、角色或拒绝格式有误时，只给公开格式诊断，用相同输入重试一次。仍无效就报 `EXPECTATION_INVALID`。`expectations.json` 固定独立预期和时钟。每个场景在隔离内存库中运行，实测单存 `observations-1.json`。
2. 系统对照原话、契约自测和独立回放。若实测不符，保存 `comparison-1.json`，把具体步骤、原话依据和场景交给契约生成器修正一次。修订仍须通过自测并保持公开签名，随后原样重放独立场景并保存 `observations-2.json`。无效修订保留原候选。最终结果在 `comparison.json` 和业务版本的 `verification` 中，独立于契约摘要和冻结阶梯得分。
3. 分歧仍在时，Studio 项目理解及导出审阅显示「规则未对齐」，可展开看身份、操作、预期与实测。导出只带通过的独立场景和引用的依据。`node tests/acceptance.mjs` 用临时账号经 HTTP 逐项复核，有残留分歧时以 `UNRESOLVED_RULES` 非零退出。K9 前的版本没有独立场景，查看或导出时不会自动请求模型。

从仓库根目录运行以下命令可重放[反例](test/expectation.test.mjs)、L0–L3 及带独立预期的 L5，均不发模型请求。L4 仍用上面的导出命令。完整实发与重放记录见 [K9 回执](../../proposal/evidence/2026-12-21-K9/receipt.md)。

```powershell
node --test code/kernel/test/expectation.test.mjs
node code/kernel/ladder/expectation-replay.mjs k9-replay.json
node code/kernel/ladder/run.mjs --suite board --to L5 --archive proposal/evidence/2026-12-21-K8/integrated --out tmp/k9-l5
```

### 姊妹领域

[冻结说明](ladder/sisters.md)与[报修](ladder/repair/levels.json)、[报名](ladder/signup/levels.json)的输入和检查独立于手写夹具。各从空目录运行一轮，首轮与改口共用存量数据。每级需通过全部独立检查和桌面冒烟。下列命令会产生真实模型用量。

```powershell
node code/kernel/ladder/run.mjs --suite repair --to L1 --runs 1 --out tmp/repair
node code/kernel/ladder/run.mjs --suite signup --to L1 --runs 1 --out tmp/signup
```

### K4 历史输出回放

在仓库根目录执行下列命令，输出文件须为新文件。[回放器](ladder/replay-outputs.mjs)按前三批 `usage.jsonl` 逐项读取原始回复及结束原因，仅对旧版界面解码 JSON 包装。它使用同一套 Chrome 校验与绑定逻辑，不请求模型，不回写旧目录。24 条预期包括 14 份有效界面、5 份有效绑定和 5 份应拒绝的反例。缺项、重复或结果偏离都会失败。第三批第 1 轮还须从动态按钮读出原来的名称。回放达标后才运行第四批真实阶梯。

```powershell
node code/kernel/ladder/replay-outputs.mjs --evidence proposal/evidence/2026-12-21-K4 --out tmp/k4-replay.json
```

## 对照入口

[手写契约](test/fixtures/)只供测试与对照。`gen/` 不得引用它们。[ladder/board/](ladder/board/) 保存冻结话术、答题意图、抽象检查与六幕演示。[ladder/l4/](ladder/l4/) 保存 K7 的导出验收运行脚本。

| 夹具 | 重点 |
| --- | --- |
| [L0](test/fixtures/board/L0.json) · [L1](test/fixtures/board/L1.json) | 即时可见、空正文、归属删除、班外拒绝 |
| [L2](test/fixtures/board/L2.json) · [L3](test/fixtures/board/L3.json) | 构想两张表、按编号核对、既有待审记录 |
| [报修工单](test/fixtures/repair/contract.json) | 报修人、实际结单人和另一名维修员 |
| [活动报名](test/fixtures/signup/contract.json) | 两场活动、名额恰好用尽、超额拒绝与报名明细 |

[独立操作断言](test/fixtures.test.mjs)另外从 L2 写入实际数据，再用 L3 规则重开同一库。[拒绝测试](test/runtime.test.mjs)通过第二个只读连接逐行计算哈希。手写夹具使用预先分配的身份和示例数据，不代表用户已确认规则，也不计入生成阶梯成绩。
