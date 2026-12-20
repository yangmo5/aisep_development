# 从一句留言板需求到独立安装

这轮实验从本机 12 月 18 日晚持续到 12 月 19 日凌晨。目录日期沿用开工日。所有项目、账号、采用和工程操作均在隔离目录模拟，未给用户原项目做确认或部署。模型实发与归档回放分开计数。

[打开 Studio 示例](http://127.0.0.1:4358/?lang=zh-CN&project=p_20261218_621063) · [项目理解 V3](studio-final/studio-1280.png) · [生成前审阅](studio-final/review-1280.png) · [从同一项目下载的实验包](desktop/installation/board-v3-experiment.zip) · [独立应用中的老师](desktop/installation/teacher.png) · [学生乙的回复](desktop/installation/peer.png)

## 这条路径到底跑到了哪一步

1. [实际请求](live/receipt.json)的用户原话只有「我想做一个轻量的留言板软件。」统一入口使用 `unified/12`，DeepSeek Flash high 返回了[留言和回复](live/answer.json)。未提供表数、审核、示例角色或后续答案。一次调用共 7,404 token，其中输入 6,885，输出 519。服务端首轮记录 2.711 秒，浏览器提交到出现可试内容为 3.974 秒。一个样本无法估计通常速度或成功率。
2. 先发两条同名留言，再追加学生发帖经老师审核才对其他学生可见。预览里只通过一条，另一位同学只看到该条。放弃后原有两条仍在。正式采用规则时，预览里的审核结果没有写回。随后采用「老师自己发的留言直接发布，学生发的仍然要审核。」旧待审项不变。模型实际请求只发生在首轮，后续明确反馈由本地处理。以上采用均为测试脚本操作。
3. [归档回放](desktop/receipt.json)在 1440×900 和 1280×800 各重放一次首答。两条 `calls` 是测试替身。两种尺寸都查过刷新、换人、中英文、切项目、放弃和两版历史。中栏只有一份当前理解。历史展开仍试 V3。[演示项目](studio-final/receipt.json)保留在工程确认前。样例仅展示版本、角色和数据，原服务 4357 的数据不变。
4. 同一次回放的 1440 项目在临时目录继续，模拟直接确认，调用 Studio 实际工程入口。`local` 执行完成、应用验收通过，临时发布 `rev_001`。从生成请求被接受到检测完成为 25.2 秒，不含确认前审阅、部署和解压复验。新增生成模型调用为 0。实验接着调用部署和下载接口。临时部署服务随后已关闭。另一次[较早的工程回放](replay/receipt.json)为 28.7 秒，属于另一轮测试。
5. [确认依据](desktop/installation/basis.json)中的业务版本 V3、工程输入、验收约束和[五项浏览器读回](desktop/installation/dispatch.json)相互对应。原生审阅以独立测试账号观察空库、待审、批准其中一条、老师发布和重启。验证由工程服务调度，缺项、其他输入的结果和单纯的原型通过记录不能代替它。构建身份以整个修订为单位，业务检查另对应用文件和生成的业务服务计算摘要。下载包另有 ZIP 摘要。
6. 对接口返回的 ZIP 在全新目录解压，检查文件摘要和空账号列表，创建学生甲、学生乙及老师三个独立账号。用桌面浏览器登录，实测待审、老师直发、审核、同名条目下的回复归属和重启。六项通过。[安装记录](desktop/installation/receipt.json)还包括反向试验。仅在解压后的临时副本把客户端改成只显示本人内容，学生乙应看见两条，实际看见零条，检查判错。归档 ZIP 始终保留下载时的原始字节，SHA-256 为 `7078f2793c3673e295ffe4d25b405b1634f469279330681c9e905a88b8f204a1`。

**自行试用**　安装 Node.js 24，完整解压，运行 `01-setup.cmd` 分别创建两个学生和一个老师账号，再运行 `02-start.cmd` 并打开窗口给出的本地地址。可以依次退出登录换人，也可以用不同浏览器配置文件。正式账号由本地安装者创建。初始没有 Studio 的四条试填记录。这个包用于复现实验，未做用户验收或生产部署。

**单独的固定输入**　[另一个测试项目](application-final/receipt.json)使用程序构造的工作版。3 个原生场景共 21 步、2 次查询、7 项生成测试和 7 项注册工程检查均通过。工程检查包括迁移、启动、页面、重启、SQLite 完整性、结构和备份。另有[五项读回](application-final/dispatch.json)和[六项独立实办](application-final/installation/receipt.json)。此项目验证相同的规则，不能与上面的实际下载包互换回执。

## 修掉了哪些会误导人的结果

| 用户的要求或操作 | 实测结果 | 依据 |
| --- | --- | --- |
| 审核前可见，或通过后才可见 | 另一位学生看到的记录数分别为 1 和 0。换断句、加列表要求或改说全班，仍核对可见范围 | [两种尺寸各八题](browser-final/receipt.json) |
| 整场一票，或每件一票 | 乙在两件作品上分别试，刷新后为 1、0 或 1、1。丙仍可以投。二次改口保留已投记录，撤回与恢复遵循新范围 | [原话和试用测试](../../../code/agent-v1/tests/business-boundaries.test.mjs) |
| 要求每人只可报名一次，但原型里只有回复 | 中栏写明缺少报名操作，现有回复可以继续用。没有据此自动生成报名 | [对照](browser-final/receipt.json) |
| 首轮明确审核、问题卡选择、同一轮加老师发帖 | 两种桌面尺寸各三种入口。仅替换授权变化直接影响的旧预期，已有审批条件不变 | [六次界面操作](teacher-recheck/results.json) |
| 回看 V1、V2 或打开生成审阅 | 两种尺寸下均零写请求，身份、试用修订、工作版和业务数据摘要前后相同。按 Esc 收起历史，焦点回到版本名。审阅和对话同为 V3 | [只读复查](studio-final/receipt.json) |
| 两个窗口同时修改，旧版本与新版本交错 | 重放不多升版，过期采用被拒，201 次普通修订后仍能读取。进程退出后可再次写入。快照或工程依据受损时不继续生成 | [版本测试](../../../code/agent-v1/tests/business-versions.test.mjs) · [生成测试](../../../code/agent-v1/tests/business-release.test.mjs) |

`browser-final` 和 `teacher-recheck` 使用固定的模型返回值，验证入口和真实浏览器操作。它们不衡量模型生成可靠性。缺少对应动作、用户要求标题可见但正文隐藏、按天或按轮限额等场景不能靠一次整单判断处理。进入完整分析也不保证最后能自动实现。

## 是否要让模型额外读一次原话

[实验程序](../../../code/experiments/business-understanding/compare-reading.mjs)只提供原话，让模型从审核前可见、通过后可见、每人每件一票、每人整场一票和未指定中选择。未给模型生成方案、预期答案或执行结果。只有当前原话中出现的引用才参与匹配，冲突保留未测。此步骤没有装入产品默认路径。

| 试验 | 结果 | 单独花费 |
| --- | --- | --- |
| [十道公开题](second-read/scores.json) | 固定正确版和故意相反的工作版，人工提供角色、对象和动作对应关系。8 道明确题中，两边都判对的由 4 道到 8 道。原先的 4 道缺口均为未核实。另 2 道未明确题两种方式都未强加结论 | [10 次实发](second-read/answers.json)共 3,180 token，单次中位数 1.119 秒 |
| [十二道另拟的公开描述](transfer/scores.json) | 仅判类别，9 道正确。把活动报名当投票、每轮当每件、只显示采购总额当整单可见。没有运行原型或做本地对照 | [12 次实发](transfer/answers.json)共 6,086 token，单次中位数约 1.516 秒 |

合计 22 次研究复读，9,266 token。加上留言板首轮为 23 次、16,670 token。计费金额未知。研究复读不能计入一次用户试用成本。后一组与论文未见题无关，未据此估计总体成功率或声称优于直接生成。下一步优先检验具体人、对象、动作、范围和例外能否从开放描述中正确对应。

## 失败记录和复现

- [初始失败](boundaries-red.log)、[变更范围](earlier/scope-red.log)、[版本](earlier/version-red.log)、[审阅](earlier/release-red.log)及[版本依据缺失](earlier/r18.log)保留原结果。首轮浏览器测试拒绝后表单仍在，测试脚本改为显式取消再继续。[最早回放](browser-first.json)保留。
- [首次解压复查](earlier/first-archive.json)按位置选错了通知，后续按目标内容和状态选择。[固定项目的复查脚本](application/receipt.json)曾误从工程返回值取业务回执，改为读实际保存的 `dispatch.json`。[历史 Esc](studio-first/receipt.json)与[审阅版本混淆](review-first/receipt.json)也先复现再修正。
- [首轮全量](full-first.log)之后增加了用例。[中间回归](full-second.log)中翻卡和复杂建议箱失败。建议箱的专属操作不能由通用工作区生成器完整展示，改回已有编写流程。[二者单跑通过](earlier/again.log)。[下一轮默认并发](full-final.log)有 1 项 CSV 等待失败，[单项重跑](csv-recheck.log)通过。没有证据把两次浏览器等待失败都归为同一个原因。保留原断言和超时，以 6 路并发复跑[全部文件](full-6.log)，最后界面变更后再跑[最终回归](regression.log)。Windows 未允许创建合成符号链接，相关测试跳过。

在项目根目录运行以下命令。首条仅复核归档。后续命令使用 Node.js 24，浏览器实验需要可解析的 Playwright 和 Chromium，按本机环境设置 `NODE_PATH`、`CHROME_PATH` 与 `AISEP_CHECK_BROWSER`。选用新的输出目录。回放不使用在线模型。`--desktop` 只在新建的临时回放项目内模拟批准、运行和下载。`studio.mjs` 只读检查上方未改动的 4358 样例。

```powershell
$d = 'proposal/evidence/2026-12-18-business-bridge'
python -X utf8 "$d/verify.py"
node "$d/browser.mjs" tmp/boundary-rerun
node "$d/teacher.mjs" tmp/teacher-rerun
node "$d/studio.mjs" tmp/studio-read-rerun
node code/experiments/business-understanding/check-studio.mjs "--replay=$d/live/answer.json" --out=tmp/board-replay --versions --engineering --desktop
node code/experiments/business-understanding/check-application.mjs --out=tmp/board-fixture
Set-Location code
node --test --test-concurrency=6 --test-reporter=spec test/*.test.mjs agent-v1/tests/*.test.mjs
```
