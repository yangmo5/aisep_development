# P1 + P2 变更范围与原生 P 回执

2026-12-30，工作区基于 `50e1bd268aafc73d7be2431ec47246a26f5fe177`，多人并行且未提交。本回执只覆盖本次切片；未运行真实模型、全量 npm、完整 HTML 生成或真人确认。所有模型回复均为本地桩，浏览器及数据库写入均限隔离合成项目；QA 档案只读。

## 结果

- P1 先从 HEAD 旧实现独立复现：`buildImpactGraph` 返回 `artifacts`，旧 `computeImpactScope` 访问不存在的 `graph.nodes.size` 抛 `TypeError`，空 catch 返回 `undefined`，但 ledger 已记 `scope-freeze completed`。现依据 `artifacts` 计数，分析失败明确返回未知；修改前证据、候选净差异及依赖复验分别记录。真实 ID、标签、点选和实答用于识别范围，仅有提及、读取或同页关系不能授予写权限。查询字段、删除、角色、样式和跨对象写入有单独诊断。
- 已协调的 native P 直改、混合补丁、复用，以及非协调 Studio 的补页入口，均对旧契约/P 与候选重验：已知越界拒绝发布；`UNKNOWN_SCOPE` 保留实际差异进入既有预览和采用，只有经核验的点选纯样式允许既有直采。连续预览不能用后一步 PASS 覆盖前一步未知；刷新及采用后的回执恢复已测。差异说明含节点前后父级、槽位、顺序及标签页/步骤信息。
- G3 原反例以同一结构在定向测试复现：三个实时结果删去两个时，候选被拒并回退，缺失查询、字段、角色记录在生成诊断和 `ui-check.json`。附加红绿测试发现并修复只留读数删动作、动作仅置于空结果行、忽略节点藏绑定、缺必填输入及有输入表单时漏检等问题。核对渲染器实际支持的容器、查询/字段/角色、命令/角色和是否依赖记录，不锁定某个 DOM；不同容器加弹层正例通过。以后续修改旧版时，仍按范围回执审阅，不能以首轮基底强行恢复用户提出的变更。
- 作者提示与调用链不再普遍要求每实体一个页面、新建必须 modal、动作必须放表格；保留静态绑定、能力、可达性、用户要求和局部稳定性检查，备用采用当前 G3 布局。视图只在旧依赖确实未变化等条件下复用，点选业务需求不把旧 P 假称已实现。
- 只读打开 QA 留档 `tmp/goal-20261230/qa/studio/projects/p_20261229_71fab3/kernel/working.sqlite`：原话指定 `myOrders`，模拟修改 `stockOrders.where` 得到 `BLOCKED_SCOPE_VIOLATION/query:stockOrders`。显示控制使用真实前置与查询步骤在独立内存内核回放；合成试用库前后查询不变。

## 本次文件

`code/kernel/dsl/stability-guard.mjs`；`code/kernel/gen/contract-helpers.mjs`、`scope-evidence.mjs`、`native-patch.mjs`、`presentation-gen.mjs`、`ui-pipeline.mjs`、`route-coordinated.mjs`；`code/server/core/kernel-trial.mjs` 中范围回执、预览差异及直采判断的局部位置；`code/kernel/test/p-change-scope.test.mjs`、`p2-change-scope.test.mjs`、`p2-change-scope.browser.mjs`，以及 `guidance-module-a.test.mjs`、`short-prompt-stability.test.mjs` 的相关断言。共享文件相对 HEAD 的整份 diff 包含并行工作，不应归给本切片。

## 验证

从工作区根目录执行，均未跳过：

```powershell
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/p2-change-scope.test.mjs code/kernel/test/p-change-scope.test.mjs code/kernel/test/domain-guard.test.mjs code/kernel/test/native-presentation-pipeline.test.mjs
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/p2-change-scope.browser.mjs code/kernel/test/g3-native-console.browser.mjs code/kernel/test/g3-native-ux.browser.mjs
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/p2-change-scope.test.mjs code/kernel/test/p-change-scope.test.mjs code/kernel/test/selected-routing.test.mjs code/kernel/test/domain-guard.test.mjs code/kernel/test/native-presentation-pipeline.test.mjs code/kernel/test/dsl-presentation-and-stability.test.mjs code/kernel/test/dsl-native-render.test.mjs code/kernel/test/guidance-module-a.test.mjs code/kernel/test/short-prompt-stability.test.mjs code/kernel/test/studio-turn-note.test.mjs
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/preview-chain.test.mjs code/kernel/test/studio.test.mjs code/kernel/test/route-turn.test.mjs
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/p2-change-scope.browser.mjs
```

依次为 **102/102、19/19、179/180、56/58、2/2**。共享 `kernel-trial.mjs` 在后几组运行后由并行工作更新，因此又在当前文件上重跑首组与最后一组，分别 102/102、2/2；19 项 Chrome 与两组扩展回归是此前快照的结果。首组覆盖 G2 点名的 `domain-guard` 和 `native-presentation-pipeline`，均通过。Chrome 正例以隔离合成初态显示三个不同实时值，打开另一种结构的动作入口而不发业务命令；另一条走 Studio 点选、未知差异、刷新、已有采用和再次刷新，监听无业务命令。G3 自己的隔离测试另实际执行合成命令并读回。

未通过的三项均保留：`selected-routing.test.mjs:246` 的桩仍以旧产品草稿提示词识别调用，当前 `product-review.mjs` 提示词已变化，首轮返回 `MODEL_ERROR`；`preview-chain.test.mjs:589` 期望导出 HTTP 200，实际 409 `DELIVERY_NATIVE_EXPECTATIONS_UNTRUSTED`；`studio.test.mjs:220` 期望旧字符串，实际收到结构化交付验收。后两项涉及并行交付，未改。先前 `route-turn.test.mjs:502` 草稿提示长度失败在最新上述运行中通过。已跟踪范围文件 `git diff --check` 通过；新增代码及测试逐文件 `git diff --no-index --check -- NUL <file>` 无空白错误输出，退出 1 表示文件不同。

## 待对接边界

- `KernelUnderstandingPill.jsx`、`KernelRules.jsx`、`KernelTuple8View.jsx` 仍把 `passed:false` 的 `UNKNOWN_SCOPE` 显示为越界/失败；后两者读取不存在的 `frozenScope.count`。应按 `verdict` 区分 PASS、范围待核实、已知越界，只在 PASS 用 `frozenReport` 显示实际完好项；样式审计也不应把未核实或已移除算作存活。本切片未改这些界面文件。
- 独立隔离 Chrome 观察：契约同时允许 `operator` 与 `observer` 执行 `start`，P 按钮 `visibleTo` 仅为 `observer`，`operator` 仍能看到按钮；没有点击或执行。`render/native-runtime.js` 按契约能力筛视图/动作，却未处理 P 的 `visibleTo`。这证明的是界面可见性元数据未落实，不证明 Kernel 命令授权被绕过；需渲染侧核实角色及祖先可见性，保留 Kernel 自身权限检查。
- 非协调 `generateContract` 没有并行页面时先返回候选，Studio 随后经 native `generateUi` 完成范围检查；其他直接使用该候选的调用方在发布前需带旧契约/P、原话与实答、真实选择和修改前 `impactScope` 走同一核验，并传播三态与差异。完整 HTML 路径不在本轮。首轮结果/动作完整性检查只覆盖单实体 `inline-console` 基底，不代表所有任意布局都已证明业务完整。

测试留下 `%TEMP%/rdl-k-Hk7OtG`、`%TEMP%/rdl-k-WvUiZ1` 两个含隔离合成库的目录；删除被自动权限审查拒绝，工具仅给出 `blocked by policy`，故保留。此前 `%TEMP%/aisep-p-last-0rXZSs` 的清理也被自动审查拒绝，未绕过。

## 最后一次 P 核心重跑的关键文件 SHA-256

| 文件 | SHA-256 |
| --- | --- |
| `stability-guard.mjs` | `38309ED30EC7D16304D169149CC10825F90BF471C22FA57D084D361BF46EC3E5` |
| `contract-helpers.mjs` | `49745B730D5C6AF01C8598A3F96E1573249E74BE81F6880A8B423D4E21F164AD` |
| `scope-evidence.mjs` | `0B968171665612ADBB8B692EAD25A1F0A35989CF748056FD68C2526CC2A31355` |
| `native-patch.mjs` | `1C084CA7F915BE23AA23771FDB32E4539A5227D27D2E5BFA8947FBCF27B49516` |
| `presentation-gen.mjs` | `B2CE33B0520A32A04F597E1AA11FDA8A9D592151DA3B5EAA9CD1A6FDA7170AD6` |
| `ui-pipeline.mjs` | `EB94C64E525E7FD2B8E796D6B855EF24CE07DDF9FD7E285530A7A792EBAC91A1` |
| `route-coordinated.mjs` | `29ABA18A3096BEBE470202A17A8FF5595275D973227A5C359AB2D74824F10F13` |
| `kernel-trial.mjs` | `C3C8C0929D73C6200F72FE371133B141BB0A0D091E479B8F8F8D2A20D0C3256A` |
