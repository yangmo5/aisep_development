结论：主流程可用，有4个确定问题与2个推测（未注均为collection-prototype.js）。

确定问题（按影响排序）：
1. 首次输入无“放弃草稿”（L340/396）：dirty仅render算。反例：点“添加”键入后仅“收起”，须先Escape再点“继续填写”才出（测试L73-81先Escape漏测）。
2. 同名操作（L343-346/399/438-440）：顶部入口与提交同名“添加XX”且复用mark('add')（有草稿改名键仍add）；preview漏判!browsing。反例：选元素/按名点仅展表单；带preview并存两“添加XX”且关不掉。
3. 焦点回跳（L229/394/429/737）：编辑取消/Escape/保存均聚焦顶部addEntry。反例：键盘编辑第5条后取消/保存，焦点跳回页首。
4. 单表与日志（L630/688/724-728；测试L85）：新建/编辑隐藏全表编辑删除，不能直接改另一条；journal最新条无副字段致全表不展开；测试只验原折叠rows.last()，漏验rows.first()收起。

推测（需查diff外源码）：
1. 行内动作漏改（L722）：plan.edit前有未改focusForm()按钮，缺adding与browsing/parked保护；若为复制草稿，阅读页点它不展表单且覆草稿，编辑态遗留parked。
2. 边界（L340；CSS）：dirty会把null/false判真；.cp-read去box-shadow或失焦点环；preview能否共存待查。
