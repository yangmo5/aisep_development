**结论**：有条件授权的执行层脱敏（`f2→[]`、`group→''`、`flag1→false`，见 [draft-compiler.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs#L656)）与 [review-readback.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/review-readback.mjs#L141)、[business-checks.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-checks.mjs#L252-L266) 一致，主链路成立；发现 **4 项确定问题**与 **3 项待核验推测**。

### 一、确定问题（据本轮 diff）

1. **精度范围与负数漏拦，静默改写需求**（[group-summary.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/group-summary.mjs#L43), [L105-L121](file:///E:/AISEP_New/code/agent-v1/server/core/group-summary.mjs#L105-L121)）
   仅在 `kind==='integer'` 时拦小数；`kind==='amount'` 不拦 >2 位小数和负数，直接编译为 `unit:'hundredths'` 与 `gte 0`（前端 `min='0'`、`amount<0` 拒收）。
   **反例**：用户输入“单价保留三位小数/允许负数扣减并自动汇总”，会误走快捷模板而非转完整需求分析，运行时拒收 `0.125`、`-1.00`。

2. **切换录入方式时旧草稿崩溃，整数明细拒尾随空格**（[line-values.js](file:///E:/AISEP_New/code/agent-v1/ui/shared/line-values.js#L14), [L30](file:///E:/AISEP_New/code/agent-v1/ui/shared/line-values.js#L30)；[linked-records.js](file:///E:/AISEP_New/code/agent-v1/ui/studio/linked-records.js#L355)）
   第 30 行 `items?.length ? items.map(...)` 未判 `Array.isArray`。
   **反例**：用户在手填模式给 `add0.f2` 留文字草稿后，反馈改为“逐项自动汇总”并采用，打开表单对字符串调 `.map` 抛 `TypeError` 崩溃；另整数项 `/^\d+$/u` 未 `.trim()`，填 `"10 "` 误拒。

3. **RDL 通用单层列表与独立成品脱节，且后端未校合计溢出**（[draft-schema.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/drafting/draft-schema.mjs#L1229-L1236), [L1425](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/drafting/draft-schema.mjs#L1425)；[process-application.mjs](file:///E:/AISEP_New/code/agent-v1/server/harness/process-application.mjs#L121-L124)；[workspace-application.mjs](file:///E:/AISEP_New/code/agent-v1/server/harness/workspace-application.mjs#L10-L12), [L24](file:///E:/AISEP_New/code/agent-v1/server/harness/workspace-application.mjs#L24), [L39](file:///E:/AISEP_New/code/agent-v1/server/harness/workspace-application.mjs#L39)）
   RDL 已开放任意表/动作单层 `list`，但成品后端把所有 `list` 锁死为 `{name,amount}` 两键且仅校验单项安全整数（`sum` 溢出后 [line-values.js](file:///E:/AISEP_New/code/agent-v1/ui/shared/line-values.js#L6) 退化输出未除 100 原分值），前端锁死 `review` 的 `f2/add0.f2`。
   **反例**：非两键或非 `review` 单层列表（如 `{item,qty,price}`）可通过 RDL 编译，但成品后端恒拒、前端返 `null`。

4. **授权说明硬编码查询 ID**（[summary-access.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/summary-access.mjs#L34)）
   写死读取 `queryLabels['query.work.q0']?.f1`，若查询 ID 非 `q0` 将丢失汇总字段名。

### 二、推测与待核验（依赖未提供代码）

1. **`0.00` 与大数精度**（[approval-request.js](file:///E:/AISEP_New/code/agent-v1/ui/shared/approval-request.js) 未在 diff 中）：原 `money` 限 `min='0.01'`，若 `toCents` 拒 `0`，本轮允许的 `0.00` 将全失败；若 `moneyText` 用浮点 `/100`，超大金额接近安全整数上限会丢分位精度。
2. **脱敏 `flag1:false` 的页签过滤**（[workspace-application.mjs](file:///E:/AISEP_New/code/agent-v1/server/harness/workspace-application.mjs#L207-L215)）：搜索已判 `row.group`，需核对“待审批”页签是否同判，避免 `after:'private'` 已通过记录误入待审批。
3. **详情列与引用序号**（[linked-records.js](file:///E:/AISEP_New/code/agent-v1/ui/studio/linked-records.js#L35), [L433](file:///E:/AISEP_New/code/agent-v1/ui/studio/linked-records.js#L433)）：433 行仅对 `f2` 补了 `lineText`，需核对同分支 `f1` 是否仍走未格式化 `hundredths` 的 `text()`；35 行按 `table.rows` 算 `#N`，若传入筛选表将与全表序号错位。
