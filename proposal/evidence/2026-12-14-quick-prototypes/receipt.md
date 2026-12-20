# 2026 年 12 月 14 日 · 短需求生成、局部变更与中英文界面实测

## 结论和范围

[三条中文需求与检查项](./cases.json)在试验前写定。研究者同时设计用例和实现，任务都是个人单表工具。Studio 与从界面下载的三个单文件 HTML 在独立的 Chrome 用户目录各通过 23 项。直接 DeepSeek Harness 完成的待办和借用工具也通过了全部对应检查，支出工具在写完脚本前遇到用量上限。单次样本支持继续试验这条路径，不能外推为一般软件需求上的胜率。没有盲评视觉质量、生产环境、多人并发、部署或真实用户确认。

| 原始需求 | Studio | 离线 HTML | 直接 Harness | Studio 建项目到首次查询 | API 总 tokens | 直接 Harness 运行时长与总 tokens |
| --- | ---: | ---: | --- | ---: | ---: | --- |
| 个人待办 | 8/8 | 8/8 | 8/8 | 2.503 秒 | 626 | 103.725 秒，150,696 |
| 器材借用 | 7/7 | 7/7 | 7/7 | 2.029 秒 | 733 | 69.287 秒，121,439 |
| 个人支出 | 8/8 | 8/8 | 首次保存失败，后 7 项不可达 | 2.559 秒 | 666 | 耗时未知，触发上限时为 221,728 |

[模型摘要](./model.jsonl) · [六个项目的输入、结构化字段、用量与工作版](./pilots.json) · [Studio 验收](./studio.jsonl) · [下载回执](./downloads.jsonl) · [离线验收](./offline.jsonl) · [直接生成摘要](./direct-runs.json) · [直接生成验收](./direct.jsonl) · [终版回放](./replay.jsonl)

- Studio 使用官方 DeepSeek 通道 `deepseek-flash`，推理档 `high`。三个项目每个一次结构化理解，合计 2,025 tokens，已含 512 缓存命中。建项目到草稿分别为 2.424、1.957、2.508 秒。计时截至试用 API 首次成功查询，不含浏览器加载、人工审阅、下载和安装应用的时间。
- [直接运行脚本](../../../code/experiments/quick-prototype/direct.mjs)通过原有 Harness SDK，以 `deepseek-v4-flash`、`low`、240 秒和 200,000 总 tokens 为每次正式尝试的设置。各自从空目录开始。在相同业务文字后追加交付要求，要求输出一个离线 `index.html`，本地持久化且不安装依赖。耗时截止 Harness 调用返回。成功的两次分别使用 8、9 次工具，合计用量中分别含 126,208 和 105,088 缓存命中。SDK 两次均返回 `terminationConfirmed=false`，不能由此推断进程最终状态。支出任务超过阈值时仅留下 17,901 字节静态页面，没有脚本。更早一次 65,000 上限的待办预试也触发 `DSH_TOKEN_LIMIT`，未生成文件，未留完整回执，未算入正式三次。
- 两条路径使用的能力、推理档、预算、缓存与计时终点均有差异。AISEP 复用了事先实现的编译器、运行时与视图，直接 Harness 当场编写代码。两边均未取得实付价格。严谨比较应固定模型、预算、工具和终点，再使用未参与开发的任务与校验器重复试验。
- [Chrome 验收脚本](../../../code/experiments/quick-prototype/accept.py)用各产物的真实控件执行，按产物适配选择器。首次直接对照中待办附有三条预置数据，跨文件存储也影响了比较。修订脚本经界面清空预置项，按前后存储差异判断未写入。复跑得到同样的最终记录。支出页面若在新一轮能生成脚本，需要为新页面建立真实控件适配，不能套用本次缺少脚本的检查。

## 补充输入与失败

1. [英文首页输入](./screens/aisep-v6-read-home.png)及[首次生成](./screens/aisep-v6-read-start.png)来自 Studio 页面。项目 `p_20261214_33b880` 为个人读书清单，真实模型一次，629 tokens，服务端回合 1.697 秒。保留原英文名和 30 字限制。脚本在真实界面保存并勾选《A Tale of Two Cities》，先预览后取消，再把上限改为 12 并明确点击采用。工作版 r2 → r3，原书名和已读状态保留。新增和编辑都拒绝 13 字，接受 12 字，筛选编辑后数据刷新仍在。该过程模拟审阅操作，无真人批准，也没有调用模型重写。对照表中的写入仅发生于场景副本。[预览](./screens/reading-review.png) · [拒绝](./screens/reading-rejected.png) · [结果](./screens/reading-changed.png) · [逐项回执](./reading-change.jsonl)
2. “做个待办清单”首次落入完整澄清。项目 `p_20261214_0c691c` 中模型给出可选的分类字段，初版编译器只接受必选分类。共 10 次调用、35,684 tokens，服务端回合 32.236 秒，未生成草稿。补充可选分类的空值与枚举检查，精简仅有清单名称时的默认字段。原结构化结果在终版离线重放可生成原型。用相同短需求另建 `p_20261214_0c7965`，真实模型一次、688 tokens，服务端回合 2.268 秒，浏览器点击至可填写约 3.39 秒。新增“写好周报”、勾选和刷新通过。[页面记录](./short.txt) · [空表](./screens/short-prompt.png) · [刷新后](./screens/short-saved.png)
3. 离线文件最初能打开但无法新增。原生成服务解释器未处理原生的 `arithmetic` 节点，记录自增失败。补齐安全整数加减乘和列表拼接上限检查，重新从 Studio 下载三份正式文件。在空浏览器目录中复测通过。首次自动下载脚本曾提早读取占位文件，正式脚本每个下载单独建临时目录，等写入完成，检查标题并计算文件摘要。
4. [原文修订对照](../../../code/experiments/quick-prototype/source-rule.test.mjs)用旧论坛项目的临时副本。原始角色自动选择使成员隐藏场景和期望相冲突，得到 `TEXT_RULE_BASELINE_CONFLICT`，原工作版未变。另一副本仅在实验初始化时将角色明确为 `role.member`。用原文 `clause.4` 补齐 `create.title` 的 1–100 规则。纯空白和 101 字从允许写入变为拒绝且不写，100 字仍通过。正文和回复上限仍显示缺失，未改动旧项目。这次未把变更部署为应用。
5. 部分空项目加载时，旧的并行构建预读会在日志显示尚未采用需求的提示。生命周期随后显示未生成，实测未阻止试用。快速路径没有完整语义独立审阅。数字上限的来源检查只核对原文有相应数字，不能证明字段归属。日期有效性由表单校验，后端保存文本。搜索跨字段，金额以元输入、分存储，合计取筛选结果。每个原生清单最多 256 条记录，适合单人原型。浏览器存储可被清除，离线文件不携带 Studio 试用数据，不自动同步或迁移不同版本。

## 语言、交互与样本入口

[中文界面](./screens/studio-zh.png) · [英文与未提交草稿](./screens/studio-en.png) · [首页](./screens/studio-landing.png) · [窄屏](./screens/studio-mobile.png) · [需求理解](./screens/studio-understanding.png) · [DSL](./screens/studio-dsl.png) · [切换检查](./language.jsonl) · [离线切换](./offline-language.txt)

Studio 右上角提供中文和 English。显式 `lang`、上次选择、浏览器语言依次决定初始显示。切换时重新载入当前地址，保留项目和标签。Chrome 实测保留首页需求与生成方式、对话草稿、清单编辑内容、搜索与已存记录。375、430、850 像素三种视口下，清单实际内宽分别为 341、396、490 像素，均无内部横向溢出。760 像素及以下可用右上角按钮切换对话和画布。项目文字、字段名、数据和业务状态保留原文。技术诊断、历史模块及模型内容仍可能显示源语言，未逐页核验所有高级编辑器的暂存状态。

| 样本 | Studio 实测 | 离线实测 | 直接生成实测 | 可直接打开的离线产物 |
| --- | --- | --- | --- | --- |
| 待办 | [试用](./screens/studio-tasks.png) | [离线](./screens/offline-tasks.png) | [直接](./screens/direct-tasks.png) | [tasks.html](../../../code/data/studio-collections-ZmtqvP/exports/tasks.html) |
| 借用 | [试用](./screens/studio-loans.png) | [离线](./screens/offline-loans.png) | [直接](./screens/direct-loans.png) | [loans.html](../../../code/data/studio-collections-ZmtqvP/exports/loans.html) |
| 支出 | [试用](./screens/studio-expenses.png) | [离线](./screens/offline-expenses.png) | [直接](./screens/direct-expenses.png) | [expenses.html](../../../code/data/studio-collections-ZmtqvP/exports/expenses.html) |

## 复核

[主回归摘要](./regression-summary.txt)共 750 项，749 通过，0 失败，1 项由操作系统拒绝创建测试用符号链接而跳过。[附加测试](./additional-tests.txt)共 6 项通过，包括上述两项原文修订。Windows，Node.js 24.15.0，Python 3.14，Chrome 无头模式。脚本位置见[实验目录](../../../code/experiments/quick-prototype)。

从仓库根目录执行以下命令。[核对脚本](./verify.mjs)不访问网络，`--local` 会比对本机两个路径共六个 HTML 文件的 SHA-256。回放命令使用保存的结构化回答在临时项目中重新编译，不需要模型。四份已有草稿摘要与首次一致。临时项目还测试了初次澄清的回答、23 项浏览器操作和读书清单变更时保留未提交表单。页面验证需要 Python、`websocket-client` 与 Chrome，可设置 `CHROME_PATH`。

```powershell
node proposal/evidence/2026-12-14-quick-prototypes/verify.mjs --local
Set-Location code
npm test
node --test experiments/requirement-trace/forum-hide.test.mjs experiments/requirement-trace/studio-request.test.mjs experiments/quick-prototype/source-rule.test.mjs
node experiments/quick-prototype/replay.mjs
python -X utf8 experiments/quick-prototype/accept.py --offline data/studio-collections-ZmtqvP/exports
python -X utf8 experiments/quick-prototype/accept.py --direct data/quick-direct-UBMaWk
```

新的真实试验可在 `code` 下使用 `node experiments/quick-prototype/studio.mjs --live --port=4330` 或 `node experiments/quick-prototype/direct.mjs --live`。这会创建项目或独立目录并请求计费模型。`accept.py --studio` 及 `change.py` 会写入试用记录或采用变更，只对新建的空实验项目使用。原始直接输出和运行摘要留在 [quick-direct-UBMaWk](../../../code/data/quick-direct-UBMaWk)，当前项目留在 [studio-collections-ZmtqvP](../../../code/data/studio-collections-ZmtqvP)。
