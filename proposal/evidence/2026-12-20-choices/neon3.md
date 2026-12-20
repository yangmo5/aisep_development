风险排序：
1. 过滤视图误禁（linked-choices/UI）：无全量取首过滤视图，UI拒行外值且空表禁提交。例：仅待审/已审视图取待审，待审空则撤销已审被禁。修：!allRows仅some蕴含过滤才绑选择，否则留输入。
2. 展开疑丢答案/空决策穿透（collection-intake）：expand精化ask只传text与answer.asked疑漏答案；decisions:[]穿透。修：显式传答案并判非空。
3. inputId串扰/更新误禁（linked-choices）：未按action隔离，例：旧项目订退共用slotId误禁退订；sharedLimit未排改child。修：按action分组，限纯追加。
4. 试用人漏扩且误扩（trial-flow）：只扫effects的count，漏guard/约束/sum；普通计数与旧rules反扩5人。修：补扫guard/sum并限阈值。
5. sum短写误禁（rule-expression）：例：同名列/输入致sum(t,r=>r.ok,r.v)报错。修：仅拦lets。
缺上下文：①上限16/保留拒绝/旧轨迹不变与四原型实测无代码明细；②缺ask/answer.asked、appendedRecord、inputId唯一性。
