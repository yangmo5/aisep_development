# V2：角色证据恢复与旧调用定位

2026-12-30，本地 UTC+08。基线为 `50e1bd268aafc73d7be2431ec47246a26f5fe177` 加多人并行工作区的未提交改动。V2 在 V1 的文件范围内工作，保留 [V1 回执](receipt.md)、[语义反例](semantic-counterexample.json)与原 QA 项目。没有提交、推送、切分支、派工或调用真实模型。

## 已验证的改变

V1 在真实补验和保持检查通过后仍固定返回阻塞；V2 对**查询**提供了可达恢复。先独立补充场景并真实回放原有及新增场景，再运行完整保持检查；来源复核支持完整角色、字段和可见范围后，返回协调器现有接口所需的 `healed: true`、重新验证的合同、保持结果及最终候选。协调器未修改。

有两种来源依据：本轮原话与实答明确支持的读取，或此前已独立通过的同角色、同实体、字段覆盖、同范围或可证明更窄的查询。后者要求旧查询在候选中保持不变，旧独立场景重新在旧版本真实回放通过，且角色为单一身份、读取非空；同时对所有本轮来源做独立语义复核，避免后来的撤权被旧证据掩盖。旧范围证明只识别可确定的布尔蕴含形式，不靠字符串猜测业务含义。角色、字段、实体、输入、范围、实际读取、查询实现或限定结果不满足条件时不复用。

来源复核与补验独立：接收原话和实答、角色和字段词汇及本轮来源标识，不接收候选查询、操作角色表、补验预期或实测结果；逐项输出允许、禁止、未定或未变、字段、范围和原文引文。程序核对引文、每项本轮来源及范围，再与真实补验交叉验证。复核是模型对来源的解释，不是用户授权或批准。逐字引用不足以确定语义，模型仍可能错误理解，不能声称已形式化证明自然语言含义。

正例通过真实 `generateCoordinated` 后进入隔离 HTTP/SQLite 与桌面浏览器：合成成员写入 `7` 并读回；另一身份打开同一隔离记录并读到 `7`。注入的模型回复和手写页面用于控制该测试，不是 Studio 当前真实项目或模型生成页面。见 [成员截图](v2-preview-member.png)、[另一身份截图](v2-preview-viewer.png) 和专用测试。V1 的否定原文被补验者误标允许、历史授权被本轮禁止替代、较早全量授权被新近本人范围缩窄，以及字段缺失、空读取、混合角色、未通过和其他操作搭便车等反例仍被阻断。

## 真实档案和独立反事实

从 [原 QA 项目](../../../../tmp/goal-20261230/qa/studio/projects/p_20261229_71fab3/) 只读核对八份文件，使用 [隔离副本](../../../../tmp/goal-20261230/qa/v-offline-replay/) 回放；本次回放前后原件散列一致。脚本与汇总分别为 [replay-archive-v2.mjs](replay-archive-v2.mjs)、[archive-replay-v2.json](archive-replay-v2.json)，运行文件在 [V2 隔离目录](../../../../tmp/goal-20261230/qa/v2-offline-replay/)。

真实失败候选的 `materialList` 包含 `_id/name/spec/unit/stock`，采购员和主管仍无各自完整投影的独立非空读取；受控验收者没有虚构这些权限，结果仍为 `UNVERIFIED_ROLE`。仓管有通过的物料读取；采购员有“从仓管已建物料选择”的模拟实答，但不足以证明采购员可见库存余额；主管审批不自动等于可见库存余额。这是证据缺失，不证明候选已构成明确禁止的权限，也不能由此宣称完整采购项目恢复。

一个未采用的窄权限反事实将采购员查询限制为物料选择字段。它通过补充试跑后，原保持检查准确阻断在旧场景 `happyArrivalOnce` 第 1 步：旧调用 `commands.createOrder` 缺少新必填 `materialId`，候选实际返回 `TYPE`，诊断为 `INTERFACE_INPUT_MISSING`。旧输入和场景断言未修改，没有伪造 ID；这说明调用与接口不兼容，不能证明旧数据损坏，也不能确定迁移方案。原始真实 peer-fix 回复没有归档，未被重建。此反事实在运行旧场景时已阻断，因此未进入新的语义复核，也不是已批准的采购员权限。

## 测试、预算与边界

- 定向 15 个测试文件 **267/267 通过，0 跳过**；领域及依赖守卫 **6/6 通过**。日志保存在 `tmp/goal-20261230/qa/v2-offline-replay/focused-tests.log`、`domain-tests.log`。V2 专用测试先复现 V1 两个无法恢复的正例、语义反例与接口诊断失败，再验证修复；后续增加了不能忽略本轮撤权和不得用旧宽范围覆盖本轮窄范围的失败反例。隔离浏览器复验独立运行通过，屏幕截图仅为合成测试。
- 每个恢复轮次最多两次模型请求：通常一次独立补验、一次独立来源复核；补验若使用一次格式重试则不再发第三次，记录 `ROLE_REVIEW_BUDGET_EXHAUSTED`。复用旧证据仍复核最新来源。受控计量中两次注入调用共 120 模拟 tokens，仅验证账本；**本轮真实模型调用 0、真实新增 tokens 0、真实新增费用 0**。原 QA 真实费用及耗时以原回执为准。
- 新增权限的有界语义复核当前只覆盖查询；命令类或外部实现查询会保留可定位的未决状态。非标准/复杂范围如果不能证明包含关系会保守阻断。真实模型是否正确遵守复核协议、不同语言或含糊表述的准确率、原 QA 项目修复后 Studio 的完整试用和 20→26→30 流程均未测。
- 当前被阻断结果由协调器抛出带诊断的 `BUSINESS_REGRESSION`；**尚未接入现有产品澄清卡的自动续行**。若要让用户在界面处理无依据、冲突或不支持的命令权限，需协调 `route-coordinated.mjs` / 服务端及产品现有澄清机制；本轮未修改这些文件。

定向复现（从仓库根目录执行；仅隔离目录写入结果）：

```powershell
node proposal/evidence/2026-12-30-goal/verification/replay-archive-v2.mjs
$env:TEMP='E:\AISEP_New\tmp\goal-20261230\qa\v-offline-replay\test-tmp'
$env:TMP=$env:TEMP
Set-Location 'E:\AISEP_New\code'
node --test --test-concurrency=3 kernel/test/preservation-role-recovery-v2.test.mjs kernel/test/preservation-evidence-recovery.test.mjs kernel/test/role-preservation.test.mjs kernel/test/preview-read-preservation.test.mjs kernel/test/trial-preservation.test.mjs kernel/test/expectation.test.mjs kernel/test/expectation-access.test.mjs kernel/test/expectation-protocol.test.mjs kernel/test/expectation-compact.test.mjs kernel/test/expectation-samples.test.mjs kernel/test/g3-expectation.test.mjs kernel/test/gen-modes.test.mjs kernel/test/gen-batch1.test.mjs kernel/test/gen-batch2.test.mjs kernel/test/turn-plan-protocol.test.mjs
node --test kernel/test/domain-guard.test.mjs
```

本轮相关文件 SHA-256（记录时的工作区版本）：

| 文件 | SHA-256 |
| --- | --- |
| `kernel-preservation.mjs` | `9A83B1DB956D9452D19EF598FF733B10C7DAEC29EA7D8C5C1CC635FA17FF35DD` |
| `plan-and-revise.mjs` | `B08F1180616F0D0BDD2A1D2D16B229F6CBA3B4E1167954E6BE59F4166F70A97F` |
| `expectation.mjs` | `64A6B9100885BB0D076A5D320E955B355BA783E20FE01EECA5DA237CB0B5F4D1` |
| `expectation-role-evidence.mjs` | `85BDE62C9D802AC5D202D33DB860D9C4C44F97F1F95EDED9EE5BC0571E2A4545` |
| `preservation-role-recovery-v2.test.mjs` | `252569FF5871DBE4F74E0494490ED7247FBF46391113D945CBF0018F2C0710D1` |
| `preservation-evidence-recovery.test.mjs` | `8146DBC033A73156F40B61E839B0F8FB1433E99A733DB92CF50C903423B87B39` |
