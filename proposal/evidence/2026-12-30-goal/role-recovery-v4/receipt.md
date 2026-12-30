# H8 L2 窄复核回执

日期：2026-12-30  
模型口径：GPT-6.1 Terra Max

## 结果

H8 没有打通正式 Studio 交付，保留真实失败。最新隔离 Studio 回放仍返回：

`409 BUSINESS_REGRESSION`，诊断为 `commands.deleteMessage / UNVERIFIED_ROLE / teacher`。

本轮没有继续发起模型请求，也没有把模拟回答、候选契约或脚本成功当作批准或交付证据。

## 已完成的窄化核验

- 非协调 Studio 路径已接入已有 `UNVERIFIED_ROLE` 恢复分支，并沿用现有角色迁移证据和过期检查；未增加外部端点或放宽权限。
- 隔离回放已进入角色补验、批量来源复核、单字段跟进和普通列表投影复核，模型调用共 6 次，均为归档重放或预先准备的模拟答复；无真实外部模型调用。
- 教师删除正例已被实际补验观察到：同一教师先查询自己的待审留言，随后成功删除，再查询确认目标消失；教师删除他人仍为 `GUARD` 拒绝。该证据保存在补验场景 `additional_scenario_3`。
- `listMessages.status` 的独立投影复核给出可兼容收窄的候选，理由是普通列表过滤和 `listMyPending`、`listPendingForReview` 的角色职责可分别保持；这只是独立复核结果，未作为用户批准或正式契约写入。
- 原有角色来源仍区分：s6 支持作者只能删除自己的留言；s7 支持老师发布并读取自己的待审留言；s13 只支持老师自审，不能推导普通列表读取或删除权。

## 仍未解决的真实边界

补验产生了真实角色证据，但最终 `preserveBusiness` 保持门没有把教师删除正例识别为新增角色的完整保持证据，最终仍回到 `UNVERIFIED_ROLE`。因此不能把该候选导出为可用预览，也没有继续尝试通过降低标准或追加模型请求绕过。

`listMessages.status` 仍有身份和字段边界需要在后续代码修复后重新验证；当前没有合法导出结果。学生、老师、班外人的旧记录可见性和拒绝行为均保留在原始补验与比较文件中，未因失败而覆盖。

## 证据入口

- 旧失败：`tmp/goal-20261230/role-recovery-v4/studio-h8/result.json`、`studio-h8/events.json`、`studio-h8/screenshots/h8-after-submit.png`
- 修复后失败：`tmp/goal-20261230/role-recovery-v4/studio-h8-recovered/result.json`、`studio-h8-recovered/events.json`、`studio-h8-recovered/screenshots/h8-after-submit.png`
- 隔离服务数据：`C:/Users/MoreYoung/AppData/Local/Temp/aisep-h8-studio-HS0zIg`
- 关键补验文件：该隔离项目 `kernel/5dab5f6e-afb2-4674-8247-fd816a2b164b/` 下的 `preservation-role-evidence.json`、`preservation-expectations-addition.json`、`preservation-comparison.json`、`preservation-failure.json`、`role-migration-evidence.json`
- 定向测试：H8 既有定向回归此前为 47/47 通过；本回执不宣称 Studio 交付已通过。

## 后续最小问题

应只修复保持门对已作用域补验场景的证据合并/识别，并增加一个不调用模型的窄回归：批量补验同时覆盖教师删除与教师查询时，教师删除的完整正例不得在后续字段投影或保持复核中丢失；未解决的普通列表字段仍必须保持阻塞。修复后再以全新隔离目录复跑 Studio，并保留本回执中的两次 409。
