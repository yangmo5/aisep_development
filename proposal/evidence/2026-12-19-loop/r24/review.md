结论：最危为共享窄正则致静默越权/误拒、英文大小写必败、5~6组截断与求和自引用漏检。

确定问题：
1. 原话与独立性(group-summary L43-46、summary-access)：共用requestedLead仅认负责人/主管/经理+固定词序与英文lead，兜底漏拦店长/manager。反例：零追问“各门店店长只审本门店”或team manager只审本组，省reviewScope静默编成跨店通审且判过；“仅能审批”“不要统一审批人”及only approves…records被误拒。
2. 角色绑定与上限：前者L45放行Lead造“Alpha Lead”，后者L30/42硬编码'lead'严配小写必败；提示许2~6组，前者L19与draft-schema L1778限<=4，5~6组选本组审批必败；未防拼接撞组名。
3. 自引用：后者L66读f1.op==='sum'当期望，漏求和仍过；未测审批人禁提交与组名核对。
4. 成品与折叠(workspace-application)：L195用row.group控钮，兼A组+B组负责人在A组未审单仍见审批钮；L167-183用show-all展开拉宽不隐“收起明细”，重绘建ResizeObserver未释放且丢展开态。
5. 中栏(trial-guide L310-322)：硬编码“各组负责人/本组/单据”丢原词；审批人项缺前缀；未过校验退平铺丢本组约束。

推测(未见后端/卡片)：
- 后端未复用approve.guard则兼任者越权。
- 折叠钮未止冒泡，行可点选时误触。
- 英文卡含group's/only approves失配。
