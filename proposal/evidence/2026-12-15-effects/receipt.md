# 一句需求能否产生可操作的结果

2026 年 12 月 15 日，上海时间。本轮改造后的桌面试用、反例、修改和工程记录。

**结论**　A–R 的 18 项核心操作在最终浏览器复测中全部通过。其中 14 份工作版来自本轮真实新输入，4 份沿用此前真实模型生成的工作版。字幕使用预先声明的模拟答案。四项人为破坏全部能检出。开发中改过代码、重试过失败题，这组数据不能用来估计陌生需求的一次成功率。

[打开 4343 的价目表](http://127.0.0.1:4343/?lang=zh-CN&project=p_20261215_bf6886) · [候补名单](http://127.0.0.1:4343/?lang=zh-CN&project=p_20261215_71ad17) · [水温](http://127.0.0.1:4343/?lang=zh-CN&project=p_20261215_a5345a) · [19 个项目的来源和预置数据](showcase.json) · [19 个项目的页面读回](studio1/checks.json) · [回归日志](regression-r5.log)

## 怎么复现

在 `code/` 执行 `node studio.mjs --port 4343 --data-dir data/studio-effects-showcase --reuse`。这是 Studio 的隔离试用目录，含 A–R 与练琴计时 T。项目中间保留原话，右侧可操作。新操作会保存在副本。原始生成项目、试用副本、自动测试的临时副本各自独立。4341 与 4342 属于此前批次，服务端在进程启动时加载。4343 供原型试用，最后一次发布接线的验证另在新进程执行。

1. 打开价目表，导出原表。发送“再加一列会员价，按原价九折，导出也带上。”在原记录旁检查 36.50 → 32.85。先取消，再按自己的决定采用。预置项目未替用户采用。若加一条 1.05 元的记录再预览，需明确半分如何处理。
2. 打开候补名单，选晚班，在退出报名中填甲。原名单就地显示乙已录取。先到先补是试用假设。不同班级的名额和人员分开。
3. 打开水温，检查预置日期的两次观测。日期随本机当地日历滚动。比较编织的 20 + 22 和电表 100 → 115，三者各有不同的业务含义。

## 逐题证据

[原话](../2026-12-15-probes/cases.json)与[改造前已冻结的检查](../2026-12-15-probes/checks.md)沿用原件。[实际脚本](../../../code/agent-v1/scripts/check-prototype-effects.mjs)在独立项目副本上执行，不给模型看判题条件。每行第一列链接到浏览器操作记录，第二列链接到生成记录，最后一列链接到截图。`flow` 是工作版本身的场景结果，`ok` 还要求脚本对用户可见结果的断言通过。A–R、T、X 的操作阶段均为 0 次模型尝试、0 次工程构建、0 个页面错误。题目使用 1440×900 或 1280×800 中的一种，双尺寸复验单列。

| 题目 | 生成来源 | 从原话检查到的结果 | 画面 |
| --- | --- | --- | --- |
| [A 收藏](desktop/check-A.json) | [新](trial-A.json) | 两条不同名称与网址刷新读回 | [记录](desktop/check-A.png) |
| [B 点标题打开](desktop/check-B.json) | [新](trial-B.json) | 无效网址拒绝，鼠标和回车到达两个不同本机目标 | [标题](desktop/check-B.png) |
| [C 编织](desktop/check-C.json) | [新](trial-C.json) | 昨日 3，今日 20 加 22 得 42 | [七日](desktop/check-C.png) |
| [D 水温](desktop/check-D.json) | [新](trial-D.json) | 昨日 21，今日分别保留 20 和 22，缺测留空 | [观测](desktop/check-D.png) |
| [E 色号](desktop/check-E.json) | [修复再生成](fixed-E.json) | 保存前两次换色，读取实际 RGB，错误输入不写入 | [色块](desktop/check-E.png) |
| [F 采风](desktop/check-F.json) | [新](trial-F.json) | 两点有空间差异，点击标记定位记录。离线坐标示意，无商业地图 | [位置](desktop/check-F.png) |
| [G 预约](desktop/check-G.json) | [历史工作版](../2026-12-15-probes/first-G.json) | 10:00–11:00 后拒绝重叠、倒序、零时长，数据不变，13:00–14:00 可订。原项目只有一个棚 | [时段](desktop/check-G.png) |
| [H 点名](desktop/check-H.json) | [历史工作版](../2026-12-15-probes/first-H.json) | 甲乙按日独立，次日乙签到，再用斜线日期取消，仍为三行。非法日期拒绝 | [名单](desktop/check-H.png) |
| [I 单词卡](desktop/check-I.json) | [新](trial-I.json) | 两张卡默认隐藏答案，回车只揭示当前一张 | [翻面](desktop/check-I.png) |
| [J 音效](desktop/check-J.json) | [历史工作版](../2026-12-15-probes/next-J.json) | 合成 WAV 两次实播进度、切换、损坏拒绝。刷新后重选文件，未测听感 | [试听](desktop/J-playing.png) |
| [K 写作](desktop/check-K.json) | [新](trial-K.json) | 连续输入验证标题、强调元素，未保存记录数为 0。支持 Markdown 子集 | [预览](desktop/check-K.png) |
| [L 家谱](desktop/check-L.json) | [历史工作版](../2026-12-15-probes/next-L.json) | 选姓名关联三代，收起乙隐藏丙，刷新后键盘展开 | [三代](desktop/check-L.png) |
| [M 小班](desktop/check-M.json) | [修复再生成](fast-M.json) | 一个名额，甲退出后乙自动录取，刷新仍可见 | [补位](desktop/check-M.png) |
| [N 字幕](desktop/check-N.json) | [新，模拟回答](trial-N.json) | [一题卡](trial-N-question.png)选择手动校对，错误时间码拒绝，读取[实际 SRT](desktop/N.srt)的顺序、时间码、旧字幕与多行正文 | [校对](desktop/check-N.png) |
| [O 电表](desktop/check-O.json) | [新](trial-O.json) | 同一表号相邻两天同一时刻读数 100 与 115，相差 15 | [用量](desktop/check-O.png) |
| [P 价目表](desktop/check-P.json) | [新](trial-P.json) | 拒绝 36.505，作品名和 36.50 刷新后仍在 | [金额](desktop/check-P.png) |
| [Q 导出](desktop/check-Q.json) | [新](trial-Q.json) | 检查真实[CSV](desktop/Q.csv)中文、金额、逗号与双引号，另测筛选后仅一行 | [列表](desktop/check-Q.png) |
| [R 距离](desktop/check-R.json) | [新](trial-R.json) | 2.75 公里刷新后不变，当前两位精度拒绝 2.759 | [距离](desktop/check-R.png) |

**额外测试单列。** [练琴原话](timer-T.json)的初始目标 1800 秒。[前台检查](desktop/check-T.json)临时缩至 6 秒，真实暂停、刷新和继续，触发[一次提醒](desktop/T-reminded.png)。[时间单测](../../../code/test/session-timer.test.mjs)用模拟时钟验证 20 分钟运行、15 分钟暂停和 10 分钟运行。页面关闭后通知未测。T 记录的 `locked` 指向旧 A–R 检查，T 无独立预注册。另加[展会组合题 X](compound.json)，[真实新输入](trial-X.json)，[改前和改后两次跳转](expo/check-X.json)，取消后文件不变，隔离采用后[CSV](expo/X.csv)同时保留官网、225.50 元原价和 180.40 元早鸟价。X 属于内部公开组合测试。

## 变更与判错

- Q 的[预览](change/change-preview.png)、[取消与采用](change/check-Q.json)、[下载](change/changed.csv)和[离线副本](change/offline.png)用同一个试用数据版本。另测[半分选择无预选](rate-copy/rounding.png)、[刷新与离线副本再下载](rate-copy/check-Q.json)和[两行 CSV](rate-copy/changed.csv)。[服务检查](rate.mjs)覆盖预览过期、重复采用和原数据保留，见[结果](rate-receipt.json)。[连续反馈](rate-followup.json)先采用九折，再录入 1.05 元，另说“会员价四舍五入到分”，版本 2 → 3 → 4，原话和后续决定可追溯。所有采用均限隔离测试，真人批准为 0。
- [语言切换与核对返回](language/check-Q.json)在未发送聊天、未保存作品名和价格并存时切换[英文](language/en.png)与[中文](language/zh-CN.png)，分别用 Escape 和核对页刷新后返回，草稿及原数据保持。没有模型和工程运行。
- [四项变异](mutations/receipt.md)的正常对照 4/4 通过，改错链接、把水温相加、取消真实下载、隐藏候补名单四项均被独立操作检出。Q 的画面可以相同而下载实际缺失。M 变异使用历史项目。[关联复测](relations/receipt.md)另覆盖同角色双人、家谱和多班。新 M 在 [1440](waitlist/desktop-1440/checks.json) 和 [1280](waitlist/desktop-1280/checks.json) 分别复验。缩班撤回、复杂优先级、跨时区预约和全部权限组合仍未实测。
- 新出现的交互可试用[局部视图宿主](fragments/receipt.md)。双音轨时间轴的成功样例使用合成回答。[真实 Flash high](fragments/flash-high/receipt.md)在 12,000 输出 token 处截断，可见正文 0 字节，局部生成失败，原生草稿仍可保存。无自动重试，未启用日常自动生成。

<a id="formal"></a>

## 8 份实际工作版在正式模板中的结果

[正式模板回放程序](formal-replay.mjs)读取本轮模型生成的原始工作版，使用测试用工程身份、默认工程环境、独立 Chrome 和全新 SQLite。执行的是与待检模板逐文件一致的副本。既有用户数据、试用记录、登录状态、批准记录均未迁入。下表 8 个初版加 2 个修改版共有 14 项实际观察，全部通过，模型调用、实际发布和真人批准均为 0。实验跳过了真人审阅与生产签发，不能从这里推断完整交付已通过。

| 生成依据 | 正式模板的独立观察 | 证据 |
| --- | --- | --- |
| B、E | 点击、回车均到本机目标。无效色号拒绝，录入实时变色，刷新读回实际 RGB | [收藏](formal1/B.json) · [色号](formal1/E.json) |
| F、I | 两个坐标方向正确，点标记聚焦对应行。单词卡默认隐藏答案，翻开再按回车恢复 | [采风](formal1/F.json) · [卡片](formal1/I.json) |
| K、N | 未保存的 Markdown 可实时预览，刷新后核对标题、列表、强调和原样文本。拒绝倒序时间，编辑多行字幕，添加更早一条，刷新后下载 SRT 逐字节核对 | [写作](formal1/K.json) · [字幕](formal1/N.json) |
| Q、X 初版 | 分别下载包含中文表头、逗号、引号和金额的 CSV，X 另验官网落点 | [陶艺](formal1/Q.json) · [展会](formal1/X.json) |
| Q、X 模拟修改版 | 在工作版的临时副本采用相同原话。正式模板另用 37 元做独立检查，九折得 33.30 元，八折得 29.60 元，CSV 同时保留原价和派生价，X 链接仍有效。重启后继续验证不足整分值 | [会员价](formal-change/Q.json) · [早鸟价](formal-change/X.json) |

这些修改版单独建库，验证从需求改动到生成应用的传递。同库升级另用合成规格检验，详见下节。新增五项先在[模板尚未提供操作](host-extra-first.log)和[缺少独立检查器](host-extra-stage.log)两种状态确认可检出。第一次自动回车未触发翻回，[初次结果](host-extra-r1.log)保留。补齐 Chrome 按键事件的回车字符后通过。另有一条合成采集点需求共同验证颜色、位置和 CSV。

## 工程与回归

[工程交接](../../../code/agent-v1/tests/requirements-effect-handoff.test.mjs)、[任务和派发](../../../code/agent-v1/tests/requirements-effect-tasks.test.mjs)、[SQLite 应用](../../../code/agent-v1/tests/requirements-effect-application.test.mjs)和[主机检查器](../../../code/agent-v1/tests/desktop-effect-checks.test.mjs)均在隔离环境运行。合成规格生成的正式模板完成鼠标与键盘导航、CSV 下载、筛选、数值存储与刷新。同库换版保留原账号、计数器和原记录，0.05 元九折按未定、四舍五入、截断分别得到待定、0.05、0.04。必要结果缺证据时不能据此发布。

主机现在为逐文件匹配的内置单表模板提供独立 Chrome 操作，记录输入、实际输出及检查摘要，绑定到当前尝试。九类效果已有匹配模板的实测，分别为导航、CSV、数字精度、比例价、颜色、Markdown、翻卡、坐标与 SRT。改写过的模板和冲突组合需要单独验证。音效仍限原型试听。P、R 的试用副本早于工程精度声明的补齐，新编译规格有独立测试，未自动升级旧版本。未执行真实用户的发布、交付确认或生产数据库迁移。论坛升级、完整任务调度恢复、留出试验和三组等预算对照仍待验证。

[最后一次全量](regression-r5.log)共 1,003 项，1,002 通过，0 失败，1 项因 Windows 拒绝创建测试符号链接而跳过。此前[四类效果时的全量](regression-r4.log)、[首轮回归](regression.log)、[接线前回归](regression-final.log)、[接线后失败](regression-r3.log)均保留。第三轮发现旧规格读取失败可能遮住历史图，以及启动测试时缺少 Playwright 模块路径，修正后[两项定向复测](targeted-fix.log)通过。[工程 17 项](host-trial.log)和共享设计参数 39 项另行核对。

## 耗时和模型使用

[发起脚本](live.mjs)使用 Studio 正常分流，在隔离数据目录从浏览器发送原话。DeepSeek Flash 默认 `high`。按每次有 `usage` 的 `model_call_end` 求和。下表前两行有包含关系，计费金额未知。旧工作版原始模型用量归入[上一批](../2026-12-15-probes/receipt.md)。

| 范围 | 有用量的请求 | token | 说明 |
| --- | ---: | ---: | --- |
| A–R 最终保留的 14 份新输入 | 14 | 13,010 | 各一次，记录中的请求响应时间中位数 2,261 毫秒。排除历史四题、前序失败和人的用时，不能作为完整首试耗时 |
| A–R 整个开发过程 | 28 | 153,913 | 输入 91,822，输出 62,091，缓存命中 61,440 已计入输入。含[首次 M](trial-M.json)的 13 次共 140,037 和[初版 E](trial-E.json)的 866。M 触及实验上限，E 曾绑错字段 |
| T、X 的已知用量 | 2 | 1,470 | T 473，X 997。T 另有[HTTP 错误](trial-T.json)无用量，预估 2,219 未计入。[本地预算拦截](fixed-T.json)由计量包装重入引起，未收到供应商用量 |
| 独立局部生成实验 | 1 | 12,713 | 输入 713，输出 12,000 均属推理，正文为空 |
| 本轮已知合计 | 31 | 168,096 | Studio 30 次 155,383，加局部生成 1 次。无用量失败的实付未知 |

## 只读复核

从根目录运行 `node proposal/evidence/2026-12-15-effects/verify.mjs`。用 Node.js 24 和 Python 3 标准库检查[归档清单](artifacts.json)、[基线](baseline.json)与 ZIP 内 975 份文件逐项摘要，核验输入、回放来源、文件内容、模型用量、变异、草稿、截图和回归统计。脚本不读项目数据，不发模型请求。摘要用于发现文件变化，不提供第三方时间证明。

需要重新操作浏览器时，在 `code/` 运行以下命令。需本机归档项目、Chrome 和可解析的 Playwright。默认使用新的临时目录。脚本处理隔离副本，`--change` 的测试采用没有真人批准含义。

```powershell
node agent-v1/scripts/check-prototype-effects.mjs --cases A-RT --offline
node agent-v1/scripts/check-prototype-effects.mjs --cases Q --change --copy --offline
node agent-v1/scripts/check-prototype-effects.mjs --cases Q --change --copy --rounding --offline
node agent-v1/scripts/check-prototype-effects.mjs --cases X --change --offline
node ../proposal/evidence/2026-12-15-effects/check-language.mjs
node ../proposal/evidence/2026-12-15-effects/formal-replay.mjs
$dest = Join-Path ([System.IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
node ../proposal/evidence/2026-12-15-effects/formal-replay.mjs $dest QX --change
$env:AISEP_TEMPORAL_BROWSER='1'
npm test
```
