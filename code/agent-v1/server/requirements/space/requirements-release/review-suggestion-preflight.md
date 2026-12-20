# R4 真实模型验收建议预检反馈

只读输入为 `experiments/requirements-completion-2026-11-18/implementation/live-r4-review-suggestion.json` 和真实项目 `p_20261118_4e7fad` 的修订 3。工作哈希 `a74461756da5350f7fd1dc6394fc5c680996b2cc40b4efad92c6ff3a2446c552` 与产物一致。产物 SHA-256 `39ec73cbf84ad5dc49b5bbdfd68379e836f1ae3302f2d1d92326918cbed22800`。最终复验读取 `revisions/space-3.json`，物化候选 `cand_b2d08d3833ed`，预检返回 56 项静态诊断。当前生成入口解析 JSON 后只要求 `acceptance` 为数组且 `specification` 存在。下面结果来自对保存对象的静态检查。

| JSON 路径 | 观察与修复要求 |
| --- | --- |
| `/futureValidation` | 实际为 `{qualityMeasurementIds,pendingStageIds,notes}`。正式契约需要数组，每条有独立环境、方法、标准、同源语义目标。`clause.18` 的实际系统集成、持久化和并发负载需要保留，不能由性能测量 ID 或备注代替。 |
| `/capabilityBindings` | 实际为 `{capabilityId,operationId,targetObjectId}` 的数组，正式契约为能力 ID 到语义对象 ID 列表的对象。四个根能力 ID 在项目中存在。 |
| `/specification/scenarios` | 多场景复用 `step.1` 等，组合层报八项重复 ID。命令使用 `accepted` 和 `rejected`，合法值为 `allowed`、`denied`、`blocked`。调整标记和身份后仍需按原文、示例及有效决定核对预期，保留数量、金额及失败分支。 |
| `/specification/semanticPlans` | 原文 span 有文字与 `slice(start,end)` 不一致。`writes` 应指向 `/effects/<n>`，`observes` 的查询路径应落在 `/projection`，不能以 `/resultType` 替代。多个槽有说明但无对应的合法 typed mapping。`clause.19` 的联系人存储与历史回看未建对应来源义务映射。 |
| `/specification/presentationBindings` | 六项 `targetObjectId` 都写成实体 ID，表单和列表目标应分别为命令、查询 ID。 |
| `/permissionAcceptance` | 只有财务查询条目。已物化有订单、发货、应收三个查询，订单和发货使用销售/仓库角色；建议需为进入交付范围的查询分别明确来源绑定的访问政策及允许、拒绝覆盖。全部本期查询的验收需求不取决于实现角色数组是否为空。 |
| `/specification/qualityMeasurements/0` | `RELEASE_QUALITY_CONDITIONS_MISMATCH`。环境、负载连接后和验证方法需匹配业务模型中已确定的完整文字，原值必须保留。 |
| `/sourceClassifications` | 把目标原句及含验证条件的 `clause.17`、`.18` 标为过程指令，与来源台账的业务义务冲突。`.10` 的历史回看原文在台账标成质量，`.15` 原型流程语句标成政策；若确为源台账解释错误，由工作台以可信修订更正，不能靠模型建议重分类放行。 |

修复循环只接收静态字段、引用和覆盖诊断。来源审阅、开放访问确认或工作版决定由用户确认。模型依原文和有效决定生成预期，实际回放结果仅提供给人类审阅与确认流程。

源台账把 `clause.18` 标成质量，仍可同源映射质量目标，同时给明确的系统阶段承诺保留集成、持久化、并发负载三项独立后续验证。回归已覆盖这三个条目都缺失、全部存在和锚点错误。真实 R4 建议尚未重新生成，诊断基于保存的原件。

重跑 R02 冻结夹具时使用当前发布模块。原财务专属对照通过并可独立验包。清空角色后保留旧受限条目会报 `RELEASE_PERMISSION_ACCEPTANCE_INVALID`；同时删除条目会报 `RELEASE_PERMISSION_ACCEPTANCE_REQUIRED`。范围以正式包的本期查询集合为准。`INTERFACE.md` 记录显式开放/受限政策、旧受限兼容和模型侧的最小 schema。
