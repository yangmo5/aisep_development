# 独立验收失败后的交付门禁

2026 年 12 月 23 日。以现场两次 409 的请求号与原话、归档报销 V1 契约和隔离 SQLite 为基准。HTTP 服务监听随机本机端口并注入固定响应。固定回复构造一项独立验收分歧，模拟同一条 `UNVERIFIED_CHANGE` 分支。现场的 `TYPE`、`GUARD` 拒绝分层另行验证。外部模型调用为 0，现场服务和项目未参与。[备注现场请求](../live/note.request.json) · [500 元现场请求](../live/future.request.json) · [现场回执](../live/README.md)

## 行为与数据

- `POST /conversation` 保持 `409 UNVERIFIED_CHANGE`。`GET /conversation` 可读取 `blocked` 轮次的原话、实答和请求号，`GET /workbench` 在 `kernel.unimplemented` 读到对应事项。旧稿、试填记录、预览会话和已打开的题卡仍可用。打开新服务后以新 session 重新读取。
- 带选填备注的失败发生在已有外观预览上。上稿和其中的试填仍可用。采用该外观后仍为 V1，只有工作库历史数据保留，导出返回 `409 UNIMPLEMENTED_CHANGE`。500 元失败同样拦截，重开服务和再采用无关样式均保留阻拦。
- `POST /kernel` 可用 `method: 'withdrawUnimplemented'`、对应 `requestId` 和 `confirmed: true` 撤回一件。重复发送原失败 ID 复用 409，历史与待办没有多一条。陈旧提交、晚到的独立验收、普通问答和模型通信失败不会产生待办。
- 用新请求号重试时核对原话、经授权的记录与读取范围、题卡和实答。相近措辞、另一笔记录和同卡的不同实答均独立处理；未确认的直接留言可经同一原话后续澄清解决。重复失败的同一事项合用一条待办，各轮历史保留。
- 固定规则与独立验收通过后，待办在预览和放弃时仍存在。再次打开并采用才解除。采用后旧 300 元仍待批，新 300 元已通过，隔离项目可以导出 V2。外观续改、放弃并再次预览会携带可核对的结清依据。

## 回归记录

- [加强前首败](unverified-change-context-first.log) 复现重复 POST 回 200、题卡回复只引用到原问题、同一记录的重复失败拆成多件。[第一轮加强复验](unverified-change-context-recheck.log) 四项通过。
- [跨域首个交付回放](../continuity/replay-delivery-guard.json) 暴露计算只在写后读取上体现时，已采用仍留待办。结清判据使用现有独立重放中的实际结果差异，包含写入后对同一流程的读取。
- [共享树导入失败](unverified-change-import-stop.log) 发生在启动前，当时相邻管线仍引用临时缺失的 `gen/first-view.mjs`。该导入结束后，当前树的六项专项均通过。[专项输出](unverified-change-http.log)
- 最终 Chrome 在卷材案从 409 走到采用并恢复审阅确认，实际保存并读回 125、128 和 126 毫米。预约与定向意见的门禁、复验和保留项另见[跨域回执](../continuity/receipt.md)。
- 本次八个测试文件的定向复验为 **103 通过、0 失败、0 跳过**。范围含报销三句一次采用、八轮回放、跨身份读权限和交付门禁。[定向输出](unverified-change-full.log)
- 本次整仓 `npm test` 为 **3062 通过、1 失败、1 跳过**。Windows 的 Harness 不存在 PID 测试在整仓运行中断言 `false !== true`，确认目标 PID 不存在后单项复跑通过。跳过项是 Windows 拒绝创建合成文件符号链接。[整仓摘要](unverified-change-npm.log) · [PID 单项复跑](unverified-change-npm-recheck.log)

从 `code/` 执行。

```powershell
node --test --test-concurrency=1 --test-reporter=spec --test-name-pattern='HTTP keeps|unverified resolution|failed preview answer|question and transport|different records|late reply' kernel/test/preview-chain.test.mjs
```

实现与测试见 [kernel-trial.mjs](../../../../code/agent-v1/server/core/kernel-trial.mjs) · [preview-chain.test.mjs](../../../../code/kernel/test/preview-chain.test.mjs)。生效对象为补丁生效后提交的失败请求。现场旧请求当时没有落盘，此次隔离回放未补写现场事项。
