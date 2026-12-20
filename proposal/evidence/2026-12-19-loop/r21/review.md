**结论**：有 5 个确定问题会放宽保密/审批承诺、跳过核对或误判，需先修复。

**确定问题**

1. **“审批后”正则反转保密承诺并误报已核对**
   [group-summary.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/group-summary.mjs) 与 [summary-access.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/summary-access.mjs) 同用 `仍|依然|只|不能|不得|不公开|不可|看不到`，未中且含明细即判 `shared`。
   例：“审批后明细不对其他部门公开/保密/仅本部门可见”两处均判 `shared`，泄密仍报已核对；“审批后可看明细但不能修改”错判 `private`。

2. **非字面“审批前”静默跳过双核对**
   `summaryAccessClaim` 仅认 `(?:审批|审核|批准)前`，不中返 `null`，编译无此限。
   例：“审批通过之前/未审批时只看总额不看明细”照常编译，[business-checks.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-checks.mjs) 同额核对与 [review-readback.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/review-readback.mjs) 按人回放均静默跳过。

3. **单审批人与手填整数边界漏检，放宽约束**
   审批人仅拒字面选项2（`option!==1&&ground`），未问仅查 `ground`；录入未问仅查全文含手填/手动/手工；黑名单漏分管/分别/双人/小数/汇总。
   例：答“各部门主管分别审批本部门”变单人看全公司明细；写“手填明细，总额自动汇总”或“手填两位小数总额”静默降为手填整数。

4. **编译与校验取句冲突，误杀合规原型**
   前者取首句“审批后”；后者兼匹 `^可以看/^仍然只能看` 取末句。
   例：“审批后仍看不到明细。可以看到本部门全部明细。”编译判 `private`，校验按末句判 `shared`，阻断部署。

5. **`private` 置 `false` 且藏部门，误导试看**
   [draft-compiler.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs) 对未授权行将 `bool` 置 `false`、部门置空，[trial-guide.js](file:///E:/AISEP_New/code/agent-v1/ui/studio/trial-guide.js) 只称“看不到明细”。
   例：`private` 下批完研发部一笔，采购部看“已通过”显 `false`（似未批）且部门为空。

**推测**
- 若 [unified-intake.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/unified-intake.mjs) 传入 `text` 不含回答，问答卡手填“财务审，超过1万复审”也会绕过黑名单。
