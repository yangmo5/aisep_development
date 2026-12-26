# 产品复核检索的生产离线复测

**第二波可按检索指纹 `34a7e4ca…9035b4b1` 复测。** 同一批 16 题中，直接适用的专项从 2/9 增至 4/9，条件检查从 6/22 增至 11/22。原有的直接命中全部保留。按原判据，这一批送入的 4 条专项和 11 条条件检查都直接适用。另有 5 条专项和 11 条检查漏检。新增的 14 条人工对照仍有 3 条误检，单侧翻译会丢失命中。

这里评估的是复核前送入的知识。没有重跑模型，没有第二波产品输出，也没有据此判断问题质量或用户是否采纳。首次结果以[原始矩阵](matrix.md)、[原审计](audit.json)和归档请求为准。本次结果另存于[生产复测数据](production-retest.json)。

## 口径与实现

复用 [16 条开发题](../dev.json) 和首轮 C 草案。`draftNotes` 解析的概念及未决条数逐题与归档相同，12 和 13 无概念。首次 C、D 各 16 份复核请求及展示记录都已核对，其中 D 有 10 份复用 C 复核。复测调用 `productReviewContext`，分别传入原话、原话加同一份概念。每条题目与知识的配对算一次，按[原人工判据](rubric.json)区分直接、相邻和无关。每题固定的 `first-data` 与 `open-decisions` 已验证存在，未计入条件检查。

[生产检索](../../../../code/agent-v1/server/knowledge/product-review-retrieval.mjs)复用操作适用性和分词。先区分有效要求、排除的功能与身份读权限制。概念需要在原话中找到相符的目标，双语标题与适用范围提供区分性词项，指导语可提供辅助证据。原话直接命中优先，最多四条。条件检查可以独立触发，数量问题不推定分摊或计分规则。

只有原话适用且存在维护中的唯一依据，才有资格核对首项。16 题送入的专项全部仅用于发现问题，`trace` 中均为 `check`。五类既有推荐映射有[定向测试](../../../../code/agent-v1/tests/product-review-retrieval.test.mjs)覆盖。正反对照中仅两条原有推荐资格被移除，分别是明确排除冻结名单和库存预占的反例。首项核对、用户实际作答和旧选择器保持原路径。展示数组与内部匹配记录分开，复测检查了送入条目与展示用途的一致性。

## 同一批开发题

| 输入 | 专项送入 | 直接 | 相邻 | 无关 | 直接召回 | 检查送入 | 直接 | 相邻 | 无关 | 直接召回 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 首次 D 归档 | 7 | 2 | 2 | 3 | 2/9 | 12 | 6 | 1 | 5 | 6/22 |
| 生产只用原话 | 2 | 2 | 0 | 0 | 2/9 | 8 | 8 | 0 | 0 | 8/22 |
| 生产原话与概念 | 4 | 4 | 0 | 0 | 4/9 | 11 | 11 | 0 | 0 | 11/22 |

相对首次 D，新增专项为 08 的预占释放与 10 的可见范围。新增检查为 01、12、16 的数量边界与 08 的资源冲突和更正。相对生产只用原话，概念补入 05、08 的专项和 02、08 的三条检查。两种比较的基准不同。

| 题 | 生产送入专项 | 生产送入条件检查 | 漏掉专项 | 漏掉条件检查 |
|---|---|---|---|---|
| 01 | — | quantities、correction | — | — |
| 02 | — | visibility | — | — |
| 03 | — | — | interval-policy | resource-conflict |
| 04 | — | — | guarded-transitions | visibility |
| 05 | record-identity | — | — | resource-conflict、completion |
| 06 | — | quantities | — | — |
| 07 | — | — | — | completion |
| 08 | reserve-release | resource-conflict、correction | — | quantities |
| 09 | — | — | — | — |
| 10 | scoped-visibility | visibility | — | — |
| 11 | scoped-visibility | visibility | guarded-transitions | resource-conflict |
| 12 | — | quantities | guarded-transitions | visibility |
| 13 | — | — | stock-consistency | quantities、resource-conflict |
| 14 | — | quantities | — | — |
| 15 | — | — | — | completion |
| 16 | — | quantities | — | — |

### 四处值得复核的变化

- **01** 只留“单笔撤销”“无历史”或“历史”中的任意一个，生产都保留数量和更正检查。没有新旧规则追溯问题，均不送 `change-history`。首次仅“无历史”也会引入该专项。
- **09** 自己勾选完成没有触发规则变化、自动终局、合计或撤销。只给“勾选完成”也一样。
- **10** 首次用角色词就可能带入 `guarded-transitions`。现在原话的本人可读与评论人姓名不可见足以送入 `scoped-visibility` 和 `visibility`。移除角色词保留隐私边界，结果相同。可清除筛选单独出现时不构成权限。
- **16** 每单分批实绩与剩余量支持 `quantities`。没有参与者分摊，也没有标准赛制，未引入 `allocation-total` 或 `game-scoring-rules`。换成累计概念、通用数量词或英文数量词结果相同。

## 反例与迁移边界

### 新增 clean 对照

[14 条 clean 输入与预期](clean.json)在本轮生产检索定版后编写，运行后未据此改检索。这些是人工构造的额外对照，设计者知道算法和已见失败，不能当作盲测。专项集合、条件检查集合和首项资格集合三者都精确相等才通过。旧检索 5/14，生产 11/14，原先通过的 5 条都保留。c05、c06 跨身份正反权限和 c07 可清除筛选均通过。c09、c14 分别保留并发编辑与名单快照的推荐资格。

| 失败项 | 实际意图 | 多送内容 | 观察 |
|---|---|---|---|
| c01 | 结束后按当日名单查出勤 | completion | 时间状语“结束后”触发了完成条件检查 |
| c11 | 按日期命名文件夹 | interval-policy、resource-conflict | 概念指向重叠排班，日期这个共同属性不足以证明有排期操作 |
| c12 | 存放和播放录音 | anchored-segments | 概念指向录音批注，共同对象不足以证明有标注操作 |

这三题都没有漏掉预期条目。c11、c12 说明原话支持对象仍可能被误认为支持操作。后续可以固定对象、只改变操作，再固定操作、只改变对象，使用同一组概念比较两边。只有两边都正确且没有损失已有直接命中，才支持继续放宽或收紧条件。本次保留失败记录，未继续调参。

### 原对照与错配

以下三组按**专项集合**精确相等计，与 clean 的三集合口径分开。

| 对照 | 结果 | 失败或限制 |
|---|---|---|
| [首批](probes.json) | 22/24 | 13 “只看现状”多送 scoped-visibility。21 规则变更多送 guarded-transitions |
| [追加](challenge.json) | 12/12 | 覆盖双语隐私、功能排除及独立草稿 |
| [同概念正反对](pairs.json) | 正例 8/10，反例 9/10，双方都对 7/10 | 6 原路退回多送 guarded-transitions。9 部分领用后取消余量漏 reserve-release。11 英文预占释放多送 stock-consistency |

首测正反双方都对 4/10，候选三 6/10。第 9 条的原话在旧检索中也未命中预占释放。概念无法替代已被原话适用性排除的实践。

将每题原话与其他题的非空概念分别组合，共 210 对。按原话判据扣除直接项和相邻项后，无关专项由首测 81 对降至生产 0 对。**生产还有 4 对多送条件检查**，都是 10 配 06、09、14、16 的概念。`reading group` 中的 `reading` 匹配到英文读数表达，再遇数量概念就会多送 `quantities`。这些交换用于压力测试，不能当作独立样本估计误检率。

### 跨语言

首批和追加对照的跨语言正例合计 12/12，其中 10 条分别去掉原话或概念都无法独立命中。另取真实开发题中有概念的 14 题，沿用[单侧人工翻译](translations.json)。下表区分送入的准确性与应命中的覆盖率。

| 输入 | 专项直接 / 送入 | 专项直接召回 | 检查直接 / 送入 | 检查直接召回 |
|---|---:|---:|---:|---:|
| 原始双侧 | 4/4 | 4/7 | 10/10 | 10/18 |
| 仅译概念 | 2/4 | 2/7 | 7/8 | 7/18 |
| 仅译原话 | 3/3 | 3/7 | 8/8 | 8/18 |

仅译概念会丢失 05 的对象身份和 08 的预占释放，多送 05 的 `change-history` 与 `correction`、07 的 `record-identity`。仅译原话会丢失 05 的对象身份和 02、14 的检查。首测在仅译概念时是专项 4/10 直接、检查 10/17 直接，生产在这一组减少误送的同时损失了直接命中。构造的双语正例通过不能证明真实措辞下的召回稳定。

## 复现与边界

在项目根目录使用 Node.js v24.15.0。以下两条脚本默认校验已存结果，均已重跑通过。不要用当前生产代码重新写入首次审计。

```powershell
$ev = 'proposal/evidence/2026-12-23-intent-ui/retrieval'
node "$ev/first-replay.mjs"
node "$ev/production-retest.mjs"
```

- [首次回放](first-replay.mjs)通过独立进程的模块加载钩子使用[原检索字节](first-retrieval.mjs.txt)，核验原始输入、展示、原候选、反例、翻译、局部干预与错配统计。不会替换工作树里的检索实现。
- [生产复测](production-retest.mjs)调用当前真实接口，以独立旧检索进程对照 clean。核对原审计、开发题、知识版本、草案与检索文件指纹，默认逐项比较 [JSON](production-retest.json)。若输入或检索指纹变化，应单独留存新一轮结果。原有输出不可覆盖。
- 解析器所在的 `kernel/gen/product-review.mjs` 从首测 `357245cc…540849b4` 变为复测 `d91e30d1…df4eaf95`。使用当前 `draftNotes` 核对全体 16 份草案的概念及未决条数。没有复原整份旧提示源码或发起新模型请求。

| 文件 | SHA-256 |
|---|---|
| 首次检索 | `4a9747d8c8716fd90182b8e3f7d8e1fbd8d257605226d05d83ba78434bbf7588` |
| 生产检索 | `34a7e4ca9e5dcfba9e0e3683393ee2123117f05cc4d393e7b0a58fea9035b4b1` |
| audit.json | `1d2547cc3588967ae070af60f0e5fbed22eb077286e589c8fda4eae2ae40bac1` |
| matrix.md | `6094a31b4b4f7776beab2d6264145c8a3d8253732c7b6a67a9e3b1cdfa1b2ec5` |
| clean.json | `82667abcd38f0fd33a81974676f38e88c2f75ca9dc0c029da70287c01f579cd2` |
| production-retest.json | `e10c6fd4c29ccd5c126cd141d871d655dee42779a081a63e87181fa91bd3e365` |

### 定向回归

检索测试先在旧实现上复现 8 条失败。生产定向测试 26/26，包含在六个离线套件的 88/88 内。双语和预算正例补入相符的原话目标，另测无关目标的拒绝。首次试跑时页面恢复有 1 条失败。随后同一版管线下的新旧检索均为 [18/24](pipeline-comparison.json)，6 条失败名称完全一致。并行更新管线、试用层和测试后，两个检索在更新后的同一组文件上均为 [27/27](pipeline-comparison-retest.json)。两轮对照各自运行前后文件指纹稳定，生产检索指纹始终相同。最新生产合计 115/115，无跳过。

```powershell
Set-Location code
node --test --test-concurrency=1 --test-reporter=spec agent-v1/tests/product-review-retrieval.test.mjs agent-v1/tests/understanding-guidance.test.mjs kernel/test/product-review.test.mjs kernel/test/practice-advice.test.mjs kernel/test/understanding-review.test.mjs test/practice-applicability.test.mjs
node --import ../proposal/evidence/2026-12-23-intent-ui/retrieval/first-replay.mjs --test --test-reporter=spec kernel/test/product-review-pipeline.test.mjs
node --test --test-reporter=spec kernel/test/product-review-pipeline.test.mjs
```

本次只做离线检索和相关回归。未读保留组，未使用密钥、外部服务或真实模型，未启动第二波 D。未改首测输入、知识原件、版本与摘要，未改管线或试用层。未执行全量 `npm test`。
