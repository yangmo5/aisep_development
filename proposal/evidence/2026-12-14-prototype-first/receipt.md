# 先试原型再生成应用 · 2026 年 12 月 14 日

## 要检验的事

在单表工作版里，用户能否先用示例和内置数据流试一笔业务、改一条规则、核对主要流程，再自行决定是否进入下一步。尤其检查普通试用和打开审阅时有没有额外请求模型，有没有提前启动软件开发。

## 结果

[浏览器检查](checks.json)的 14 组任务通过。[请求和运行计数](prototype-cost.json)记录了一次归档首轮回答、零次真实模型调用、零次工程运行。脚本使用临时项目 `p_20261214_86fb71` 和合成订单。工作版从 r2 到 r3 的变化仅为脚本采用姓名上限调整。没有代用户确认范围、生成应用或验收交付。

| 观察点 | 发现和判断 |
| --- | --- |
| 模型调用 | 修正前打开没有已存建议的审阅面板即触发 `suggest-review`，见[失败断言](before.txt)。修正后普通试用、进出审阅和这次局部变更未向消息、发布或应用方案接口发出 POST。首次结构化回答以外，模型替身没有收到调用 |
| 第一笔业务 | 在[空原型](screens/fresh.png)中先填“小林”，再点[填入示例](screens/example.png)。姓名保留，花束和日期填入空项。核对存储摘要和历史均未改变。脚本随后清空表单，另用批量操作试写数据 |
| 业务结果 | 含无效日期的批次整批拒绝，修正后一次写入 5 条。随后改变 3 条订单的状态。[修改上限](screens/rule-review.png)时提示 1 条已有记录超长。采用后 5 条均保留，新增超长姓名被拒绝 |
| 核对流程 | [中文 r3](screens/review.png)显示姓名最多 4 字、初始状态和状态可自由切换。按 Esc 返回试用并恢复焦点、草稿和数据。[英文视图](screens/review-en.png)保留业务原文。两种入口复用一个面板。检查标题和起草按钮在对应桌面视口内 |
| 主动起草 | 另行点击一次「用 AI 起草验收条件」，浏览器拦截到唯一的 `suggest-review`，请求携带 r3 和对应摘要。模拟失败后允许重试，记录不变。拦截发生在浏览器，未测试真实模型起草质量和费用 |
| 电脑端与离线副本 | [桌面检查](desktop.json)的 [1440×900](checks/1440.png) 和 [1280×800](checks/1280.png) 均无整页横向溢出。只交一个 HTML 给工程检查会因缺少 `requirements.md` 失败，结构化需求和原型评审等证据也不足。离线原型不满足正式交付条件 |

[全量回归](regression-summary.txt)共 773 项，772 通过、0 失败，1 项因 Windows 拒绝创建测试用符号链接跳过。[定向复测](focused-tests.txt)28 项均通过，属于全量中的相关用例，覆盖字段、试算、角色和语言等。另核对了 39 个共享设计变量。[本机实例检查](served-ui.json)通过只读 GET 核对 4332 端口提供的 7 份前端文件和花店项目对话。交互回放使用独立服务，未在该实例写入试验记录。

## 复现与限制

在 `code/` 使用 Node.js 24、本机 Chrome 和可解析的 `playwright`。浏览器路径可由 `CHROME_PATH` 指定。在新临时目录执行以下命令。

```powershell
$out = Join-Path $env:TEMP ("aisep-trial-" + [guid]::NewGuid().ToString('N'))
node experiments/direct-use/replay.mjs $out
node experiments/direct-use/desktop.mjs $out
node --test agent-v1/tests/collection-interface.test.mjs agent-v1/tests/collection-prototype.test.mjs agent-v1/tests/studio-language.test.mjs agent-v1/tests/studio-trial-roles.test.mjs
npm test
```

[回放服务](../../../code/experiments/direct-use/replay.mjs)只使用[历史回答](../2026-12-14-direct-use/generation.json)的已归一化计划。核对首次草稿哈希与历史值一致，统计替身调用，排除仅生成需求候选的记录后统计工程运行。[浏览器脚本](../../../code/experiments/direct-use/accept.cjs)区分普通交互与主动请求。服务端原生试用有读写开销。不能从一次归档重放推断真实首轮、复杂反馈或正式开发的 token 数，也没有在花店样本上测量相对直接 Harness 的总节省。

下一项验收需先写定角色、初始记录、允许和拒绝的预期，再以多角色或跨表流程检验。记录用户确认前出现的漏项、返工、模型调用和工程运行。同一份已确认规格进入正式开发后，另测真实应用的行为及交付成本。
