# 期望访问范围离线证据

## 目标

原始输入没有决定历史结果是否由同角色另一人共享时，独立期望不能把创建人过滤自动改成全量查询。程序保留原候选、具体 disagreement 和未确定标识。

## 实际画框回执

归档原话是「我做画框……不用加损耗」，没有共享历史或本人隔离的决定。独立期望让 m1 创建记录，再让同角色 m2 读取同一编号。归档中的自动修订把 where 从创建人条件改成 true，历史核对因此显示 3/3。

本轮把该路径标记为 ACCESS_SCOPE_UNPROVEN。前端可读取 verification.revisionError，并从 verification.accessScope 取得查询、场景、步骤、方向、同角色创建人以及完整 disagreement。

## 查询修订的依据

- 恢复作者回读时，比较修订前后能放行其他人的完整谓词分支。L2 只补一条本人分支，原已发布记录和处理角色分支均保留。
- 仅追加创建人合取条件时，原条件、排序和记录上限继续生效。实际消失的行必须属于其他人，新增的行必须属于当前人。此处依据谓词可证明的收窄，以及同一笔记录的实际回读。已明确的共享承诺仍可阻止收窄。
- 去掉创建人条件需要当前查询有效且范围一致的明确共享依据。检查同一查询的全部读取差异，按实际实体和变化编号从两版回放核对创建人。读者和创建人须同属该查询授权的角色。前一步有效的组内回读不能为后一步其他角色的记录背书。

拟增加跨人读取时，涉及多个对象而无法绑定来源、来源不一致、带例外、否定、未选项或无法确认变化记录，均保留原候选及具体分歧，标记 `ACCESS_SCOPE_UNPROVEN`。可确定的反向承诺用 `ACCESS_SCOPE_CONFLICT`。非身份相关的普通业务过滤仍走原修订路径。

## 04:38 全量日志第 2–9 项

| 日志项 | 根因和恢复的实际行为 |
| --- | --- |
| 2–3，L2 单次修订与真实模型归档重放 | 把恢复作者的独立分支当成跨人扩权。比较完整的非本人分支后，原断言确认作者读回成功，另一人仍读不到该记录。 |
| 4–7，最终页绘制、失败恢复、复核元数据和持久化 | `true` 改为创建人条件，误因缺少固定措辞的来源而拒绝修订。精确识别收窄后，最终页按修订版重画并保存，末次绘图失败走原错误恢复路径。 |
| 8–9，阶段证据与续画 | 原话是 `Only change your own quantity, up to ten.`。新增条件只能收窄到本人。原断言确认阶段摘要保留实际查询变更，续画从已修订检查结果恢复。 |

以上八项沿用原断言。[04:38 原始失败](../../../../tmp/closeout-20261223/logs/code-all.log#L2974) · [中途基线](regression-before-scope-fix.txt) · [补充反例的红测](regression-before-owner-audit.txt) · [八项加四个权限对照实跑](regression-after-scope-fix.txt)

## 最终离线验收

- **116 项定向测试通过，0 失败、0 跳过。** expectation/access 及状态对照 109 项，另计六项直接受影响的 Studio 回归和一项实际答复回放。历史 88 项实跑保存在 `expectation-tests.txt`。[定向组](expectation-tests-final.txt) · [受影响的 Studio 回归](regression-after-scope-fix.txt) · [实答样本](submitted-answer-final.txt)
- **真实画框归档。** 初版回放为 2/3，拟修订回放为 3/3。最终保持初版 2/3，`m2` 查不到 `m1` 的 1 号记录，拒绝的修订和原分歧分开留存。跨域合成回放也保留。[画框测试](../../../../code/kernel/test/expectation-access.test.mjs) · [跨域回放](identity-boundary-replay.json)
- **前端标识已接通。** Studio 工作版和轮次返回 `verification.revisionError`、`verification.accessScope` 和 `verification.disagreements`。React 对画框的离线回放验证了用户版待确认提示和开发者版的具体观察。4385 仍为隔离进程 `210504`，需要新版进程才能实测本轮后端修订。[React 离线回放](../inspector/access-scope-replay/README.md)
- **仍待验证。** 04:38 全量日志首项桌面 CSV 观察失败在本轮定向范围之外，沿用该日志的历史状态。本轮真实模型调用、真实服务 HTTP 请求、旧回执改写及 hold 读取均为 0。[历史首项失败](../../../../tmp/closeout-20261223/logs/code-all.log#L2960)
