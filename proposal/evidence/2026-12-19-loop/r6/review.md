**结论**：补丁仅通基础双序，有3项**确定缺陷**与2项**推测**（[publication-change.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/publication-change.mjs)=P、[workspace-change.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/workspace-change.mjs)=W、[linked-display.js](file:///E:/AISEP_New/code/agent-v1/ui/shared/linked-display.js)=L）。

**确定缺陷与最短反例**
1. **审核者发帖/评论冲突**：加审核→老师发帖→加回复（或加审核后“每条留言下老师写评语”）。P:L91给`add0`加老师，W:L328-330因`priorReview`把老师剔出`readRoles`，默认或含老师的`writeRoles`必败（旗标L409同）；反序虽过但`q1/add1`未改（P:L36/91），老师无法看/回自发帖评论，两序不等价。
2. **异型关联挂错/丢规则**：已有留言+回复后说“每条回复下都能写评论”，或“每条留言下写备注，仅本人可见”/“每个活动下登记报名，限10人”。L:L19-22未拦无“多层/嵌套”的二级关联，且L44早于容量(L45-46)与可见/每日排除(L49,51)返`'rules'`；W:L324父表写死`q0`，前者误挂留言下，后者丢条件。
3. **可见/限次动作冲突**：(a)原帖`visibility`含`as`再加子表，P:L46拒；(b)先加独立表、指`rows1`二级表或入参为父帖`.id`的非`r0`新建限次动作再加审核，P:L74-75全按`parentId`连`rows0`（报错/串表），P:L57-58把`.id`误当`effects[0]`子行查；(c)已有`set0*`再加审核被P:L31拒。

**推测（W其余分支未展示）**
- P:L79跳过`r0`动作且仅`addChild`调保护；若原帖限次/点赞在`r0`且未套`q0.visibility`，他人可凭未过审帖`id`绕过写入。
- 已有子表后给原帖加非审核可见条件（如隐藏），若无他处同步，存量子表会漏条件。
