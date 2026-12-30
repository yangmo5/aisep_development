# P3 自由页面接入与验证回执

2026-12-30。多人共享工作区，未提交。P1/P2 的范围核验、原生结果绑定及其测试依据见[上一份回执](../change-scope/receipt.md)。本轮没有改 React、渲染器、引用核验或交付模块；共享文件的整份 Git 差异包含并行工作。

## 实现和边界

- 首版业务起稿可附制页意图和逐字引用；引用须来自原话或实际回答。协调制页及 Studio 补页入口使用这一意图选择 HTML，普通任务仍可走 native；已有 HTML/native 页面继续使用原表示。没有增加模型调用，也没有改变 RDL 契约。选择是模型判断：引用存在不独立证明其语义足以支持自由页面，复杂需求若未给出该信号也可能仍走 native。
- HTML 制页继续使用 `ui-pipeline`、`viewBindings`、`validateUi`、`visualReview` 和既有 CSP。初始检查拦截观察到的自动业务命令、明显的浏览器持久存储，以及两组合成查询投影中已标记字段的明显不一致。新归档记下抽查的实体、字段与查询，并说明覆盖范围；[真实生成页面的零模型重检](archived-provenance-current.json)抽查 `foldRecord.scale`、`foldRecord.triple` 来自 `myFoldHistory`。
- 这些检查只覆盖初始可见、被标记且类型可比较的样本值；未标记内容、其他类型、后续交互、延迟命令和绕过式存储访问均不能据此认定安全或证明来源。若要强保证自由 JS 不自建业务数据、仅由用户触发写入，仍需宿主侧的可信操作、命令和数据来源约束设计。
- HTML 修改复用 P2 已知业务范围核验，已知无关业务修改阻止发布；HTML 结构、样式和脚本变化作为 `UNKNOWN_SCOPE` 进入已有预览。连续预览按已采用页面计算净变化。审阅提示最多列 6 条短差异，结构化内容归档在 `scope-review.json` 和回执中；超出部分提示查看预览，普通用户目前不能直接从短提示看到所有规则明细。

本轮涉及 `code/kernel/gen/contract-helpers.mjs`、`pipeline.mjs`、`ui-pipeline.mjs`、`route-coordinated.mjs` 的前端方式片段及新模块 `free-ui-guard.mjs`；`code/server/core/kernel-trial.mjs` 的制页和范围审阅片段；`code/kernel/test/p3-free-ui.test.mjs`、`p3-free-ui.browser.mjs` 和 `studio-turn-note.test.mjs` 的相关断言。P1/P2 文件另见上一份回执。

## 真实模型及隔离 Chrome

两次均由标准 Studio 服务加载，均为隔离项目，非真人批准：

| 样本 | 结果 | 真实模型用量 |
| --- | --- | --- |
| 改前纸带拼接，端口 64112 | HTTP 409 `UNVERIFIED_CHANGE`，无工作版。独立预期错误地把 `lenA=1, lenB=99, overlap=20` 当作成功，Kernel 按重叠不得大于任一段正确拒绝；未放宽核验。见 [before-probe](before-probe.json) 和 `live-before`。 | 7 次，61,063 tokens；调用耗时合计 89,053 ms。 |
| 改后个人折叠标记，端口 52673 | 首版为 HTML；可拖动滑尺取 0 被拒并保留输入，取 4 后实际查询读回 12，刷新保留。见 [after-probe](after-probe.json)、[交互结果](after-interaction-first-success.json) 和 `live-after`。 | 6 次，103,786 tokens；调用耗时合计 195,153 ms。第一次 UI 输出到长度上限，第二次成功。 |

合计 **13 次、164,849 tokens**；耗时是各次调用耗时之和，非端到端墙钟时间。两次需求不同，不能作为同题随机对照或证明改动必然改善成功率。用量逐条保留在各自 `usage.jsonl`。真实样本的自动主入口检查为 `ambiguous-binding`；实际点击只证明该页面的该组输入可用，不代表一般可达性。

首个交互重放超时保留在 [after-interaction-first-failure.json](after-interaction-first-failure.json)。后续两组各 4 次快速点击，均有第 1 次只落在宿主 iframe，重试进入子页后正确拒绝，其余 3 次首击正常；原因未定，见 [第一组](live-startup-race-first.json)、[第二组](live-startup-race.json)。另一次重跑的首击也未进入子页，结果如实保存在 `after-interaction.json`。

合成模型经过真实隔离 Studio，端口 **49674**，自由项目 `p_20261229_c62d9d` 首轮对话生成 HTML，原生项目 `p_20261229_cdee8e` 用同一份归档契约预置 native 工作版作为对照；另有直接 Studio 首轮 native 定向测试。两者完成合法保存、拒绝并保留输入、刷新、布局预览、放弃、再次预览、测试性采用和刷新；自由项目还验证两身份隔离、第二 Studio 页恢复预览，以及审阅期间无业务命令。采用后自由页面回执刷新仍为 `UNKNOWN_SCOPE`。见 [合成结果](synthetic-studio-result.json)；先前两次脚本失败保留为 `synthetic-first-failure.json`、`synthetic-second-failure.json`。

两类项目从 Studio 打开现有生成审阅并返回，端口 **60771**，均仅 `reviewOnly`、无确认、无模型调用，见 [审阅结果](studio-review-result.json)。另外直接用各自已采用快照调用 `exportApplication`，在隔离包的空数据库创建合成账号，通过 Chrome 独立本机应用分别测试成功、拒绝、刷新和另一身份不可见；端口 **60550/60569**，见 [独立包结果](standalone-result.json)。这是直接包级测试，不是 Studio 确认生成、正式交付或 Studio 独立窗口端到端测试；单表离线 HTML 也未测。

## 定向测试

工作区根目录执行：

```powershell
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/domain-guard.test.mjs code/kernel/test/native-presentation-pipeline.test.mjs code/kernel/test/p-change-scope.test.mjs code/kernel/test/p2-change-scope.test.mjs code/kernel/test/p2-change-scope.browser.mjs code/kernel/test/p3-free-ui.test.mjs code/kernel/test/p3-free-ui.browser.mjs code/kernel/test/studio-turn-note.test.mjs code/kernel/test/view-revision.test.mjs
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/p2-change-scope.browser.mjs code/kernel/test/g3-native-console.browser.mjs code/kernel/test/g3-native-ux.browser.mjs
node proposal/evidence/2026-12-30-goal/free-ui/probe-synthetic-studio.mjs
node proposal/evidence/2026-12-30-goal/free-ui/probe-studio-review.mjs
node proposal/evidence/2026-12-30-goal/free-ui/probe-export-standalone.mjs
node proposal/evidence/2026-12-30-goal/free-ui/probe-archived-provenance.mjs
```

第一组最终 [132/132](final-targeted-rerun.log)，无跳过，含 G2 指定的两项。此前一次 [131/132](final-targeted-current.log) 的 P2 Chrome 测试文件级失败没有具体断言信息；[单独重跑 2/2](p2-browser-rerun.log) 后整组通过，失败记录保留。新增来源归档断言先红后绿，红灯见 `provenance-before-red.log`。未跑全量 npm。

第二组 [18/19](g3-current.log)：P2 两项和 G3 控制台结果通过，`g3-native-ux.browser.mjs:215` 按 Enter 后立即检查计数展开状态失败。该单项随后 6 次重复为 4 通过、2 同样失败，见 `g3-repeat-1.log` 至 `g3-repeat-6.log`；尚不能区分异步重绘问题与断言时机。请 G5 核对 `native-runtime.js` 中 `.dsl-summary-disclosure` 的展开状态与刷新重绘，保留此失败，不覆盖并行文件。

## 仍需对接

1. **R3 自由页点选。** 合成 Studio 中选取标题并要求改色返回 HTTP 409，且无业务写入。当前 `conversation-reference.mjs` 对 `css:` 标记 `page-location-unverified`，`kernel-trial.mjs` 对此类修改拒绝。需要 R3 按当前项目、试用身份、版本和实际可定位目标返回可核实的定位状态及上下文；动态、歧义或过期目标继续拒绝，引用本身不扩大授权。现有安全检查未移除。
2. **独立窗口与导出。** 已测 Studio 审阅和独立包运行，尚未贯通 Studio 审阅、实际生成及其产品独立窗口；也未测试离线 HTML。不能以第二个 Studio 页或 Kernel HTTP 临时页冒充该路径。
3. **来源与范围。** 当前自动来源检查是抽样而非任意 JavaScript 的证明；HTML 差异仍待人工在既有预览中审阅。多于 6 项时对话摘要不列全，开发者结构化归档可查。测试性采用只是隔离回放，不能代表用户批准。
