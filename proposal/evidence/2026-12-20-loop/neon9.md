结论：单表传键与屏蔽today已对齐，正式生成前须修3项：

1.【修改引入】非HTTPS崩溃与重试重入（linked-browser.mjs）
反例：局域网HTTP无randomUUID且在try外静默抛错（localhost不露）；超时/5xx同弹窗重试换新UUID绕过唯一键重入。
修复：开弹窗预生复用UUID，getRandomValues兜底，拼装入try。

2.【修改引入】复合/多写漏判auto（linked-application.mjs）
反例：改表A兼插表B时p分支丢creates，表B漏算autoKey露UUID（混手填误藏）；写多表/同源多视图因creates.length===1失auto。
修复：全creates标auto，按plan.create算autoKey。

3.【已有，本次放大】自动键误判（record-key/linked-records.mjs）
反例：表A要“批次编号”、表B未要，sources只减本动作labels，残留“批次编号”/“5号”致表B手填；无nonBlank的*Id因!constraints.length误藏。
修复：扣全模型编号标签并避开日期几号；删!constraints.length短路。
