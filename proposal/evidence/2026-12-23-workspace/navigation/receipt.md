# React Studio 六视图与连续预览验收回执

2026 年 12 月 23 日，GPT‑6.2 Sol Max。按已认可的规则工作区设计稿实现 React Studio，并核对 1440 × 900 和 1280 × 800 的 Chrome 实图。保留用户版三栏布局，技术视图从开发者版进入。 [实施方案](../../../plans/2026-12-23-aisep-prototype-change-and-developer-views.md)

## 交互与接口

- 开发者版可切换原型、理解、DSL、变更、知识库、代码与交付。四个协作视图共用 `{model,t,projectId,focus,navigate}`。`model` 取完整的 `useKernelProject` 返回值。`navigate(view, patch)` 合并共享选择，`focus` 可带 `requestId`、`kind`、`id`、`path`、`file`。规则类别沿用 `commands`、`queries`、`entities`、`invariants`、`roles`。换项目重置选择，历史轮次只读。 [工作区入口](../../../../code/studio-prototype/src/KernelWorkspace.jsx)
- 理解页按轮次呈现原话、实答、规则、依据与检查。原型定位使用当前请求和身份的实际绑定。切视图保留当前试用、身份、引用、对话草稿和题卡实答。键盘可切换标签、调整栏宽、进入审阅并返回。 [理解页](../../../../code/studio-prototype/src/KernelInspector.jsx)
- 已有工作版的后续提交携带 `working` 和 `session`。在预览中提交、采用、放弃或以 `method: 'undo'` 撤回一步时，绑定当前 `kernel.preview.request` 为 `previewRequestId`。步数和撤回能力读取 `stepCount` 与 `canUndo`。生成期间可写下一条草稿。失败后可继续试上一稿，正在编辑的文字与上次提交均可找回。 [前端会话](../../../../code/studio-prototype/src/useKernelProject.js) · [服务端协议](../preview/receipt.md)
- 输入框上方按 `kernel.unimplemented` 显示待办。审阅展示可定位的原话并禁用确认导出。用户展开对应条目后仍需点“确认撤回”，请求带 `method: 'withdrawUnimplemented'`、对应 `requestId`、`session` 和 `confirmed: true`。有未定位的内容时，可展开相应轮次里保存的原话。 [对话与撤回](../../../../code/studio-prototype/src/KernelConversation.jsx)

## Chrome 实测

Chrome 159.0.8154.113 使用独立浏览器上下文、每案独立的 Windows 临时目录和随机 `127.0.0.1` 端口。React 通过实际 Studio HTTP 路由访问 SQLite。以归档报销本的契约、实答、验收和已生成页面恢复 V1，普通操作与导航案消耗 0 次固定回复。连续预览案进入固定回复队列 14 次，其中一次注入传输失败。外部模型调用为 0。 [报销本归档](../../2026-12-23-intent-ui/studio/expense/) · [浏览器用例](../../../../code/studio-prototype/tests/kernel-workspace.browser.mjs)

| 路径 | 浏览器结果与截图 |
| --- | --- |
| 用户版与六视图 | 写入 300 元报销单并从列表读回，选择该行后从理解跳到 DSL，再定位原型控件。切身份与切回时核对引用隔离、原型草稿和对话草稿。知识页读取实际实践目录，交付页列出实际工作版 `contract.json`。换到第二个隔离项目后回到原型并清除跨项目选择。 [用户版](01-prototype-user-1440.png) · [理解](02-understanding-1440.png) · [DSL](03-dsl-1440.png) · [知识库](04-knowledge-1440.png) · [代码与交付](05-delivery-1440.png) |
| 中英文、窄栏和键盘 | 切英文保留中文原话、试用身份与未发文字。暗色 1280 × 800 窗口内用键盘把右栏缩到 480 px，六标签均在栏内。打开审阅后可用 Escape 返回理解页，试用和审阅未发起生成。 [暗色窄栏](06-understanding-en-dark-1280.png) · [暗色审阅](07-review-en-dark-1280.png) |
| 连续预览 | 从首次外观调整接着修改。生成期间能起草，失败保留上一稿、试填和新草稿。第三步回答“备注由谁填写”，切页后答案仍在，随后在试用中提交带备注的单并读回。刷新恢复第三步，撤回恢复第二步和试用记录，旧请求不能采用。放弃恢复工作版，首步也可撤回。纯样式采用后业务版仍为 V1。 [生成中起草](08-generation-with-next-draft-1440.png) · [失败与保留](09-failed-preview-and-saved-input-1440.png) · [第三稿](10-preview-3-steps-1440.png) · [变更对照](11-preview-changes-1440.png) |
| 交付门禁和撤回 | 附件要求未落实后，另改金额字体并采用。浏览器刷新后实测字体为 32 px，原 `requestId` 和待办仍在，审阅保留原话且确认导出不可用。展开撤回入口没有发请求，点确认后新请求精确指向该事项。待办消失、审阅恢复可确认，两次审阅均未发导出请求。 [交付拦截](12-review-pending-change-1440.png) · [明确撤回](13-pending-withdrawal-1440.png) |

## 回归与边界

- Chrome 导航、连续预览、恢复、项目链接合跑 20/20，无跳过。早先一次录入在页面初始读取结束前点了提交，后续等待初始列表并断言命令响应。加入无关样式反例后，首轮仍停在只读理解页，从隐藏面板等待步数超时。复跑先回到原型，再核对工作台、视口和审阅。 [浏览器合跑](browser.log) · [首次反例回放](browser-before-pinned-notice.log)
- 最终复拍曾与整仓并行回归重叠，两个浏览器用例都在首次原型加载时超时。待整仓结束后独立复拍，两个用例均通过，更新后的规则摘要已分行显示操作条件与结果。 [超时记录](browser-under-repository-load.log) · [最终浏览器复拍](browser-workspace-final.log)
- React `npm test` 111/111，无跳过。Vite 生产构建输出到新临时目录，主 JS 768.57 kB，gzip 237.70 kB。Vite 报出大包提示。 [React 测试](react-tests.log) · [构建日志](vite-build.log)
- 从 `code/` 运行整仓 `npm test` 得到 3015 项通过、13 项失败、6 项取消、1 项跳过。将所有失败或取消所属的 13 个测试文件按 `--test-concurrency=2` 重跑，148/148 通过。 [整仓首次日志](repository-tests-full.log) · [限并发复跑](repository-recheck.log)
- 本次浏览器验收使用归档报销本和固定回复，实际试用写入发生在隔离库。真实模型生成、新领域连续改动、正式交付与部署未在本次 Chrome 测试执行。测试点击和题卡实答仅用于本次验收。服务端的独立连改、数据库重启、并发与导出拒绝另有回执。 [后端回执](../preview/receipt.md)

从 `code/studio-prototype/` 可复跑浏览器用例。

```powershell
$env:AISEP_NAVIGATION_EVIDENCE = 'E:/AISEP_New/proposal/evidence/2026-12-23-workspace/navigation'
node --test --test-concurrency=1 --test-reporter=spec tests/kernel-workspace.browser.mjs tests/kernel-resume.browser.mjs tests/project-link.browser.mjs
```
