# U5 项目理解与执行证据回执

2026-12-30。用户版按当前版本的查询权限和实际规则展示各角色可查看的范围、动作条件及其来源。查询范围变化与新增动作的条件放在全貌首屏；非成员没有对应查询权限时明确说明，不从角色名称或原话推断规则。条件按角色分别计算，避免把一个角色的限制套给其他人。开发者执行页区分模型调用返回、候选校验失败和可核实的重试，不凭同名任务或时间重叠补编。

## 对照与来源

- 留言板：真实模型生成的合成项目归档 `board-round3`，使用 SQLite 只读备份及独立随机端口；原归档操作前后逐文件哈希一致。对照 [1440 修改前](before-board-1440.png)、[1440 修改后](after-board-1440.png)、[1280 修改前](before-board-1280.png)、[1280 修改后](after-board-1280.png)。修改后首屏可见班级成员的查看范围、非班级成员未获查询权限及本人创建才能删除；展开可查看规则来源。
- 跨领域：报销和采购为合成规则与合成试用数据，在真实 Kernel 上运行，不是模型新生成的项目。见 [报销 1440](after-expense-1440.png) 和 [采购 1280](after-purchase-1280.png)。采购页把审批入账改为实收入账的前后结果分开，试用横条仅连接可核实的选中单据和关联物料。
- 开发者：`qa-round2` 为真实模型生成的合成归档，只读备份后查看。见 [1280 修改前](before-execution-1280.png)、[1280 修改后](after-execution-1280.png)、[1440 修改后](after-execution-1440.png)。该失败轮有三次调用返回，最终契约候选未通过校验。原始用量日志能核实该轮两次重试，但执行 API 尚未把重试字段关联到节点，所以界面诚实显示“执行记录未关联重试次数”，不臆造每次调用的归属。

## 验证

- Chrome 159.0.8154.113，1440×900、1280×800。留言板副本实测角色筛选、规则来源、详情、历史只读、返回后未提交澄清答案和试用身份保留；模型与标题模型调用均为 0，页面异常为 0。自动记录见 [浏览器事实](after-browser-facts.json)。
- 首次回归失败保留在 [失败截图](after-composer-failure.png)：归档中有未完成的澄清卡，普通对话输入框因此不在 DOM。测试改为选择但不提交该卡答案并核对往返后保留；没有删除或提交原卡。
- `node --test --test-concurrency=1 --test-reporter=spec tests/project-understanding-u5.browser.mjs`：1/1 通过。
- `node --test --test-concurrency=1 --test-reporter=spec --test-name-pattern='wide understanding uses' tests/project-understanding.browser.mjs`：1/1 通过，另覆盖真实 Kernel 报销/采购、选中单据、身份、草稿、历史、引用、预览及中英文深色；模型调用 0。
- `node --test --test-concurrency=1 --test-reporter=spec tests/project-understanding-u5.test.mjs tests/developer-execution-u5.test.mjs tests/project-understanding-model.test.mjs tests/project-understanding-u2.test.mjs`：41/41 通过。
- `npm run build -- --outDir <独立临时目录>` 通过；相关已跟踪文件 `git diff --check` 通过。未运行 `code/` 全量测试，也未进行真人批准或外部模型调用。
