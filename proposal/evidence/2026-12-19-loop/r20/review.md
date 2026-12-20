结论：首轮快问可行，但4项确定缺陷须先修。

【确定问题】
1. 路由/兼容：unified-intake.mjs:302禁重问却注入summaryGuide许返sharedSummary，且复用workspace ID(index.mjs:4706)。反例：普通workspace答后含汇总被抢占；单一reviewer接不住Q2“各组负责人”。
2. 丢规则：summaryGuide高优且process-intake.mjs:59排complex前，checkSummary只验9键与词源。反例：“超1万复审、财务常看明细”只抽5键即过，规则丢失（单测只防未知键）。
3. 误解/错问：group-summary.mjs:25问“查全部明细并审批”配“各组负责人分别审批”（写死“各组”）混淆权限；L29仅integer，反例：采购总额常含小数，限整数误导丢精度。
4. 齐全反回退：L31零问返null。反例：英文单测补“审批后仍只看摘要”即跌出快路径。

【推测】
1. 升workflow/4后，旧workflow/3兼容待核。
2. index:4679-4685的timer/activity或非workflow恐遮蔽入口；答后返sharedSummary恐退慢路径。

【最小改进】
1. 撤答后L302改动；下轮独立kind由index分流。
2. 去高优置complex后，明示含阈值/例外/附件/多级审批拒抽。
3. Q2改“谁审并看对应明细”、选二“各{group}负责人审本组”；Q4去整数扩number。
4. 核workflow/3兼容，下轮补零问直出。
