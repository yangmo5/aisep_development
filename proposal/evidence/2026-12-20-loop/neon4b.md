**结论**：所附差异存在两处有直接代码证据的功能缺陷，分别会导致业务值对比**片面汇报或误杀**，以及变更说明**误报权限或遮蔽逻辑改动**。

**1. `changedNumber` 忽略非整型/行集差异，且多查询与无 `id` 查询会误杀合法对比**（`preview-comparison.mjs` L17-37）
- **反例**：① 改规则使同一笔费用 `40→50`，同时改变了该行状态/单位等非整型列或增删其他行（如漏建清扫行），因只比交集 `id` 的整型列且 `!index.has(row.id)` 仅 `continue`，仍只报「同一笔 · 费用：40 → 50」，掩盖其余变化。② 同一角色有两条无参查询均返回该行（如全部/我的账单），第二条命中 `if(value||...) return` 直接清空结果；或另有汇总查询返回 ≥2 行且无 `id`，L27 直接 `return` 中止全部比对。
- **建议**：先校验 `a/b` 行集 `id` 与非整型字段一致再报单值；跨查询按 `(row.id, field, original, preview)` 去重；缺唯一字符串 `id` 的查询改为 `continue`。

**2. `ruleEdits` 与 `describeEdit` 会误报权限变动且遮蔽规则改动**（`composable-change.mjs` L156-159、`preview-impact.js` L18、L30）
- **反例**：① 仅改计费规则但 `allowedRoles` 角色顺序互换，`canonicalHash` 仍判 `access:true` 且被 `main` 置顶，误报「权限有变化」。② 同一操作既改权限又改计算/筛选逻辑，`if(edit.access)` 提前返回，完全遮蔽逻辑改动。
- **建议**：`allowedRoles` 比较前先排序去重；拆分权限与本体规则改动，同项均改时并列展示。
