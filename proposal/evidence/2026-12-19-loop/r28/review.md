结论：4项确定问题（含1项误伤旧缩放/金钱分摊）与3项推测；BigInt舍入、旧校验及历史批次无破坏。

确定问题：
1. 误伤旧缩放/金钱分摊（proportion-view.js）：L80改为issue||errorText且恒标错，废report=false；L94用恒空errorText替error；旧缩放先报target再base。反例：三模式新建空批次即红错。
2. 原地改动误拒/误放行（surface-change.mjs）：stated仅认字面数或0.5+半/half；只许改perUnit（不能改digits/删perUnit，"0.5"→"0.50"误升版）。反例：kg下“每袋500g”“1kg装2袋”误拒；“2位小数加桶数”或“1kg装2袋”出size:"2"反放行且错4倍。
3. 摘要与界面漏换算率（proportion-draft/view）：summary、表头和规则注无perUnit.size。反例：每桶0.5kg，两处均不示换算率。
4. 第二单位大倍率归零（proportion.js）：extra按Math.max(1,digits)舍入。反例：100g分1:1:1、digits=1、1kg=1000g，33.3g全显"0"。

推测（待核）：
1. surface-change.mjs L375未置顶，前方若有kind==='scale'则不可达。
2. proportion-view.js L94原error疑为提交失败态，合法输入吞错。
3. unified-intake.mjs L291未升promptVersion；首轮无金钱硬拦截且不验perUnit。
