# AISEP 业务原型与工程接续实验

**2026 年 12 月 14 日晚至 15 日，北京时间。** [直接试报销](http://127.0.0.1:4336/?lang=zh-CN&project=p_20261214_f808b6) · [12 条原始需求与核对清单](requests.md) · [27 个真实试次与成本](experiments.md) · [交叉核对结果](evidence-index.json) · [开发记录](progress.md)

本轮检验从空项目只提交自然语言，能否得到可操作、能拒绝错误操作、支持局部修改的业务原型，并在独立实验中把同一业务交给工程。第一条报销需求的旧流程在 18 次调用后仍无原型。保留同一段输入后，短提取加原生编译的一次真实运行用 1 次 Flash high、1,141 tokens 和 3.757 秒打开了可试用的原型。该时间来自脚本收到首版的记录，不含人工操作和后续构建。旧路径触及其阶段上限，不能计算到达相同终点的加速倍数。

## 展示与范围

在根目录双击 [start-aisep-samples.bat](../../../start-aisep-samples.bat)，或在 `code/` 运行 `node studio.mjs --port 4336 --data-dir data/studio-overnight-showcase --reuse`。此实例和 4318 使用独立项目目录。4336 有 11 个真实生成项目的副本和 1 个用原回答重放生成的校对项目。[创建清单](showcase.json)记录原文、项目号、版本摘要与样例笔数。建立副本时只更新项目显示名称、排序时间和模拟数据。模拟数据通过原生试用服务建立，不含个人办理历史。所有副本初始都没有已发布规格或工程确认。日后使用会改变副本。

1. 在报销的 S-004 上切换到主管，先留空驳回原因，观察状态不变，再批准。转财务付款。最初是 1,400 元待审批，五月已付为 0，若仅处理这笔，五月已付应变为 1,400 元。选择「改一改」，输入“把审批门槛改成 2000 元”，看已有金额若重新提交会如何分流。采用只影响后续申请。
2. 在采购项目看订单、回执和库存的相互关系。新建批准 100 件的订单，收 60，按原组织和回执号重发。质检放行 54、拒收 6，再分别尝试 47 与 46。只有 46 可以补入，库存仍为 54。
3. 回到首页可编辑四条示例或输入新需求。新需求、复杂反馈、选择 AI 起草和实际构建可能消耗模型用量。在已有原型内试用、筛选、载入样例、查看核对页、本地修改门槛与字数、按原型整理验收及方案均有无付费模型路径。正式生成以用户确认的当前范围为准。

## 原型实验

三批原话与预期在各批执行前保存于 [cases.json](cases.json)、[additional.json](additional.json)、[transfer.json](transfer.json)。[现场程序](live.mjs)固定三份输入摘要，通过原生项目和对话入口运行。它接入实际模型，复核统计只执行无参数的 `node live.mjs`。模型提取角色、业务字段与动作，程序编译普通 AISEP-RDL，试用、结构修改和工程沿用现有状态与查询语义。没有给这些项目手填 RDL、记录映射或通过结果。

| 场景 | 现场回答 | 浏览器实测与反例 |
| --- | --- | --- |
| 报销 | [1,141 tokens](expense-final.json) | [原型](expense-browser.json)核对人民币分、999.99 元直达、角色交接、驳回空理由、一次付款、跨月和旧单。等值缺失另做[审批](equality-review-browser.json)与[直达](equality-direct-browser.json)两个模拟回答，均不计新题实跑 |
| 设备借还 | [794](loan-final.json) | [两种设备](loan-browser.json)，申请不占用、借出扣量、缺货不写入、归还一次恢复原量，切换语言保留业务值 |
| 采购收货 | [1,906](receiving-final.json) | [三视图](receiving-browser.json)，同组织同号同内容返回首次结果，冲突拒绝，组织间隔离，质检量不等不写，拒收释放额度 |
| 园区报修 | [1,395](repair-v1.json) | [完工与返修](repair-browser.json)，所需说明分别绑定于对应操作，退回后再完成 |
| 英文出版 | [2,498](content-v2.json) | [四角色](content-browser.json)。首次把长示例当短标签而失败，修后新调用成功 |
| 印务中心 | [1,133](holdout-first.json) | [49 与 50 份](holdout-browser.json)，完成份数与申请量分开。首次显示单位错误保留在[原检查](holdout-initial-browser.json) |
| 活动室 | [1,086](leave-first.json) | [29 与 30 人](leave-browser.json)，按月申请 59 人，完成 30 人 |
| 英文校对 | [2,769](proof-first.json) | [原始成功路径](proof-browser.json)没有检出原链接可直接重交。修复后[重放原回复](proof-replay.json)，[重复链接拒绝](proof-replay-browser.json)，可修改、复审、发布。比较输入文字，未验证链接格式与资源可达性 |
| 访客 | [1,410](visitor-second.json) | [接待先确认](visitor-browser.json)，后入场、离场。首次单表路由失败，修复后另起一次 |
| 读书清单、筹备看板、印刷报价 | [602](list-v1.json) · [697](board-v2.json) · [951](calc-v1.json) | [书名必填与同名](list-browser.json)、[禁拖禁删](board-browser.json)、[12.34 × 3](calc-browser.json)。首次看板漏掉「不用拖动」，保留[原记录](board-initial-browser.json) |

[三次连续修改](edits-browser.json)先把门槛升至 5,000 元，再将用途限制为 2 字，最后把门槛升至 9,000 元。旧单留在待审批，新提交的 8,500 元进入待付款。若原有自动样例不再能演示其声明的动作，预览列出所需的模拟输入调整，原预期与实际试用数据保留。[筛选与键盘操作](find-record-browser.json)和[原型核对](sample-expense-browser.json)使用真实的本地运行。示例检查、规格回放和自动验收草稿共用部分定义，不能替代按原文独立执行的测试。

## 从审阅到正式应用

**第一次接续用付费 Harness。** 对全新实验副本模拟确认，经过原生工程任务包、外部 Harness、工程检查、发布、证书与本机部署。初次生成由确定性模板填入业务页面、控制器及输入校验，Harness 检查这些文件。每项有两条可见助手回复。下表时间和用量仅计工程运行。浏览器使用临时建的角色账号，按预先确定的业务值操作实际托管版本。部署服务在验证后关闭。

| 内容 | 工程记录 | 部署 | 独立操作结果 |
| --- | --- | --- | --- |
| 报销 | [6,528 tokens，36.737 秒](build-expense-clean.json) | [rev_001](deployment-build-expense-clean.json) | [月报](app-build-expense-clean.json)六月申请 1,999.99、已付 1,000，七月 2,800.01 被驳回、已付 0 |
| 采购 | [6,416，45.127 秒](build-receiving.json) | [rev_001](deployment-build-receiving.json) | [跨组织重发、冲突、补送和库存](app-build-receiving.json) |
| 修改后的报销 | [6,449，36.441 秒](build-edited.json) | [rev_001](deployment-build-edited.json) | [新工程空库](app-build-edited.json)没有原型四笔模拟记录。用途 4 字拒、3 字通过。4,999.99 直达，5,000 审核。此实验没有迁移既有正式库 |

最初报销工程在 340,948 tokens 时截停，未确认终止，留下的未完成界面有元分与月报问题。下一次检查通过后连接重置，脚本关服，未计成功。[工程轮询中断](build-expense-final.json)、[另一次修改试验中断](release-first-edit-interruption.json)和[连接复现](keep-alive-comparison.json)保留。之后在新副本完成上表各次。三个 rev_001 属于不同项目副本。每项确认均为脚本模拟，无真实用户签收。

**当前代码的接续从 Studio 界面开始。** 之前的直接实验使用快速确认。当前界面在满足范围的多角色流程中可按原型整理验收，保留用户手改文字，查询访问、原文用途和应用方案由用户决定。仅附加工程配置时先验证该配置及增量，再验证已审业务规格的六类检查。采用方案后范围发生变化，现有工作台要求在新版本核对。已经保存的验收文字保留。批量填入原文用途只改变表单，已有暂缓选项不被覆盖。若有未决来源或权限变化，仍需逐项判断。

[浏览器脚本](review-ui.mjs)在三个副本停于末按钮，另在九个隔离副本模拟点击最终确认。只有测试模式拦截真正发给 `/messages` 的构建请求，回执中的 `409 TEST_END` 表示测试终点。每例验证只有一条请求且携带刚采用的开发输入摘要。未调用 `fast-confirm`。从这九份输入分别生成本地候选，空 SQLite 库自检、规格一致性与独立 Chrome 操作通过。新增搜索、当前角色待办、清空筛选和刷新保留其他表单草稿均在本地候选验证。九个候选没有再付费发布。

| 项目 | 浏览器模拟审阅 | 工程输入 | 规格与生成检查 | 按业务预期独立实测 |
| --- | --- | --- | --- | --- |
| 公司费用报销 | [动作](handoff-expense-final-browser.json) | [采用](handoff-release-expense-final.json) | [规格](handoff-independent-expense-final.json) · [自检](handoff-scaffold-expense-final.json) | [Chrome](handoff-app-expense-final.json) |
| 采购收货与质检 | [动作](handoff-receiving-final-browser.json) | [采用](handoff-release-receiving-final.json) | [规格](handoff-independent-receiving-final.json) · [自检](handoff-scaffold-receiving-final.json) | [Chrome](handoff-app-receiving-final.json) |
| 设备借还 | [动作](handoff-loan-final-browser.json) | [采用](handoff-release-loan-final.json) | [规格](handoff-independent-loan-final.json) · [自检](handoff-scaffold-loan-final.json) | [Chrome](handoff-app-loan-final.json) |
| 园区报修 | [动作](handoff-repair-v1-browser.json) | [采用](handoff-release-repair-v1.json) | [规格](handoff-independent-repair-v1.json) · [自检](handoff-scaffold-repair-v1.json) | [Chrome](handoff-app-repair-v1.json) |
| 访客接待 | [动作](handoff-visitor-second-browser.json) | [采用](handoff-release-visitor-second.json) | [规格](handoff-independent-visitor-second.json) · [自检](handoff-scaffold-visitor-second.json) | [Chrome](handoff-app-visitor-second.json) |
| 印刷申请 | [动作](handoff-holdout-first-browser.json) | [采用](handoff-release-holdout-first.json) | [规格](handoff-independent-holdout-first.json) · [自检](handoff-scaffold-holdout-first.json) | [Chrome](handoff-app-holdout-first.json) |
| 活动室借用审批 | [动作](handoff-leave-first-browser.json) | [采用](handoff-release-leave-first.json) | [规格](handoff-independent-leave-first.json) · [自检](handoff-scaffold-leave-first.json) | [Chrome](handoff-app-leave-first.json) |
| Editorial workflow | [动作](handoff-content-v2-browser.json) | [采用](handoff-release-content-v2.json) | [规格](handoff-independent-content-v2.json) · [自检](handoff-scaffold-content-v2.json) | [Chrome](handoff-app-content-v2.json) |
| Proof approvals · 重放 | [动作](handoff-proof-replay-browser.json) | [采用](handoff-release-proof-replay.json) | [规格](handoff-independent-proof-replay.json) · [自检](handoff-scaffold-proof-replay.json) | [Chrome](handoff-app-proof-replay.json) |

本次还用新版本的检查器重查过首次的九个本地候选。[旧包检查示例](candidate-independent-expense-final.json)显示 `REQUIREMENTS_RELEASE_NOT_CURRENT`。固化的工作版本号和工作摘要相同，但业务实现摘要由 `5bdb501a4feca…` 变为 `c9bca894e7d8…`，当前候选的规格摘要不再匹配。旧记录证明当时的结果。上表使用重新审阅后的输入，未修改旧记录、补写旧批准或放开版本检查。

## 成本与小型对照

[完整计量](experiments.md)列出 27 个试次的耗时、失败和重试。预算为至多 80 次、约 100 万 tokens。按账本统计 68 条可见回复，已报告 901,075 tokens。每个已记录的开始都有对应返回。旧报销基线 199,621，选出的 12 条回答 16,382，其他原型试次 10,858，工程 366,980，直接 Harness 307,234。真实用量在北京时间 12 月 15 日 01:25 后停止增加。未取得供应商账单，外部工具内部额外请求和重试未知。开发助手自身用量没有混入软件实验数据。

读书清单对照使用同一需求和五条事前预期。两边在无网络、全新浏览器环境以 1280×800 操作本地 HTML。[AISEP 副本](compare-studio.json)用选中原型一次 602 tokens 下载，5/5 通过。直接 Harness 三次均被分段预算打断，结束状态未获确认，第一次和第三次未留下可测页面。第二次增加精简交付说明，留下的 8,576 字节[候选](compare-direct.json)也通过 5/5。它已有 7 条回复、97,002 tokens。两条路线用了不同的交付提示和计量方式。Studio 报告 `deepseek-flash`，DSH 报告 `deepseek-v4-flash`，均为 high，未核实同一底层版本。这里比较的是可测试的离线文件，没有建立普遍优越性或正式应用的同条件成本差异。

## 测试与可复核范围

- [交付回归](regression-delivery.log)共 825 项，824 通过、0 失败、1 跳过。Windows 不允许创建测试用文件符号链接。首轮曾出现连接重置与时间超限，之后有定向与全量复测。`node agent-v1/scripts/build-ui-tokens.mjs --check` 验证 39 项。长期测试在[流程测试](../../../code/test/process-prototype.test.mjs)。
- [浏览器回归](ui-all.json)的 13 组通过，包括从首页用 12 个原始回答重放、样例、局部修改、检索、等值问答、英文界面、审阅、离线对照等。`calls=1` 的首页回放指一次归档回答读取。没有向供应商重复付费。[展示服务](showcase-check.json)24 个桌面视图均打开成功，未见页面错误。3 次 POST 都是单表加载查询，世界状态不变。测试后的真实用户操作可能已改变展示状态。
- `python summarize.py` 校验冻结摘要并生成成本、需求表。`node check-evidence.mjs` 交叉核对原答复、试用记录、九份工程输入、候选应用 JS、实测与三份部署的版本身份，生成 [evidence-index.json](evidence-index.json)。脚本依赖本机保留的实验目录。常规验证在 `code/` 运行 `npm test` 即可。
- [拦截构建前的浏览器脚本](review-ui.mjs)仅可在隔离副本做自动化。无 `HANDOFF` 标志时停在「确认并生成应用」按钮。`HANDOFF=1` 时由自动化模拟确认、截获请求，复制一次性数据，再由 [scaffold.mjs](scaffold.mjs)、[rdl-check.mjs](rdl-check.mjs)、[formal-browser.mjs](formal-browser.mjs)分别创建候选、检查规格和执行独立测试。这些脚本可生成本机数据并更新同名回执，复核现有结论优先读文件。带试次参数的 live、engineering、direct 等脚本会连接已配置模型，另行计费。

## 已知限制

- 这是开发中不断调整的样本集。只有部分输入是留出题，成功版本均只消耗一条模型回答，不能由此推导首次成功率。输入词表、角色提取、引用覆盖和自动关联都可能出错。等值提问只覆盖有限的互斥上下界。附件、按人隔离、多级审批等走完整分析，未声称完整分析一定成功。
- 多角色快捷流程目前共享列表可见性。模拟角色切换用于验证动作约束，正式应用依赖独立账号。月报依据表单里的日期归集，分列申请和完成，未单设实际付款日期。原型日期控件和正式 HTTP 校验日期，RDL 的日期文本并未单独表达所有日历约束。
- 规格回放和自动检查可验证一致性，不能独立证明业务原意。来源匹配仍有启发成分。局部修改不会迁移旧正式数据。没有完成多用户并发、容量、长期运维、真人试用、生产可用性或完整增量升级验证。未验证真实 ERP 或 Galaxy 部署。
