# AISEP 新一轮实施方案 · 用户能选，原型照做

> **执行说明**　按 `superpowers:executing-plans` 在同一工作区逐项验证，使用下方复选框记录结果。每完成一段先回看[原始设计目标](2026-12-18-design-goals-and-architecture-critique.md)，检查用户仍然办不成的事，再调整后续顺序。保留原始失败、预算和验收口径。

**目标**　用户从一句话开始。说清楚的直接试，需要决定时有第一项推荐、原因、其他方案和自填。回答后，用户能在同一版项目理解和原型中看到这个决定改变了什么。

**实现方式**　让模型先理解业务分歧，再选择或改造适用的实践。复用统一入口、现有问题卡、业务工作版、试用与核对服务。先交付一个可贯通的业务决定，再用不同领域检验。业务模板只保留可用的实现与资料，团队新增维护的共享知识集中在业内最佳实践。

**技术栈**　沿用 Node.js 24 及以上、ES Modules、原生浏览器界面、`node:test` 和现有 Chromium 测试工具。当前对照使用 DeepSeek Flash high。只考虑电脑浏览器。

**进度**　2026 年 12 月 19 日完成一轮开发、封存对照、针对性修复与桌面复验。[4364 试用](http://127.0.0.1:4364/?lang=zh-CN&project=p_20261219_7c4e3f)显式启用 `open`。原入口和候选在本批未见题均为 0/12，保留 `unified` 默认。修复后的 10 组定向验证含同题多答案，不能回填。另需验证新题、真人理解和更多原句的自动核对。

**核对结果**　[完整回执](../evidence/2026-12-19-decisions/receipt.md) · [分题结果](../evidence/2026-12-19-decisions/score-frozen.json) · [全量测试](../evidence/2026-12-19-decisions/suite-third.log) · [12 个文件共 152 项定向测试](../evidence/2026-12-19-decisions/plan-regression.log) · [1440×900](../evidence/2026-12-19-decisions/release-confirmed.json) · [1280×800](../evidence/2026-12-19-decisions/release-compact.json)

**勾选口径**　已勾选表示所列实现或验证在记录范围内完成。原始验收目标保留。开发回归、封存实验与真人体验分开。例子中的接口是设计示意，新增用例主要在[澄清与算例](../../code/agent-v1/tests/open-decisions.test.mjs)、[时段](../../code/agent-v1/tests/allocation-trial.test.mjs)和[跨记录动作](../../code/agent-v1/tests/transaction-draft.test.mjs)。

**设计与证据**　[主提案](../2026-12-20-aisep-proposal-v07.md#verify-or-ask) · [开发方案 T2–T4](2026-12-18-aisep-v2-development.md) · [意图对照](../evidence/2026-12-19-intent/receipt.md) · [本轮开发基线](../evidence/2026-12-19-clarification/receipt.md)

## 这轮要在 Studio 验收的三个场景

| 用户原话 | 首屏要看到的结果 | 能分辨对错的一次试用 |
| --- | --- | --- |
| 明天花束涨价，还有一批已经接单、明天来取的预订。 | 问旧单按哪个价。第一项按下单价并说明顾客不会临时多付。允许按取花价或自填。用现有 `change-history` 的适用原则解释，保留例外 | 旧价 80，新价 90。选第一项，旧单 80、新单 90。选第二项，两笔都为 90。自填“只给付定金的旧单保价”，两笔旧单按定金情况分别为 80、90。核对订单总价，避免混同未付余额 |
| 做个折扣计算器，先打八折，再减 10 元。 | 不问折扣顺序。若允许输入低价商品，只问折后不足 10 元如何处理。首项可以建议最低付 0 元并说明原因。原有金额实践不足以决定促销政策，示例应标明 AI 建议 | 原价 100 三种答案都是 70。改输 10，按最低 0 元、低价不再减、自填最低 1 元分别为 0、8、1。再输入 12.50 检查恰好满 10 元的情况 |
| 鲜花预订单只在取花时扣库存，接单不预占，取消未取的订单别把库存加回来。 | 直接试库存变化，不问预占方式，不捆绑生产、收款和人员分工 | 起始 5 件，接两张各 1 件的订单仍为 5，取消一张仍为 5，另一张取货后为 4。重复取货不能再扣 |

花店演示有实践依据的推荐，折扣演示推荐与具体政策之间的边界，库存演示明确要求如何免问。以上均为开发案例，不作为盲测题或共享库内容。

## 共同约束

- 保持现有三栏和一张临时卡，每轮零到四题，逐题可回改，一次提交。切语言、试用、查看历史和刷新不产生新模型请求。不开常驻推荐面板。
- 首轮普通需求沿用一次理解的目标。用户提交回答后才按需继续生成。先比较同一请求里开放理解与原入口的差别。任何新增模型轮次必须能说明它修复了哪类错误，并单列调用、等待和 token。
- 新代码先在隔离副本验证，保持原入口可用。保留现有用户选择、版本、采用和工程批准机制。不更改运行中的示例项目或公共实践的历史版本。
- 下文代码路径从 `code/` 起。`S` 代表 `agent-v1/server`，`H` 代表 `agent-v1/server/requirements/space/hci`，`U` 代表 `agent-v1/ui`，`A` 代表 `agent-v1/tests`。命令在 `code/` 运行，基线复现按回执在仓库根目录执行。

## 0　建立对照，已完成

- [x] 用四份归档回答走实际解析器和界面推荐判断。9 道题中 0 道显示推荐。保留问错、漏问与本来问对的例子。
- [x] 比较同义表达。只把“预订”改成“旧单”，第一轮实践检索就从空变为 `change-history`。
- [x] 用模拟问题和模拟公式、实际问答记录与工作表引擎验证三种答案。刻意给出错误公式，独立预期能发现两笔差异。现有候选审查没有验证这一层业务含义。相关 86 项测试通过，外部模型调用为 0。

## 1　先问对，给出能解释的首项推荐

**交付**　花店改价需求可从首轮进入中栏。改成明确要求“旧单一律按取花价”就跳过此题。窑烧先问按什么分摊。拼车不再按排班问岗位。投票保留识别观众和每人票数两个独立决定。

**入口**　`S/core/unified-intake.mjs` 的 `withUnifiedIntake`、`S/core/collection-intake.mjs` 的 `withStructuredIntake`、`S/core/question-group.mjs`、`S/knowledge/practices.mjs`、`H/conversation.mjs` 的 `prepareWorkflow`、`U/space/clarification-card.js`。

- [x] 在 `A/open-decisions.test.mjs` 写成对用例，与原检索和统一入口的测试一起运行。不要只给“预订”加同义词。输入已识别的业务变化、影响对象与生效范围，测试跨场景检索。单纯新增预订不应触发历史改价建议。选择输入取自本轮允许使用的实践目录，不能只在旧关键词筛出的结果里二次选择。参考接口为本轮新增的 `selectDecisionPractices(decision, entries)`，只从本轮允许使用的实践里挑选。

```js
const change = { action: 'change', affectsExisting: true, decision: 'effective-scope' }
const available = practiceEntries('修改价格，旧单怎么办？')
assert.ok(selectDecisionPractices(change, available).some(e => e.id === 'knowledge.practice.change-history'))
assert.deepEqual(selectDecisionPractices(change, []), [])
assert.deepEqual(selectDecisionPractices({ action: 'create', affectsExisting: false }, available), [])
```

- [x] 对首轮开放候选，优先判断用户已说明的事实和仍会导致两个不同结果的选择。允许先返回业务问题，不以选中 `apportion`、`roster` 或其他工具为前提。给模型提供按业务条件组织的短实践索引，允许不用任何条目。原话中未出现关键词时也能根据影响旧记录的含义选取。计量含索引的整次输入，单独移除索引的差额另测。关闭实践或明确排除时不提供对应参考。
- [x] 利用 `resolvePractice` 核对本次提供的实践、版本和来源。模型提出具体建议、理由及适用条件。只有参考内容能支持建议且不冲突时才标实践推荐。仅命中金额或表单条目不能证明具体优惠政策。缺乏依据时可标「AI 建议」，不得编造行业共识。在已见输入中核对推荐和其他答案与用户条件的冲突。来源核对仍依赖有限的语义判断。
- [x] 在 `S/core/question-group.mjs` 对新卡归一化选项顺序，在 `H/conversation.mjs` 冻结前复核。推荐作为可选的题级说明，用选项 ID 绑定。沿用 `id/label/text`，提交内容只有实际回答。示意结构如下，`practice` 由程序填入已核实的引用，理由用用户界面语言显示。

```js
const recommendation = { optionId: 'option-1', kind: 'practice',
  reason: '顾客下单时看到的价格，取花时不变。',
  practice: { id: entry.id, version: entry.version, hash: entry.hash } }
const suggestion = { optionId: 'option-1', kind: 'ai', reason: '最低付 0 元可以避免出现负的应付金额。' }
```

- [x] 结合 `test/clarification-card.test.mjs`、`A/open-decisions.test.mjs` 与浏览器试用验证推荐出现在第一项，未选择时不会被提交，后续语言切换不会重排。更新 `choicePolicy` 与 `mountClarificationCard`，保留老卡原顺序和原哈希。复查原有表单报错建议。新卡在 `checkedDesignCard` 往返后保留有效元数据，伪造来源不能取得实践推荐标记。

```js
assert.equal(choicePolicy(q).recommendation, q.options[0].id)
assert.deepEqual(answerBatch([q], new Map()), {missing:0, answers:[]})
const saved = new Map([[q.id, q.options[1].text]])
assert.equal(answerBatch([q], saved).answers[0].text, q.options[1].text)
```

- [x] 运行 `node --test test/clarification-card.test.mjs agent-v1/tests/practice-retrieval.test.mjs agent-v1/tests/unified-intake.test.mjs`。先保留失败，再检查三组通过。用真实模型出题逐项复查“已明确却又问”“第一项没有实际依据”“推荐与用户要求冲突”，各自留分母。仅出现推荐标签不能算通过。

## 2　让用户选择决定实际结果

**交付**　折扣计算器从提问到试算可用。用户选择第二项、自填、回改和修改已采用规则后都能看到对应的结果。发送前的建议不会进入用户原话或成为业务版本。

**入口**　`S/index.mjs` 的首轮和 `confirm-intake` 分支，`S/core/unified-intake.mjs` 的 `isUnifiedQuestion` 和 `layoutAnswer`，`H/initial-intake.mjs`、`H/question-answer-context.mjs`、`H/recurring-clarification.mjs`、`H/question-round.mjs`、`U/space/conversation.js`、`H/business-versions.mjs`。

- [x] 在 `A/open-decisions.test.mjs` 用 `buildInitialIntake`、`initialIntakeSources` 和原入口测试 复现选择第二项后只传实际回答。测试切到自填再回改、缺答和过期卡。新问题类型在提交后必须重新进入同一个工作流，防止选项提前把一个未定问题绑定到错误工具。沿用已确认原话与本次回答选择可执行路径。

```js
const saved = new Map([[q.id, q.options[0].text]])
saved.set(q.id, q.options[1].text)
const {answers} = answerBatch([q], saved)
const {userMessages: [answer]} = initialIntakeSources(original, answers)
assert.equal(answer.text, q.options[1].text)
assert.ok(!answer.text.includes(q.recommendation.reason))
```

- [x] 新卡依据与问题、选项和顺序一起冻结。首轮 `intakeHash`、后续 `questionnaireHash` 和当前修订继续按原机制核对。反馈校验器在原来四个题级字段之外显式校验可选推荐信息。旧卡没有新字段时保持逐字兼容。`questionTranslations` 按 ID 关联显示文字，不改变原始答案。推荐理由、未选项及实践正文都不写入 `source.user.intakeAnswers`。
- [x] 在 `S/core/worksheet-execution.mjs` 和 `H/business-checks.mjs` 接入有独立依据的试算。把选择的后果转为输入和期望，保留答案出处。期望值必须来自用户明确给出的例子、已选答案所承诺的结果或独立测试，不能从待测公式反算。用户自填无法确定时保持未核实。明确的算例与公式冲突时，阻止安装该公式或进入完整分析。
- [x] 在 `A/open-decisions.test.mjs` 中保留[基线](../evidence/2026-12-19-clarification/baseline.mjs)里的错误对照。由 `S/core/worksheet-execution.mjs` 实现，`H/business-checks.mjs` 导出纯函数 `checkAmountExample(plan, {input, output, expected})`，用 `sheetValues` 读实际金额，返回 `passed`、`failed` 或 `unmeasured`。示例中的 `plan` 分别用基线的 `skip` 和 `zero` 公式构造。金额输出按工作表显示精度比较，无法定位输入或输出时保留未测。

```js
const boundary = {input:{price:10}, output:'pay', expected:'8.00'}
assert.equal(checkAmountExample(skipPlan, boundary).status, 'passed')
assert.equal(checkAmountExample(zeroPlan, boundary).status, 'failed')
assert.equal(checkAmountExample(skipPlan, {...boundary, output:'missing'}).status, 'unmeasured')
```

- [x] 在 `U/studio/project-summary.js`、`U/studio/trial-guide.js`、`U/studio/worksheet-view.js` 核对同一工作版和算例。中间说清“折后不足 10 元就不再减”，右侧输入 10 得到 8。改成最低 0 后预览结果为 0，放弃仍是 8，采用才进入下一版。只翻历史版本不切走当前原型。已验证旧版的结果不能沿用到新公式。
- [x] 运行 `node --test agent-v1/tests/worksheet-intake.test.mjs agent-v1/tests/register-metrics.test.mjs agent-v1/tests/worksheet-execution.test.mjs agent-v1/tests/business-checks.test.mjs agent-v1/tests/business-versions.test.mjs test/role-understanding.test.mjs`。先复现错误公式仍通过原候选检查，再确认独立业务核对发现差异。对照输入 100 元仍应得到 70 元。

- [ ] 单独比较有无实践索引的额外输入成本。完整分析中的推荐来源和例外仍需复查。明确答案执行出错时，自动修复后重试的覆盖尚未完成，不能要求用户重复解释。

## 3　从一笔金额扩到时间、状态和可见性

**交付**　新建一个项目，只输入原话。每个场景都能做成一笔、试一个相近反例，再改一条规则。优先扩充可复用的计算、时间、状态和读取能力。避免新增花店、窑烧、拼车等专用问卷。

- [x] 已用真实模型输出及隔离试用覆盖下列五类操作。改口有独立服务测试，部分模型回答用模拟或回放。校对验证标题与批注，正文的未授权读取仍待验证。对应[首批桌面操作](../evidence/2026-12-19-decisions/browser-actions/receipt.json)和[改选试算](../evidence/2026-12-19-decisions/integrated.json)。
- [ ] 在 `A/business-claims.test.mjs`、`A/business-checks.test.mjs` 增加下表的正例、反例和改口。用 `H/business-claims.mjs` 追溯原句与答案，用 `H/prototype-trials.mjs` 运行，再用 `H/business-checks.mjs` 记录独立读取。若原话已给出规则，失败记在实现或核对环节。

| 用例 | 第一笔与反例 | 改动后检查 |
| --- | --- | --- |
| 花店旧单改价 | 以订单状态、约定价格和生效日区分两笔旧单和一笔新单。按原价结算时不覆盖既有约定 | 预览后放弃不变，采用自填定金例外时仅相应订单保价。若现有工作表只能按日期调单价，先补按记录条件计算，不能冒充已支持定金例外 |
| 排练室 | 30 分钟预约有效，10 分钟须拒绝且无写入。首尾相接可订，不同房间不冲突 | 改为 15 分钟，旧预约仍可查 |
| 演出服 | 整套借，逐件还，重复还一件不结清 | 增加单件借出，保留旧套装未还状态 |
| 双人校对 | 同稿切换先交者、未交者和主编，分别核对批注与正文 | 改主编可见时点，不能新增未授权的正文读取 |
| 鲜花库存 | 用开头的 5 件对照，取消和重复取货不增加库存或重复扣减 | 仅修改新单是否预占，复查已取、已取消及尚未取的旧记录 |

- [x] 先用[原排练室回放](../evidence/2026-12-19-intent/room-replay.mjs)的断言建立新隔离用例。原实验回执和脚本不覆盖。拒绝时同时比较操作状态、业务数据和目标记录存在性。例中 `previous` 和 `current` 是同一试用项目操作前后的 `readPrototypeTrial` 返回值。

```js
assert.equal(current.last.status, 'denied')
assert.equal(current.worldHash, previous.worldHash)
assert.equal(current.surface.rows.some(row => row.id === 'tenMinutes'), false)
```

- [x] 在桌面 1440×900 与 1280×800 各打开 11 个项目并核对两张待答卡的选项顺序、切换语言和刷新。分场景体验首轮与后续问题卡。用鼠标和键盘试过提交、回改、刷新恢复、切语言与切项目。对[回看与切换](../evidence/2026-12-19-decisions/readback-final/receipt.json)检查没有新增请求写入，普通试用没有新增模型请求。
- [ ] 两种尺寸逐一走完各操作。给初次使用者看卡后请其预测一笔结果，单列真人反馈。当前真人体验未测。

## 4　冻结候选，再决定是否改默认入口

- [x] 跑 `npm test`，在 `proposal/evidence/` 另建本轮候选结果目录，保存代码版本、测试、失败和跳过原因。先用旧题做开发回归，再冻结未见题、预期、输入条件和预算。已见题不回填新题成绩。
- [x] 用 12 条新短句分四组，每组三条，覆盖计算、资源时间、状态变化和跨身份可见性。每组包含明确条件、关键未决和与常见建议相反的明确要求。先只发用户原话，收到相关问题才按预写事实回答。另用同义表达和自填作为配对复核，保持各自分母。
- [x] 相同模型配置、时限、输入和初始数据对照现行与候选入口。记录首轮返回时间和用量。首轮耗时包含必要的能力展开。
- [ ] 补测首次可试时间与真人理解。若做直接 Harness 对照，给它相同澄清机会和独立业务判据。分别计判断是否要问、首项依据和后果、用户是否能解释、选择后实际效果、首次可试时间、请求和 token。不将脚本选择当成新手认可。缺失、超限和未测单列。
- [ ] 延续原定目标，首笔、反例、一次修改和旧数据保留均通过的任务至少 9/12，每组至少 2/3。出现明确决定被推荐覆盖、拒绝后写入、越权读取或项目理解与结果矛盾，先修复并跨案例复验，暂不推广该路径。只改了推荐文案不能视作业务通过。
- [x] 预备了[可打开的 Studio 项目](../evidence/2026-12-19-decisions/receipt.md)及[预约错误写入记录](../evidence/2026-12-19-decisions/frozen-trials-2/candidate-6.json)，未启动正式构建。
- [ ] 现场汇报直接打开 Studio，先看同一笔 10 元试算如何随回答变化，再试花店的旧单和新单，最后现场输入一条新需求。展示一张未通过的实际案例和下一步依据。保留原工程确认与交付验收，试验不启动正式构建。
