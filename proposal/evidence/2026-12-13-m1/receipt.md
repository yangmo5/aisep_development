# M1 离线复核记录

2026 年 12 月 13 日启动，12 月 14 日完成。使用 Windows、Node.js 24.15.0 和本机 Chrome。样本、协议和断言均在本地运行。论坛复核和新增测试没有请求付费模型，也没有写入历史项目。

## 三种证据分别说明什么

| 样本 | 入口与结果 | 边界 |
| --- | --- | --- |
| 论坛 T0-04 | [原基线](../2026-12-13-t0-04-release-baseline/baseline.json) 与 [新测量](./measurement.json) 的 `space`、`release`、`checks`、`attempt`、`input`、`plan`、`projector` 文件摘要相同。5 条轨迹中 4 条符合原预期，1 条冲突。冲突仍被编译的数量由 1 降为 0 | 逐条在内存中编译。原始轨迹保持失败，完整项目尚未在新版本中重新交付 |
| 角色对照 | [逐步摘要](./controls.json) 中 `original` 使用自动选角，选到版主并改变 `field.reply.rows`。`control` 在内存副本中仅改角色，初态摘要相同，执行结果为拒绝且完整模型状态不变。`moderator` 取自主流程最后一步，验证允许隐藏的正例 | 版主正例使用自己的前序步骤和预期。两种拒绝结果不能代替对执行身份的核对 |
| 发布接口 | 先在修改前运行两个新增反例，得到未抛错及 HTTP 200。修复后，临时项目中的快速确认和交互审阅都返回 409。工作版与发布清单不变，不能开始开发 | HTTP 测试使用最小论坛夹具，单独证明接口行为。旧档案中的 B-03 仍然属于历史实测 |
| 图书借阅 | 用模拟模型走 V3 的本地 HTTP 入口，逐步确认超限拒借。读者借出量保持 3、库存保持 2。把预期库存改为 1 时，旧的步骤确认被拒。重启后逐步证据相同 | 脚本模拟用户明确勾选。没有获取真实用户对业务的认可 |
| 应收登记 | 隔离项目采用规格，执行本地测试实现的命令与两次查询。3 步规格检查均通过，只有勾选的记账步骤具备已确认预期。独立应用实测为 `missing`。切换工作版后为 `stale` | 独立回执目前只在纯函数测试中注入。缺少相符证据时不绑定运行尝试 |

## 复核方法

以下命令从仓库根目录运行。第一条检查历史结果，第二条重新计算本目录下的 `measurement.json`、`controls.json` 并重建[离线页](../../presentation/aisep-m1.html)。如需保持本次测量文件原样，可只运行上一版的[只读测量脚本](../2026-12-13-t0-04-release-baseline/measure.mjs)，输出写到标准输出。

```powershell
node .\proposal\presentation\replay-t0-04.mjs
node .\proposal\evidence\2026-12-13-m1\render.mjs
Set-Location -LiteralPath 'E:\AISEP_New\code'
node --test agent-v1/tests/expectation-evidence.test.mjs agent-v1/tests/direct-release-fast-confirm.test.mjs agent-v1/tests/project-lifecycle.test.mjs agent-v1/tests/requirements-workflow-v3-integration.test.mjs
npm test
```

[全量测试输出节选](./tests.txt)保留关键测试名和总计。703 项中 702 通过、0 失败、1 跳过，耗时约 568 秒。跳过项为系统拒绝创建测试文件符号链接。运行期间新增的图书重启逐步比对另行单测通过。开发期间一次并发修改服务端文件时，重复读取生命周期得到空列表。固定代码后，单独复跑与全量运行均通过，现有检查会检测实现变化。

## 界面核对

Chrome 通过临时本地页面加载实际 Studio 组件和样式。生命周期和审阅摘要来自隔离项目的接口返回。使用模拟的请求回调检查复选框和冲突提示，HTTP 的 409 与持久化由服务端集成测试分别覆盖。未通过真实用户会话驱动整套 Studio。

- [当前证据](./studio1260.png)与[换版后的历史结果](./stale1260.png)来自同一应收登记项目。旧结论能查看，当前状态失效。
- [窄屏反查](./reverse320.png)从发布节点打开 3 个关联步骤。[逐步审阅](./review320.png)默认不勾选，测试勾选一项后只提交该项和对应摘要。
- 桌面及 375、320 像素宽度核对展示。离线页另在 1440、768、375、320 像素宽度切换三种角色，对照文字和页面宽度。

归档的 31 节点计划通过静态校验，`executionScheduled=false`。尚无本次论坛应用构建、独立外部验收或发布前驱执行证明。
