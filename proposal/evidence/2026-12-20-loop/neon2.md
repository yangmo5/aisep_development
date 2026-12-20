### 总体结论

核心思路（只从用户原话提取期望、在隔离副本中用真实读回做交叉验证、不把试办数据污染进正式草稿）方向正确；但在**“绝不产生假绿”**、**动作权限独立约束**、**处理目标串改检测**以及**试用人与界面/服务一致性**上，当前实现有 5 处高优先级产品行为漏洞，建议按以下顺序先修：

---

### 1. 【假绿】原话解析吞掉“提交后”前半句条件，且额外分句排他词表漏掉动态动作词与同义词
- **问题定位**：
  - `stageAccessFacts` 在 `p.text.split(boundary)` 后，对 `prefix` 只拦 `/[未不无否]|禁止|直到/u`，随后直接把 `site.p` 放进 `basis` 并置 `p.used = true`。这会把 `提交后` 前面的正向业务前提或不同操作主体直接吞掉并当成“已核实”。
  - 额外分句的兜底只查 `uncertain` 和硬编码词表 `/见|看|读|草稿|提交|办理|权限|同名|处理|除外/u`，既未纳入本句提取出的 `release`/`handle`（如单测自己的 `送审`/`评阅`），也漏掉了 `查阅`、`浏览`、`审批`、`编辑`、`修改`、`无权`、`公示` 等常见权限/状态词。
- **可复现实例**：
  1. 原句改为 `小区装修备案：业主缴清押金提交后，物业甲、乙能看到并处理…` 或 `小区装修备案：管家代提交后，物业甲、乙能看到并处理…`：`prefix` 不命中拦阻，`ambiguous` 为 `false`，探针仍按“业主无条件提交”跑出**绿**，且该句被标 `used = true`。
  2. 在单测 `request` 后追加用户反馈 `{id:'f1', kind:'feedback', role:'user', text:'送审后评委丙能评阅。'}`，或在装修备案句后加 `业委会主任全程可查阅全部记录。`：均不命中 `uncertain` 与硬编码词表，`claim.uncertain` 仍为 `false`，直接报**绿**。
- **最小修法**：
  - 限制 `site.p` 的 `prefix` 仅允许可选标题前缀（`[^：:]*[：:]`）加 `author`（及可选紧随的人名），凡出现其他主体或额外限定词，统一标 `ambiguous = true` 且不置 `p.used = true`。
  - 额外分句检测除扩充通用词（补 `查|阅|浏览|审批|审核|编辑|修改|删除|公开|公示|权|只|仅`）外，动态拼入本条提取的 `release`、`handle`、`author`、`readers`，命中即判 `ambiguous = true`（退回“暂未核实”）。

---

### 2. 【假绿 + 应红变灰】`stageAccessProbe` 未负向校验 `action.roles` 与额外角色，且漏配动作权限时误报 `unmeasured`
- **问题定位**：
  - 既然新合同将 `roleWhen` 编译为 `作者本人 OR (请求角色 ∧ 状态)` 并靠 `action.roles` 独立限制动作，那么作者天然对自己的草稿和已提交记录可见。但探针从未测试 `author` 调用 `handle`、`peer` 调用 `send`/`handle`、`readers` 调用 `send`，也从未检查 `r.roles` 中除 `author`/`readers` 以外的其他角色能否看见草稿。
  - 绑定动作时先按 `supports(op.action, p)` 过滤再 `one(...)`，导致模型漏配某个处理人的动作权限（或漏建该角色）时，直接 `stop('binding'|'participant')` 变成灰色的**暂未核实**，而不是红色的**发现偏差**。
- **可复现实例**：
  1. **假绿（作者自批草稿）**：在单测 `plan()` 中把 `review.roles` 改为 `['作者', ...readers]` 或 `[]`，`checkBusinessRules` 仍返回 **`passed`（绿）**，但作者可直接评阅自己的草稿。
  2. **假绿（多余角色看草稿）**：在 `plan()` 的 `roles` 中增加 `'管理员'` 并设 `visibility.wholeRoles = ['管理员']`，`checkBusinessRules` 仍返回 **`passed`（绿）**，界面仍报告“实测：草稿仅本人可见”。
  3. **应红变灰**：把 `plan()` 中 `review.roles` 改为 `['评委甲']`（漏掉 `评委乙`），结果返回 **`unmeasured`** 而非 **`failed`**（单测只覆盖了漏改 `roleWhen`）。
- **最小修法**：
  - 先按动作名匹配出唯一动作，再显式断言 `supports(op.action, person)`；不满足时用 `check(..., 'missing-permission')` 判 **`failed`**。
  - 在草稿期和提交后补测 `author` 执行 `handle` 必须 `denied`；若 `r.roles` 含 `author`/`readers` 之外的角色，至少校验其草稿期读回为空（若无对应试用身份，则诚实退回 `unmeasured`，不要宣称“草稿仅本人可见”）。

---

### 3. 【假绿】处理阶段全表只有 1 条已提交记录，漏写主键条件的批量更新可逃逸，“同名互不影响”未测同名已提交记录
- **问题定位**：
  - `stageAccessProbe` 虽建了 3 条同名记录（`target`、`sibling`、`control`），但全程只提交了 `target` 1 条；执行 `handlers[i]` 时，`sibling` 和 `control` 仍是草稿（`sent = false`）。
  - `operationTables` 特意保留了守卫能选到单条但 `effects` 更新条件畸形的动作，但因为此时全表仅有 1 条已提交记录，更新所有已提交记录不会改到 `sibling`/`control`，`others(before) === others(after)` 照常通过。
  - 顺带：现有单测中的 `['wrong-target', s => s.actions[1].effects[0].where = 'title == which']` 因 `which` 是 `'A-308'` 而 `title` 是 `'同名试件'`，实际命中 0 行、靠 `no-change` 而非 `wrong-target` 失败；且 `peer` 的 `control` 从未提交，未验证 `author` 是否会误看到他人的已提交记录。
- **可复现实例**：
  - 在单测 `plan()` 中把 `review` 的更新条件改为仅按已提交状态更新（漏掉 `id == which`，如 `where: 'sent == true'`）：`checkBusinessRules(resolve(s))` 返回 **`passed`（绿）**，但真实使用中一旦有第二条已提交记录（含同名另一份或他人提交），处理一条会串改全部已提交记录。
- **最小修法**：
  - 进入 `result` 阶段前，再提交 1 条同名对照记录（例如让 `author` 再创建并提交 1 条同名 `target2`，同时可让 `peer` 提交 `control`）：先确认 `author` 仍看不到 `peer` 的已提交记录，再由各处理人仅处理 `target`，验证 `target2`（同名已提交）与 `sibling`（同名草稿）均未被改动。

---

### 4. 【试用人/服务脱节】`planTrialPeople` 强依赖 `space.id === 'space.llm.rules'` 与正则命中，且处理动作记录 `actorId` 会翻倍生成多余试用身份
- **问题定位**：
  - `handoffPeople` 硬编码仅对 `space.id === 'space.llm.rules'` 生效，且依赖 `stageAccessFacts` 无歧义命中。
  - `planTrialPeople` 用 `hasActor(explicit === 1 ? a.effects : a)` 决定是否扩成 2 人：只要处理动作顺带记录“处理人 = 当前用户”（`a.effects` 含 `actorId`），即便 `explicit === 1`，`actorBound` 仍为 `true`，把两个具名处理人翻倍成 4 人。
- **可复现实例**：
  1. 在 `space.llm.rules` 下，给 `review` 的 `effects.set` 增加 `reviewer: 'actorId'`（记录谁评阅的）：`物业甲`、`物业乙` 各自生成 2 个参与人（共 6 人），违背 `handoffPeople` 注释意图。
  2. 当同类需求进入非 `space.llm.rules` 空间（如相邻代码已出现的 `space.llm.workspace`）或用户换种口语导致 `stageAccessFacts` 未命中时：`explicit` 为 `undefined`，`hasActor(a)` 命中 `roleWhen` 守卫里的 `actorId`，不仅具名处理人被翻倍，若 3 个具名处理人（`物业甲、乙、丙`）共用 1 个 `物业` 角色，还会被截断为 2 人导致 `hasPerson` 报错并退回 `unmeasured`。
- **最小修法**：
  - `handoffPeople` 移除 `space.id === 'space.llm.rules'` 硬编码门控；在 `planTrialPeople` 中，对 `explicit === 1` 的具名角色不再因为 `a.effects` 写入 `actorId` 而扩成 2 人（只对需要“本人 vs 他人”对比的角色或同角色多人要求 `>= 2`）。

---

### 5. 【泛化过窄 + 汇报失真】探针绑定过度贴合纯文本单字段玩具结构，`trial-guide.js` 漏映射多类失败原因且成功文案略过关键边界
- **问题定位**：
  - `stageAccessProbe` 强约束：`create.fields` 全为 `text`、`send.fields.length === 0`、`handlers` 恰有 1 个 `text` 输入、`query.inputFields.length === 0`、初始表为空、结果列名只能命中 3 个固定模式、同名列正则必须恰好命中 1 列。这在真实“小区装修备案”场景下极易大面积掉回 `unmeasured`。
  - `trial-guide.js` 的 `failed` 分支漏掉了实际会抛出的 `'no-change'`、`'unexpected-denial'`、`'unexpected-write'`、`'readback'`、`'amount'`，全部掉进写死“提交、办理”的兜底句（未用 `policy.release`/`policy.handle`）；英文 `passed` 也写死了 `After submission`；中文 `passed` 的“提交后物业甲、乙都能处理”未说明是“各自从同一已提交副本分别试办一次”，普通人易误解为已验证两人先后协作或结果不互覆。
- **可复现实例**：
  1. 真实装修备案表若同时含 `业主姓名` 与 `房屋名称`（同名正则命中 2 列），或含 `面积(integer)`/`开工日期(date)`，或 `处理` 含 `处理结论 + 处理意见` 2 个字段，或列表带可选筛选输入：全部直接 `stop('binding'|'initial')` -> 灰色“暂未核实”。
  2. 单测已有的 `wrong-target` 失败用例（实际抛出 `reason: 'no-change'`）送入 `trial-guide.js`，界面会显示写死“提交、办理”的通用失败语，而非“执行送审后记录未发生变化”。
- **最小修法**：
  - 放宽非关键字段构造：`create` 对非 `text` 字段按类型填稳定默认值（参考 `fields()`），`send`/`handle` 允许其他非结果输入填默认值；同名列命中多列时，只需校验它们在两条记录上均写入相同测试值，不必因多列直接放弃。
  - 补全 `trial-guide.js` 对 `no-change`、`unexpected-denial`、`unexpected-write`、`readback` 的人话提示，并统一用 `policy.release`/`policy.handle` 插值；在 `passed` 的 `more` 中加一句说明“两位处理人分别从同一已提交记录独立试办（未测先后重复处理）”。

---

### 证据不足、暂不下结论的点（建议下一步核对）
- 所附材料未包含 `readPrototypeTrial`、前端身份切换器及 `r.context.personas` 构造逻辑，因此**无法确认**：
  1. 当 `物业甲、乙` 编译为单一角色 `物业`（`number: 1, 2`）时，界面身份切换器显示的名称是否与 `trial-guide.js` 汇报的“物业甲、物业乙”脱节；
  2. 真实服务运行时 `r.context.personas` 的顺序与数量是否始终与 `planTrialPeople` 同源，以及 `acting(r, p)` 按下标取人会不会因多角色账号或排序差异误判 `unmeasured`。
- 未包含 `compileComposableRules` 与 `source-conditions.mjs`，因此未对 `p.conditional`/`p.grouped` 切分细节及 `ref` 守卫编译做推断。
