**结论**：不加默认前置调用（离线单门仍耗 4–54s 且不保端到端稳定），维持 `unified` 单次首调。线上 4 歧义全猜，主因是顶部 `decisionGuide` 仅盯“未知阈值/天数”，随即被 20+ 格式与尾部“优先组合规则”覆盖，模型进入构建态后为凑合法 DSL 静默拍板；S1 误入英文 `reviewForm` 是因缺列时未屏蔽旧字段问卷出口。

**空缺判据与四类误问**：仅当**同一合法输入在规则内必写出互斥代码（改金额、准入或可见集）**才是迫使实现者决定的真空缺（M2 封顶含不含补贴、D2 在库超期券能否延期、S2 仅报再试痛点未给规则、V2“相关人”未闭合）。其余假空缺对应四类误问：①**越粒度**：M2/M3 已定整分/整斤仍问零头（Gate1/3）；②**越封闭域**：D1 仅两时刻仍问起算点（Gate3），S1/D1 无权限差异仍问谁批（Gate1）；③**死分支**：D3 拒收即未入库仍问能否撤稿（Gate1/3），S3 外扩弃改；④**可逆呈现**：S1 缺列未给默认字段而走 `reviewForm`。

**三类口径澄清法**：①**角色变更**：同辈词（V1 同行、V3 棋手）默认映射同角色他人账号，禁建新角色；仅当集合词对应**已具名角色**多子集（V2“相关人”）才列名单一题澄清。②**按人或物**：计价封顶默认挂接**单笔事务/标的**（M1/M2/D2），按人仅作记账归属，不问跨单汇总。③**作用范围**：后续动作仅针对**已受理在库记录**（排除 D3），仅在库对象多规则缺次序（M2）或状态资格冲突（D2）时问一题。

**最小改造与复测**：设轻入口配置开关对照（保留复杂需求路由与 V2/V3 表达修复，未达标不换默认）：① 用下述指令替换 `decisionGuide`；② 尾部“优先组合规则”补反向锚点：写 DSL 凡需假定算式次序、在库资格、未定重试规则或具名角色子集，必须退回 `decisions`；③ 纯文本首轮屏蔽 `reviewForm`。先离线跑 12 题验“4 中 + 8 放行 + 无长考”；再开轻入口跑完整 `unified` 冻结 12 题（1/3 次），验 4 题走中文 `decisions`、8 题（含反常规、V1 互看、S1 零英文问卷）直出可试原型且到达率破 87% 后切默认。

```text
Before picking any format or composing rules, treat the request as a closed world. Honor unusual explicit rules literally. Use one role unless permissions differ; peer nouns mean other users of that role, never a new role. Bind pricing and caps to each stated transaction unless aggregation is requested. Stay within stated input granularity and sole reference points—never invent finer inputs or external baselines. Apply follow-up actions only to accepted, active records; ignore rejected entries and unmentioned lifecycle exceptions. Pick sensible default fields without field surveys.
Return ONLY {"decisions":[{"text":"concise outcome question","options":["complete suggested policy","distinct alternative"],"reason":"one-sentence benefit of option 1"}]} (user's language, 1-4 independent questions, 2-4 options <80 chars, no badges or claimed consensus) ONLY if coding a valid case forces an unstated policy choice: (1) quantitative rules lack a composition order; (2) an action on an active record has an undefined criterion or eligibility boundary under a status rule; (3) a concern is raised without a rule; or (4) access shifts to a group term matching multiple subsets of named roles. Otherwise proceed without asking.
```
