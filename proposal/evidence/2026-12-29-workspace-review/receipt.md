# 工作区文档事实核对回执

2026 年 12 月 29 日核对 `50e1bd26`。核对时 HEAD 为该提交，相关代码、论文和历史数据与提交一致。根目录 `AGENTS.md` 已有工作区改动。

[论文](../../../paper/AISEP.pdf) §3.2 的依据是按用户请求检索、按项目证据调整指导，用户原话和澄清回答确立业务政策。缺少依据的模板推荐规则仍需澄清。下面的指导文本对照用于检查这一边界，不代表最终产品已经出错。

## 上轮验证的可追溯事实

下列记录摘自上轮隔离验证的临时回执。本次未重跑这组测试。

- `50e1bd26` 的最终隔离非浏览器回归为 **1225/1225**（根级及 Kernel 1123，Studio 102），Vite 构建成功。没有浏览器验收或真实模型调用。[旧版短句报告](../2026-12-29-short-prompt-stability/report.md)所列的 1270/1270 属于较早提交的记录，不能直接当作本提交的结果。
- 隔离数据目录的启动冒烟中，首页、健康检查和空项目列表均返回成功。这不验证本机私有配置或真实工作台数据。
- 前两轮的隔离设置未覆盖部分子进程，这些进程自动加载了本机项目配置。配置内容未展示或修改，相关测试断言没有模型调用。之后补上子进程护栏。一次中途全量运行有两项失败，其中 `preview-chain` 与临时护栏有关，`P0-3` 的 Windows 子进程退出原因未确定。两项定向复跑通过后，再跑出上述 1225/1225。不能仅凭复跑通过认定未知退出原因已查明。
- 历史[评分脚本](../2026-12-22-scoring/checks.mjs)在上轮运行时首先因缺失 `semantic-live.mjs` 而退出。本次检查提交树确认该文件和脚本还引用的 `semantic-check.mjs` 均已不存在，运行时并未走到第二个导入。

## 指导文本独立离线对照

在仓库根目录 PowerShell 执行以下命令。调用的是[指导包组装](../../../code/server/knowledge/guidance-pack.mjs)及[契约、验收格式化函数](../../../code/kernel/gen/guidance-prompt.mjs)，未传项目目录、历史规格或工作台数据。

```powershell
$env:NODE_OPTIONS = ''
$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
@'
import { assembleGuidancePack } from './code/server/knowledge/guidance-pack.mjs';
import { formatContractGuidance, formatVerificationGuidance } from './code/kernel/gen/guidance-prompt.mjs';
const cases = {
  A: '我想做一个会议室预约工具。',
  B: '做个共享设备预约工具，每次固定 30 分钟，设备预约之间要留 10 分钟清洁。',
  C: '做个报销工具，员工提交后由老板直接付款，不需要主管和财务。',
};
for (const [name, text] of Object.entries(cases)) {
  const pack = assembleGuidancePack({ text, concepts: [], previous: null, spec: null });
  console.log(`\n${name} ${text}\n${formatContractGuidance(pack)}\n${formatVerificationGuidance(pack)}`);
}
'@ | node --input-type=module
```

输出的契约指导均按原话、实答、工程指导、默认补全排列优先级，验收指导也声明只作用于原话支持的承诺。下表摘录有业务影响的部分。

| 输入 | 契约指导与验收指导的关键输出 |
| --- | --- |
| A | 契约写「仅建会议室与预约两实体」「严格允许首尾相接」。验收要求首尾相接允许，取消限创建者或管理员。用户尚未明确这些细则。 |
| B | 契约仍写会议室、`roomId` 和「严格允许首尾相接」。验收也要求首尾相接允许。此处的相接规则与原话中同设备间隔 10 分钟清洁存在冲突，输出未落实该固定时长及清洁间隔。 |
| C | 契约要求 `employee/manager/finance` 三角色、禁止 `boss`，由主管审批后财务付款。验收同样要求三角色流转。这与原话要求老板直接付款、不需要主管和财务相冲突。 |

以上只比较这两个格式化函数返回的文本。未检查模型最终采用情况、生成规格、运行结果或其他阶段是否纠正冲突。

## 短句报告的分母与合计

按[报告](../2026-12-29-short-prompt-stability/report.md)指定的[S1–S3](../2026-12-29-short-prompt-stability/after-final-s1-s3-n10.json)、[S4](../2026-12-29-short-prompt-stability/after-final-s4-v2-n10.json)、[S5–S6](../2026-12-29-short-prompt-stability/after-final-s4-s6-n10.json)原始记录重新计数，六行严格 6/6 依次为 `9 + 10 + 9 + 7 + 10 + 9 = 54/60`，与报告总数 **54/60** 一致。构建成功 57/60。这 57 轮的断言为 **338/342**，也与报告一致。所核对的这些合计没有发现数值差异。这只是对历史记录计数，不验证历史调用来源或裁判本身是否充分。

## 本次局限

本次未运行全量测试、启动服务、浏览器验收或调用模型，也未重跑历史评分脚本。指导对照没有传入已有规格、项目适配或真实用户回答。核对过程没有修改产品代码或原始报告。

相应研究定义与证据范围见[案例与验收](../../docs/03-cases-and-acceptance.md)。
