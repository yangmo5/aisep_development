确定问题（均新，未注为linked-records.js）：
1.快捷按钮引用错位（高）：L187-199,706传row调actionButton，location指详情且kind='action'混同详情；L470统计漏section绑父表（旧：L495子行缺row/section）。反例：列表选「报名」落详情。修复：改kind='shortcut'去主键；L470绑子查询。
2.回复上下文退化（高）：L94,181-184,376,703单缓存detail，parentForm不调inspect()。反例：列表点「回复」或草稿切身份切回/刷新，retained空变孤立表单，取消留详情。修复：按who补拉inspect()，记入口回列表。
3.动作误判与筛选断层（高）：L699仅凭!=true判审核，未审删除/驳回误成快捷钮，==false反漏；L546===false冲突L699，空值不进待审核；L551,693绑<=3条，第4条消失；L629清搜聚隐藏input失焦。修复：服务端标审核；统一!row[id]；解耦<=3；清搜聚搜索。
4.口径易误解（中）：L542-546未校权，老师见空「我的」、游客见空「待审核」；linked-surface.js:122未trim()拆项。修复：按权显隐；先trim()。
推测：
- 旧linked-records.mjs:157滤隐藏列且无子表，放大限投误导。
- L300仅移notice，composer报错留body顶易出视口。
- state若未隔离身份留listFilter（测试应已隔离）。
