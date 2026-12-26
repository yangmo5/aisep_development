# 跨场景连续预览与采用回执

2026 年 12 月 23 日。对照已批准的[连续修改方案第四节](../../../plans/2026-12-23-aisep-prototype-change-and-developer-views.md#四连续改需求的保护机制)。三案使用同一个驱动、Chrome 真实点击、React 工作区、HTTP 路由和隔离 SQLite。预约沿用已归档 r3 的契约与 HTML，其余两案从空项目由固定响应生成。固定编写的预期来自各案需求，未从内核运行结果反推。服务进程显式注入固定响应，外部模型请求为 **0**。脚本点击采用仅是测试操作。

## 三案结果

| 场景 | 实际联动与采用 | 保持与拒绝 |
| --- | --- | --- |
| 共享仪器预约 | 在 r3 实际页面登记两台仪器。甲在 A 约 09:00–10:00。随后三句依次改按钮、增加可空用途、改名为预约说明，只采用一次。第二次制页带上一稿 HTML 和本轮原话。第三稿的按钮仍为 54 px，DSL 的预约命令有 `purpose`。 | 乙在同一仪器约 09:30–10:30，前后均为 `GUARD`，读回原来一笔。候选自测和新独立样例只覆盖新增用途与同人冲突；把两条冲突规则都缩到同一人的候选在归档 `cross_person_conflict` 第 3 步被 `BUSINESS_REGRESSION` 拒绝。采用后 V2 仍带该检查及其余 7 条归档自测，原预约的用途为空。乙 10:00–11:00 的预览试填跨稿与重启均可读，采用后工作库没有该记录。旧 Chrome 窗口点击采用收到 HTTP `409 STALE_BASE`。 |
| 同角色定向意见 | 从空项目提交私密和协阅各一条。“调整标题”后连续改为“协阅两人可读，私密仍只给指定人”，一次采用到 V2。按同一记录编号和 iframe 显示核对，开发者 DSL 展示分类判断，审阅打开时固定调用数保持。 | 首次有效回放里，错误候选把读取条件改成全开并只用协阅记录验收，HTTP 返回 200，乙在 iframe 和按编号读取都得到私密正文。仅撤回此反例预览。修复后同样候选在制页前返回 `409 BUSINESS_REGRESSION`，合法稿仍可采用。刷新后乙只读到协阅条目，甲仍能读自己接收的两条意见，提交人读取返回 `ROLE`。 |
| 压纹书签卷材 | 从空项目安装 V1，甲在 iframe 录入 3 条、每条 40 毫米。余量 5→8→6，两轮各自采用，最后为 V3。DSL 中的规则与 iframe 的计算、公开查询一致。 | 已保存总长保持 **125、128、126** 毫米。V2 采用排除了预览试填。改 6 的首次独立验收返回 409，采用无关外观再刷新后，生成审阅仍拦 V2。准确重试的预览仍带待办，采用 V3 后审阅才可确认。零条数返回 `GUARD`，同角色乙列表为空，刷新后甲仍读到三笔原值。 |

预约基线契约的八条归档自测均在隔离库复跑。原 r3 的独立验收为 **1/6**。V2 的结果另含本次固定的新用途检查。最终回放定向意见和卷材通过，预约走完到采用和旧窗口拒绝，保留右栏草稿失败。三案共 33 条固定模型响应、33 次 POST 观察，外部模型调用 0。[最终 Chrome 记录](replay-verified.json)

## 首败、修复与保留项

- [首轮](replay-01.json)中预约首个改口已发出两次固定调用，脚本等待响应 42 秒超时。另两案在空列表 `ul` 已挂载但没有可见高度时超时。这两项分别调整响应等待上限和空列表就绪断言。它们未形成产品失败结论。
- [首次有效跨案回放](replay-02.json)确认定向意见越界，旧检查里的“多读一条”被新样例中另一种记录的“多读一条”替换。服务现用同一查询的列表或详情、调用条件、试用身份和记录范围核对新增可见性。参与判定但未投影的范围字段只在隔离重放内读取。一样的角色和行数不能代替这些条件。[后端实现](../../../../code/agent-v1/server/core/kernel-preservation.mjs) · [新增复验](../../../../code/kernel/test/preview-read-preservation.test.mjs)
- 第一版修复按所有夹具人员编号精确比较，错误拦住了报销第 6 轮明确授权的共享修改，诊断为 `over_limit_first_approval` 第 5 步、`UNVERIFIED_READ_SCOPE`。现区分真实试用身份和不同轮次自行命名的合成人员，同一记录范围的证明可以用合成人员复验。报销原三句一采用、八轮回放和新越界反例均已复跑通过。[修复后跨案](replay-03.json)
- [第四次](replay-04.json)保留了归档预约页面的自动改选行为。登记 B 的异步回读未结束时，脚本已经选择 A 并填了时间，实际 `bookInstrument` 提交了 `instrument:2`。最终驱动等登记及清单回读完成，再选 A，并断言命令入参确为 A。归档 HTML 的自动改选仍可将一次较快的纠正覆盖，其他生成页面的表现未测。
- [两轮预约复跑](replay-final.json) · [第二次原始记录](replay-final-recheck.json)。首次登记按钮出现后即可点击，但清单尚未完成初始化，两次均停在等待登记 POST。驱动增加空清单可见与按钮启用的等待，之后首笔登记恢复，三句采用、跨人拒绝和过期窗口均走完。[等待就绪后复跑](replay-ready.json)
- [交付场景首败](replay-delivery-guard.json)记录了卷材通过重试并采用后，仍因写接口只返回编号而留有待办。服务端改用独立重放前后的可观察差异，允许同场景的读回提供依据。最终 Chrome 验证了 V3 审阅恢复确认。[HTTP 与首败回执](../preview/unverified-change-http.md)
- **预约草稿已补验**。本轮三案的 Chrome 记录保留最初的失败。后续修复把草稿绑定到实际试用副本。同一预览重启后恢复右栏输入，并验证了同角色隔离、按仪器恢复、写入响应丢失、不兼容撤回和副本缺失。[后续专项回执](reservation-draft.md) · [当时的 Chrome 记录](replay-verified.json)

## 复现

在仓库根目录运行。每次指定一个新日志路径，后加 `reservations`、`directed` 或 `newTool` 可单独复跑。预约现还包含草稿重启、按仪器恢复、丢响应和不兼容撤回的断言。[驱动](run.mjs) · [固定响应](cases.mjs)

```powershell
node proposal/evidence/2026-12-23-workspace/continuity/run.mjs proposal/evidence/2026-12-23-workspace/continuity/replay-local.json
```

在 `code/` 运行以下服务端定向测试，包含交付阻拦与重试关联，实测 **103 通过，0 失败，0 跳过**。[命令输出](../preview/unverified-change-full.log)

```powershell
node --test --test-concurrency=1 --test-reporter=spec kernel/test/preview-chain.test.mjs kernel/test/preview-read-preservation.test.mjs kernel/test/preview-visibility.test.mjs kernel/test/change.test.mjs kernel/test/studio.test.mjs kernel/test/studio-continuity.test.mjs kernel/test/studio-gaps.test.mjs kernel/test/expectation-access.test.mjs
```

社团整组选时、真实模型及导出包脱离 Studio 实际运行待复验。业务保持的结论适用于回放过的读取范围与数据组合。
