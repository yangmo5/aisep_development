# G5 留言板冻结业务复验与原生反馈回执

2026-12-30，本轮使用合成项目、模拟试用身份和模拟采用。实际模型通过隔离 Studio 调用 DeepSeek Flash；Chrome 交互为自动化模拟，既不是外部部署也不是真人批准。原 4766、4767 服务及项目均保留；本轮隔离服务为 [4770 的项目副本](http://127.0.0.1:4770/?project=p_20261229_758d69)。

## 结果与冻结口径

- **L0 冻结业务检查通过本次人工对照。** 林夏发布新记录 #3 后，陈晨切换身份触发主动查询，立即读到同一条记录，打开详情并刷新后仍能读到；没有审核环节。空串由表单原生必填拦截，另经同一项目 Kernel 直接验证 `GUARD`、前后均 2 条。见 [发布](03-l0-published.png)、[另一人主动查询](05-l0-other-query.png)、[详情](06-l0-other-detail.png)、[刷新](07-l0-after-refresh.png)、[空串](01-l0-empty-rejected.json)。本次验证同一试用环境中两个登录身份；没有验证匿名公开部署。
- **L0 额外体验问题保留。** 上轮另一页面打开后，在发布 27 秒内未主动更新，刷新后可见；[上轮失败判定及原证据](../board-round2/receipt.md)原样保留。冻结 L0 只要求乙主动查询，不要求页面自动推送，故这项体验缺陷不再作为进入 L1 的阻挡。本轮没有添加轮询，也未声称跨页主动更新已修复。
- **L1 关键业务在预览通过并模拟采用。** 作者发布 #4，另一成员可读取和打开详情；另一成员对 #4 的删除返回 `GUARD`，读回内容不变，界面未显示该人无权使用的删除按钮。班外身份列表、详情、发布与删除均返回 `ROLE`，页面显示无可执行内容。作者在界面删除 #4 后，另一成员查询该编号为空，旧 #1 不变。已有 #1–#3 与预览中的新建、删除分别检查；模拟采用后仅原工作版 #1–#3 存在，预览试填未混入工作版。[同一记录被拒](16-l1-other-denied.json)、[班外对照](17-l1-outsider.json)、[作者删除](18-l1-author-deleted.json)、[采用后读回](21-l1-adopted.json)。冻结文件的班外列表以空结果描述；此实现返回明确 `ROLE` 而非成功空列表，两者都未泄露记录，但应记录返回形式差异。
- **L2 未通过，未交付可交互预览。** 只按冻结原句进入：系统依次询问旧数据、学生和老师角色、老师自审；模拟选择旧三条保持可见、原班级成员视为学生并新增老师、老师留言也需审核且允许自审。提交后约 112 秒，UI 显示 `BUSINESS_REGRESSION`，已采用 V2 与旧记录保留，回答仍在题卡上；没有做无修复的重复提交。[问题](23-l2-question-old-records.png)、[失败](27-l2-preservation-failure.png)、[开发者执行](33-l1-execution-settled.png)、[失败后读回](29-l2-failure-v2-preserved.json)。

## L2 首次阻挡与可证范围

[保持检查诊断](../../../../tmp/goal-20261230/board-round3/studio/projects/p_20261229_758d69/kernel/5ff79a3b-e9fd-40b7-a504-32ff1e2caa3a/preservation-failure.json)定位 `commands.deleteMessage`、新角色 `teacher` 的 `UNVERIFIED_ROLE`，恢复结果为 `ROLE_EVIDENCE_UNGROUNDED`。旧原话明确“作者可以删自己的”；新候选为老师和成员都保留作者守卫。候选独立验收中老师删除他人被拒有证据，老师删除本人却无成功正例；补充验收焦点的来源编号包含本轮原话和回答，未包含旧的作者删除原话 s6。完整输入仍包含 s6，因此仅凭此不能断言模型为何遗漏正例。保持检查没有把候选发布，避免缺证据时直接授予新角色。

[离线回放](l2-candidate-replay.mjs)读取上述真实保存的候选契约，在隔离内存 Kernel 中观察：老师删除本人待审记录成功；另一学生对未获读权限的待审记录删除返回 `TARGET`；作者和老师分别读到该待审记录，另一学生看不到，老师审核后该学生可读，另一条待审正对照仍不可见。见 [结果](l2-candidate-replay.json)。这不是 Studio 交互预览，也未证明旧记录迁移或最终 L2 通过。该缺口涉及其他组的 `kernel-preservation.mjs` / `plan-and-revise.mjs` 及验收来源链；需结合此前明确的作者规则补充有来源的正例，不能直接放宽新角色检查或把建议当事实。本轮未更改这些文件。

用户版项目理解在 V2 仍是当前工作版时，标题出现“班级留言板与老师审核”，但实际 V2 尚无老师审核；[截图](30-l1-understanding.png)。开发者执行显示本轮失败及 `BUSINESS_REGRESSION`，规格页跟随失败轮次时显示“该轮未找到”，未把失败候选当成已采用规则。[规格截图](34-l1-spec-settled.png)。

## 本轮修复与未修复项

- `code/kernel/gen/platform-invariants.mjs` 改正共享事实：`trim` 仅按原话、实答或明确暂定条件使用，检查 Unicode 空白与原始有效文本保留；`internal-quality-upgrades.test.mjs` 的引用同步更新，原 `productDraftPrompt < 1800` 字节门槛未改，现为 1,742 字节。
- `native-runtime.js` 仅在实际收到 `GUARD`、确定受影响的可见表单字段属于整个守卫的必要非空条件时，就近标记字段并提示填写，保留输入；可识别的条件包括独立或合取中的明确长度/不等于空串条件。`or`、否定、其他复杂条件、隐藏字段及 `ROLE` 保持通用提示，不猜原因。`native-app.css` 仅增加字段提示样式。
- 在旧纠错预览的**副本**重放：三普通空格及 U+00A0/U+0085/U+3000 均返回 `GUARD`、原样保留、行数 4 不变，提示“请填写「留言内容」，输入已保留”；有效文本前后空格写入后仍原样读回。[普通空格](10-old-ascii-settled.json)、[Unicode](10-old-unicode-settled.json)、[有效内容](11-old-valid-spaces.json)。最初快速读取响应时 UI 尚未完成重绘，未看到字段提示，留存 [09](09-old-ascii.json)；等待渲染稳定后的结果才用于判断。原旧档预览未采用，副本也未采用。
- **`visibleTo` 尚未修复。** [Chrome 对照脚本](visibleto-repro.mjs)及 [失败结果](visibleto-observed-red.json)显示：`operator` 和 `observer` 能力清单完全相同，且均获 `start`；仅 `observer` 可见的按钮及其受限祖先下按钮对 `operator` 仍可见。`operator` 从共享授权入口成功执行，`observer` 读回同一记录，`viewer` 执行返回 `ROLE`。这是 P 元数据的渲染缺失，不是 Kernel 权限绕过。`window.aisep.caps()` 只返回 commands/queries；相同能力无法推断真实角色，不能安全地在渲染器里猜角色或一律隐藏，否则会错误隐藏授权入口。
- 收尾时重跑同一真实 Chrome 对照，仍得到相同结果：[观察](visibleto-observed-final-recheck.json)、[日志](visibleto-final-recheck.log)。脚本按失败预期返回非零；两个有权身份的能力完全相同，直接和祖先限制都未落实，共享入口仍可写且另一身份读回，真实无权身份仍收到 `ROLE`。
- 最小接入需由可信宿主向渲染器提供当前身份的角色集合，对节点、祖先和视图的每层限制分别判断，布局提升后也保留原祖先限制，同时保留 Kernel 自己的权限检查。多角色身份须分别满足各层限制，不能简单相交角色列表后误删入口。Studio 的当前角色位于 `code/server/core/kernel-trial.mjs` 的 `action(...method:'caps')` 身份上下文；独立原型的身份位于 `code/kernel/http.mjs` 的 `/api/caps`；正式应用另有 `code/kernel/export/server.mjs`。这会跨入其他组文件和先前“不动协议”的边界，需负责人协调；不能从能力集合伪造角色。本轮没有变更上述边界。
- **平台冲突尚未完全消除。** 并发的 `code/kernel/gen/expectation.mjs` 第 42 行仍硬编码“不含 trim / 严禁纯空格”的旧说明，覆盖本轮共享指导后仍会产生互相矛盾的独立验收提示。[离线桩回放](platform-conflict-repro.mjs)截获实际组装的提示，确认同一提示同时包含支持和不支持 trim 的描述，见 [结果及代码哈希](platform-conflict-observed-final-recheck.json)；没有网络或模型调用。该文件不在本轮独占范围且实测期间哈希发生并发变化，本轮未覆盖；需要其负责人局部删除旧断言，保留按实际业务条件选择反例。独立预期和生成仍共享平台指导，不能把其自测视为完全独立。

## 测试、用量和隔离

定向测试从工作区根目录执行，结果 [49/49，0 跳过](targeted-tests.txt)：

```powershell
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/g5-native-guard.browser.mjs code/kernel/test/g5-platform-guidance.test.mjs code/kernel/test/internal-quality-upgrades.test.mjs code/kernel/test/g4-text-expression.test.mjs code/kernel/test/domain-guard.test.mjs code/kernel/test/p2-change-scope.browser.mjs code/kernel/test/g3-native-console.browser.mjs code/kernel/test/g3-native-ux.browser.mjs
node proposal/evidence/2026-12-30-goal/board-round3/visibleto-repro.mjs red
node proposal/evidence/2026-12-30-goal/board-round3/l2-candidate-replay.mjs
node proposal/evidence/2026-12-30-goal/board-round3/summarize.mjs
```

`visibleto-repro.mjs red` 有意以非零退出保留未修复的真实反例；不能把前述 49 项通过概括为 `visibleTo` 已通过。表达式、隐藏字段、权限拒绝以及其他守卫均有正反对照；普通试用使用真实 Chrome、真实本地 Kernel，测试中模拟的单次 `ROLE` 网络响应仅用于复验权限变化后的提示，另有真实只读身份请求证实 Kernel 的 `ROLE` 拒绝。

收尾又针对当前工作区重跑 `node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/g5-native-guard.browser.mjs code/kernel/test/g5-platform-guidance.test.mjs code/kernel/test/internal-quality-upgrades.test.mjs code/kernel/test/domain-guard.test.mjs`，结果 [26/26，0 跳过](final-targeted-recheck.txt)。这次与上述 49 项有重叠，不可相加。`render/native-runtime.js`、`render/native-app.css`、`render/index.mjs`、`gen/platform-invariants.mjs` 和 `runtime/expression.mjs` 与 4770 使用的快照哈希一致；其他组的保持检查与验收文件此后有并发变化，未纳入 4770 快照。本次看到的改动主要处理结果对照，并未证明本次 `UNVERIFIED_ROLE` 卡点已修复，因此没有再次实发 L2。

| 实际新流程 | 真实调用 | 输入 token | 输出 token | 合计 | 模型耗时之和 | 请求墙钟 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| L1 | 4 | 19,083 | 13,917 | 33,000 | 41.887 秒 | 37.190 秒 |
| L2 首句及提问 | 1 | 3,024 | 2,471 | 5,495 | 9.315 秒 | 9.358 秒 |
| L2 答复及失败 | 4 | 22,174 | 41,222 | 63,396 | 120.704 秒 | 111.935 秒 |
| 本轮合计 | 9 | 44,281 | 57,610 | 101,891 | 171.906 秒 | 分段统计 |

用量来自 [usage.jsonl 汇总](usage-round3.json)，剔除复制前既有调用；并发调用的耗时之和可能大于墙钟。L2 包含系统内部补充独立验收调用；记录中各调用 `retry` 均为 0，没有手动重提。价格及缓存拆分未知。

[代码快照清单](snapshot-manifest-01.json)共 12,399 个源码和依赖文件，复制及复核期间变化 0；排除 `.env*`、`code/data` 和缓存。两个合成项目的 [副本清单](copy-manifest.json)记录源文件及 WAL 复制前后哈希无变化、5 个 SQLite 在线备份均 `quick_check=ok`。所有本轮新增动作及数据库写入只发生在 round3 副本；自动操作保留在 [commands.jsonl](commands.jsonl) 和 [events.jsonl](events.jsonl)。未跑全量、未提交、未推送、未手动读取或复制 `.env`。
