# K9 回执 · 独立预期与三方对照

2026-12-21 · `kernel/K9` · Windows / Node.js 24.15.0 / Chrome 1440×900、1280×800

[方案 §5](../../plans/2026-12-21-kernel-and-board-ladder.md)的硬性反例命中。故意删去作者例外和对应自测后，契约自测仍通过 18/18 步，模型通过独立调用找出 4 个场景的 6 处漏读。修正一次契约后，同一份独立预期通过 9/9。L0–L5 冻结检查全部通过。**全新实发的 L0–L3 独立场景为 28/29**，修正拒绝格式校验后单独复测 L2，再用归档回复重放为 37/37。两次成绩分列如下。

## 反例与判定

- [反例脚本](../../../code/kernel/ladder/expectation-check.mjs)从 L2 的 `feed.where` 去掉作者分支，同步去掉作者的两步查询。[故障契约](counterexample/contract-before-alignment.json)与[自测](counterexample/replay-before-alignment.json)均有效。独立调用只收到[原话与公开签名](counterexample/expectation-input.json)，[原始预期](counterexample/raw/01.txt)在隔离内存库首次通过 5/9。`student_pending_visibility_then_approval` 第 2 步引用「作者自己能看到待审的」，`stu-a` 发出 `notice` 后应在 `feed` 读到编号 1、状态 `pending`，实测 `rows=[]`。详见[首次对照](counterexample/comparison-1.json)和[实测](counterexample/observations-1.json)。[一次契约修正](counterexample/raw/02.txt)后，系统原样重放[独立预期](counterexample/expectations.json)，[9 个场景共 47 步通过](counterexample/comparison.json)。
- [生成器](../../../code/kernel/gen/expectation.mjs)按白名单收集已采用版本和本轮的原话、已确认问答及公开签名。核对 12 份 `expectation-input.json`，均无规则实现、契约自测、候选自述或试用数据。预期与实测分文件保存。预期格式错只带公开格式诊断重试一次。语义分歧按原话和失败步骤修一次契约，修订无效或改变公开签名时保留原候选及分歧。`rdl-k/1`、冻结检查、计分和预算未改。
- [Studio 模拟记录](studio/summary.json)与[1440×900 截图](studio/disagreement.png)使用故障契约、首个独立场景前三步和手写页面，模拟 4 条回复，故意让修正后仍漏读。真实 Chrome 刷新、展开项目理解、打开并关闭导出审阅后，分歧仍在，新增调用为 0。另有 [1280×800 浏览器用例](../../../code/kernel/test/studio.browser.mjs)和[版本测试](../../../code/kernel/test/studio.test.mjs)覆盖预览、放弃、采用、重启和历史。导出只带通过的独立场景和相关依据，若仍有分歧，[随包验收](../../../code/kernel/export/acceptance.mjs)执行通过项后以 `UNRESOLVED_RULES` 非零退出。

## 实发与失败记录

| 批次 | 输入和结果 | 实发调用 / token | 其中 expectation 调用 / token |
| --- | --- | ---: | ---: |
| [counterexample](counterexample/usage.jsonl) | 故障夹具，实发预期与契约修正 | 2 / 26,754 | 1 / 11,019 |
| [independent](independent/usage.jsonl) | K6 归档候选，L0 预期两次格式错误后停止 | 2 / 7,522 | 2 / 7,522 |
| [independent-2](independent-2/usage.jsonl) | K6、K8 归档候选，实发预期，含一次重试 | 6 / 64,788 | 6 / 64,788 |
| [live](live/usage.jsonl) | L0–L3 全新生成，产品 14 次 125,592 token，绑定 4 次 13,757 token | 18 / 139,349 | 4 / 35,235 |
| [syntax](syntax/usage.jsonl) | 保留 live 的 L2 首次输入与回复，仅实发一次预期重试 | 1 / 16,160 | 1 / 16,160 |
| 五批合计 | 每批各自限制 20 次、400,000 token，均未超限 | 29 / 254,573 | 14 / 134,724 |

`deepseek-flash` 实发合计产品 25 次 240,816 token，绑定 4 次 13,757 token。`stage=expectation` 均计入产品，14 次含 3 次重试，输入 11,620、输出 123,104，其中思考 87,226 已含在输出中，调用耗时合计 468,414 ms。模拟和归档不计入实发。

1. `independent` 的 L0 [首次](independent/raw/01.txt)多写 `expect.rule` 且虚构 `admin`，[第二次](independent/raw/02.txt)仍用未声明角色，报 `EXPECTATION_INVALID`。补充公开角色和格式诊断后在新目录重跑。`independent-2` 的 L2 [第 3 场景第 1 步](independent-2/raw/03.txt)仍虚构角色，[重试](independent-2/raw/04.txt)成功。[五份候选](independent-2/summary.json)哈希不变，L0、L1、L2、L3、L5 分别通过 2、6、11、12、11 个独立场景，共 42/42、160 步。
2. [live](live/summary.json) 的 L0 [首次契约](live/raw/02.txt)在 `rejections.actor` 使用未声明角色，[一次修正](live/raw/03.txt)通过。四级契约 4/4 通过，冻结检查依次 6/6、9/9、17/17、41/41，Chrome 冒烟 4/4，独立预期依次 3/3、9/9、6/7、10/10。L2 [独立回复](live/raw/12.txt)中 `post_validation_and_nonmember_access` 第 1 步缺少必填输入，误期望 `denied/TYPE`，实测 `invalid/TYPE`。[契约修正](live/raw/13.txt)后[分歧仍在](live/L2/comparison.json)，原证据保留。
3. 将上述状态码组合归为预期格式错误。固定 [L2 候选](live/raw/11.txt)和[输入](live/L2/expectation-input.json)，[预期重试](syntax/raw/01.txt)后[通过 15/15、58 步](syntax/summary.json)，未再改契约。[归档重放](replay.json)在原 18 条回复中用这次重试替换原第 13 次契约修正，核对 `diffRules` 无变化、独立输入及调用顺序一致。独立场景 37/37、冻结检查 73/73、桌面 4/4，新增实发 0 次。未再从零实发第二轮整梯。

## L4、L5 与回归

- [L4 实测](delivery/summary.json)通过 22/22。Studio 使用 K6 的 8 条与 K9 的 5 条归档回复复现 V1–V4。[审阅](delivery/review.png)、返回、确认导出均 0 次调用。关闭 Studio 后在仓库外启动，初始业务 0 行，四账号、HTTP、[Chrome](delivery/after-approval.png)、重启、备份及恢复通过。随包自测 9 场景 30 步、通用协议 18 项、独立场景 12 个 39 步经 HTTP 通过，正式库不变。
- [L5 实测](upgrade/summary.json)通过 9/9。按 24 份摘要重建 K7 原包，使用 K8 `integrated` 归档和同一契约哈希的 K9 预期。200 行与 4 个账号迁移，180 条逐条核对，原待审通过 1 条后余 19 条，新编号 201、202。[修订前](upgrade/reader-before.png)与[通过后](upgrade/reader-after.png)核对保密，六种切换拒绝均保护原库。随包自测 11 场景 48 步、通用协议 22 项、独立场景 11 个 66 步经 HTTP 通过。L4、L5 均无新模型调用。脚本点击、采用、导出及升级只作技术验收，无真人批准。
- 在 `code/` 串行运行 `npm run test:kernel` 236/236，`npm run test:browser` 17/17，`npm test` 2,345 通过、0 失败、1 跳过。Windows 不允许创建合成文件符号链接，相关既有用例未执行。[定向测试](../../../code/kernel/test/expectation.test.mjs)覆盖语法修复、重试计费、共享预算停止、反例归档和未对齐保留。

从仓库根目录复验时为 `$out` 选择新的空目录。前三条 `node` 命令重放已提交的归档，后四条会产生模型费用。`independent` 与 `independent-2` 使用同一命令，后者在改进诊断后换目录重跑。`syntax` 实验的临时脚本已整理为 `expectation-syntax.mjs`，固定读取本回执的 `live` 输入，已用归档离线核对输出。

```powershell
$out = 'tmp/k9-repeat'
New-Item -ItemType Directory -Path $out
node code/kernel/ladder/expectation-replay.mjs "$out/replay.json"
node code/kernel/ladder/run.mjs --suite board --to L4 --out "$out/delivery"
node code/kernel/ladder/run.mjs --suite board --to L5 --archive proposal/evidence/2026-12-21-K8/integrated --out "$out/upgrade"

node code/kernel/ladder/expectation-check.mjs "$out/counterexample"
node code/kernel/ladder/expectation-archive.mjs "$out/independent-2"
node code/kernel/ladder/run.mjs --suite board --to L3 --runs 1 --out "$out/live"
node code/kernel/ladder/expectation-syntax.mjs "$out/syntax"
```
