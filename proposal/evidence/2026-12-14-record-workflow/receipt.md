# 在 Studio 里交接同一张调拨单 · 2026 年 12 月 14 日

## 直接试用

打开本机的[仓库调拨项目](http://127.0.0.1:4333/?lang=zh-CN&project=p_20261214_92d862)。[首次打开时](live.png)，仓管员已提交两张模拟单据，T-99 自动批准，T-100 等待主管审批。A 仓有 300 件 SKU-01，B 仓还没有该商品的库存记录。

选中 T-100，点「切换为仓库主管」「填入示例」「批准调拨」。回到仓管员，点「填入示例」「过账」。也可以自己填写意见。主管不能查看余额。仓管员能看到批准后库存仍在 A 仓，过账后 A 仓 200 件、B 仓 100 件。试用会改变本机项目。点「重置」并确认会清空本版所有角色的试用记录，恢复为 A 仓 300 件、空单据列表。重置不会重新提交这两张单。

在 `code/` 中恢复此实例可运行 `node studio.mjs --port 4333 --data-dir data/studio-transfers-qIkmNQ --reuse`。参见[创建时数据](instance.json)、[浏览器首次读取](live-check.json)和[模型与静态文件核对](served.json)。服务用常规 Studio 入口，沿用 `deepseek-official / deepseek-flash`。未重启 4318 和 4332 的已有实例。试验没有向供应商发请求。

## 输入来源与判断范围

采用[历史 v2.1 工作版](../../../code/data/studio-v21-showcase-fixed/projects/p_20261210_dd89a4/dsl/requirement-space/revisions/space-3.json)的规格。保留[可复现的规格副本](../../../code/experiments/record-workflow/warehouse-r3.json)，逐项比较与历史 `space` 一致，唯一处理是清空旧事件。旧项目未改动。[旧规格的基线](../2026-12-14-transfer-baseline/receipt.md)重跑 25 步，结果与归档 JSON 一致。该规格没有余额查询。

[样本构造代码](../../../code/experiments/record-workflow/fixture.mjs)创建独立工作版 r1，保留提交、批准、过账和登记库存的业务条件和写入规则。新增的示例政策允许仓管员和主管查询全部单据，仅仓管员可按仓库和商品查看库存。另有初态、示例、两种语言的标签及由原业务条件触发的拒绝提示。这些均是实验设定。没有从未见需求重新生成工作版。实际项目和浏览器回放的工作版摘要均为 `9187e651dfa2c4eafc66b3274385832ecc48ad5b05f20210463444ede0d90c04`，试用数据目录独立。

[原生试用](../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs)维护唯一的业务数据。[记录绑定](../../../code/agent-v1/server/requirements/space/hci/record-board.mjs)检查无参主查询的显式单列业务键、创建时的写入、命令的唯一行检查、状态条件以及更新同一行且保留主键的表达式。无法唯一确定时保留详细试用。存在多个可绑定主表、复合主键及其他表达式的流程不在本轮覆盖范围。关联表可用复合键。按角色重新查询，行标识缺失或重复时不提供快捷操作。模拟角色不能替代部署后的登录和权限实测。

[Studio 视图](../../../code/agent-v1/ui/studio/record-board.js)携带单号，按角色、动作和单据分开草稿。关联值的前后对比只使用当前角色能读到的查询结果。[核对页](flow.png)显示工作版范围、各状态下的角色与动作和当前可读表。它没有给任一步骤加上用户认可或自动起草验收条件。逐条展示预期、实际与差异仍待完成。

## 实测结果

| 在 Chrome 中执行的动作 | 实际观察 | 证据 |
| --- | --- | --- |
| 从空单据开始，先后提交 99 和 100 件 | 前者自动批准，后者待批，库存没有变化。已有输入不会被示例覆盖 | [空表](empty.png) · [待交接](handoff.png) |
| 切到主管，再排序、切英文、刷新 | 仍选中 T-100，保留审批意见。主管能看到单据，看不到库存及仓管员草稿。取消重置保留两单 | [英文](supervisor-en.png) |
| 批准后交回仓管员再过账 | 批准时 A 仍为 300，B 未建账。过账时 A 从 300 变成 200，B 新增 100。T-99 仍已批准 | [第一次过账](posted.png) |
| 再提交同商品、同路线、同数量的 T1 和 T2，只处理 T2 | T1 待批，T2 已过账。A 从 200 变成 100，B 从 100 变成 200。切单不串用审批意见 | [双单](twins.png) |
| 重复提交 T2，再登记 A 的余额为 98，尝试过账 T-99 | 两次均拒绝，业务摘要未改变。原单仍已批准，保留已填说明。将 A 登记为 198 后重试，A 变为 99、B 变为 299 | [库存不足](shortage.png) · [重试](retry.png) · [重置前状态](before-reset.json) |
| 重置后只点示例与操作按钮跑一笔 100 件的新单 | 从空表到完成过账共 8 次点击，包括 3 次填示例、3 次提交操作、2 次切换角色。手动输入 0 项，重复填写单号 0 次。再次新建示例得到 TR-002，未提交前仍只有一单 | [浏览器步骤](steps.json) |

[浏览器脚本](../../../code/experiments/record-workflow/replay.cjs)在隔离 Studio 实例上使用 Chrome 和 Playwright，覆盖 1440×900 与 1280×800、鼠标、Tab 和 Enter。共 [11 组检查](checks.json)，无脚本错误、模型调用或工程运行。26 次试用 POST 含 16 次命令、8 次角色变更、1 次重置和进入「全部操作」触发的 1 次查询。`steps.json` 保存其中 25 次显式操作，自动查询只计入网络记录。重置前两张 100 件单分别往返切换两次，重复输入单号均为 0 次。核对页、详细试用和修改对话各打开并返回一次。重复号放弃重填，库存不足修正一次并成功重试。点击数由脚本路径计数，真人时间和学习成本未测。

[8 项定向测试](focused-tests.txt)还覆盖提前过账、重复过账、重复提交、仓管员尝试审批、另一张未获批单过账、余额不足这 6 次命令拒绝。全部保持业务数据摘要。越权读取、无库存查询、过期版本、隐藏记录、重复主键、错误写入目标和复合键差值另验。拒绝路径中浏览器实际触发了重复号和库存不足两种。其余通过服务测试覆盖。

[花店复测](flower-checks.json)通过 14 组。[用量](flower-prototype-cost.json)为 1 次替身回答、0 次真实调用、0 次工程运行。主动请求起草在浏览器内拦截。调拨试验使用已建规格，连替身回答也不需要。两者均未代替用户授权、生成或交付。首轮理解、跨领域成功率、复杂规则修改、正式实现效果与端到端节省未测。

[最终全量回归](regression-complete.txt)共 781 项，780 通过、0 失败、1 项因 Windows 不允许创建测试用符号链接而跳过。另核对 39 个共享设计变量，全部一致。

## 如何独立复现

从 `code/` 运行下列命令。浏览器回放需要本机 Chrome 及 Node.js 能解析的 `playwright`，可用 `CHROME_PATH` 指定浏览器。输出指定新目录，避免混入以前的证据。创建练习项目使用内置规格，不依赖旧项目目录。

```powershell
node --test agent-v1/tests/studio-record-board.test.mjs
node experiments/record-workflow/replay.cjs (Join-Path $env:TEMP (New-Guid).Guid)
node experiments/direct-use/replay.mjs (Join-Path $env:TEMP (New-Guid).Guid)
node agent-v1/scripts/build-ui-tokens.mjs --check
npm test
```

要创建另一个可保存的项目，可用 `node experiments/record-workflow/fixture.mjs`。在空闲端口启动 Studio，`--data-dir` 使用输出的 `dataRoot`。项目初始已用原生命令提交两张模拟单据。只想重复试用时，可以直接重置现有练习项目。
