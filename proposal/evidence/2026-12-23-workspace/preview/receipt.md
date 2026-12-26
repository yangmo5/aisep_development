# Kernel 连续预览服务端回执

2026 年 12 月 23 日。开发会话核对为 GPT‑6.2 Sol Max。以[已批准方案第四节](../../../plans/2026-12-23-aisep-prototype-change-and-developer-views.md)和[真实报销 V1 契约](../../2026-12-23-intent-ui/studio/expense/requests/97b82c3a-bf2c-469c-b4ff-b006c5e6f815/snapshot/contract.json)为准。隔离 Windows 临时目录、本机随机 HTTP 端口、真实 SQLite。用户项目、已有试用服务和模型配置均未参与。外部模型请求 0，所有答复、采用及业务数据均为测试输入。

## 工作台协议

- 后续 `POST .../requirement-space/conversation` 带 `session`。预览内另带 `previewRequestId`，取当前 `kernel.preview.request`。返回的题卡带所绑定的 `previewRequestId`。
- `POST .../requirement-space/kernel` 使用 `method: 'undo'` 撤回一步、`'discard'` 放弃或 `'adopt'` 采用。三者可附 `previewRequestId`。`session` 与当前请求均核对。过期返回 `STALE_BASE`，题卡过期返回 `STALE_CARD`，生成中的重复请求或版本动作返回 `BUSY`。老单轮客户端可以继续使用原有会话和版本字段。
- `kernel.preview.stepCount` 是当前累计步数，`canUndo` 指示可撤回，`parentRequestId` 指变更所基于的那一稿。首步撤回回到已采用版。`base`、`changes`、`visibility` 和 `actionImpact` 以已采用版为参照。结构不兼容时 `trialConflict` 说明旧稿试填无法转入当前稿，旧稿仍可通过撤回恢复。工作数据并发变化时，旧会话立即过期，允许按新数据重新核对同基版候选。
- `kernel.unimplemented` 始终是数组。已采用项目的未落实要求随请求号保存，采用无关样式和重启后仍可见。服务端导出返回 `UNIMPLEMENTED_CHANGE`。用户可通过 `method: 'withdrawUnimplemented'`、对应 `requestId`、`confirmed: true` 明确撤回。按原题卡改答或以可核验结果解决的要求随采用结清。
- `409 UNVERIFIED_CHANGE` 的既有项目变更同样留存原话、实答和请求号。相同上下文的重试经独立核对并采用后结清。若两个提交的题卡实答或所选记录不同，它们各自留存。[交付门禁补验](unverified-change-http.md)

实现入口是 [kernel-trial.mjs](../../../../code/agent-v1/server/core/kernel-trial.mjs)。[kernel-preview.mjs](../../../../code/agent-v1/server/core/kernel-preview.mjs)管理按稿保存的试用副本。[change.mjs](../../../../code/kernel/gen/change.mjs)以工作库为累积比较和采用依据。[kernel-preservation.mjs](../../../../code/agent-v1/server/core/kernel-preservation.mjs)重跑已有契约场景及已通过的独立验收，按当前原话、实答和新旧实际结果保留或记录替代。业务触发制页时，`generateUi` 收到当前预览的 HTML 和本轮请求。兼容数据迁移使用已有 RDL 规则与 SQLite 布局迁移。一次采用传回验收后的实现，副本试填继续与工作库隔离。

## 实测

| 路径 | 结果 |
| --- | --- |
| 三句一次采用 | 放大金额、加选填备注、去掉备注。生成器两次收到正确上一稿和请求。中间稿兼容试填经页换和重启可读。删除有试填值的字段时报告结构冲突。最终仍是 V1，只写入一次界面修订，契约与原 V1 相同，工作库无试填记录。 |
| 1–2，布局、选填字段 | 先采用布局，仍为 V1。之后加字段到 V2，旧单备注为 `null`，布局标记延续。 |
| 3–4，500 元门槛、问答 | 200、201、300、500 元新单直接过，501 元待批。旧 300 元在负责人待办，预览可批。采用后旧单仍待批，预览写入未带回工作库。新 300 元已通过。问答只消费一个固定响应，工作台视图相同，同事双方读不到对方同笔记录。 |
| 5，负责人提交 | 用模拟实答生成 V4。负责人可查本人单，`GUARD` 拒绝自审且仍待批，另一负责人可批。 |
| 6，扩大可见范围后放弃 | 预览中乙可读甲旧单，并另写一笔。放弃后恢复 V4、甲乙权限及原数据。 |
| 7，改回 200 元及并发 | V5 新 200 元通过、201 元待批。500 元阶段已通过的 300 元及其备注仍在。禁自审仍有效。两个 Node 子进程从各自连接竞争同一待办，结果一次成功、一次 `TARGET` 拒绝。 |
| 8，过期、刷新、交付门禁 | 旧窗口采用返回 `STALE_BASE`。重开服务仍读到 V5、V1–V4 历史、旧 300 元待批和新 300 元通过。读工作台和原型不消费固定回复。未落实附件要求在样式采用、重启后仍拦住 `export`，明确撤回后清除待办。 |
| 失败、撤回和重启 | 模拟制页中断，保留旧稿、当前试填和可续画点。进程重启后重建正确的选择引用，只以固定响应续画。第二次并发提交和生成中的采用返回 `BUSY`。题卡答复可以接到当前稿，撤回后旧题卡与旧请求被拒；撤回第一步回到工作版。另从新 Node 进程恢复同一稿和试填记录，并在真实 Studio HTTP 路由验证 `adopt` 的 409 和重启后 `undo`。 |
| 并发基版、权限和历史验收 | 另一 SQLite 连接写工作库后按新行重新核对，旧窗口不能采用。两服务对象并行制页时，迟到结果丢弃，最新稿和轮次保留。故意扩大本人查询且删掉旧跨身份自测的候选，以 `BUSINESS_REGRESSION` 拦下。 |

八轮消耗 22 条固定响应，每条模拟计量 13 token。三句回放的版次检查、八轮的历史数据断言及权限反例都在[定向回放源码](../../../../code/kernel/test/preview-chain.test.mjs)。[最终专项](final-replay.log)为 8/8，[定向回归](continuous-preview.log)为 108/108，均无跳过。[全 Kernel 复验](kernel-recheck.log)为 847/847。该次全 Kernel 运行后补入已验证需求在放弃和重新采用时的结清反例。[整仓 `npm test`](npm-test.log)有 3029 通过、0 失败，1 项跳过是 Windows 拒绝创建合成文件符号链接。

从工作树根目录运行 `node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/preview-chain.test.mjs` 可单独回放。从 `code/` 运行 `npm run test:kernel` 可复验全 Kernel。

## 首败和边界

- [首轮定向回归](first-regression.log)有 10 项失败。9 项是新题卡基准判断调用缺失符号；1 项来自每轮重建计量器打乱旧客户端恢复顺序。修正比较并保留旧客户端计量后，原 58 项通过。
- [首轮完整回放](first-full-replay.log)在负责人实答处误拒同事角色保留，因为旧规则里针对负责人的否定条件被按所有角色计算。另有测试清理在 Windows 先删目录后关 SQLite 的 `EPERM`。后续按角色判断、先关连接再清理。[第二轮回放](replay-pass-2.log)在扩大读取处暴露固定脚本把已结单的 `GUARD` 拒绝写成了 `TARGET`。修正固定预期，实际审批仍拒绝。真实 HTTP 专项初次把项目创建 `200` 误写为 `201`，已修正。 [初次 HTTP 断言](targeted.log)
- 首次全 Kernel 回归为 836/843。定向复测修复读取竞争的 SQLite 等待、续画失效码和待解决事项视图断言。首轮还观察到三处并行中的制页提示与样式断言失败，随后共享树复验均通过。 [首轮全 Kernel 日志](kernel-regression.log)
- 八轮的页面输出为固定 HTML。后端测试实际执行业务写入与查询，并核对制页输入和布局标记。后续跨案复验另用 React 和 Chrome 跑了预约、同角色定向意见和新卷材工具，预约右栏未提交草稿跨服务重启仍失败。[跨域回执](../continuity/receipt.md)
- 真实模型生成、导出包脱离 Studio 运行、正式部署、进程强制断电及多宿主并行部署待验证。保留门禁在测试过的规则与独立样本上生效，任意脚本和未观测动态依赖的行为等价性待验证。
