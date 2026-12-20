### 审查结论

**结论：还没改好，当前实现离 T1–T4 目标有明显差距，不能按“已跑通”放行。**

开发者宣称跑通的四个场景，很大程度上依赖于**贴合正则模板的标准单句、单一角色/单开关的理想结构**。一旦换用真实用户常见的自然说法、多句复合需求、异角色协作（如作品征评里“选手交稿、评委打分、观众查看”）、多开关（如换班里“主管审批+本人撤回”），或出现多轮插话/直接打字回复，当前代码会集中暴露出**静默丢规则、反向曲解语义、绕过安全护栏、漏测真实受众越权、把已生效规则误报成“未落实”或把错规则报成“已核对”**等问题。

**确实做对的地方**：这套实现守住了两条很关键的工程原则——[business-claims.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-claims.mjs#L7-L13) 只从用户原话与已确认回答提取预期（不读生成产物或试运行结果），[business-checks.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-checks.mjs#L88-L114) 先冻结预期检查清单再在隔离副本上按多身份执行（观测不能删减清单，且读路径不写回执、不调模型），方向是正确的；问题出在规则抽取、多轮状态机、核对绑定与前端汇报都写得过窄且存在多处逻辑裂缝。

---

### 五个最严肃的质问（按不同根因）

#### 质问一：自然语言预期提取靠单句/班级白名单正则硬匹配，自然说法会静默穿透安全护栏，甚至把用户原意反过来实现

* **判定边界**：正则漏提、语义反转及静默跳过验证**可由摘录直接确认**；其中“审批类请求是否会被 `canStartExisting` 接走进入全员可见流程”**需全链路复验**。
* **具体复现输入**：
  1. 复合/非班级前缀可见性需求：`"我们小组用，成员提交的提案需要组长审核通过后，其他成员才能看到"`，或 `"学生发布的留言需要老师审核通过后，全班才能看到"`，或 `"学生发布的留言需要老师审核通过后其他学生才能看到，不要支持删除"`。
  2. 反向语义输入：`"学生发布的留言由老师审核前，其他学生可见"`（或 `"学生提交的留言由老师审核，其他学生可见"`）。
  3. 换班/征评常见规则：`"同事提交的换班申请不能自己审批自己的"`、`"作品征评，禁止自评，每人限投一次"`、`"不允许自己给自己投票"`、`"每人至少投票一次"`。
* **代码路径与行号**：
  * [publication.js](file:///E:/AISEP_New/code/agent-v1/ui/shared/publication.js#L4), [L19-L24](file:///E:/AISEP_New/code/agent-v1/ui/shared/publication.js#L19-L24)
  * [process-intake.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/process-intake.mjs#L9-L14)
  * [unified-intake.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/unified-intake.mjs#L160-L165), [L195-L199](file:///E:/AISEP_New/code/agent-v1/server/core/unified-intake.mjs#L195-L199), [L324-L330](file:///E:/AISEP_New/code/agent-v1/server/core/unified-intake.mjs#L324-L330)
  * [business-claims.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-claims.mjs#L31), [L47-L58](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-claims.mjs#L47-L58)
  * [business-checks.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-checks.mjs#L294-L296)
* **为什么会这样**：
  1. `publicationDecision` 对整条消息运行：L19 拒收多行，L22 只剥离 4 个班级前缀（`我们班用的?|给班级用|班级内部用|我们班使用`），L23 整句 `^...$` 锚定且只认“其他/别的XX”不认“全班/大家”，L4 只要句中含 `删除|导出|附件|仅限|如果` 等词就整条返回 `null`。`business-claims.mjs` L31 未分句直接调用它。
  2. 一旦返回 `null`：[process-intake.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/process-intake.mjs#L13) 的同行可见性拦截失效；即便进了 `withUnifiedIntake`，`requireBindings`（L161–L163）不检可见性且对“学生/老师、同事/主管”不触发，`policy` 为 `null` 会跳过注入 `audience` 的 `initialPublication` 而直走 L329 `compileWorkspace`，`covered()`（L196）也不查可见性，`checkBusinessRules`（L295–L296）因零 claim 直接返回 `null`。
  3. [publication.js](file:///E:/AISEP_New/code/agent-v1/ui/shared/publication.js#L23) 把 `(?:后|前|之后|以前)?` 和 `(?:...|可见|看不到...)` 无约束拼接，导致“审核前……可见”与“审核……可见”都被判成 `type:'review'`（审前隐藏）。
  4. [business-claims.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-claims.mjs#L48-L52) 的 `interaction` 词表没有 `审批|审核|批准|换班`，导致“不能自己审批自己的申请”直接漏提；L48 写了 `自评` 但 L50 强求 `(?:自己|本人)`，且未含 `不允许`，`限投一次` 又不命中 `投一次`，造成常见投票/征评说法漏提；反之 `"每人至少投票一次"` 命中 L48+L52，被误抽成 `duplicate`（禁止再次投票）。此外 L55–L57 直接硬编码了“起送金额/雨天免运费”样例规则。
* **用户后果**：稍微换个自然说法或带一句附加要求，原型就会静默丢掉可见性/防自审/防刷票规则，Studio 中栏既不报错也不提醒“暂未核实”；输入“审核前可见”或“每人至少投一次”甚至会被反向落实并按错误预期验收。
* **如何证伪或最小修改**：
  * **证伪方式**：用上述 3 组输入直接跑 `publicationDecision`、`deriveClaims` 和整条 intake 链路，核对是否产出正确 claim 与 `audience`/guard。
  * **最小修改**：将 `publication.js` L23 的“前+看不到”与“后+可见”拆为独立正反向分支，明确拒绝语义不明的“审核，可见”而不是强行归入 `review`；为 `business-claims.mjs` 的 `publicationDecision` 增加分句扫描，补全 `自评`/`不允许`/`审批` 与排除 `至少`，并把无法被规则器可靠解析但含可见性/权限关键词（如 `审批|审核|可见|看到|仅限|不能自己`）的输入显式标记为待确认/退回完整需求分析，而不是静默返回 `null` 放行。

---

#### 质问二：追问能力写死在“班级单句”，且多轮问答状态机在直接回复、插话或改口时会丢规则甚至篡改发布策略

* **判定边界**：状态机覆盖逻辑、L46 漏写 claim 及附件否定词误杀**可由摘录直接确认**；问答卡片提交时前端究竟把答案写入 `decisions` 还是 `inputs`（`kind:'user_answer'`）**需全链路复验**。
* **具体复现输入**：
  1. 非班级开放需求：`"主管负责管理换班申请"` 或 `"评委负责管理作品"`（或 `"做一个班级留言板，学生发留言，老师负责管理留言"`）。
  2. 多轮直接回复/插话：
     * 第 1 轮：`"学生发布的留言需要老师审核通过后，其他学生才能看到"`
     * 第 2 轮：`"老师自己也可以发留言"`（系统弹出 `reviewer-posts` 问题，选项 0 为 `"发出后立即可见"`）
     * 第 3 轮：用户直接在对话框输入 `"发出后立即可见"`（未点卡片按钮），**或**先补一句 `"再加一个分类字段"` 后再把答案放在 `decisions` 中回放。
  3. 开放题直接回复 / 改口 / 附件带否定词：
     * `"我们班用，老师可以管理留言"` → 用户手打 `"发出后立即可见"`；
     * 第 1 轮已设审核，第 2 轮说 `"学生发的留言不需要审核"`；
     * 上传需求书后输入 `"按上传的需求书实现，不需要导出功能"`。
* **代码路径与行号**：
  * [publication.js](file:///E:/AISEP_New/code/agent-v1/ui/shared/publication.js#L39-L40), [L44-L55](file:///E:/AISEP_New/code/agent-v1/ui/shared/publication.js#L44-L55)
  * [business-claims.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-claims.mjs#L17-L25), [L31-L46](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-claims.mjs#L31-L46), [L60-L69](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-claims.mjs#L60-L69)
* **为什么会这样**：
  1. `chooseQuestions`（L63–L69）只处理 `decision === 'open'` 的 claim，而 `deriveClaims` 全文只有 `publishTime`（L45）和 `reviewerTime`（L39）两个开放点；其中首轮 `open` 规则（[publication.js](file:///E:/AISEP_New/code/agent-v1/ui/shared/publication.js#L39-L40)）强行要求命中 `/班级|同学|学生|老师|教师/u` 并写死 `author:'学生'`，导致换班/征评/建议箱等场景完全不会主动追问关键不确定项。
  2. 多轮关联只靠一个单步临时变量 `pending`（[business-claims.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-claims.mjs#L20-L32)）：只要 `origin !== 'answer'`（用户直接打字回答），或在 `[...inputs, ...decisions]` 顺序下 `inputs` 尾部多了一条普通消息把 L32 的 `pending` 置为 `null`，答案就无法拼回原问题。
  3. 随后 `"发出后立即可见"` 落入 [business-claims.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-claims.mjs#L46)：只执行 `publication = {type:'immediate'}`，**既没 `add('direct')` 也没 `add('immediate')`**！在“老师发帖”场景下，它把整套策略改成 `immediate` 并让 L60 静默消掉 `reviewerTime` 问题，但 `claims` 里留着的仍是第 1 轮的 `hiddenBefore`；在首轮开放题场景下，它直接产出空 `claims`。
  4. [business-claims.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-claims.mjs#L17-L18) 把 `不用|无需|不需要` 作用在整段 `instructions` 上，用户只要说“按需求书做，不需要某功能”，`useMaterial` 立刻变 `false`，整份附件被静默忽略。
* **用户后果**：非班级业务遇到关键歧义不追问；用户在聊天框回答问题或插一句别的需求，确认过的“老师直发”或“立即可见”就被吞掉、问题卡消失且不触发对应验证；后续改口取消审核也无法覆盖旧预期；带排除项引用需求附件时附件要求整份丢失。
* **如何证伪或最小修改**：
  * **证伪方式**：向 `deriveClaims({messages:[...]})` 分别传入上述 3 组对话/附件序列，检查返回的 `claims` 是否丢弃 `direct`/`immediate`/附件条款或误清 `reviewerTime`。
  * **最小修改**：用显式 `questionId`（而非易被冲掉的相邻 `pending`）把答案绑定到对应待决问题；修复 L46 在当前无 `review` 时调用 `add('immediate', ...)`、在 `reviewerTime` 待决时映射为 `direct` 而非覆盖全局 `publication`；将附件排斥正则限定在紧邻附件名词的语境（如 `(?:附件|文档|需求书).{0,6}(?:仅供参考|不用|忽略)`）；为“改口取消审核”增加状态撤回语义，而不是用 L4 把 `不需要审核` 直接吞成 `null`。

---

#### 质问三：试用核对器把身份与动作写死在“单共享角色、单状态开关、提交者即受众、字面全名匹配”假设上，跨角色/多角色/多开关场景必然漏检或误报

* **判定边界**：四类绑定/核对缺陷**均由摘录直接确认**；非 `workspace` 工作流是否生成 `action.work.*` ID 及预置数据是否会触发 L120 `issue('initial')`**需全链路复验**。
* **具体复现输入**：
  1. **异角色作品征评**：`"作品征评：选手提交作品，评委给作品评分，每位评委对每件作品限评一次"`（`add0` 归 `选手`，`add1` 归 `评委`）。
  2. **多角色建议箱**：`"建议箱：学生和老师都可以提交建议、都可以投票，每人对每条建议限投一次，不能给自己投票"`（`add0` 与 `add1` 均允许 `['学生','老师']`）。
  3. **三角色可见性**：`"作者上传的作品需要评委审核通过后，其他观众才能看到"`（`author='作者'`, `reviewer='评委'`, `audience='观众'`）；或主工作区角色名是 `学生`，用户续说 `"老师审核通过后，其他同学才能看到"`。
  4. **双开关动作（审批 + 作者撤回/关闭）**：`"建议箱：学生提交建议，老师可审批通过，只有提交人可以关闭建议"`（存在 `set0flag1` 审批与 `set0flag2` 关闭）；或子表由模型命名为实体 `"投票记录"` / 动作 `"提交投票"`，或同时存在 `投票` 与 `评价` 两个子动作且分别有规则。
* **代码路径与行号**：
  * [business-checks.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-checks.mjs#L72-L87), [L250-L266](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-checks.mjs#L250-L266)
  * [business-claims.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-claims.mjs#L75-L84), [L110-L122](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-claims.mjs#L110-L122)
  * [publication.js](file:///E:/AISEP_New/code/agent-v1/ui/shared/publication.js#L25-L26)
  * [trial-guide.js](file:///E:/AISEP_New/code/agent-v1/ui/studio/trial-guide.js#L358)
* **为什么会这样**：
  1. [business-checks.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-checks.mjs#L254-L255) 执行 `one(add.allowedRoles.filter(id => act.allowedRoles.includes(id)))`：异角色交集为 `0`、多角色交集为 `2`，`one()` 均返回 `null` 并抛 `issue('participant')`。`duplicate` 规则根本不要求投票/评分者具备提交主记录的权限，多角色共享投票也不该只允许 1 个角色。
  2. [business-checks.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-checks.mjs#L75-L84) 的 `routes()` **通篇未读 `c.audience`**，只用 `peer: at(author, 2)`（第二位 `author`）代替“其他观众/其他人”，且 L76 用 `role.name === c.author` 严格相等（未像 [unified-intake.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/unified-intake.mjs#L176) 那样兼容 `学生/同学`）。
  3. [business-claims.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-claims.mjs#L111) 与 [business-checks.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-checks.mjs#L252) 对 `owner` 都是先 `one(actions.filter(/^action\.work\.set0flag\d+$/))` 再调 `matchesOwnerAction`——只要有两个 `set0flag`，先就被 `one()` 判成 `null`。
  4. [business-claims.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-claims.mjs#L77-L83) 的 `interactionTarget` 把所有 `self`/`duplicate` 的原话拼成一个 `words`，且用 `words.includes(entityName)` 反向子串匹配：模型起常见中文名 `"投票记录"`/`"提交投票"` 时 `words`（`"不能给自己投票"`）不含全名，又被 L82 拦截返回 `null`；同时有 `投票` 和 `评价` 两个子动作时 `named` 长度为 2，`one(named)` 直接返 `null`。
* **用户后果**：
  * **安全漏检**：三角色作品征评里即便 `观众` 审前看到全部未审作品，只要另一位 `作者` 看不到，核对仍会显示 **`已核对`**。
  * **大面积误报/瘫痪**：异角色作品征评、多角色建议箱永远停在 **`暂未核实`**；带审批+作者关闭的双开关应用或带“投票记录”命名的应用被 `covered()` 拒收，或在 Studio 中栏被误标成 **`未落实`**。
* **如何证伪或最小修改**：
  * **证伪方式**：构造上述 4 类 workspace candidate，分别运行 `bindClaims` 与 `runBusinessChecks`，验证是否分别出现 `audience` 漏检、`participant` 中断、`owner` 返回 `false`、`interactionTarget` 返回 `null`。
  * **最小修改**：
    * `rehearseGuard` 对 `duplicate` 独立从 `add.allowedRoles` 取创建角色、从 `act.allowedRoles` 取互动角色；对 `self`/`owner` 在交集非空时遍历每个共享角色验证（或取任一有 2 个试玩身份的角色），不再用 `one()` 限制只能有 1 个角色。
    * `routes()` 优先按 `c.audience` 解析观察者角色（兼容 `学生/同学` 同义映射），三角色场景用 `audience` 身份核对审前/审后可见性。
    * `owner` 先用 `matchesOwnerAction(c, a)` 过滤再取 `one(...)`；`interactionTarget` 按单条 `claim` 的 `quote` 匹配，同时支持实体/动作名与词干双向匹配（而非要求用户短句包含 `"投票记录"` 完整名称）。

---

#### 质问四：验证结果与 Studio 中栏汇报存在三类失真——“实测通过却报未落实”“单记录漏测却报已核对”“早退失败张冠李戴且遮蔽未完检查”

* **判定边界**：三类汇报失真**均可由摘录直接确认**；`uniquePerAuthorExpr` 的具体表达式和 `rehearsal` 中段 `inspect()` 的详细实现未给出，涉及具体 guard 等价变体范围**需全链路复验**。
* **具体复现输入**：
  1. **实测通过反报“未落实”**：原型通过完整需求分析或其他生成方式实现了语义正确的防自投/限一次/仅作者关闭守卫（或触发质问三的 `interactionTarget`/双开关命名偏差，但行为本身正常），`rehearseGuard` 执行通过，但 `guardBinding`（AST 精确哈希比对）返回 `bound: false`。
  2. **跨记录重复漏测反报“已核对”**：`"作品征评，每位选手/成员只能投一票"`（用户意图：每人总共 1 票），原型实现的是“每条作品限 1 票”（同一人可给作品 A 和作品 B 各投 1 票）。
  3. **发布异常早退失真**：第 2 轮加了 `"老师自己发的留言直接可见"`，但原型实现有缺陷——老师发的 `'D'` 仍需审核（`row[flag] === false`），或学生新发的 `'N'` 也跟着免审（`row[flag] === true`）。
* **代码路径与行号**：
  * [business-claims.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-claims.mjs#L71-L74), [L123-L128](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-claims.mjs#L123-L128)
  * [business-checks.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-checks.mjs#L210-L217), [L257-L266](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-checks.mjs#L257-L266), [L274-L289](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-checks.mjs#L274-L289)
  * [trial-guide.js](file:///E:/AISEP_New/code/agent-v1/ui/studio/trial-guide.js#L333-L345), [L355-L360](file:///E:/AISEP_New/code/agent-v1/ui/studio/trial-guide.js#L355-L360)
* **为什么会这样**：
  1. [business-checks.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-checks.mjs#L285-L286) 在 `rehearseGuard` 跑通后仍强行看 `bound`：若 `bound` 为 `false`，把结果降级成 `{status:'unmeasured', reason:'binding'}`；而 [trial-guide.js](file:///E:/AISEP_New/code/agent-v1/ui/studio/trial-guide.js#L358) 把 `!c.bound && c.reason !== 'no-receipt'` 一律渲染成 **`未落实`（Missing）**，而非“已核对”或“暂未核实”。
  2. `rehearseGuard`（[L257-L266](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-checks.mjs#L257-L266)）只创建一条父记录 `'A'` 并对 `'A'` 连投两次，既不区分“每人总限一票”与“每条限一票”，也不验证“对第二条记录 `'A2'` 能否/能否不投”；而 [trial-guide.js](file:///E:/AISEP_New/code/agent-v1/ui/studio/trial-guide.js#L359) 直接把用户原话 `c.description`（`"每位成员只能投一票"`）印在 **`已核对`** 标签后。
  3. [business-checks.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-checks.mjs#L276-L279) 把 `rehearsal` 里所有 `verify(...)` 失败（含 L130 `create-target`、L213 `direct`、L214 `author-exception`）统统挂在 `caseId:'review', path:'review'` 下且不带 `stage`，后面阶段全部 `not-completed`。传到 [trial-guide.js](file:///E:/AISEP_New/code/agent-v1/ui/studio/trial-guide.js#L340-L344)：
     * L340–L341 不看 `issue` 就把“老师：新发的留言直接可见，原有记录保留原状态”作为既成事实展示；
     * L343 只因 `failures.length > 0` 就跳过 `else if (untested)`（隐藏后续全部 `not-completed`），又因 `path:'review'` 无 `stage`，最终只给出一句 **`发现偏差：审核操作不符合要求`**；且 L343 漏写了 `immediate`/`pending`/`approved` 三个阶段的文案前缀。
* **用户后果**：Studio 中栏违背“诚实说出做到了什么、实际偏差和未核实”的承诺——用户会看到“实际可用却说未落实”“实际可多投却亮绿灯已核对”“明明是老师直发失效或学生免审越权，却被误导成审核操作有问题，且完全不知道后续列表/详情没测完”。
* **如何证伪或最小修改**：
  * **证伪方式**：对 `runBusinessChecks` + `trial-guide.js` 分别喂入：① `bound:false` 但 `rehearseGuard` 通过；② 每条限一票的模型配“每人只能投一票”；③ L213/L214 抛错的回执，检查中栏输出文案。
  * **最小修改**：`trial-guide.js` 区分“行为实测通过但结构未确认”与“真正未落实”（不把 `rehearseGuard` 通过的条目报成 `未落实`）；`rehearsal` 对 `direct`/`author-exception`/`create-target` 使用各自明确的 `path`/`stage` 上报，且当存在 `failures` 与 `not-completed` 时同时展示偏差和未测项，并补全 `immediate`/`pending`/`approved` 文案及对 L340–L341 随 `issue` 切回“你的要求”；对“每人限投一次/一票”未明确“每条”的表述，要么追问“是总共限一票还是每条限一票”，要么中栏明确写清实际仅核对了“单条内容限一次”而非直接复述模糊原话。

---

#### 质问五：工作区快捷编译路径存在护栏死代码与措辞裂口，导致分组配额和含“待审”的免审例外直接绕过校验放行

* **判定边界**：`unified-intake.mjs` L329 提前返回跳过 L331、L328 漏匹配 `待审` 以及 `deriveClaims` 丢弃首轮 `direct` **可由摘录直接确认**；`requestedEffects` 是否能兜住配额语、`compileWorkspace` 自身是否会生成多个 query 导致 L184 只改 `queries[0].audience` 遗漏详情页、以及 `compileDraft` 内部校验细节**需全链路复验**。
* **具体复现输入**：
  1. **分组限额/频次限制**：`"作品征评，每位选手最多提交2件作品，评委可以评分"`，或 `"建议箱，每人每天限投2票"`。
  2. **首轮含“待审”的免审例外**：`"老师自己发的留言直接可见，学生发的仍然要待审"`。
* **代码路径与行号**：
  * [unified-intake.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/unified-intake.mjs#L184), [L195-L199](file:///E:/AISEP_New/code/agent-v1/server/core/unified-intake.mjs#L195-L199), [L324-L331](file:///E:/AISEP_New/code/agent-v1/server/core/unified-intake.mjs#L324-L331)
  * [publication.js](file:///E:/AISEP_New/code/agent-v1/ui/shared/publication.js#L37-L38)
  * [business-claims.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-claims.mjs#L40-L43), [L51-L52](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-claims.mjs#L51-L52)
  * [collection-intake.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/collection-intake.mjs#L168-L174)
* **为什么会这样**：
  1. [unified-intake.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/unified-intake.mjs#L326-L331) 中，检查分组数量限制的 L331（`if(quantityEvidence(text)&&/(?:每|各|...)/iu.test(text)) throw Error('Unbound group limit')`）写在了 `if(result.workspace && ...)` 分支**之后**；而该分支在 L327 或 L329 直接 `return`，导致所有产出 `{workspace: ...}` 且无 `requestedEffects` 的请求**完全执行不到 L331**！同时 `"每人每天限投2票"` 又被 [business-claims.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-claims.mjs#L51) 的 `!/每天|.../` 排除，`"最多提交2件"` 根本无提取器，导致 `covered()`（[L195-L199](file:///E:/AISEP_New/code/agent-v1/server/core/unified-intake.mjs#L195-L199)）拿到空数组 `[].every(...) === true`，直接放行。
  2. [publication.js](file:///E:/AISEP_New/code/agent-v1/ui/shared/publication.js#L37) 明确把 `待审` 作为合法关键词匹配成 `{type:'direct', reviewer:'老师', item:'留言', author:'学生'}`；但 [unified-intake.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/unified-intake.mjs#L328) 的拦截图谱只写了 `/审核|审批|免审/u`，**漏了 `待审`**。于是 L327 跳过 `type==='direct'`、L328 不抛错、L329 直接 `compileWorkspace`（不设审前隐藏 `audience`），而 [business-claims.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-claims.mjs#L40) 又因为首轮 `publication` 未定义而丢弃 `direct`，整条审核+直发规则在快捷路径上全军覆没。
* **用户后果**：用户明确提了“每人每天限投2票 / 每位选手最多交2件”或“老师直发、学生待审”，系统没有退回完整需求分析，反而走快捷路径生成一个无此约束的原型，且 Studio 不报缺失、不报未核实，用户误以为已按要求做完。
* **如何证伪或最小修改**：
  * **证伪方式**：给 `withUnifiedIntake` 的 `compile` 分别输入上述两句话（模拟模型返回单键 `result.workspace`），确认是否跳过 L331/L328 直接返回编译产物且 `covered()` 返回 `true`。
  * **最小修改**：将 L331 的分组限额护栏移到 L326 的 `if(result.workspace...)` 之前（或确认工作区已绑定该限额后再放行）；将 L328 改为只要 `policy?.type === 'direct'` 且存在 `policy.author` 或 `/审核|审批|免审|待审/u.test(text)` 一律抛 `Unresolved review exception` 交回完整流程，并让 `deriveClaims` 能在首轮同时存在 `policy.author` 时抽出 `hiddenBefore`/`visibleAfter` + `direct` 预期。

---

### 确认范围对照：摘录已坐实 vs. 还需全链路复验

| 类别 | 具体事项 |
| :--- | :--- |
| **可由当前摘录直接确认** | 1. `publicationDecision` 整句/4个班级前缀白名单/禁用词导致多句与自然变体漏提，以及 L23 把“审核前可见”反判为 `review`。<br>2. `business-claims.mjs` 漏提换班自审、`自评`/`不允许`/`限投一次`，误把“每人至少投票一次”抽成 `duplicate`，及附件全局否定词误杀。<br>3. 首轮提问限定班级且硬编码 `author:'学生'`；多轮直接回复或插话经 `pending` 清零落入 L46 吞掉 `direct`/`immediate` 并误清 `reviewerTime`。<br>4. `rehearseGuard` L254 交集 `one()` 阻断异角色与多角色验证；`owner` L111/L252 双开关必失败；`routes()` L76/L84 忽略 `c.audience` 且不兼容角色同义词；`interactionTarget` L77–L83 反向子串与合并多 claim 失效。<br>5. `runBusinessChecks` L286 + `trial-guide.js` L358 把实测通过但 `!bound` 报成“未落实”；单父记录漏测全局限一票却报“已核对”；发布早退统一错报成“审核操作不符合要求”且隐去 `not-completed`。<br>6. `unified-intake.mjs` L329 提前返回绕过 L331；L328 漏判 `待审` 绕过免审例外拦截。 |
| **还需全链路复验（摘录未提供）** | 1. [process-intake.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/process-intake.mjs#L14) 的 `canStartExisting(body)` 具体匹配范围，以及 `canStartTimer` / `canStartActivity` 是否会抢先吞掉带业务规则的自然输入。<br>2. [unified-intake.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/unified-intake.mjs#L184) 只写 `built.draft.queries[0].audience` 时，`compileWorkspace`/`compileDraft` 是否还生成独立详情查询且是否会漏设权限；以及 `requestedEffects`/`quantityEvidence` 的实际覆盖面。<br>3. 退回完整需求工作流、流程工作流或带预置样例数据时，产出的 space 是否仍采用 `action.work.add0`/`set0flagN`/`field.work.rows0` 且 `r.initial[source]` 为空（否则 `routes`/`rehearseGuard` 会因硬编码 ID 或 L120 `issue('initial')` 整批失效）。<br>4. 省略片段中 `guardBinding`（[business-claims.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-claims.mjs) L85–L109）、`rehearsal` 中段（[business-checks.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/business-checks.mjs) L131–L205）、`rehearseGuard` 前段（L219–L249）及问答卡片写入 `sources`/`decisions` 的真实数据结构。 |
