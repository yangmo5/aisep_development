结论：swap单次map原子写与move/lock乐观锁成立；4确定问题、2推测。

【确定问题】
1.校验误拒与回归（grid-actions.mjs:7-11）：豁免“不能调换”却漏“不能互换”；漏swaps/swapping/locks；非swap也拦“锁定”。例：“锁定后不能互换”误拒；“seat swaps & locks”抛错；旧预约“选座后锁定”抛错。
2.多场次绕过与误伤（allocation-draft.mjs:31-34；unified-intake.mjs:80）：仅groups缺省检查，提示词默认填单场。例：“上下午分开”填["默认"]塌缩单场；缺省“分别填入互换”误拒。
3.视角变更误拒（surface-change.mjs:144-145）：不认“对面视角/opposite view”且拒“不要”。例：“加对面视角”或“180度翻转不要改号”无法无损变更。
4.状态与并发脱节（allocation-view.js:68,93-95,108-127；draft:11-15）：①选已占A1焦点在map，Escape仅绑form失效；②空位被占无draft.id只改选不互换，清空残留draft.id报错；③release不校行列，并发移位误删。

【推测】
1.正式应用（process-application.mjs:84-91）：仅查命令名与locked列，swap首用map+update，待核原子性与UI。
2.副作用：draft:33改plan.groups（若前未拷贝会污染入参）；view:15,68的opposite未reset恐残留，异步redraw失焦。
