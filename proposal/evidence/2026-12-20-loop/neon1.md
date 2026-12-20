### 总体结论

单表建模下，新 `roleWhen` 谓词对「小区装修备案」的核心可见性与选中动作语义基本成立，旧版 `whenTrue`/`wholeRoles` 独立并集语义及修复诊断 JSON 透传也未破坏；但存在 **2 项确定问题（含 1 项规则编译校验缺失、1 项测试证据不足/盲区）**、**1 项产品建模边界问题** 与 **1 项因上下文未附导致的证据不足项**，建议先补齐校验与测试再进入下一轮真实原话验收。

---

### 1. 【确定问题】`composable-draft.mjs` 缺少与 `draft-schema.mjs` 对齐的 `roleWhen` 角色一致性校验，会导致草稿提前暴露或读者彻底不可见

- **文件**：`server/core/composable-draft.mjs`（L391–410），对照 `server/requirements/space/drafting/draft-schema.mjs`（L1808–1818）、`server/requirements/space/drafting/draft-compiler.mjs`（L675–678）及所附提示片段。
- **问题说明**：`draft-schema.mjs` 要求 `roleWhen` 至多 6 组、每组 `roles` 至多 8 个，且每个条件读者角色必须属于 `query.allowedRoles`（即 `table.read`）且不得出现在 `wholeRoles` 中；但 `composable-draft.mjs` 仅用 `resolveRoles(group.roles)` 核对了角色是否已声明，**漏掉了上述全部约束**。
- **具体业务反例**：
  1. **角色与 `wholeRoles` 重叠导致草稿泄漏**：小区装修备案表若生成 `read: ['业主', '物业']`、`visibility: {authorField: 'owner', wholeRoles: ['物业'], roleWhen: [{roles: ['物业'], field: 'status', values: ['已提交', '已处理']}]}`（所附提示仅禁止 `whenTrue` 与 `roleWhen` 混用，未禁止同角色同时进入 `wholeRoles` 与 `roleWhen`）。`compileComposableRules` 与 `compileDraft` 均不报错；运行时 `roleAudience` 生成 `owner == actorId || hasRole('物业') || (hasRole('物业') && status in ...)`，退化为无条件放行，**物业甲、乙在张伟提交前就能看到并处理草稿**。
  2. **`roleWhen` 角色漏出 `table.read` 导致提交后仍看不到**：若 `read: ['业主']` 漏写 `'物业'` 而 `roleWhen` 含 `'物业'`（在物业仅查看或未触发写动作校验时），`compileComposableRules` 与 `compileDraft` 均通过，但查询级 `allowedRoles` 会拦掉物业，**张伟提交后物业甲、乙依然无权查看**。即便下游经过 `validateDraft` 拦截，两层校验口径也不一致（`roleWhen.length > 6`、`group.roles.length > 8` 同理）。
- **最小修复**：
  - 在 `composable-draft.mjs` 的 `if (roleWhen !== undefined)` 中补充：`check(roleWhen.length <= 6, ...)`；对每组解析结果 `const ids = resolveRoles(group.roles)` 增加 `check(ids.length <= 8 && ids.every(id => readRoles.includes(id) && !queryDef.audience.wholeRoles.includes(id)), '...')`。
  - 在提示词片段末尾补一句不要将同一角色同时放入 `wholeRoles` 和 `roleWhen`。
- **复验**：在 `tests/role-gated-visibility.test.mjs` 直接对 `compileComposableRules` 增加反例测试：① `wholeRoles: ['评委']` 与 `roleWhen` 重叠应抛错；② `table.read` 仅含 `['作者']` 而 `roleWhen` 含 `['评委']` 应抛错；③ 正例 `wholeRoles: ['主管']` 与 `roleWhen: [{roles: ['评委'], ...}]` 无重叠时可正常编译并分别按无条件/分阶段生效。

---

### 2. 【确定问题（测试证据过度）】`role-gated-visibility.test.mjs` 未覆盖同角色多参与者协作及多条新增分支

- **文件**：`tests/role-gated-visibility.test.mjs`（L37–68、L70–84、L103–108），对应 `server/core/composable-draft.mjs`（L394、L496–503、L540–548）。
- **具体业务反例与证据缺口**：
  1. **未验证「物业甲、乙」同角色多参与者**：测试 2 用的是两个不同角色 `评委(as(2))` 与 `秘书(as(3))`，测试 3 只用了 `as(2)` 单人，全程未出现 `as(2, 1)` 与 `as(2, 2)` 交替操作。需求中「张伟提交前物业甲、乙均不可见/不可处理；提交后物业甲可见、物业乙处理、处理后物业甲/乙与张伟均可见结果」尚无直接回放证据。
  2. **`ref` 守卫与 `matched` 守卫未解耦验证，且未测 `delete`**：所有测试动作都同时带 `ref: 'works'` 且 `update works where id == ref`。`composable-draft.mjs` L542 专门注释要覆盖「无具名 `ref` 输入的选择器」，但无用例测试不带 `ref` 的 `where` 更新/删除；也无用例测试「跨表 `ref` 引用（如写入第二张表时引用草稿记录）」；`delete` 动作完全未测。
  3. **新增兼容分支与多条件场景未测**：L394 为 `roleWhen` 专门新增的 `wholeRoles: []` 分支没有任何用例触发；多条 `roleWhen` 子句、3 个以上状态值（如 `['已提交', '已通过', '已驳回']`）也未测。
  4. **测试辅助 `mount()` 跳过了 `validateDraft`**：`mount()` 直接 `compileComposableRules -> compileDraft`，掩盖了第 1 点的校验口径分裂；测试 3 改动状态列后也未检查 `read().flowCheck.status`。
- **最小修复**：
  - 在 `mount()` 中增加 `assert.equal(validateDraft(draft, {inputText: text}).valid, true)`。
  - 在测试 3 中补入 `as(2, 1)` 与 `as(2, 2)` 交叉查看/处理（如甲提交前拒操作、乙提交前拒操作；提交后甲查看、乙处理、甲乙与张伟均看到已处理结果，其他业主仍不可见，同名另一份仍为草稿），并补断言 `flowCheck.status === 'passed'`。
  - 补 3 个精简用例：无 `ref` 的 `where` 更新/删除被拒、跨表 `ref` 引用未提交草稿被拒、`wholeRoles: []` 与多状态值/多子句 `roleWhen` 正常编译执行。
- **复验**：执行 `tests/role-gated-visibility.test.mjs`，确认上述正反例及拒绝后 `worldHash` 不变全部通过。

---

### 3. 【确定问题（可用性/产品需求边界）】若模型将「处理结果」拆为子表而非主表字段，当前单表 `roleWhen` 无法保证「仅本人可见结果、其他业主不可见」

- **文件**：`server/core/composable-draft.mjs`（L398–407、L574–575）及所附提示片段。
- **具体业务反例**：面对「业主张伟提交后，物业甲、乙处理，处理结果业主能看到；其他业主始终看不到」，如果模型把装修备案放主表 `renovations`，而把物业处理记录拆到子表 `reviews`（通过 `ref: 'renovations'` 关联）：
  - 若 `reviews` 不加 `visibility`，**其他业主能直接看到张伟的处理结果**，静默违背需求；
  - 若 `reviews` 加 `visibility` + `roleWhen`，因该行由物业插入，L574 强制 `authorField` 必须赋值为 `actorId`（此时是物业甲而非业主张伟），且 `roleWhen` 只能判断本表字面状态列而不能按主表作者过滤，因此无法表达「仅主表作者可见子表处理结果」。
- **最小修复**：无需在单表编译路径硬扩跨表关联可见性；在所附提示片段中明确约束：当作者需要看到另一角色的处理结果且需对同角色其他参与者保密时，将状态与处理结果字段保留在同一张归属表上；若业务确需独立结果子表且按主表归属隔离，交完整需求分析处理，不要输出无可见性约束的裸子表。
- **复验**：在下一轮真实原话验收中，重点核对「小区装修备案」生成的表结构是否将处理结果留在主表；若出现结果子表，核对是否不存在其他业主可见张伟处理结果的越权泄露。

---

### 4. 【证据不足】`draft-compiler.mjs` 对畸形 `roleWhen` 是否违背不抛异常契约，以及 `delete` / 多效果选择器路径需结合未附代码核对

- **文件**：`server/requirements/space/drafting/draft-compiler.mjs`（L5、L673–678）、`server/requirements/space/drafting/role-audience.mjs`（L10–23）、`server/core/composable-draft.mjs`（L540、L577）。
- **需核查的具体潜在反例**：
  1. **`compileDraft` 异常安全性与投影字段**：`draft-compiler.mjs` L5 声明「`compileDraft` 不抛异常：草稿问题返回 `diagnostics`」，但 L676 仅判断 `audience?.roleWhen` 为真就直接调用 `roleAudience(audience, 'row')`，而 `roleAudience` 未校验 `roleWhen`/`roles`/`values` 是否为数组或元素非空。若完整工作流产出 `roleWhen: {roles: ['role.r2'], field: 'sent', values: [true]}` 或缺 `values` 的草稿且 `compileDraft` 在 L676 前**未**因 `validateDraft` 失败而提前返回，则会直接抛 `TypeError`。另外旧分支读 `projectionFields[key]`，新分支改为 `locals: new Map([['row', elementType]])`，未附上下文无法确认是否存在字段重命名或与 `row` 不同的非恒等投影查询。
  2. **`delete` 与 `matched(..., n > 1)` 分支**：`composable-draft.mjs` L540 仅在 `n === 1` 时挂载 `target.audience` 守卫，且 `delete`（L577 之后）和同表多效果调用点不在差异中；需核对 L555–605 确认 `delete` 及每条单独选择器都经由 `matched(..., 1)`（即 `n > 1` 仅用于多目标去重并集校验）。
- **最小修复（若核查确认存在漏口）**：在 `draft-compiler.mjs` 确认 `compileDraft` 对 schema 非法 `audience.roleWhen` 提前拦截或在调用 `roleAudience` 前做结构保护，避免未捕获异常；确认 `delete` 与多效果分支均先逐条走 `n = 1` 可见性守卫。
- **复验**：直接向 `compileDraft` 传入 `roleWhen` 为对象/缺字段/空数组的畸形草稿，断言不抛异常并返回 `diagnostics`；对条件可见表增加 `delete` 及同表双目标 `update` 动作，验证越权目标被拒且 `worldHash` 不变。

---

### 5. 【无问题】核心单表谓词语义、旧行为兼容与修复链路 JSON 清理实现正确

- **文件**：`server/requirements/space/drafting/role-audience.mjs`、`server/requirements/space/drafting/draft-schema.mjs`（L261、L497、L1794–1819）、`server/core/composable-draft.mjs`（L394、L574、L608）、`server/core/collection-intake.mjs`（L213–223）。
- **核实说明**：
  - **单表需求匹配**：`roleAudience` 统一生成 `author == actorId OR wholeRoles OR (hasRole && status in values)`，在查询过滤、`ref` 输入及 `where` 行选择动作间复用同一谓词；配合创建强制 `authorField = actorId`、更新禁改 `authorField`，单表结构下可正确支持草稿私密、提交后物业可见可处理、结果本人可见、其他业主不可见、同名另一份按 `id` 隔离互不影响。
  - **旧行为兼容**：未写 `roleWhen` 时不设置 `info.audience`，`draft-compiler.mjs` 走原 `whenTrue`/`actorFields`/`wholeRoles` 独立并集分支，不改变既有草稿语义；使用 `roleWhen` 且模型显式给出 `wholeRoles: []` 时，L394 将其归一化为 `[]`，避免了旧 `resolveRoles([])` 在有 `plan.roles` 时报错或在无 `plan.roles` 时扩为全角色的问题（注：未用 `roleWhen` 时 `wholeRoles: []` 仍按旧逻辑进 `resolveRoles([])`，保持向后兼容）。
  - **修复诊断透传**：`collection-intake.mjs` 过滤掉 `undefined` 属性并仅对字符串 `message` 截断，解决了编译器抛错仅带 `message` 时导致 `shortcut.issues` 与修复提示 / `jsonClone` 不一致的问题。
