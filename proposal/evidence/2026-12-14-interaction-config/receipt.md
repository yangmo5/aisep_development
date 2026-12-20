# 2026 年 12 月 14 日 · Studio 交互与配置核对

本次在 Windows、Node.js 24.15.0 上验证。Studio 和 Harness 均未发起新的真实生成请求。自动标题用计数替身验证，花店项目使用[已归档的计划](../2026-12-14-direct-use/generation.json)。本次没有真人确认、付费模型消耗或新的 Harness 效果对照。

## 观察与边界

| 核对对象 | 实际结果 | 证据 |
| --- | --- | --- |
| 配置入口 | 给 PowerShell 和 npm 同样的随机端口请求及临时目录，三种工作流摘要逐项相等，未建数据目录。单次需求尝试的默认上限为 120、24、12。内部生成预算独立 | [两套入口的核对结果](launcher-check.json) |
| 重复启动 | 在含空格和中文的临时目录启动实际服务。用分配的端口经 Node 和 Windows PowerShell 成功复用。换工作流或目录时拒绝，原首页仍响应，另一个目录未创建 | [8 项定向检查](config-tests.txt)及[测试实现](../../../code/test/studio-config.test.mjs) |
| 项目标题和业务问题 | 本地标题在后续回复中保持，手工名称受保护，自动起名调用替身 0 次。检查提取器与两档原型提示词，保留正式审阅指令。单条有来源需求和零假设通过文档质量子检查，缺少来源仍有警告 | [项目标题](../../../code/agent-v1/server/core/project-title-service.mjs)及[文档子检查](../../../code/agent-v1/server/engine2/hard-checks.mjs) |
| 工程任务包 | 有预置工程骨架的任务不再同时要求读取外部指导、允许临时启动服务器。未预置的任务保留其按需读取和执行约定。两者都指向电脑浏览器。预置提示仍满足原有大小限制 | [任务包](../../../code/agent-v1/server/harness/task-package.mjs)及[提示测试](../../../code/agent-v1/tests/route-a-rdl-service.test.mjs) |
| 花店项目 | 在临时服务和独立浏览器中重放。初始工作版 2，脚本采用后为 3，9 组检查通过。覆盖批量拒绝、输入恢复、中英文切换、取消、采用、离线和刷新 | [浏览器结果](checks.json)及[重放程序](../../../code/experiments/direct-use/replay.mjs) |
| 下载的 HTML | 1440×900 和 1280×800 无整页横向溢出。仅提供 HTML 时缺少 requirements.md，正式工程检查仍失败，另有 IR、评审和一致性提示 | [检查明细](desktop.json) · [1440](checks/1440.png) · [1280](checks/1280.png) |

## 回归和复现

最终[全量测试](regression-summary.txt)共 772 项，771 项通过、0 失败，Windows 拒绝创建测试符号链接而跳过 1 项，耗时约 169 秒。定向 8 项已计在全量内。另有 [6 项独立测试](additional-tests.txt)通过。设计变量工具核对了 39 个 JSON 与 CSS 变量。可在 `code/` 执行以下命令，桌面回放按 [README](../../../code/README.md) 配置本机浏览器和 Playwright。

```powershell
npm run config
node --test test/studio-config.test.mjs
node agent-v1/scripts/build-ui-tokens.mjs --check
npm test
node --test experiments/requirement-trace/forum-hide.test.mjs experiments/requirement-trace/studio-request.test.mjs experiments/quick-prototype/source-rule.test.mjs
$out = Join-Path $env:TEMP ('aisep-review-' + [guid]::NewGuid().ToString('N'))
node experiments/direct-use/replay.mjs $out
node experiments/direct-use/desktop.mjs $out
```

本轮查出了三类具体问题。首次检查时随机分配的端口影响实例匹配，后续一句修改会覆盖本地标题，文档检查对简短需求和空假设发出数量警告并误计其他章节。相应测试先失败，修正后通过。未复测真实模型能否稳定减少追问，未测用户耗时提升。历史 v1 严格模式、专用案例、已采纳的正式需求包和单表试用各有自己的执行规则。
