# 生成界面离线诊断

## 首笔成功之后无法继续操作

归档请求为 [points / a2837cba](studio/points/requests/a2837cba-dce4-4fd7-9da6-8f0bc3f56492/)。两个失败发生在不同阶段。

| 阶段 | 归档证据 | 结论 |
| --- | --- | --- |
| 首稿 | [调用计量](studio/points/requests/a2837cba-dce4-4fd7-9da6-8f0bc3f56492/model/b0e1e1b8-c460-4510-88b7-bddc04e3b503/usage.jsonl) 第 5 次调用，`low`，`finish=length`，`completionTokens=reasoningTokens=32768`，125222 ms。[05.txt](studio/points/requests/a2837cba-dce4-4fd7-9da6-8f0bc3f56492/model/b0e1e1b8-c460-4510-88b7-bddc04e3b503/raw/05.txt) 为 0 字节 | [OUTPUT_TRUNCATED](studio/points/requests/a2837cba-dce4-4fd7-9da6-8f0bc3f56492/generation/ui-before-alignment/ui-failure-1.json)，没有可供 Chrome 验证的页面。现有计量无法说明模型为什么耗尽预算。 |
| 重绘 | 第 6 次调用，`high`，`finish=stop`，输出 25015 token，其中推理 19239，83755 ms。[06.txt](studio/points/requests/a2837cba-dce4-4fd7-9da6-8f0bc3f56492/model/b0e1e1b8-c460-4510-88b7-bddc04e3b503/raw/06.txt) 是完整 HTML | [第二次失败](studio/points/requests/a2837cba-dce4-4fd7-9da6-8f0bc3f56492/generation/ui-before-alignment/ui-failure-2.json) 为 `Expected data-aisep-entity and data-aisep-id on the same rendered record`。修改前用同一份 HTML 和契约在隔离 Chrome 复现。 |

1. [原契约](studio/points/requests/a2837cba-dce4-4fd7-9da6-8f0bc3f56492/generation/contract.json) 唯一查询 `currentScore` 的 `fields` 只有 `boardId, leftScore, rightScore, finished`。`addLeft`、`addRight`、`reset` 都以 `scoreboard` 为目标。`target.by=boardId` 定义命令输入名，[内核](../../../code/kernel/runtime/runtime.mjs) 的 `targetRow` 用这个输入与系统 `_id` 比较。
2. [初始化检查](../../../code/kernel/ui-check.mjs) 在第一个页面脚本之前注入替身。每次查询只按 `fields` 返回合成值，等待异步挂载。原版在一次真实查询后要求同一元素同时挂载两种标记。打开 `sampleTargets` 只影响能力里的备选编号，不能改变查询投影。
3. `06.txt` 第 161–171 行读能力和查询，第 253–258 行在 `row._id` 缺失时移除两种标记。第 135 行用 `ids.includes(row._id)` 判断行操作。原始查询无法提供这个值，延长等待无法修复。第 136–139 行又从同名业务字段或常量取目标输入。本例两者碰巧都为 1，不能据此认定绑定正确。

## 隔离对照

两组都用原始 `06.txt`，只在第二组的内存契约副本上给 `currentScore.fields` 增加 `_id`。保留原始归档及场景断言。合成初始化与真实执行分开验证。

| 观察点 | 原契约 | 只改内存查询投影 |
| --- | --- | --- |
| `validateUi`，`sampleTargets: true` | 缺少挂载记录 | 调用 `currentScore`，1 条记录，0 次命令，3 个按钮。1440、480、760 像素宽均未报告布局问题 |
| `openKernel` 空内存库，首笔 `addLeftFirst` | 返回 `id=1`，回读 1∶0，无 `_id`，三个行命令的 `ids` 均为 `[1]` | 同样的值与能力，回读多出 `_id=1` |
| Chrome 480×720，鼠标点击左侧 | 0∶0 变为 1∶0，0 个记录容器，三个按钮均禁用 | 1∶0，1 个记录容器，三个按钮均启用 |
| 右侧按 Enter，清零按住空格 920 ms | 首笔后无法继续 | 先到 1∶1，再到 0∶0。每次仅一条命令，随后均由页面重新读能力和查询 |

操作对照用 `prototypeHtml` 和 Playwright 的本地路由拦截，在浏览器上下文中把 `aisep` 调用接到 `openKernel` 的 `:memory:` 库。没有连接 Studio、启动服务或调用模型。未改动原项目。

另外用 [场景回放器](../../../code/kernel/runtime/replay.mjs) 在内存中复验精确行断言。第三组的编号取自场景中已声明的初始行或首笔插入的预期编号，没有从运行结果反填。

| 内存条件 | 通过场景 | 通过步骤 | 拒绝后状态未变 |
| --- | --- | --- | --- |
| 原契约和原断言 | 5/5 | 25/25 | 4/4 |
| 只给查询投影加 `_id` | 1/5 | 15/25 | 4/4 |
| 同步给 10 条非空的预期返回行补 `_id` | 5/5 | 25/25 | 4/4 |

**优先处置** 由契约生成侧在需要稳定记录定位的授权读路径中显式声明 `_id`，同步核对精确返回行的断言。若已有合适的授权查询，页面应选用该查询。保持记录验收，禁止给样本补列或拿业务字段、顺序、常量及 `caps.ids` 猜测记录编号。生成失败恢复及重试预算另由负责该流程的同事处理。

[共享管线](../../../code/kernel/gen/pipeline.mjs) 的 `missingTargetProjections` 在原契约上列出 `addLeft`、`addRight`、`reset` 和同一条 `currentScore`，加列后为空。管线的 `NO_TARGET_PROJECTION` 属于前置契约诊断。以下三项来自实际加载页面后的检查，两者可分开定位。

## 挂载检查的修正与边界

旧检查只数两种标记同时存在的节点，真实查询缺列时可能诱发无效重绘。用同名业务值、能力列表、错实体、隐藏容器伪装的页面也可能通过。新检查保持原有隔离、异步等待、资源和接口校验，只接受已调用查询投影返回的实体与编号组合。未投影的字段不会出现在样本中。不同实体尽量使用不同编号，引用和同一实体的不同投影保持一致，目标输入有整数边界时样本尊重边界。只在显式 `sampleTargets` 模式模拟目标可用性。

| `error.diagnostic.code` | `reason` 指向的原因 | 后续处理 |
| --- | --- | --- |
| `UI_RECORD_PROJECTION` | 已调用查询没有 `_id`，同实体、角色没有带编号的候选读路径 | 核对契约。归档 `06.txt` 使用默认 `validateUi` 现能指出 `currentScore(scoreboard).fields` |
| `UI_RECORD_QUERY` | 同实体有角色重合的候选查询，页面只调用无编号的查询 | 在当前身份确实有权时使用适合该任务的读路径 |
| `UI_RECORD_BINDING` | 页面已取到编号，记录容器未正确挂载或存在不匹配的可见标记 | 核对同一记录容器的实体和该行 `_id`，保留合法的异步挂载 |

默认检查用包含各角色的合成身份，只观察初始化和桌面布局。它能排除显式隐藏的标记及明显错绑，不能证明像素可读性、编号在源代码中的来源、每个真实身份的行权限或命令输入正确。样本刚好与常量相等时尤其需要真实操作核查。布局观察仍只给建议。界面修正请求保留原输出，记录错误的 `failure` 只含 `{code, reason}`，不发送合成记录内容。原契约依旧被拒绝，内存中加列的对照在默认模式挂载 1 条，实际查询 1 次，没有执行命令。

## 真实右栏走查

1. [4385 中文 1440×900](inspector/after-answer/1440x900-advice-zh-user.png) 和 [英文工作台 1280×800](inspector/after-answer/1280x800-advice-en-user.png) 中，输入区和按钮可辨认。区标题和按钮重复相同动作，身份已在宿主展示。减少重复标题，涉及身份时要核对可见范围和实际留存，原页的承诺有误，见下文。两份正式归档与 4385 原图的 SHA-256 分别一致。工作台语言不代表用户要求翻译项目。
2. [三组同状态对照](visual/live-X02Z7O/studio-comparison.png) 中，数值对比、连续输入与逐项处理各有合适的工作区。部分页面共同采用浅暖底、卡片和绿色横条。重点应落在用户直接操作的对象上，按任务选择密度、对比和色彩。
3. [结束](visual/live-X02Z7O/check-3zNHDi/score/C/studio/03-finished.png) 和 [重置](visual/live-X02Z7O/check-3zNHDi/score/C/studio/04-reset.png) 中可见规则、状态、操作和结果。结束时多处表达同一结论，重置后回执仍占一行。保留可读的最终值、必要的规则和下一步，已能看见的变化无需再叠成功横条。仅有回执、被拒绝和回读失败的情况仍需明确告知。静图不能证明提示持续多久。
4. [身份误导例](visual/live-X02Z7O/board/B/ui/index.html) 第 233–245 行分别取正文和作者，却用正文首字画头像。两位作者都显示为“周”。身份和状态图形应来自对应的已授权值，缺值省略。仅靠 DOM 标记与布局采样无法证明图形的业务含义，也不能证明完整键盘流程或可访问性。

用 [通用视觉段](../../../code/kernel/gen/prompts.mjs) 区分高频动作、对比和连续输入的构图、信息密度和色彩。[本地视觉实践](../../../code/kernel/gen/view-design.mjs) 再依据目标输入、角色和投影选择直接操作或就地补填，最多发三条。身份与状态依据、读写和回执均为 AISEP 的本地约束。[共享基础样式](../../../code/kernel/client/aisep-base.css) 中成功回执保留文字，去掉默认的整块绿色底和左线，告警和错误仍保持醒目。没有为某个业务增加样式。

## 新视图对照启动前的版本记录

以下 SHA-256 取自共享工作树，在补充桌面操作约束前记录。字符串按 UTF-8 原值计算，函数按 Node `toString()` 计算，文件按原始字节计算。仅界面段取 `prompts.mjs` 的 `export const uiVisualGuidance` 至文件末尾，其他提示的并行修改不影响这一项。实际模型输入还包含本次契约对应的 `viewBindings(contract)`、可选的首轮或改口指令以及数据，对照应另存本次实际输入。

| 对象 | SHA-256 |
| --- | --- |
| `uiPrompt`，2735 个 JS 字符单元 | `6ad22250c1af560904e87e0a2e37be19440faa03a423ccdd5e8c5767d5cb3f4a` |
| `uiVisualGuidance` | `1f1562729fc1a9be6f5834dd35e5dc7b748c8eff47ee4436d5f9312a36313fd7` |
| `viewBindings` 函数 | `3048afc757a1618eaaadf20428d3e8f1ee1aef12970071ddfddb1b12e099e446` |
| `prompts.mjs` 界面段 | `73d77dbc41e2e27f2ab65f19205b798166e30a81d9af598a5b8a65598ff79fde` |
| `gen/view-design.mjs` 文件 | `a5fcbf944d6481a8f08f95920f0205650c1c3d9e98b1d6450340e2a91eabeb62` |
| `aisep-base.css` 及文档副本 | `7078c2544c2c118dd51d03542ca51f27c7e6cc38e7e553fbaaf66eeb243613ca` |
| `ui-check.mjs` 文件 | `1454368e7889b3154dbd5a2d19bcd4c763e1b3197395093e6019f9fcc982a58b` |
| `ui-display.mjs` 文件 | `c2efd974ee02e123e0d5399caf53797c8ca8db76a04bd7401e55a2dd6c77440e` |
| 补充约束前 `designInstructions` | `0f1070ca91448cf52daa2425104b5a86de37af6a5617c2f36b07726796fe527d` |
| 补充桌面操作约束后 `designInstructions` | `cff671c3ac9afa73ea848e7b78960e634add15224bc25d182f03e789159f48b8` |

[原设计](studio/points/requests/a2837cba-dce4-4fd7-9da6-8f0bc3f56492/generation/design.json) 给出了长按和震动建议，原页面单击清零只会提示继续按住。桌面入口应清晰可发现，普通鼠标单击和键盘均可完成，不能依赖特殊手势或震动。约束只加在 [统一设计指令](../../../code/kernel/gen/design.mjs)，完整和精简两条起草路径均会收到。补充该句前后，表内界面提示、方向、样式与检查脚本指纹均一致。对照若复用旧 design，新增约束不会追溯改写它。

## 身份可见范围与实际留存

[真实试用](trials/README.md) 中，[提交页面](trials/advice/identities-1797964293000/05-member-2-ready.png) 写着“意见不记录提交人”。两位主持人读到的行只有 `_id` 和 `body`。[已归档的只读比对](trials/advice/storage-after-1797964324832.json) 确认两条记录的 `_createdBy` 都与各自提交身份一致。没有重新连接试用库。适合这次结果的说明是“主持人查看意见时，系统不显示提交人。正文中填写的个人信息仍可能暴露身份。”这句话只用于说明本例的边界，未写入生成模板。

[内核](../../../code/kernel/runtime/runtime.mjs) 在新增行时将当次 `actor.id` 写到 `_createdBy`，查询只按 `fields` 投影。[存储](../../../code/kernel/runtime/storage.mjs) 将创建者编号设为非空且禁止修改。一次查询缺列只能说明这次没有返回该字段。要描述某个角色能看到什么，还须核对角色可用的其他查询、行条件与实际返回字段。已有编号不能据此解释为已核实的真人姓名。

[起草指引](../../../code/kernel/gen/design.mjs) 要求明确提出绝不留存创建者身份或保证无法追踪时，将原话保留在 `gaps` 中。仅要求对特定人隐藏时按该范围处理。[界面指引](../../../code/kernel/gen/prompts.mjs) 要求纠正与事实冲突的旧说明。只有需要隐藏身份、又能自由填入正文时，才酌情提醒自填内容可能暴露身份。普通业务不加此警告。

[通用回归](../../../code/kernel/test/ui-guidance.test.mjs) 用隔离 SQLite 库验证了两个人写入相同数值、所有查询都省略创建者编号、只读身份能看两条、创建者只能看自己的记录。关闭内核后直接读回两条不同的创建者编号。另以模拟响应分别走完整和精简起草路径，明确写入 `gaps` 的要求均逐字保留，没有发起页面生成。测试证明的是内核事实、指引传递和已有未实现项的处理。模型能否自行识别全部要求、旧项目再次生成后的具体措辞仍待实测。没有新增业务分支、文案验证器，也没有改写现有页面。

## 身份留存说明加入后的独立指纹

沿用上表的 UTF-8 与 SHA-256 计算方式。以下是新版，前一版保留供对照。

| 对象 | SHA-256 |
| --- | --- |
| `uiPrompt`，2904 个 JS 字符单元 | `5a7bf07a29a25a2f0b9aced01d02747b5b0160703b162dc261d11e293d6347e8` |
| `prompts.mjs` 界面段 | `213d07295bcd4b25b6c4c1658e97db132c532f26c705c25577a137b06f8294c3` |
| `designInstructions` | `a8f110c736d78f09c754fd5b0c6b0e7d9b8ca5dd1b0aebbf17f5a9fae29efefa` |

与上一版逐项核对，`uiVisualGuidance`、`viewBindings`、`view-design.mjs`、两份 CSS、`ui-check.mjs` 与 `ui-display.mjs` 指纹均未变。新增说明来自 AISEP 内核与试用证据，独立于通用视觉段。对照以每次实际发出的指令和数据为准。旧进程或冻结输入可能继续使用前一版，不按采集时间推定版本，不重发已完成的样本。

## 定向复测

Node v24.15.0，Chrome 与 Playwright 隔离运行。下列数字按独立测试计数，开发期间重复运行的用例只算一次。真实模型调用为 0，归档的模型计量见首表。没有启动服务或写入工作台。未运行全量 npm、付费新视图对照或真实项目恢复。

| 检查 | 本轮结果 |
| --- | --- |
| [界面指令](../../../code/kernel/test/ui-guidance.test.mjs)、方向、生成、旧版提示、设计、显示名、领域守卫 | 78/78 通过。并行开发期间曾有 1 项领域守卫命中 `pipeline.mjs` 注释中的 `repaired`，再次复测已通过 |
| [记录与回执](../../../code/kernel/test/ui-record-probe.browser.mjs)、初始化、桌面布局、单独筛选的旧版可输入回归 | 28/28 通过。包括模拟 `ask`、真实 Chrome 失败和一次修正，确认 `data.direction.business` 在两次请求中一致 |
| [共享管线联调](../../../code/kernel/test/product-review-pipeline.test.mjs) | 27/27 通过。并行开发期间曾有 2 项投影修正和 1 项 `UI_INVALID` 后显式恢复失败。恢复用例当时 `canResumeView` 为 `undefined`，页面在解析阶段就失败，未进入 Chrome 记录检查。复测覆盖原失败项和三种记录诊断。管线和恢复由对应负责人修改 |

复测入口在仓库根目录。最后一条只选已有的离线检查，避免启动 HTTP 验收。

```powershell
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/ui-guidance.test.mjs code/kernel/test/view-design.test.mjs code/kernel/test/upgrade-prompt.test.mjs code/kernel/test/generation.test.mjs code/kernel/test/product-design.test.mjs code/kernel/test/labels-qualified.test.mjs code/kernel/test/domain-guard.test.mjs
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/product-review-pipeline.test.mjs
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/ui.browser.mjs code/kernel/test/ui-display.browser.mjs code/kernel/test/ui-record-probe.browser.mjs
node --test --test-name-pattern='when there is one enabled creation capability' --test-reporter=spec code/kernel/test/upgrade.browser.mjs
```
