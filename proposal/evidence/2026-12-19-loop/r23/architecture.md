**结论**：先修静默改写与草稿崩溃等**确定问题**、核清脱敏过滤**推测**；再以“记录 `group` 绑主管角色 + 自填触发路由升级”走最小闭环，测通两处压力点即切回跨域短句。

### 一、值得做（基于确定问题与设计支柱）
1. **必修前置（确定问题）**：修 [group-summary.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/group-summary.mjs#L105-L121) `amount` 漏拦负数/>2位小数、[line-values.js](file:///E:/AISEP_New/code/agent-v1/ui/shared/line-values.js#L30) 缺 `Array.isArray`、[linked-records.js](file:///E:/AISEP_New/code/agent-v1/ui/studio/linked-records.js#L355) 整数未 `.trim()`、[summary-access.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/summary-access.mjs#L34) 硬编码 `q0`。**反例**：`add0.f2` 留文字草稿后改“逐项汇总”调 `.map` 崩溃；自填 `-1.00`、`0.125` 误入快捷分支被静默拒收。
2. **分组审批+角色绑定合一**：仅做试用身份与记录 `group` 的声明式绑定（本组可批、他组只读总额），落实支柱1终端角色单独建模。
3. **自填接动态路由**：RDL 可表达则增量改工作版，超界直转完整分析（落实支柱2澄清卡与支柱3动态路由，零重复追问）。

### 二、严禁扩散
1. **禁扩多列子表、多级会签与组织树（确定问题）**：[draft-schema.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/drafting/draft-schema.mjs#L1229-L1236) 放开 `list`，但 [workspace-application.mjs](file:///E:/AISEP_New/code/agent-v1/server/harness/workspace-application.mjs#L10-L12) 锁死 `{name,amount}`、`review.f2` 且缺 `sum` 溢出校验；**反例**：扩 `{item,qty,price}` 编译过但成品恒拒。
2. **禁写 `review` 专属角色硬编码或自填正则分支**：违背支柱3弹性拓扑，切回跨域短句必废。

### 三、待核验推测（上分组审批前必查）
- [workspace-application.mjs](file:///E:/AISEP_New/code/agent-v1/server/harness/workspace-application.mjs#L207-L215) 脱敏置 `group→''`、`flag1→false`。**反例**：若“待审批”页签未同判 `row.group`，`after:'private'` 已通过单对其他部门脱敏后会误入待审批。另核 [approval-request.js](file:///E:/AISEP_New/code/agent-v1/ui/shared/approval-request.js) `0.00`/大数精度及 [linked-records.js](file:///E:/AISEP_New/code/agent-v1/ui/studio/linked-records.js#L35) `#N` 序号、L433 `f1` 格式化。

### 四、最短路径减负压力点
1. **提问卡诚实分流**：“报销多笔按部门批”，选推荐项零打字出原型；自填“含 `-1.00` 冲抵且超额加批”须升级完整分析，不静默吞条件。
2. **跨组隔离与草稿续接**：A组留文字草稿→对话改“逐项汇总归本组批”不崩→切B组主管（禁批且脱敏已批单不入待审批）→切A组主管批过。
