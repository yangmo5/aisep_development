# L5 结构纠偏与 V4 外观对照

## L5 结构纠偏

首答把新增来源、字段和接口写进 `ruleEdits`，原校验在 `ruleEdits[0]` 拒绝。旧纠偏给的仍是局部说明和裁剪版，第二答按说明用 `verify` 请求完整资料，最终缺 `$.version`。修改后，结构提案仍走原失败校验并原样存档。原有的一次纠偏带上完整前版、首败、原答与本轮需求，要求提交可执行业务稿，保留有效的界面任务。常规错锚点仍用同一基版纠正。模型默认调用预算保持原样。

- [真实两答离线重放](../../../../tmp/board-cycle-transfer/l5-structural-9pZ9LK/replay.json) 对照了 V4、两次原始回复和两份失败存档，确认第二次请求已获得完整起稿资料。归档第二答只有计划，仍被缺 `$.version` 拒绝。本次重放没有模型请求。
- 合成定向用例验证一次纠偏提交完整稿后通过独立核验，同时落实界面编辑。旧锚点反例仍走局部纠偏。[新增用例](../../../../code/kernel/test/route-turn.test.mjs#L362)
- `node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/route-turn.test.mjs code/kernel/test/turn-plan-protocol.test.mjs code/kernel/test/domain-guard.test.mjs` 通过 37/37，零跳过。相关三文件 `git diff --check` 通过。已通知 Wegener 加载根工作区新代码。L5 新提示的真实生成结果待接力验证。

## V4 纯外观实验

从静止 V4 复制，在 React Studio 用 Chrome 1440×900 从对话框发出一条纯外观需求。请求 `cd618c7f-1f6a-4c4c-8d47-ee4dbce12bf9` 首次完成，HTTP 200，返回 `presentationOnly:true`，墙钟 55.533 秒。DeepSeek Flash 协调 9,663 token、制页 34,520 token，共 **44,183 token**。模型合计 52.294 秒，两笔均为首试。右栏首屏约从四条增加到六条，最新留言置顶，作者与状态贴着正文，规则说明合为一行。[原生计量](../../../../tmp/board-cycle-transfer/appearance-20261223-233937/studio/projects/p_20261223_b7f6c5/kernel/7c44f443-6dda-4ae5-91e8-247167a54b2e/usage.jsonl) · [桌面对照](../../../../tmp/board-cycle-transfer/appearance-20261223-233937/turn-desktop.png)

采用版仍为 V4。只读比较确认采用契约、原采用页面和 8 条原始业务行逐项一致，契约 SHA-256 为 `0bec4f8c4f2df0baa8ad21fc60d2b001a552e573bb964c3cedcb61187e7f69f4`。展示端继续保留预览，试填由另一隔离副本执行。负责人在展示端另做了人工试填，保留了一条待审记录。[隔离预览](http://127.0.0.1:56360/?project=p_20261223_b7f6c5)

额外 Chrome 实点显示，学生提交收到「已提交，等待老师审核；其他同学暂不可见」，同学看不到，老师可审核。老师直接提交收到「已发布，全班可见」，同学刷新后能读到获批留言与老师发布的留言。首次自动查找审核按钮因选择器失败，换用生成页已绑定的操作区域后走通，期间没有额外模型调用。外观结论限于这一份 V4 和桌面尺寸。[角色验收](../../../../tmp/board-cycle-transfer/appearance-20261223-233937/chrome-verification.json) · [学生截图](../../../../tmp/board-cycle-transfer/appearance-20261223-233937/student-desktop.png) · [老师截图](../../../../tmp/board-cycle-transfer/appearance-20261223-233937/teacher-published-desktop.png)
