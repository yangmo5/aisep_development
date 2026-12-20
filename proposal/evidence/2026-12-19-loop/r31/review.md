结论：remove0 按 id 删除，同名不误删；但识别、分流、作用域与消歧有确定缺陷。

确定问题：
1. 跨场景截断（unified-intake.mjs L329）：命中正则且无 workspace 即抛错。反例：“只能由管理员删空项目，有任务不能删”或需追问/核销，非 workspace 被截，走 workspace 又被 compileWorkspace 拒。
2. 识别过宽（workspace-draft.mjs L15/34/145）：
- 误删/错位：“按箱子记物品，有损坏的箱子不能删”/“Cannot delete if locked”命中，丢属性条件致空项误删；“按分类记笔记，包含图片的笔记不能删”含父名，错编删父项。
- 旧记录/多子表：empty 查全子表全量行，已完成/归还旧子项（含 excludeFlag）永久锁父项；多子表只限其一时误锁他表，单表 count 显0仍拒。
- 旧项目：原话误命中且缺 removeWhenEmpty，重编译报错。
3. 词形/黑名单（同上 L15/34）：“Only delete empty shelves”配单数 shelf 不符 includes 被拒；“箱子不为空时不能删”漏匹配；黑名单漏 bulk/batch、连同删、逻辑删。
4. 同名缺消歧（linked-records.js L347-348）：无 summary 只显 title，缺 ordinal。

推测（diff 未含）：
1. 未见删后清选中态/表单，UI 或留已删父项引用。
2. 若未强制子表直挂 rows0 且初始父表恒2行，empty 与 scenario 的 slice(0,1) 失真。
