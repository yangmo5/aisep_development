结论：停增模板与正则门禁，改用“原生动作原语+模型只读受控视图+模板入库检索（目标3）”。
决定：用现有工具①撤词表拦截与["默认"]，仅校结构不变量；②视图只读渲染、派发带预期值动作，翻转留viewState，废draft.id；③3题实验（下述反例、新题“排班调班锁班”、旧题“选座后锁定”），验通过率、误拒与并发。
【确定问题】
1.正则误拒（grid-actions.mjs:7-11；surface-change.mjs:144-145）：“锁定后不能互换”“seat swaps & locks”“180度翻转不要改号”等抛错或被拒。
2.默认坍缩（allocation-draft.mjs:31-34；unified-intake.mjs:80）：“上下午分开”填["默认"]塌单场；“分别填入互换”误拒。
3.视图脱节（allocation-view.js:68,93-95,108-127；draft:11-15）：点A1按Escape失效；抢位draft.id错乱；release不校行列误删；换看板需造新模板。
【推测】
1.视图副作用（view:15,68；draft:33）：redraw失焦、opposite残留及改plan.groups待验。
2.正式应用（process-application.mjs:84-91）：仅查命令名与locked列，自由map+update原子性与UI待核。
【不能自动简化】
1.服务端map原子写、乐观锁与角色权限隔离（目标1）；2.业务歧义禁静默填默认，须走四选项澄清卡（目标2）；3.视图只读、禁私存业务状态契约。
