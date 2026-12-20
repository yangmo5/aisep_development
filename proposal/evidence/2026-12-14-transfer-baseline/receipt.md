# 仓库调拨原型的执行基线 · 2026 年 12 月 14 日

## 这次想弄清什么

当仓管员提交调拨单、主管审批、仓管员过账时，现有执行器能否根据单号处理正确的一笔业务？在把这段流程做进 Studio 前，先分清哪些规则能直接复用，哪些结果用户还看不到。

**结论**　对指定的历史工作版，当前[原生试用服务](../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs)按预期执行了 [25 步](native.json)，含 16 次业务命令、5 次查询、4 次模拟角色切换。6 次应拒绝的命令都被拒绝，拒绝前后业务数据摘要均相同。重新读取试用会话后数据摘要一致。尚未用当前 Studio 界面走通这组操作。

## 输入与方法

- 只读加载[仓库工作版](../../../code/data/studio-v21-showcase-fixed/projects/p_20261210_dd89a4/dsl/requirement-space/revisions/space-3.json) `space.llm.warehouse-operations` r3，摘要 `00e423e422fa68226ca33922a782e5dbb0c01cd59caae4c3c6f72d4e2883591d`。业务依据见 `space.sources[0].text` 和 `space.sources[2].text`。第二次输入对首次要求中的初始状态增加了数量条件。
- [检查脚本](check.mjs)把工作版写入新临时目录，从空试用数据开始。使用[归档的 12 步操作](../../2026-12-10-v2.1-showcase-evidence/fixed/turn-2-prototype-trials.json)作为输入，补充 13 步。独立写入预期，实际结果来自本次运行。每次命令都使用新的请求标识，重复单号、重复过账都要由业务规则判断。
- 每步比较操作类型、结果和业务状态摘要 `worldHash`。按状态查询核对单号和状态。脚本在指定步骤额外读取隔离存储中的库存行，核对仓库、商品和件数。`B` 为 `null` 代表目标仓还没有该商品的库存行。脚本退出时清理本次创建的临时目录。

## 业务断言与结果

| 步骤 | 预期与实际相符之处 |
| --- | --- |
| 1–5 | A 仓登记 300 件。99 件单自动批准，100 件单待审批。提交后仍为 A 仓 300 件，B 仓尚未建账 |
| 6–12 | 待批单提前过账被拒。主管批准后库存仍未动。仓管员过账后 A 仓 200 件、B 仓 100 件，100 件单已过账。再次过账被拒，库存不变 |
| 13–19 | T1、T2 的商品、来源、去向和数量完全相同，单号不同。重复提交 T2、仓管员审批 T2 均被拒。主管只批准 T2，待审批列表仅有 T1 |
| 20–22 | 回到仓管员，T1 过账被拒，库存仍为 200 与 100。T2 过账成功，库存变成 100 与 200 |
| 23–25 | 为制造库存不足，用登记命令将 A 仓余额从 100 调为 98。先前已批准的 99 件单过账被拒，A 仓 98 件、B 仓 200 件，单据仍为已批准。该次人工调账单独记账 |

## 这对界面设计意味着什么

工作版中 `Pending transfer requests` 供仓管员查询，`Transfer requests by status` 供两种角色查询。两者都只查单据。测试能直接核对临时库存，用户在原型里尚无对应的余额查询。下轮建议在独立测试需求中明确仓管员可按仓库和商品查余额，由授权查询提供过账前后的展示值。没有这项规则的项目继续按已有可见范围展示。

[业务原型界面](../../../code/agent-v1/ui/studio/business-prototype.js)的 `seedRecordInputs` 目前有针对设备看板的明确绑定。[流程核对界面](../../../code/agent-v1/ui/space/requirements-release.js)的 `renderPrototypeFlow` 在没有单表计划时主要展示功能名称。优先补上按当前版本关联记录、查询、命令与可见结果的通用交互。换角后重新查询，只在有权看到且能唯一匹配时接续同一张单。

[早期反例](../../2026-12-09-v2.0-live-evidence/main-r3-transfer-identity-baseline-native-replay.json)的工作版是 `space.llm.warehouse-stock-registration-and-transfer-requests`，摘要以 `2ec282` 开头。两个项目虽都标为 r3，规格不同。这里证明的是有唯一单号的样本能区分单据，未修复或重测早期项目。此前跨领域需求生成还有[失败记录](../../2026-12-10-v2.1-progressive-requirements-receipt.md)。

## 复现及成本边界

在仓库根目录使用 Node.js 24.15.0 执行下列命令。第一条命令输出本次复核的业务结果。第二条命令单独运行现有的角色与试用测试，[日志](focused-tests.txt)共 23 项通过，含子测试，0 失败、0 跳过。

```powershell
node proposal/evidence/2026-12-14-transfer-baseline/check.mjs
node --test code/agent-v1/tests/requirements-prototype-trials.test.mjs code/agent-v1/tests/studio-trial-roles.test.mjs
```

25 步直接调用本地服务函数，没有使用模型、HTTP、浏览器或工程生成。输入为已存在的工作版，未计当初建模的费用。未测自然语言首轮、真实用户操作时间、并发、崩溃恢复、主动改规则和部署交付。本次未改动 Studio 产品代码，未重跑全量回归。
