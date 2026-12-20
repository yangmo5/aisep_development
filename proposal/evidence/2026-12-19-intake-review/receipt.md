# 为什么只做了半个原型，试用检查仍然能过

2026 年 12 月 19 日 · [最初的公开用例与边界](../../plans/2026-12-19-prototype-refactor.md) · [Gemini 原始审查](neon.md) · [DeepSeek 原始回答](live.json) · [交接内容](handoff.json) · [隔离试用结果](outcomes.json)

**结论**　当前快捷入口能识别有效的预约和计算，却缺少把同一笔预约接到结账的方式。模型同时提交两项时，入口转完整分析。只提交其中一项时，入口却可能直接提供试用，连遗漏了哪一项都没标出来。这个问题出现在生成业务动作时，早于右侧渲染。

## 先固定用户说了什么

这是公开开发题。模拟用户首句为「我想做个共享琴房的小工具，能约时间，离开时结账。」模型问「离开时按什么依据结算？」脚本按事先写明的事实回答「按实际使用时长，每半小时 20 元，不足半小时算半小时，给下一个人留 5 分钟打扫，打扫不计费。」没有把期望金额或测试时间发给模型。

以同一个预约标识办完这件事，才能证明需求得到了实现。预约时长和实际使用时长可能不同。使用 30 分钟应收 20 元，31 分钟应收 40 元。14:31 离开，14:35 同房不能接下一位，14:36 才可接。五分钟清扫只影响下一次使用。仅手动输入分钟计算金额，不能证明账单归属于这次使用。

## 同一份模型输出，改变一个条件

| 给入口的结果 | 直接观察 | 还缺什么 |
| --- | --- | --- |
| [真实两轮](live.json)同时给出预约和试算 | `gapMinutes = 5`、`ceil(actual/30)*20` 都有。快捷入口返回 `unrepresented`，转完整分析 | 两份声明没有共用的预约编号、实际离场事件和结账动作。未继续测完整分析 |
| 只删去计算，保留预约 | `open-clarified-reserve` 安装为可试原型。唯一动作是 `reserve`。唯一示例通过。中栏仅说明预约间隔 | 没有结账动作或金额字段。没有提示结账尚未实现 |
| 只删去预约，保留计算 | `open-clarified-calc` 同样安装为可试原型。唯一示例通过。把 30、31 分别输入当前计算函数，得到 20、40 元 | 没有排期和离场动作。需重新输入时长，无法确定对应预约 |
| 换成真正只需预约、只需计算的用户 | `control-reserve` 和 `control-calc` 各自得到相应的能力 | 这样的单项需求应保持轻量，无需引入额外确认 |

后面三行使用[固定返回](reproduce.mjs)启动本机临时 Studio。两个删项试验中的两次模型请求内容均与真实调用逐次匹配，`sameRequestAsLive` 都是 `true`。比较的是消息数组的散列，未对传输参数和提供方内部执行做等同假设。只有第一行由 DeepSeek 实际生成。删项是人为制造的对照，不能据此计算模型漏项概率。

[实际试用](outcomes.json)里，保留预约时，先录入 A 室 14:00 至 14:31。14:35 再约 A 室被拒，数据未变，同一时刻 B 室可约。14:36 A 室可约，回读一致。这里把 14:31 填作预约结束，仅验证间隔逻辑。当前试用里没有单独的实际离场操作。金额使用工作版里的真实公式求值，未写入关联账单。两组结果都只有一个示例，`independent` 为 `false`，`businessCheck` 为 `null`。`1/1` 是服务端的示例回放计数，不能解读为系统已经宣称全部业务验收通过。

## 代码为何产生这个结果

1. **组合在编译前中断。** [统一入口](../../../code/agent-v1/server/core/unified-intake.mjs)第 414–425、443–446 行要求这里的试算和预约分别作为唯一顶层声明。若两项并列，先到试算分支，因多键被拒。把计费简单塞进预约也过不了[预约字段检查](../../../code/agent-v1/server/requirements/space/surface.mjs)第 21–43 行。`collection` 可附带部分展示能力，工作区也能表示父子记录，不能把所有声明都说成只支持单个动作。
2. **交接保留了话，没带过去两份可复用的结果。** [快速分析](../../../code/agent-v1/server/core/collection-intake.mjs)第 134–138、177–192、211–230 行将失败原因概括为 `unrepresented`。同一回复[离线再跑](handoff.json)时看到原话、回答和来源仍在。`shortcut` 的 `fields`、`interactions` 为空，没有预约声明、公式或未绑定的关系。完整分析有机会根据原话重新完成，实际结果未知。
3. **漏项没有变成一条待办。** [覆盖检查](../../../code/agent-v1/server/core/unified-intake.mjs)第 267–274 行只对 `workspace` 和 `collection` 核对列出的六类要求。预约和试算在这里直接返回真。另有针对特定表达的检查，但[原句提取](../../../code/agent-v1/server/requirements/space/hci/business-claims.mjs)在本例得到了空数组。[候选审查](../../../code/agent-v1/server/core/collection-intake.mjs)第 227–231 行复用已通过的校验和草稿散列，明确标记 `semanticAudit:false`。
4. **回放和显示都围绕已生成的部分。** [预约生成器](../../../code/agent-v1/server/core/allocation-draft.mjs)第 91–105 行自行生成预约与冲突示例。[试用状态](../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs)第 569–575 行从回放读出状态，独立业务检查另列。[当前理解](../../../code/agent-v1/ui/studio/trial-guide.js)和[试用页面](../../../code/agent-v1/ui/studio/business-prototype.js)都能忠实反映一份不完整的工作版。增加第二张页面也不会自动产生共用记录。

## 独立复查和反例

- **Gemini 有一项判断不成立。** 它据片段推测二轮回答没有进编译器。[对话来源组装](../../../code/agent-v1/server/requirements/space/hci/conversation.mjs)第 348–365、835 行会合并首句与回答。两轮 HTTP 回放里原文确实保留，`open-clarified-expand` 再展开一次时也带着回答。把回答中的「留」改成「留出」，即使返回缺省间隔，仍能从第二轮文字恢复五分钟。具体缺口在后续表达与核对。每半小时收费也不能直接解释为只许预约半小时的整数倍。
- **独立改变一句话。** 仅在模型没有填 `gapMinutes` 时，`open-omitted-gap` 的「留 5 分钟打扫」允许 14:35 写入，`open-reworded-gap` 的「留出 5 分钟打扫」拒绝同一笔。[解析函数](../../../code/agent-v1/server/core/allocation-draft.mjs)第 26–30、62–65 行可解释差异。真实模型此次已给五分钟。更早[研讨间真实返回](../2026-12-19-decisions/held-candidate/6.json)在当前程序回放也正确拒绝了紧接的一场。
- **另一行业也有同类遗漏。** `open-print` 人为只给出打印店三步状态。服务正确拒绝跳步，随后按顺序走到「取走」。回读没有实际页数或每页两元对应的应收金额。此项只检验系统能否发现给定的遗漏。
- **底层已有跨动作的正例。** [按天租赁](../../../code/agent-v1/server/core/occupancy-draft.mjs)第 20–50 行已用订单号关联消费、付款与结清。对应[定向测试](daily.log)通过。这里按日期和现有押金规则计算，缺少琴房的分钟计费，不能照搬。尚无根据判定 RDL 不能表达该关系，也没有证明所有转完整分析的请求都失败。

## 计量、复现与边界

[Gemini 代码审查](neon.json)使用 `gemini-4-neon-xhigh`，项目根目录启动，单轮 49,469 token，CLI 报告约 182 秒。审阅材料为[代码片段和用例](request.txt)，未让它改代码。原始意见保留，采纳范围以上述本地复验为准。DeepSeek Flash high 在 `open` 入口调用 2 次，3,277 + 6,155 = 9,432 token，共约 28.3 秒，无重试。该时间截至交接，不是拿到可用原型的时间。

12 组 HTTP 复现、10 个直接入口对照均无额外在线模型调用。调用了真实服务、项目理解生成函数和试用读写，未用浏览器截图或真人验收。临时项目已清理。未修改产品代码、默认入口和已有项目，未执行正式应用构建。[相关已有测试](targeted.log)通过 50 项，另测按天租赁 1 项通过。此处只做根因审查，没有全量重跑。

在项目根目录用下列命令离线复查。两个 JSON 输出都需使用未占用的文件名。复现脚本的断言描述本版行为，修复后应另用完整业务结果判定。

```powershell
$dir = 'proposal/evidence/2026-12-19-intake-review'
node "$dir/probe.mjs" --replay tmp/check-intake-handoff.json
node "$dir/reproduce.mjs" tmp/check-intake-trials.json
node --test code/agent-v1/tests/open-decisions.test.mjs code/agent-v1/tests/allocation-trial.test.mjs code/agent-v1/tests/worksheet-intake.test.mjs code/agent-v1/tests/business-claims.test.mjs
node --test --test-name-pattern='daily rental charges' code/agent-v1/tests/front-desk.test.mjs
```
