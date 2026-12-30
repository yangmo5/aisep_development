# H7 角色复核与只读迁移预演回执

时间：2026-12-30 07:36 左右，UTC+08。**L2 尚未打通。**真实 Studio 在模拟提交已归档答复后返回 409，未开放 L2 预览；不能据此声称老师审核、历史、放弃或采用已经通过。原项目和失败候选保留，操作在 SQLite 一致副本与独立临时数据目录中进行。

## 已接入与证据边界

- [内部迁移取证](../../../../code/server/core/kernel-role-migration.mjs)复用 `createPreviewFiles`、`previewChange` 和真实 `transferLayout`，在隔离副本上统计旧记录、新字段的迁移默认值、新建及更新状态来源，以及旧身份本人/他人可见数量。模型收到的是非敏感统计、字段和约束，不包含私有行值或试用身份 ID；统计本身不授予新角色权限。
- [Studio 接线](../../../../code/server/core/kernel-trial.mjs)把取证接入实际协调流程，绑定工作版、预览副本、候选契约和时钟。复核期间工作数据或前一预览发生写入会报 `STALE_BASE`，打开最终预览后采用仍使用现有过期检查。
- [角色来源复核](../../../../code/kernel/gen/expectation-role-evidence.mjs)和[有限域覆盖检查](../../../../code/kernel/gen/expectation-role-cohorts.mjs)分开检查新角色身份、旧/新记录范围、每个字段和操作的来源；不支持的表达式、无法证明隔离的状态以及缺失来源保留未定。[计划协调](../../../../code/kernel/gen/plan-and-revise.mjs)传递证据并在复核后检查过期；[验收计划重建](../../../../code/kernel/gen/expectation.mjs)保留 Q6 的 `preservationOutcomeAnchors`，仍由其原有保持检查重新核验。
- 范围检查复用内核表达式类型约束和布尔短路语义，不把数字或空布尔值按 JavaScript 真值当作授权；时间字段的有限域比较暂不证明，避免等价时间写法被当作不同值。[三个原始误通过反例](typed-scope-red-all.txt)和[修复后十项正反例](typed-short-circuit-green.txt)均保留。
- 以上不新增外部取数据端点，不接外部 Harness。合成测试、归档模型重放与真实盲复核分开记录，脚本点击和模拟答复不代表真人批准。

## L2 的实际阻塞

[Studio 生产链的迁移事实](../../../../tmp/goal-20261230/role-recovery-v3/browser-replay-ac9cd091-c7d2-4834-9823-9fbfc38b1620/data/projects/p_20261229_758d69/kernel/46d22383-12e3-42cf-ac0b-fdfe28e70ebd/role-migration-evidence.json)：旧三条新增的 `status` 均为空占位；新建写 `pending`，审核更新为 `approved`。两个旧班内身份各能看到原三条：一个是本人三条，另一个是他人三条；班外查询保持 `ROLE` 拒绝。这些事实不证明老师的授权，也不把空值当作已审核。

协议变化后使用标准配置与计量，执行了三次真实 `deepseek-flash` 独立盲复核，分别为 [24,984](replay-live-3757e214.json)、[25,753](replay-live-59746bd8.json)、[23,060](replay-live-02b8ac2e.json) tokens，共 **73,797 tokens、0 次重试**；补验场景采用归档重放。三次均未形成可通过的完整老师普通列表证据，不把模型回答当作用户批准。

第二份盲复核认为老师与班级身份有关，并支持旧记录的原有字段和新记录审核后范围，但对旧记录新增的 `status` 输出 `unknown`；其对 `s13` 标记 `changed`，却没有把它联系到当前查询的具体政策或身份。检查器因来源去向未完整记录而先返回 `SOURCE_REVIEW_INCOMPLETE`，字段的 `unknown` 也是仍需解决的独立缺口；见[未改写原答复的诊断](archived-review-gap.json)及[原样重放](replay-archived-45c79e95.json)。另两份复核对旧范围或已审核范围也有未定项。不能通过脚本补造授权、把读取等同执行权，或把迁移空值自动当作字段展示许可。

下一步应围绕原话和实答，区分某来源改变审核动作与改变普通列表读取的去向，并独立判断新增字段是否应当返回；如果需要修改候选投影，应同步检查真实 UI 和所有角色的可见/不可见反例。只有补齐来源、独立行为和过期检查后，才能继续 L2 预览及模拟采用。不要把此诊断改写成最终用户对权限或数据迁移的确认。

## 真实 Studio / Chrome 与本地测试

- [隔离 Studio 回放](browser-archived-replay-a75d95a7.json)使用真实本机 HTTP、Chrome、L1 工作库一致副本，模型答复来自归档桩，题卡答复为脚本模拟。提交 L2 答复返回 409，未出现采用入口；刷新及班外拒绝后原三条仍在。相关[阻塞截图](browser-04-result-a75d95a7.png)。
- 同一次运行中，甲经真实页面表单创建一条合成留言，乙可读回、页面不提供删除该条的按钮；另行直接调用同一隔离副本的内核，乙删除该条得到 `GUARD`，读回仍有该条。甲再通过页面删除自己的合成留言，原三条保留。前者是浏览器操作，直接内核拒绝是单独诊断；[乙的读取截图](browser-10-l1-other-reads-a75d95a7.png)、[本人删除后截图](browser-13-l1-own-delete-a75d95a7.png)。这些都是 L1 对照，不能替代 L2 老师与审核路径。
- [候选内核诊断重放](transfer-d5e001c7-f3db-4c92-a1bd-2e30bc2f6f68.json)仅在另一份隔离 SQLite 副本迁移仍被阻塞的候选：老师、两个班内身份可读旧三条，班外读、发、删均为 `ROLE`；合成新留言审核前另一学生读不到、作者和老师审核队列可见，另一学生删除得到 `TARGET` 且读回未变，老师审核后该学生可读。该操作绕过的是 Studio 的候选开放流程，只用于定位候选实际内核行为，**不是 Studio 预览、授权或采用**。
- 一次[失败记录](browser-archived-replay-267f3022.json)曾把内部试用身份编号认反，实际调用的是合成留言作者，删除返回成功；已核对创建记录和身份映射，保留原记录并在后续运行中使用另一身份复验。此前切身份时 iframe 等待不足的失败也保留。
- 角色、迁移、共享 outcome 锚点与领域守卫定向组合 [72/72](h7-focused-typed-verified.txt)，无跳过。[迁移预览专项](h7-preview-adopt.txt) 8/8：包括试填不迁入采用后的工作库、工作数据变化后采用被 `STALE_BASE` 拒绝；采用为隔离测试中的模拟，不是用户批准。
- 单独扩展回归 [preview-chain](preview-chain-stable.txt) **10/16**，6 项报销归档测试失败，涉及 `OUTCOME_EVIDENCE_MISSING`、`EXPECTATION_INVALID` 或 `COMPARABLE_CONTROL_UNAVAILABLE`。该轮关键共享文件在测试前后哈希一致，见[哈希](preview-chain-hashes.json)；工作区仍有并行修改，不能据此推断未来结果或归因。Q6 负责的 outcome 处置逻辑未被本轮改写。未跑全量测试。

## 未覆盖

尚未在合法 L2 预览中完成学生甲乙与老师的待审、审核前后读回、自审、班外拒绝、历史回看、放弃和模拟采用。上述隔离测试中的预览采用正例使用合成业务与合成来源复核，并非真实 L2 的放行证据。原 Studio 服务和原项目未被本轮脚本写入；临时 HTTP 地址随测试退出而关闭。
