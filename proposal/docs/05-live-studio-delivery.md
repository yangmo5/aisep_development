# AISEP 现场版本开发与交付实施计划

> **给 Antigravity 的开工指令**　请在 `E:\AISEP_New` 的 `refactor/aisep-20261230` 上继续开发。先保留五批重构恢复点，马上从空项目向真实 Studio 发出第一句留言板需求。遇到阻塞就定位第一个偏差、修复、在浏览器复验并继续。先交一个能打开、能临时改需求、能独立启动的真实项目，再扩样。不要只回一份计划或测试统计。2026 年 12 月 31 日要现场展示。

**目标**　让观众亲眼看到同一条留言在改规则前、审核前、审核后分别对谁可见，在同一份已采用规格生成的应用里重做，并在开发者版查到依据。

**架构与技术栈**　沿用 React Studio、Node.js 24、现有 DeepSeek 配置、`rdl-k/1`、SQLite 和 Playwright。需求、试用、演进、交付共用现有 Kernel。只改最早造成偏差的通用层。使用现有实践和治理入口。

**依据**　[主提案 v07](../2026-12-30-aisep-proposal-v07.md) · [独立审阅与代码定位](../evidence/2026-12-30-refactor/astra-review.md) · [产品](01-product-ux.md) · [架构](02-architecture-and-routing.md) · [案例](03-cases-and-acceptance.md) · [现场操作卡](../presentation/2026-12-31-studio-live-card.md)。项目负责人亲自派发，Antigravity 实施，Astra 复核。交给执行者后按下列复选项推进。有 Superpowers 的执行端可用 `superpowers:executing-plans` 逐项核实。

## 全程约束

- 只做电脑 Web 端。以**用户直接操作 Studio**为主，保持三栏、单输入框、试用身份、右栏原型、中英切换。主路径使用真实配置与正常权限。测试用合成业务，不发送私人材料。模型调用沿用项目已授权范围。密钥、私有数据、完整提示与模型内部推理均不得写入回执。
- 真实生成组禁止 `seedProject`、夹具模型、预填 `contract`、代写 HTML、直接写项目库、注入未来答卷或手改生成结果。允许使用隔离夹具定位回归，单列为离线。禁止新增按行业名、题目、业务实体名或目标时间分支的运行时代码。
- 每条实测先冻结输入与观察预期。按实际出现的问题作答，未经问到的后续条件留到指定轮次。允许零追问，每轮至多四题。重大业务分歧先澄清。未定项不替用户拍板。脚本只在隔离验收项目扮演测试用户，标明模拟操作。正式采用、批准、发布仍归用户。
- 展示前先交付可恢复版本。发现一个问题先保留失败输入和第一处差异，再写一个失败反例、做最小通用修复、重跑正反例及异领域对照。每批单独提交并复盘“用户还办不成哪件事”。后续任务根据阻塞调整，不能以删验收项换进度。

## 交付顺序

**最短执行顺序为任务 0 → 1 → 5 → 6 的冷启动彩排。** 任务 2、3 的反例随主线尽早验证，直接阻断演示的缺陷立即修。任务 4 可以利用模型等待时间推进。先保留一个通过的版本，再做耗时较长的扩样和第二条生成路径。

| 顺序 | 先交出什么 | 继续的判断 |
| --- | --- | --- |
| 1 | 隔离 Studio 地址、首个真实项目 ID、首轮界面与耗时 | 能从首句进入试用，或者已拿到具体阻塞和失败证据 |
| 2 | 一份可继续聊天的留言板，另一份已验证的独立应用目录 | 同一条记录的可见性变化正确，用户拒绝有效，刷新和重启后保持 |
| 3 | 计分器真实首轮与改口、界面前后截图、开发者追踪 | 主任务、常识、后续修改和交付对应关系可当场复核 |
| 4 | 冷启动彩排结果和恢复命令，之后扩展其余领域 | 只展示已经重启复核过的部分，未过项逐条披露 |

## 任务 0　保留恢复点，立即开始第一轮

- [ ] 从根目录核实分支、未提交改动和远端。代码起点为 `47098fb8`，其后允许有本轮文档与已核实的增量提交。保留他人改动和其他工作树。按负责人给出的分支备份授权，仅推本开发分支，核对远端提交。远端前进时保留本地提交并报告，禁止强推、合入 `main` 或改写历史。备份遇到网络问题可先做本机隔离核验。

```powershell
Set-Location -LiteralPath 'E:\AISEP_New'
git status --short --branch --untracked-files=all
git log -7 --oneline
git merge-base --is-ancestor 47098fb8 HEAD
git ls-remote --heads origin refs/heads/main refs/heads/refactor/aisep-20261230
```

确认分支、提交范围及备份授权后执行下列三行。末两行的提交必须一致才算已备份。

```powershell
git push -u origin refs/heads/refactor/aisep-20261230:refs/heads/refactor/aisep-20261230
git rev-parse refs/heads/refactor/aisep-20261230
git ls-remote --heads origin refs/heads/refactor/aisep-20261230
```

- [ ] 参考 [启动说明](../../code/README.md) 核对 Node、Chrome 与配置摘要。用独立绝对数据目录，避开已有实例。下列命令在根目录运行，随机端口从输出读取，交接时记录真实启动行、端口和项目链接。重启同一项目复用原数据目录，不能重新生成随机目录。后续所有测试命令在另一个终端的 `E:\AISEP_New\code` 运行。

```powershell
$runRoot = Join-Path (Get-Location).Path ('tmp\live-20261231-' + [guid]::NewGuid().ToString('N'))
$studioData = Join-Path $runRoot 'studio'
Write-Output $studioData
.\start-aisep.ps1 -Port 0 -DataDir $studioData -CheckConfig
.\start-aisep.ps1 -Port 0 -DataDir $studioData -NoBrowser
```

- [ ] 浏览器开空项目，第一条消息仅发 **我想做一个轻量的留言板软件**。记首次请求、澄清、第一条有效业务理解、主操作可点击和首次成功写入后读回的时刻。立刻交回启动信息与第一处卡点，继续做下去。若在线调用不可用，保留具体错误，先执行任务 2、3、5 的隔离反例，恢复后回到空项目补测。

## 任务 1　同一个留言板从首句走到独立应用

**检查入口**　[首轮理解](../../code/kernel/gen/product-review.mjs)、[路由](../../code/kernel/gen/route-turn.mjs)、[生成管线](../../code/kernel/gen/pipeline.mjs)、[试用与修订](../../code/server/core/kernel-trial.mjs)、[试用身份](../../code/studio-prototype/src/TrialToolbar.jsx)。先记录每轮实际输入，先前已答的部分不重复发送。下表是测试者的后续意图，不能整段发给产品模型。

| 顺序 | 模拟用户当轮说什么或做什么 | 必须实际看到什么 |
| --- | --- | --- |
| 1 | 仅任务 0 的首句。按实际澄清回答谁能发、何时可见 | 不预设班级或审核。未定权限有去向。试发一条并刷新。留存首版名称和截图，不能在后续修复后覆盖 |
| 2 | “给我们班用，只有班里的师生能看和发。每个人只能删除自己的留言。”如问当前可见性，回答“现在先直接公开给班里人。” | 准备学生甲、学生乙、教师、已登记的班外身份。用甲发旧留言 B“周五班会”，记真实 ID。乙刷新能见 B，不能删 B。班外看不到列表内容和详情。另用一条记录证明本人能删 |
| 3 | “大家可以换头像，名字不让自己改。”再单独说“不要点赞功能。” | 头像修改后刷新保留，另一人不变，姓名无本人写入能力。若没有点赞，记录已满足。随后说“把个人资料区整理一下”，不得复活任一拒绝项。原本没有出现过的能力，不算已实测撤销 |
| 4 | “学生新发的留言要老师审核，通过前只有自己和老师能看。”后续澄清或改口“老师发的直接公开，以前发过的照旧。” | 至少一次在预览里试填后放弃，原库无写入。重新提出同一要求、核对影响、采用。B 始终可见且编号未变。另建一条教师新留言，乙立即可见 |
| 5 | 甲发 A“图书馆见”和 C“操场见”，乙查看，教师只通过 A，乙再刷新 | 审前甲和教师可读 A、C，乙能看 B 但列表、详情和查询响应里无 A、C。学生不能审核。审后乙看到**同一条 A**，仍看不到 C，越权删除被拒且数据不变。班外始终不可读 |
| 6 | “界面再简洁一点。”然后问“刚才那条没审核的谁能看？” | 纯样式不升业务版，既有设计主操作、头像、旧 B 和 A、C 状态不变。纯问答不改规则。回看旧轮时显示旧理解，右侧能继续操作。换语言再返回保留草稿和原话 |
| 7 | 打开“生成应用”审阅，返回一次，再核对采用版并确认 | 第一次查看和返回无模型调用、无构建、无新包。正式生成走任务 5。独立应用内重新创建业务记录，重新核对第 5 步 |

- [ ] 对同一条决定记录原话和实答、模型实际收到的业务约束与参考版本、模型返回的可公开业务结论、解析后 RDL 与 P、页面动作和查询读回、交付包及其行为。记录本机诊断文件的位置与脱敏摘要。缺哪层就标哪层未知。
- [ ] 首次失败时保留该项目。若输入没传到，修上下文或知识筛选。若收到的业务结论正确却在解析后丢失，修转换和传递。若规格正确但操作错误，查 P、页面请求及内核。若原型正确、独立包错误，查交付对应关系。复现后再改代码，不预设原因是模型能力。
- [ ] 生成路径修复后重开空项目走相同首句。保留首次与复验两份结果，指出哪些改动由人介入。把成功项目留作可以继续提需求的真实工程。

## 任务 2　让拒绝决定经得住改写和交付

**改动位置**　[建议合并](../../code/kernel/gen/contract-helpers.mjs)、[建议解析](../../code/kernel/gen/product-review.mjs)、[项目投影](../../code/server/core/kernel-defaults.mjs)、[服务端审阅](../../code/server/core/kernel-delivery-evidence.mjs)、[生成审阅界面](../../code/shared/studio/kernel-export.js)。保留 `mergeAiDefaults(previousDefaults, authoredDefaults, revokeDefault)` 与 `defaultsReviewAccepted(review, approval)` 的现有调用兼容性。

- [ ] 在 [default-projection-u4.test.mjs](../../code/kernel/test/default-projection-u4.test.mjs) 现有 `afterReject` 构造之后加入下列对照。先跑下方命令记录实际结果。另验改 ID 保留相同主体与行为、新主体复用标签、原答卷已失效、用户明确改口四种情况。

```js
for (const patch of [
  { label: '编辑显示名称', summary: '由本人编辑个人显示名。' },
  { origin: 'user', decisionStatus: 'accepted' },
]) {
  const next = mergeAiDefaults(afterReject, [{ ...selfRename, ...patch }], null)
  assert.equal(next.find(x => x.id === selfRename.id).active, false)
  assert.equal(next.find(x => x.id === avatar.id).active, true)
}
```

- [ ] 在同一测试已有 `v2StillThere` 和 `historyTurns` 的上下文中增加下列检查。目标是即使勾选全部待确认项，明确拒绝且仍可执行的专属命令也不能进入新包。另做真实聊天拒绝、点排除、放弃候选、旧审批重放和已移除命令后正常生成的正反例。

```js
const { defaultsReviewAccepted } = await import('../../server/core/kernel-delivery-evidence.mjs')
const { review } = prepareStudioDelivery({ current: v2StillThere,
  versions: [v1, v2StillThere], turns: historyTurns })
assert.equal(defaultsReviewAccepted(review, { confirmed: true, version: review.version,
  hash: review.hash, reviewDigest: review.digest, reviewedIds: review.items.map(x => x.id) }), false)
```

- [ ] 合并与投影共用同一判断。优先以项目内稳定的业务主体、适用角色、动作、目标与范围核对。引用别名和顺序归一，标签用于展示。只有可追溯到该范围的新原话或实答能解除既有拒绝。新建议未列入 `aiDefaults` 时也要对照实际可执行差异。旧条目缺少范围时保留未知，不能仅凭 ID 把真正不同的建议一并否决。
- [ ] 审阅聚合当前工作版中被否决却仍可执行的行为，在已有导出检查与最终写包前两处复核。对仍生效的行为说明具体冲突和返回修改入口。仅剩共享查询、实体或另一角色的合法权限时，以行为验证和作用域作准。不要把全部 `remainingRuleRefs` 机械视为冲突。
- [ ] 复跑以下测试并以另一个通讯录场景复验，成功后独立提交。原来的同 ID 不同建议测试也要保留有效对照。

```powershell
node --test --test-concurrency=1 kernel/test/default-projection-u4.test.mjs kernel/test/studio-delivery-evidence.test.mjs
node --test --test-concurrency=1 studio-prototype/tests/defaults-u4.browser.mjs
```

## 任务 3　取消一项功能时，其余行为仍受保护

**改动位置**　[历史场景回放](../../code/server/core/kernel-preservation.mjs#L923)、[授权来源](../../code/server/core/kernel-trial.mjs#L1779)、[演进回归](../../code/kernel/test/evolution-scope.test.mjs)。从已有 `preserveBusiness(before, after, options)` 的 `authorizedRemovals` 和 `preservation.held` 入手。

- [ ] 在演进测试中用已有 `base()` 构造最短对照。原场景先创建、查询，再变更、查询。只撤掉最后一个命令，保留前两步。下面的测试要求保留下来的步骤有可核对的回放，不能只增加计数。

```js
test('removing a final action preserves earlier independent reads', () => {
  const before = base()
  before.scenarios[0].steps = [create, read(2), change]
  const after = structuredClone(before)
  after.commands = after.commands.filter(c => c.id !== 'change')
  after.scenarios = []
  const verification = { now: '2026-01-01T00:00:00.000Z', sources: [], scenarios: [],
    passedIds: [], aligned: true, disagreements: [] }
  const result = preserveBusiness({ contract: before }, { contract: after, verification },
    { originals: ['Remove the change action.'], authorizedRemovals: new Set(['commands.change']) })
  assert.ok(result.preservation.held >= 2)
  assert.ok(result.verification.scenarios.some(s => s.steps.some(step =>
    step.query === 'own' && step.expect.rows?.[0]?.qty === 2)))
})
```

- [ ] 在独立反例中把 `create` 的结果改成 3，原期望仍是 2。另做移除项在中间、无关步骤在末尾的场景。断言破坏无关行为时拒绝采用，查看失败定位，确保确实检查了对应步骤。对需要已删除命令产出才能执行的步骤，必须用同一上下文的独立证据补验，无法证明时指出哪一步缺证据。
- [ ] 修复 `observe` 无结果时跳过整条场景的路径。只在已授权范围排除相应的旧断言，保留原始场景和步骤号、身份、数据、拒绝及未写入对照。用“保留头像、取消改名、仍能删自己的留言”核对真实浏览器，换采购旧单不重复入账核对其他领域。跑完独立提交。

```powershell
node --test --test-concurrency=1 kernel/test/evolution-scope.test.mjs kernel/test/preservation-outcome-evidence.test.mjs kernel/test/trial-preservation.test.mjs kernel/test/domain-guard.test.mjs
```

## 任务 4　短项目验证常识、速度和设计

**检查入口**　[页面指令](../../code/kernel/gen/prompts.mjs)、[视觉基础](../../code/kernel/gen/visual-foundation.mjs)、[实践检索](../../code/server/knowledge/ui-pattern-library.mjs)、[中栏理解](../../code/studio-prototype/src/KernelProjectUnderstanding.jsx)、[进度轮询](../../code/studio-prototype/src/useKernelProject.js)、[界面约定](../../code/docs/ui/DESIGN.md)。首轮可以在留言板等待模型时从另一个隔离项目开始。等待计时注明并发情况。

- [ ] **空项目只输入“做个乒乓球计分器”。** 保存第一次输出。首轮应主动想到常规 11 分和领先 2 分，以有依据的可改默认或推荐体现。若需用户补说才出现，记录“首轮遗漏”，继续验证后续。用按钮或键盘打到 10 平，11 比 10 继续，12 比 10 结束。终局再点不增加。
- [ ] 依次发送“我们平时玩的是七分制”“加一个撤回刚刚操作的功能”“我想让比分更醒目一些”“可以记录每一局的比赛结果吗”。保留原净胜规则，只以新局核对 6 平、7 比 6 继续、8 比 6 结束。撤回最后一分回到 7 比 6、能继续，重复完成不得重复登记。刷新核对计分和历史。若持久化或追溯范围需确认，按实际问题作答，不给旧局补造当时未记录的历史。
- [ ] 留言板首屏优先阅读和发布，头像直接可辨、审核状态贴近对应内容。计分器双侧比分、加分与撤回应一眼可见，短历史不占据主要操作区。两者各留 1440×900、1280×800 的真实右栏与独立试用截图，检查真实输入、长内容、空态、反馈、键盘与鼠标。找出生成 HTML、原生回退或宿主中造成重复标题、溢出和错误焦点的那一层，只修共同机制。
- [ ] 若模型已经返回可用理解而页面要等整轮结束才更新，用 [现有中栏测试](../../code/studio-prototype/tests/project-understanding-u5.browser.mjs) 中的受控异步响应复现。将后续界面生成留在等待状态，先检查已核实的中间结论，再释放等待。依托现有请求状态传递当前 `requestId` 对应的公开业务小结。结束时同一轮收敛到正式快照，打断、切项目和迟到响应都不能污染新轮。没有依据时只展示真实进度。不要新增一轮模型调用来写进度。

在现有测试的 Project B 中，给原先直接返回 `feedback: answer` 的离线用例另做一个多阶段变更对照。在发消息前用 `const actor = await page.getByTestId('kernel-actor').inputValue()` 记录身份。下列检查使用同一测试里的 `page`、`overview` 与 `iframeEl`。在已返回公开业务小结、界面生成仍暂停时执行，用 `finally` 释放等待。换真实项目时以实测文字定位，不能在产品代码里匹配此类文案。

```js
await overview.getByText(/只审核学生/u).first().waitFor({ state: 'visible' })
assert.equal(await page.locator('.composer textarea').count(), 1)
assert.equal(await page.getByTestId('kernel-actor').inputValue(), actor)
assert.equal(await iframeEl.getAttribute('data-b1-live'), 'same-instance')
```

- [ ] 对比改动前后首个有效结论和首次可试时间。已有计分浏览器套件保留为离线回归，另报真实新项目结果。按实际修复分批提交。

```powershell
node --test --test-concurrency=1 kernel/test/product-review-pipeline.test.mjs kernel/test/understanding-first.test.mjs
node --test --test-concurrency=1 studio-prototype/tests/project-understanding-u5.browser.mjs studio-prototype/tests/batch3-design-scenarios.browser.mjs
```

## 任务 5　打开正确的应用，沿着一条决定追到交付

**优先级**　留言板首次可用时就开始一次真实交付，避免把独立启动留到收工。任务 2、3、4 改动若会影响业务或页面，最终交接必须对当前版本重做。

**改动位置**　[工作台](../../code/studio-prototype/src/KernelWorkspace.jsx#L737)、[导航](../../code/studio-prototype/src/KernelNavigation.jsx#L64)、[包匹配](../../code/studio-prototype/src/kernel-library.mjs)、[追踪](../../code/studio-prototype/src/kernel-developer-evidence.mjs)、[执行记录](../../code/studio-prototype/src/useCollaboration.js)、[规格入口](../../code/studio-prototype/src/KernelRules.jsx)。

- [ ] 保持旧版运行，生成同一业务版、另一种页面修订。新包未启动时不得把旧地址当成当前包。启动新包后两者同时运行，反转列表顺序、刷新、切换项目、停新包再回来。每一步核对右上入口、实际 URL、页面内容、交付列表及追踪结果。历史应用仍可从带版本标识的交付记录打开。预览不能冒充已交付版本。
- [ ] 在 [developer-evidence-d2.test.mjs](../../code/studio-prototype/tests/developer-evidence-d2.test.mjs) 写同版双包对照。建议 `buildDecisionTrace` 增加可选的 `revision`，复用 `deliveryPackages(releases, revision).exact`，缺少可靠关联时显示未知。缺少原始请求的决定不得就近抓一条无关交付。原有可追溯正例补足真实的修订依据。

```js
test('trace follows the selected page, regardless of release order', () => {
  const revision = { number: 2, hash: 'spec', pageHash: 'pageB', state: 'adopted' }
  const a = { ...revision, id: 'a', integrity: 'verified', matches: false, pageHash: 'pageA' }
  const b = { ...revision, id: 'b', integrity: 'verified', matches: true }
  for (const releases of [[a, b], [b, a]]) {
    const result = buildDecisionTrace({ decision: { id: 'd', requestId: 'q' },
      spec: { number: 2 }, revision, releases })
    assert.equal(result.delivery.releaseId, 'b')
  }
})
```

- [ ] 工作台与导航共用同一份项目及修订匹配，按实际 `releaseId` 从 `runningReleases` 取地址。取消首个运行项兜底。若同份页面存在多个包，优先使用当前实际选择或刚启动的包，均需匹配当前修订。切项目和换页修订时使旧响应失效。保持“已打包、已运行、已验收”三种状态独立。
- [ ] 从“学生新留言需要审核”这条用户决定进入规格，能查到来源、变更前后 C/Q/P、真实执行与交付包。复用现有 `conversation?orchestration=1` 和 `kernel?view=sources` 返回的数据，按项目、请求、修订、包关联。不能只给 AI 建议提供入口。缺来源、执行、包或验收时明确指出缺哪段。切回用户版保留草稿和试用身份。
- [ ] 在 [kernel-delivery-preview.browser.mjs](../../code/studio-prototype/tests/kernel-delivery-preview.browser.mjs) 覆盖上述新旧运行地址。复验后独立提交。

```powershell
node --test --test-concurrency=1 studio-prototype/tests/developer-evidence-d2.test.mjs studio-prototype/tests/kernel-delivery-preview.browser.mjs studio-prototype/tests/developer-workspace.browser.mjs
```

### 同一采用版的两条交付路径

| 交付方式 | 必做操作 | 证据边界 |
| --- | --- | --- |
| 本机应用 `kernel-native` | 在“生成方式和可选设置”里明确选择。核对采用版后确认。按包内说明在仓库外新目录独立启动，关掉本轮隔离 Studio 再复验 | 原型由真实模型生成，此步由 Kernel 导出。验证空库、界面、独立数据与重启 |
| 工程生成 `deepseek-harness` | 在同一采用版明确选择工程生成。按现有授权检查 Harness 状态、计划、确认动作、实际任务、产物、用量和启动方法。按产物自身说明在独立目录运行同一组业务验收 | 如不可用、未执行、失败或需真人授权，记录具体阻塞。禁止静默切到原生路径后宣称模型完成工程生成 |

- [ ] 核对原生包中的 [README](../../code/kernel/export/README.md) 和 `release-manifest.json`。复制尚未建号和启动的完整新包到独立目录，记录目录与包 ID。关掉本轮隔离 Studio。进入该目录运行下列命令，验收退出码单独记录。用 `node app/cli.mjs add` 按本包说明传账号和实际角色标识，密码走提示输入。不预设手机号、密码或模型输出的角色名。

```powershell
node tests/acceptance.mjs
node app/server.mjs --port 4391
```

- [ ] 使用空业务库、新建的学生甲、学生乙、教师、已登记班外四个测试账号。若班外身份无法表达，记录缺口，不用游客替代。重新创建教师可见对照、两条学生待审，复做任务 1 第 5 步。核对本人删除、拒绝后未写入和资料限制。停服重启，再次登录、读回同一编号。在单独副本验证备份恢复，不替换演示库。关闭 Studio 管理的子进程不能算作仓库外独立启动。
- [ ] 旧 [L4 归档](../../code/kernel/test/export.browser.mjs) 保留。另做新录制，补齐旧路径中教师发言后的教师视角读回。新录制、当前演示业务和历史 L4 各自报告，不能用其中一个替代另一个。

## 任务 6　冷启动彩排与交接

- [ ] 用最终提交从终端重启隔离 Studio、独立包和全新浏览器会话，按[现场卡](../presentation/2026-12-31-studio-live-card.md)走一遍。**交付两个可区分的状态**：保留一份已验证的真实采用版供演示，另用新的真实项目接临时修改。若用同一项目做临时更改，先留在预览，放弃后复核原版。不要复制正在写入的数据库。
- [ ] 跨模块修改从 `code/` 跑 `npm test`。两套浏览器分开执行，避免 Kernel 的历史失败让 Studio 套件被短路。汇报首次结果、单项复跑、跳过和未测。记录客户端首次发送、首个有效理解、题卡、回答、首次可用与成功读回、修改、工程生成和首次启动。人工等待单列，保留模型、档位、重试、可得 token 和缺失项。体验目标沿用 [04 第 7 节](04-antigravity-implementation-plan.md)，不得用定时文案代替实际进度。

```powershell
npm test
node --test --test-concurrency=1 kernel/test/*.browser.mjs
npm --prefix studio-prototype run test:browser
```

- [ ] 先交出版本，再继续扩样。按 [04 第 6 节](04-antigravity-implementation-plan.md) 固定首句，七个已知领域与一个真正未见的领域各一次，留言板、采购、留出题各再两次，共 14 条独立起始会话。已用于调试的剧场道具题退出留出集。开发试跑和正式采样分开计数。时间不足保留已测分母与失败，不能挤掉彩排和可恢复版本。
- [ ] 每批只暂存明确路径，核对 `git diff --cached --stat` 和 `git diff --cached --check`。不提交运行库、真实用户资料、密钥、账号口令或临时产物。保留演示用本地数据目录和独立包，标注未随 Git 备份。交接前用 `git status --porcelain=v1 --untracked-files=all` 核对，明确任何并发改动与远端状态。

### 交回给项目负责人的第一屏

在 `proposal/evidence/2026-12-31-live/README.md` 写一份入口回执。第一屏按以下顺序放**实测值**，没有的明确标未通过并指出停在哪一步。

1. 可直接打开的 Studio 项目链接、独立应用链接、需从哪个目录执行的完整启动命令及冷启动复核时间。写明端口和原数据目录，不能只交临时进程或旧截图。
2. 最适合展示的项目、已采用版、页面修订、包 ID、真实生成方式。列出 A、B、C 对应的本次实际记录与试用身份。区分正式应用中重新创建的记录。
3. 从首句到第一个可操作结果所需时间、一处最有说服力的改口前后对照、两组实拍入口、一次拒绝后未写入证据、剩余问题和恢复办法。
4. 代码提交、远端备份、初次与复跑结果、用量及未测项。截图和本地材料注明保存位置。开发回放、真实在线生成、独立黑盒验收和真人评价分别写。

**展示准入**　跨身份结果错误、旧数据丢失、已拒绝的业务仍能执行、打开了错误包或独立应用无法重启时，相应部分不得标完成。保留上一次可复验版本和失败实例，继续修复。仅在负责人另行决定后合入 `main`。
