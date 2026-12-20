# Studio 对话、单据引用与审批门槛复试

**2026 年 12 月 14 日 · 电脑浏览器 · 原型阶段**

[直接试用修改栏](http://127.0.0.1:4334/?lang=zh-CN&project=p_20261214_44c166&mode=edit)　[初始画面](live.png)　[首屏读取](live.json)　[初始项目](practice.json)　[服务回读](initial.json)　[此前观察](../2026-12-14-studio-chat/receipt.md)

## 这次能在 Studio 做什么

本机独立实例使用 `code/data/studio-transfers-Ttwh9P`，项目为 `p_20261214_44c166`。原有 4333 仓库留在原目录。本次另建工作版 r1，以仓管员身份模拟提交两笔调拨，试用进度为 2。T-99 已自动批准，T-100 待主管审批，A 仓 300 件，B 仓尚无余额记录。打开上面的修改栏，选 T-99 与 T-100 可看到不同解释。首屏读取未发送写请求，未采用新门槛或启动正式生成。后续试用会保存到本机。

试着输入“100件太多了，改成50件就需要审批。”或者点「修改审批门槛」填 50。预览可以按 Esc 退出，也可以明确采用后按「试一笔 50 件」。这个按钮仅填入示例，已有非空输入会保留，提交前请核对。提交新单后，仓库主管负责批准，仓管员负责过账。下面的采用和审批由自动化在可丢弃的独立项目中完成，记录的是测试操作。

## 预期、结果和证据

[此前写定的调拨边界与样例](../2026-12-14-record-workflow/receipt.md)沿用已归档的 [v2.1 工作版](../../../code/experiments/record-workflow/warehouse-r3.json)。[样例构造](../../../code/experiments/record-workflow/fixture.mjs)增加示范查询政策、起始库存、可提交的步骤、提示和数量审批的业务含义。原生提交规则负责确定门槛。每个数量在两份工作版中分别从同一起点独立提交，界面读回的结果如下。

| 新调拨单 | 现有规则，满 100 件 | 拟采用，满 50 件 | 对预期的判断 |
| --- | --- | --- | --- |
| 49 件 | 自动批准 | 自动批准 | 低于两个门槛 |
| 50 件 | 自动批准 | 待审批 | 等于新门槛，需主管批准 |
| 99 件 | 自动批准 | 待审批 | 新旧规则之间，审批路径改变 |
| 100 件 | 待审批 | 待审批 | 等于旧门槛，仍需批准 |

[并排预览](verified/approval/preview.png) · [逐项结果与版本](verified/approval/comparison.json) · [采用后的旧单](verified/approval/adopted.png) · [新 50 件单](verified/approval/retest.png) · [按角色记录的输入和状态](verified/approval/steps.json) · [英文界面](verified/approval/english.png)

- 取消时核对整个试用回包，聊天和过账草稿仍在。改成 55 后，旧的采用入口失效。改回 50 必须重新预览。对未准备、被改动或过期的候选，服务拒绝采用。原请求重试返回同一次采用结果。
- 采用把需求从 r1 推进到 r2。前后业务状态摘要均为 `7a1d69cccfcf32b72b0fa02950dbe4307a08fecd101c9fec51f9c94a66e0b3a6`。原始需求、两张单据、意见和库存保留，新增反馈与待核对的原文解释分别记录。原单据标有提交版本。旧原文与新反馈之间的关系仍需按业务核对。
- 新单 TR-001 提交 50 件后待审批。主管批准后仓管员读到 A 仓仍有 300 件。仓管员过账后 A 仓 250 件，B 仓 50 件。T-99 仍已批准，T-100 仍待审批。审批角色只能读取本例允许的单据，余额由仓管员核对。

## 浏览器与工程回归

| 独立 Studio 回放 | 通过组数 | 对照证据 |
| --- | ---: | --- |
| [调拨改规则](verified/approval/checks.json) | 9 | [选单解释与可移除引用](verified/approval/context.png)、[项目对话](verified/approval/chat.png)、[流程优先与阻断](verified/approval/flow.png)、[原文和备注](verified/approval/source.png)。13 条解释均可展开，来源分类建议默认未选，动作、草稿和旧单按版本保留 |
| [借书决定](verified/decision/checks.json) | 3 | [超过 3 本的两种处理](verified/decision/choice.png)均未预选。稍后决定没有写入。脚本选允许并标记，刷新后不再提问。主动核对一条原文后[还剩一条](verified/decision/after.png) |
| [花店订单](verified/orders/checks.json) | 16 | [首轮只推荐一次试用](verified/orders/screens/brief.png)，规则可用键盘查看。[编辑引用](verified/orders/screens/edit-reference.png)只用记录编号，刷新恢复编辑，取消移除引用。另覆盖批量、文字上限、双语、核对、离线副本和失败重试 |
| [调拨交接](verified/handoff/checks.json) | 11 | [各次操作](verified/handoff/steps.json)覆盖重复单号、同内容不同单号、权限、库存不足、重试、重置与 8 次点击完成一笔示例 |

合计 39 组脚本检查，包含 1440×900、1280×800 两种桌面窗口。分组反映检查范围，不能用来估算真人任务成功率。检查使用本机 Chrome 和 Playwright。仓库及借书模型调用 0 次，花店[用量](verified/orders/prototype-cost.json)为重放归档回答 1 次、真实模型调用 0 次。四组回放的正式工程运行均为 0 次。没有进行真人需求批准、工程生成、部署或交付确认。

[全量回归](verified/regression.txt)共 786 项，785 通过，0 失败，1 项因 Windows 拒绝创建测试用符号链接跳过。[共享设计变量](verified/tokens.txt)核对 39 项。[定向测试](../../../code/agent-v1/tests/studio-approval-change.test.mjs)覆盖中英文整句识别、业务映射、缺失预览、成对执行与旧单、普通反馈引用和澄清。

**试验控制**　仓库脚本注入待核对来源分类的原生建议，观察暂停提示与勾选行为。最后一条普通反馈在浏览器中取出发送字段后主动返回 HTTP 409，检验提示和引用范围，未交给模型。服务测试单独用替身核对普通反馈与后续澄清。花店主动请求起草时也由脚本拦截以验证重试。首次复用花店证据目录被脚本拒绝，随后按要求改用新目录。借书检查的早期版本误读了编译前选项字段，已改为按界面名称选择，核对实际写入的选项标识。表中使用最后通过的回放，其他试跑记录保留在本目录。

## 适用范围

[审批绑定](../../../code/agent-v1/server/requirements/space/hci/record-board.mjs)要求显式声明提交、批准、数量输入及单位，唯一可识别的主表和审批动作，原生条件为整数件数大于等于门槛。[服务](../../../code/agent-v1/server/core/approval-change.mjs)以工作版身份、候选摘要和被审阅变更重新验证。场景无法独立提交或原有检查冲突时应停下来。严格大于、错单位、复合修改和无法唯一绑定的表达不走这个快捷入口。普通反馈仍可能调用模型。旧项目不自动补充绑定，尚未验证由任意新自然语言需求自动得到该映射。按实际单据逐步比对独立预期、真人试用耗时和端到端总成本仍待测。

## 复现

在 `code/` 下，停止后可用 `node studio.mjs --port 4334 --data-dir data/studio-transfers-Ttwh9P --reuse` 重启本次项目。另开新样例可运行 `node experiments/record-workflow/fixture.mjs`，使用输出的独立目录、项目号和空闲端口。以下回放另起临时服务，不使用当前用户项目。Node.js 24.15.0，确保当前 Node 可解析 Playwright，需要时通过 `NODE_PATH` 指定模块目录并用 `CHROME_PATH` 指定 Chrome。

```powershell
$out = Join-Path ([System.IO.Path]::GetTempPath()) ('aisep-review-' + [guid]::NewGuid())
node experiments/record-workflow/approval.cjs (Join-Path $out 'approval')
node experiments/record-workflow/decision.cjs (Join-Path $out 'decision')
node experiments/direct-use/replay.mjs (Join-Path $out 'orders')
node experiments/record-workflow/replay.cjs (Join-Path $out 'handoff')
node --test agent-v1/tests/studio-approval-change.test.mjs
node agent-v1/scripts/build-ui-tokens.mjs --check
npm test
```
