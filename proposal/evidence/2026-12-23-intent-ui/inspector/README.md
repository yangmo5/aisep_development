# 工作台只读验收

## 第二批 · 报销本 expense · 三题待答

2026 年 12 月 23 日 02:52:54 至 02:53:08（UTC+8），Chrome 159 在隔离 Studio 4385 打开原项目 `p_20261222_760775`。两种尺寸各用独立的空白浏览器配置，按题卡编号、哈希和题文核对，刷新后仍是同一张未提交的卡。此次采集在业务去向排版调整后进行。与下方意见箱是两个不同项目。

[原始报告及全部 26 张图的文件名](before-answer/expense-A1Pmx7/report.json) · [只读脚本](scripts/inspector-pending.mjs)

| 桌面 | 原始题卡 | 开发者版与键盘 | 本地草稿与刷新 |
| --- | --- | --- | --- |
| 1440 × 900 | [简中](before-answer/expense-A1Pmx7/1440x900-expense-zh-user-original.png) · [英文](before-answer/expense-A1Pmx7/1440x900-expense-en-user-original.png) | [三项去向](before-answer/expense-A1Pmx7/1440x900-expense-zh-developer.png) · [Q3](before-answer/expense-A1Pmx7/1440x900-expense-zh-keyboard.png) · [英文](before-answer/expense-A1Pmx7/1440x900-expense-en-developer.png) | [选项](before-answer/expense-A1Pmx7/1440x900-expense-zh-q3-choice.png) · [改为自填](before-answer/expense-A1Pmx7/1440x900-expense-zh-custom.png) · [返回](before-answer/expense-A1Pmx7/1440x900-expense-zh-back.png) · [刷新后用户版](before-answer/expense-A1Pmx7/1440x900-expense-zh-restored-user.png) |
| 1280 × 800 | [简中](before-answer/expense-A1Pmx7/1280x800-expense-zh-user-original.png) · [英文](before-answer/expense-A1Pmx7/1280x800-expense-en-user-original.png) | [三项去向](before-answer/expense-A1Pmx7/1280x800-expense-zh-developer.png) · [英文](before-answer/expense-A1Pmx7/1280x800-expense-en-developer.png) · [英文 Q3](before-answer/expense-A1Pmx7/1280x800-expense-en-keyboard.png) | [自填](before-answer/expense-A1Pmx7/1280x800-expense-zh-custom.png) · [返回](before-answer/expense-A1Pmx7/1280x800-expense-zh-back.png) · [刷新后开发者版](before-answer/expense-A1Pmx7/1280x800-expense-zh-restored-developer.png) |

两种语言都核对用户版、开发者版和 Tab、Enter 定位 Q1 至 Q3。简中版逐题选择，第三题改为自由填写，返回第二题再前进，刷新后核对题号、草稿、前两题所选项及开发者版。右栏保持 0/3，未将草稿当成实答。脚本只放行页面资源、项目列表和该项目的工作台与对话 GET，拦截 0，页面错误 0。未翻译项目，未实际提交，未调用模型，未测试答后成品和续画。英文图保留项目原文，未单独跑英文草稿刷新。

复查时运行 `node proposal/evidence/2026-12-23-intent-ui/inspector/scripts/inspector-pending.mjs` 只读第二批本地回执。真实采集须另获授权，并传入 `--capture=expense` 一类的明确项目参数。只接受仍待答的隔离回执，每次新建证据目录。

## 第一批 · 意见箱 advice · 答后 V1

这批证据取自隔离 Studio 4385 的 `advice` 合成项目。原始界面早于本轮续画和排版改动。下列图片均为答复后原图，未裁剪、未重绘。

| 时间点 | 原始报告 | 可核实范围 |
| --- | --- | --- |
| 尝试抓取待答卡 | [失败记录](before-answer/pending-attempt.report.json) | 启动检查时回执已变为 V1，`Wrong receipt`，没有打开页面，答前截图 0 张。 |
| 答复后 V1 | [Chrome 报告](after-answer/real-4385.report.json) | 两种桌面尺寸、中英、两版、键盘定位 Q1 和 Q2、8 次刷新恢复。共 28 张，精选 9 张。阻断请求及页面错误均为 0。 |

答后报告原始状态为 `partial`。本次只验收一个项目，没有历史版或 `given` 引用，三个覆盖项为假。答前抓取单独失败。脚本只切换工作台界面和定位问题，未作答或操作业务数据。英文图保留项目原文。

## 答后图索引

| 桌面与界面 | 用户版 | 开发者版 |
| --- | --- | --- |
| 1440 × 900 简中 | [试用原型](after-answer/1440x900-advice-zh-user.png) | [业务选择与去向](after-answer/1440x900-advice-zh-r1-developer.png) · [定位 Q2](after-answer/1440x900-advice-zh-r1-keyboard.png) · [原话](after-answer/1440x900-advice-zh-r1-request.png) · [设计建议](after-answer/1440x900-advice-zh-r1-design.png) · [规则与测量限制](after-answer/1440x900-advice-zh-r1-measurements.png) |
| 1440 × 900 英文 | — | [业务选择与去向](after-answer/1440x900-advice-en-r1-developer.png) |
| 1280 × 800 英文 | [试用原型](after-answer/1280x800-advice-en-user.png) | [业务选择与去向](after-answer/1280x800-advice-en-r1-developer.png) |

## 脚本与来源

[原始脚本](scripts/inspector-chrome.mjs) 和 [离线夹具](scripts/inspector-fixtures.mjs) 按采集时内容保存，使用原目录相对路径。复跑时将两份副本放在仓库根下的 `tmp/intent-ui/`，从根目录运行 `node tmp/intent-ui/inspector-chrome.mjs` 即可进行离线模拟。原答后实测使用 `--advice`，仅在另获授权且对应隔离批次就绪时使用。复跑产生新目录，不覆盖本档。原始输出目录为 `tmp/intent-ui/inspector-studio-4385-1Nagwx` 与 `tmp/intent-ui/inspector-studio-4385-Blv0FK`。
