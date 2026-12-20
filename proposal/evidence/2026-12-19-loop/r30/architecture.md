结论：改用「interaction直通+字段原生基座+视图双快照差分门禁」，免选模板：
1.对齐入口(目标3)：collection-intake.mjs双分支均留interaction，废collection-draft.mjs的comparisonBounds。
2.字段原生基座(目标1/2)：collection-prototype.js按既有字段对ui.comparing绘原生对比(数值条/差值、差异高亮、跨filtered可撤栏，!busy清previewTimer合ui.edit)，五维比较器免写视图可试。
3.视图差分门禁：陌生需求自由视图限只读投影，离屏喂异值/异数双快照：须非空(防空壳)、改值输出变且禁私有输入(防假完成)，否则回退。
确定问题：1.分叉与正则(审查4-5)：常规丢契约、deferWorkspaceView拼undefined，逼另写视图。反例：「五维比较器，最多对比3套方案，负责人最多选择2人」误设compareLimit=2或漏配，常规无对比。
2.状态失步(审查1-3)：compareVisible锁筛隐项，busy漏锁清定时器。反例：限2勾AB筛BC，C禁A难撤；100ms删/存写旧态。
推测(缺源码)：自由视图无响应校验(反例：写死常数或错键致改数不动呈假完成、空节点呈空壳)，事件未隔离易坏preserveForm。
验证：1.禁视图码输五维反例：保上限3与字段限2，勾选出原生对比且改数变；2.注空壳/死值/真SVG视图：前二拦截回退，后者随改数变；3.勾AB筛BC由已选栏撤A勾C，busy无脏写。
