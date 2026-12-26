# 可点击目标与同角色定向读取

2026 年 12 月 23 日 · GPT-6.2 Sol Max · 隔离项目

投票和盘点两份固定响应都经 `createKernelTrial` 的生产生成、契约校验、独立验收和界面校验装成 V1。真实 Chrome 点击后从服务端读回，React Studio 右栏也完成两笔实际试用写入。两次 DeepSeek 实模走到各自的终止点，安装数为 **0/2**。 [产品回放](product-replay.json) · [React 回执](studio-replay-01/studio.json)

## 通用实现与生产入口

- `actionAvailabilityGuidance()` 提供共用英文指导。当前 RDL 契约、RDL 制页和 thin 契约提示已引用它。固定响应在实际 RDL 契约和制页请求中核对到完整文本。 [实现](../../../../code/kernel/gen/action-availability.mjs) · [产品回放](product-replay.json)
- `observeTargetAvailability()` 在原场景每笔预期成功的目标操作前，用同一身份和同一数据状态查询 `caps`。结果与原断言分歧时，从该步起停止计量该场景，避免把后续状态算作已验证。归档 B、D 均为 **31/31**。B 的 12 笔成功目标命令中有 **10** 笔在执行前缺目标编号，D 为 **0** 笔。 [逐笔审计](targets.json)
- **生产验收缺少已填充状态下的目标点击门禁。** 同一固定页面撤掉按单号查询后仍装成 V1。Chrome 看到了活动 1 的两个空档，`removeOption.ids=[]` 且无移除按钮。同一身份直接提交 `{pollId: 1, entryId: 2}` 得到 HTTP 200。原自测仍 **9/9**。独立验收第 30 步发现错配拒绝由 `GUARD` 变为 `TARGET`，产品仍安装并将对齐标为未通过。当前观察器只用于测试和审计。接入需要在契约验收的场景状态检查真实能力，再用填充过的原型验证按所选父对象渲染控件、提交和回读。`gen/pipeline.mjs` 由生成切片持有，`ui-check.mjs` 有并行改动。 [控制组 V1](chrome-control-Mlk2g6/work-version.json) · [实际浏览器证据](chrome-control-Mlk2g6/chrome.json) · [现有界面校验](../../../../code/kernel/ui-check.mjs)

## 可复用工作版

| 固定响应 | 自测 | 独立逐步验收 | 独立验收成功目标有能力编号 | 工作版与点击证据 |
| --- | ---: | ---: | ---: | --- |
| 社团选时 | 9/9 | 37/37 | 11/11 | [V1](chrome-poll-RIZUZT/work-version.json) · [Chrome](chrome-poll-RIZUZT/chrome.json) |
| 样品盘点 | 9/9 | 23/23 | 6/6 | [V1](chrome-stock-1KXW1Y/work-version.json) · [Chrome](chrome-stock-1KXW1Y/chrome.json) |

每个 V1 的 JSON 含契约、`extern`、HTML 和独立验收。同目录有 `index.html` 及 `kernel/working.sqlite`，可复制到隔离项目复用。SQLite 是本地忽略文件，保留合成操作后的数据。固定契约、预期和 HTML 由本轮事先编写，实际产品校验器读取固定预期逐步比较。 [回放入口](../../../../code/kernel/test/action-availability-replay.mjs) · [React 复用脚本](run-studio.mjs)

- **投票。** 同名成员按试用账户编号分别保存。在同一事务中追加一条同时承载个人新选择和公开汇总的修订，读回按父对象和本人选取最新记录。旧汇总也从详情查询中排除。Chrome 验证整组从 `[1,2]` 覆盖为 `[1]`，同名另一位仍为 `[2]`，切父对象并刷新后恢复另一个活动的 `[4]`。空档消失后提交、跨活动混选、重复选项和错配父子键均拒绝且库摘要一致，表单拒绝后仍保留当前草稿。活动合资格范围沿用原话和已确认答复，本例使用试用账户，无单独成员名册。 [投票点击日志](chrome-poll-RIZUZT/chrome.json)
- **盘点。** 三批记录中，盘点员甲有前两批的任务，页面只给当前批次中有权限且待处理的货格操作按钮。提交发送 `batchId`、`binId`，内核复核归属和任务资格。另一位盘点员碰同一货格、配错父子键和在旧页面重复盘点均拒绝且库摘要一致。两位同角色复核员都看到了同一货格状态，只有该批指定的人看到了备注。 [盘点点击日志](chrome-stock-1KXW1Y/chrome.json)
- **Studio。** 在临时数据目录复制两份 V1，以当前 React 工作台和本地 Kernel 服务挂右栏。投票使用键盘提交，盘点用鼠标。验证真实写入、显示读回、切人、切父对象和同角色备注差异，记录到 **0** 次模型调用。 [投票右栏](studio-replay-01/poll-studio.png) · [指定复核人](studio-replay-01/stock-designated-studio.png) · [同角色另一人](studio-replay-01/stock-other-studio.png)

方案使用 `rdl-k/1` 的单号授权读取、`caps.ids`、页面父子交集、命令父子守卫和原子提交。页面选中项负责确定当前展示范围。如果业务要求服务端证明请求来自会话当前所选父对象，当前接口没有该会话条件。本轮覆盖的是账号授权及显式父子归属。 [原有协议回执](../../2026-12-23-intent-ui/contract-time/filtered-action/existing-protocol/receipt.md)

## 实模与成本

通过隔离的 Studio 试用入口提交两个需求，回答均为合成验收。使用项目配置的 DeepSeek Flash，**10 次调用，共 230,758 tokens**，输入 36,191、输出 194,567，金额未知。以下耗时为首轮提交与答复提交各自的实际经过时间。逐次调用耗时、重试、token 和终止原因以 `usage.jsonl` 和汇总账本为准。 [实模入口](run-live.mjs)

| 需求 | 调用与 token | 经过时间 | 到达位置 |
| --- | --- | --- | --- |
| 投票 | 4 次，79,087 | 首轮 84 秒，答复 462 秒 | 契约首稿截断。唯一修正稿在 `oneBallotPerMember.check[1][2][1][2]` 引用了不存在的外层 `row`，以 `CONTRACT_INVALID` 结束。 [账本](live-poll-01/answer.json) |
| 盘点 | 6 次，151,671 | 首轮 119 秒，答复 570 秒 | 自测 **25/25**、独立 **74/74**。制页首稿和一次纠正均截断，以 `UI_INVALID / OUTPUT_TRUNCATED` 结束。 [账本](live-stock-01/answer.json) |

盘点原契约额外离线复验。独立场景的九笔成功目标操作在执行前均有编号，同角色定向读取复现。`markCounted` 只接收子键，附带父键得到 `TYPE` 且无写入。只传同一盘点员可操作的另一批的子键会成功，该笔备注仅对另一批指定复核人可见。实模稿缺固定工作版中“提交时核对父子键”的语义，九笔能力检查通过无法证明这一项。 [原契约复验](live-stock-01/contract-checks.json)

## 首败、回归与复跑

- **固定回放首败。** 初稿的 `modifies` 漏了写入时使用的可空字段，原内核回放返回 `MODIFIES`。随后非法整组选项返回的 `EXTERN_RESULT` 无法用于原独立拒绝断言，初次产品回放报 `EXPECTATION_INVALID`。用原有 `ensures` 约束完整修订，非法输入落入 `ENSURES` 并经原子回滚。首轮 Chrome 将隐藏的 `<option>` 当作可见元素等待，保留超时后改为等待其挂载。 [首份内核回放](first-fixture-failure.json) · [首份产品回放](first-product.json) · [首轮 Chrome](chrome-poll-N31K42/chrome.json)
- **定向回归。** 可点击目标、通用词汇守卫和真实页面记录校验合计 **22/22**，其中本切片 Chrome **3/3**，无跳过。 [定向日志](targeted-final.log)
- **共享工作树回归。** 早一轮 `npm run test:kernel` 为 **839/844**，五项涉及预览数据冲突、`STALE_REFERENCE` 与 `STALE_VIEW`、两条 gaps 显示断言及视觉提示断言。随后 `npm test` 里五项均通过。全量 **3027/3029 通过**，一项独立应用的同库升级与 CSV 测试达到 60 秒取消，隔离重跑仍超时。一项因系统拒绝创建合成文件符号链接而跳过。 [Kernel TAP](kernel-regression.tap) · [全量 TAP](npm-test.tap) · [隔离重跑](npm-timeout-replay.log)
- **本轮直接验证的范围。** 现有协议和生产安装入口用固定响应跑通两份 V1。实模两案均无可点击工作版。独立浏览器和 React 右栏均为隔离合成操作，产品用户确认、正式部署与服务端会话父对象边界未测。

从仓库根目录运行下列离线命令。`run-studio.mjs` 的目标目录须为新目录。要存下一轮 Chrome 工作版，可先将 `AISEP_AVAILABILITY_EVIDENCE` 指向新建的证据目录。

```powershell
$evidenceDir = 'proposal/evidence/2026-12-23-workspace/availability'
node --test --test-concurrency=1 code/kernel/test/action-availability.test.mjs code/kernel/test/action-availability.browser.mjs code/kernel/test/domain-guard.test.mjs code/kernel/test/ui-record-probe.browser.mjs
node "$evidenceDir/audit.mjs" '' "$evidenceDir/chrome-poll-RIZUZT/work-version.json" "$evidenceDir/chrome-stock-1KXW1Y/work-version.json" "$evidenceDir/chrome-control-Mlk2g6/work-version.json"
node "$evidenceDir/run-studio.mjs" "$evidenceDir/studio-replay-02" "$evidenceDir/chrome-poll-RIZUZT" "$evidenceDir/chrome-stock-1KXW1Y"
```
