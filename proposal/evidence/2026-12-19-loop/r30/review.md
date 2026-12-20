确定问题：
1. 过滤锁死配额（collection-prototype.js）：compareVisible按rows留ui.comparing，只渲染filtered并按总数禁未勾项。反例：上限2有ABC，勾AB后筛出BC，C禁用且A无处取消。
2. 筛除编辑项提示错（draw）：仅查shown()判ui.edit。反例：勾A编辑后筛隐A，仍示「勾选正在编辑…」，盖掉「不在当前筛选结果内」。
3. 删/存busy失控（同文件）：busy跳过compareVisible，控件未禁、previewTimer未清且回调未判!busy。反例：改数100ms内删/存或删中点选，用旧filtered重绘或改comparing。
4. 字段上限误吞/漏匹配（collection-draft.mjs comparisonBounds）：「同时」可选、含「选择/显示」且删空。反例（带雷达图对比）：①「负责人最多选择2人」删上限设compareLimit=2；②「最多对比3套，标签最多选择5个」抛invalid（改3个静默丢上限）；③「最多对比3套方案/3条数据」后瞻仅认标点空白漏匹配。
5. 视图提示分叉（collection-intake.mjs）：deferWorkspaceView漏compareLimit（无interaction拼undefined）；常规分支丢interaction。

推测（缺上下文）：
1. 恢复风险：form.oninput=覆写，若原绑写ui.draft会坏preserveForm。
2. atMost误判：空上界若为null/''，5>null误报错。
