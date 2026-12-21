# G2 开发集真实基线回执 · 2026-12-21

**12 题各独立运行 3 次，2/36 通过（5.56%），0/12 题三次全过。** 仅 D03 第 1 轮、D09 第 1 轮连续通过 L0 首轮与 L1 改口。29 轮首败于 L0，7 轮进入 L1，其中 5 轮失败。契约与独立预期合计占 28/34 次首败。全部 36 轮均有终态，未因预算或限流中断批次。

## 运行与计分

从已同步的 `main` / `origin/main` 提交 `269f85a7176415144f387a3ecf7e5bc4ada5adb4` 在 `kernel/G2` 运行。使用 Node.js 24.15.0、[开发集 v1](../../benchmarks/dev/2026-12-21-dev-v1.json) 和[原版评测器](../../../code/kernel/ladder/bench.mjs)。在仓库根目录对全新空输出目录执行一次，逐题逐轮从空项目开始，按题库提供的答题意图作答。

```powershell
node code/kernel/ladder/bench.mjs --set proposal/benchmarks/dev --runs 3 --out proposal/evidence/2026-12-21-G2/live
```

- 运行时间为 2026-12-21 21:53:54.345 至 23:15:09.523（UTC+08:00），进程墙钟 **4,875,178 ms**（81 分 15.178 秒）。写完汇总后退出码为 `1`，评测器在存在失败轮次时按此约定退出。
- 全部账本为 `mode=live`、`model=deepseek-flash`。使用运行器加载的真实模型配置。`NODE_PATH` 仅用于解析已有 Playwright。无模拟、归档代跑、人工干预或手工重跑。未修改代码、题库、预算或评分，未读取仓库外留出集。
- 每题每轮上限 20 次调用、400,000 token。单轮实际最多 10 次，计量完整的 34 轮中最高 142,080 token。未记录 `CALL_LIMIT`、`TOKEN_LIMIT` 或 HTTP 429。两次响应异常各终止所在轮，后续轮次继续。
- 以下 `live/` 路径以本回执所在目录为基准。原始产物原样保留在本地，Git 仅提交回执。`live/summary.json` 的 SHA-256 为 `25bf5757837269da5148ed2775f0363eb69ed8d20dab14f1669af510468aaab4`。

### 汇总指标

| `live/summary.json` 的 `overall` 字段 | 值 |
| --- | ---: |
| `singlePassRate` | 0.05555555555555555（5.56%） |
| `passedRuns / totalRuns` | 2 / 36 |
| `threeRunPassRate` | 0（0%） |
| `threeRunPassedTopics / topics` | 0 / 12 |
| `ms`（36 轮耗时之和） | 4,874,970 |

每个失败轮次只计首次失败的关卡和层级。按运行顺序的首项为 D01 第 1 轮 L0 契约层。`overall.failureCounts` 共 34 次。

| 层级 | 提问 `question` | 契约 `contract` | 独立预期 `expectation` | 界面 `ui` | 绑定 `binding` | 检查 `check` | 浏览器 `browser` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 首败次数 | 0 | 18 | 10 | 0 | 5 | 1 | 0 |

零首败受前序淘汰影响。15 个关卡留下 `ui-check.json`（12 次界面生成、3 次复用），实际到达桌面浏览器冒烟的 9 个关卡均通过（L0 有 7 个、L1 有 2 个）。

### 调用、重试与耗时

按 36 份 `usage.jsonl` 的 `event=call` 统计，151 次真实请求中有 149 次返回可计量用量及原文。2 条 `event=stop` 不重复计数。`retry=1` 表示管线内置修复，含独立预期要求的契约再对齐，已计入调用总数。模型客户端网络自动重试上限为 0。下表按组、阶段、关卡和重试分别拆分同一批请求，各维度不可累加。

| 维度 | 项目 | calls | 其中修复 | tokens | 已知 token | 用量缺失次数 | 调用耗时 ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 总计 | 所有真实调用 | 151 | 38 | 未知 | 1,826,601 | 2 | 4,837,989 |
| 分组 | 产品 `product` | 136 | 38 | 未知 | 1,751,714 | 1 | 4,460,468 |
| 分组 | 评测 `binding` | 15 | 0 | 未知 | 74,887 | 1 | 377,521 |
| 阶段 | `contract` | 90 | 29 | 1,169,969 | 1,169,969 | 0 | 2,355,834 |
| 阶段 | `question` | 0 | 0 | 0 | 0 | 0 | 0 |
| 阶段 | `expectation` | 34 | 9 | 未知 | 503,548 | 1 | 1,967,596 |
| 阶段 | `ui` | 12 | 0 | 78,197 | 78,197 | 0 | 137,038 |
| 阶段 | `binding` | 15 | 0 | 未知 | 74,887 | 1 | 377,521 |
| 关卡 | L0 | 126 | 32 | 未知 | 1,460,780 | 2 | 3,920,645 |
| 关卡 | L1 | 25 | 6 | 365,821 | 365,821 | 0 | 917,344 |
| 重试 | 首次及正常后续 `retry=0` | 113 | 0 | 未知 | 1,169,258 | 2 | 3,429,148 |
| 重试 | 内置修复 `retry=1` | 38 | 38 | 657,343 | 657,343 | 0 | 1,408,841 |

已知 token 包括输入 582,793、输出 1,243,808，输出中含思考 838,395。总量 `overall.tokens=null`，`knownTokens` 仅为已知小计。模型耗时与各轮总耗时差 36,981 ms。18 轮 L0 实际发生提问，首轮问题卡由 `contract` 调用返回，`question` 只记录问题卡修复。检查和浏览器冒烟不单独调用模型。

| 异常位置 | 账本记录 | 耗时 | 影响 |
| --- | --- | ---: | --- |
| `live/D04/run-2/usage.jsonl` | L0 绑定，第 5 次调用，`MODEL_ERROR`，HTTP 200 / `bad-response` | 120,029 ms | 本轮已知 32,155 token，末次用量与原文缺失 |
| `live/D09/run-2/usage.jsonl` | L0 独立预期，第 2 次调用，`MODEL_ERROR`，HTTP 200 / `bad-response` | 60,124 ms | 本轮已知 8,552 token，末次用量与原文缺失 |

这两次都是 `retry=0`。客户端未得到可用的模型响应，现有证据无法确定上游原因或实际计费量。两轮均保留在分母及各自首败层中。

## 逐题结果

每格给出通过或首次失败的关卡、层级、终止码和摘要。`预期` 指独立预期层，箭头从预期指向实测。通过格列出两关的独立检查数。最后一列为三轮合计，调用数后的括号内是修复次数，星号标明 token 总量未知、仅列已知小计。

| 题目 | 第 1 轮 | 第 2 轮 | 第 3 轮 | 调用（修复） / token / ms |
| --- | --- | --- | --- | ---: |
| D01 健身训练 | L0 契约 `CONTRACT_INVALID`，`actionNonEmpty` 无当前行 | L0 契约 `CONTRACT_INVALID`，`actionNotEmpty` 无当前行 | L0 契约 `CONTRACT_INVALID`，`validWorkout` 无当前行 | 6（3） / 83,494 / 231,820 |
| D02 家庭储物 | L0 绑定 `BINDING_INVALID`，对象名写成「物品」 | L0 绑定 `BINDING_INVALID`，缺「收纳物品」映射 | L0 绑定 `BINDING_INVALID`，仍只映射「物品」 | 16（1） / 127,865 / 382,581 |
| D03 零星采购 | **通过**，L0 13/13，L1 8/8 | L0 契约 `CONTRACT_INVALID`，`validRequestContent` 无当前行 | L0 预期 `EXPECTATION_INVALID`，场景 2 步 7 用小数预算 10.5，且 `denied` 配 `TYPE` | 13（3） / 131,659 / 380,086 |
| D04 门店调休 | L1 绑定 `BINDING_INVALID`，将本关未用的 `explanation` 列为歧义 | L0 绑定 `MODEL_ERROR`，HTTP 200 / `bad-response` | L0 预期 `EXPECTATION_MISMATCH`，空说明 `TYPE` → `GUARD` | 21（5） / 205,809\* / 671,574 |
| D05 场地预订 | L0 契约 `CONTRACT_INVALID`，`sum` 把 `partySize` 放在条件位 | L0 预期 `EXPECTATION_MISMATCH`，重复取消 `GUARD` → `TARGET` | L0 契约 `CONTRACT_INVALID`，`sum` 数值位为字符串 `people` | 8（4） / 141,049 / 307,017 |
| D06 耗材申领 | L0 契约 `CONTRACT_INVALID`，`sum` 把行数值放在条件前 | L0 契约 `CONTRACT_INVALID`，`sum` 条件位为 `boxes` | L0 契约 `CONTRACT_INVALID`，`sum` 再次把 `boxes` 放在条件位 | 9（3） / 109,218 / 200,047 |
| D07 甜品计价 | L0 契约 `CONTRACT_INVALID`，`cancelledPayableZero` 无当前行 | L1 检查 `LAYOUT_RESET`，新增 `pricingRule` 会清空 3 行，采用前停止 | L0 预期 `EXPECTATION_MISMATCH`，原价 0 时 `TYPE` → `GUARD` | 15（4） / 173,760 / 423,801 |
| D08 积分兑换 | L0 契约 `CONTRACT_INVALID`，`sum` 把字段名放在条件位 | L0 契约 `CONTRACT_INVALID`，`sum` 数值与过滤条件颠倒 | L0 契约 `CONTRACT_INVALID`，`sum` 条件位仍为字段名 | 9（3） / 125,215 / 273,303 |
| D09 晚餐预订 | **通过**，L0 14/14，L1 8/8 | L0 预期 `MODEL_ERROR`，HTTP 200 / `bad-response` | L0 预期 `EXPECTATION_MISMATCH`，份数 3 或 0 时 `GUARD` → `TYPE` | 12（1） / 120,125\* / 392,720 |
| D10 琴房排期 | L1 预期 `EXPECTATION_MISMATCH`，斜线日期 `GUARD` → `ok`，修复 `INTERFACE_CHANGED` | L0 契约 `GAPS`，将日期格式列为能力缺口 | L1 预期 `EXPECTATION_MISMATCH`，斜线日期 `GUARD` → `ok`，修复自测 `EXTERN_THROW` | 19（3） / 262,244 / 616,023 |
| D11 展位认购 | L0 契约 `CONTRACT_INVALID`，`sum` 缺独立过滤条件 | L0 契约 `CONTRACT_INVALID`，`sum` 只有实体和一个表达式 | L1 预期 `EXPECTATION_MISMATCH`，企业名为空时 `TYPE` → `GUARD` | 13（5） / 214,483 / 633,121 |
| D12 机时申请 | L0 契约 `CONTRACT_INVALID`，`$.commands[2].guard[0]` 多套一层数组 | L0 契约 `CONTRACT_INVALID`，`approve.guard` 的 `sum` 将 `fee` 数值放在条件前 | L0 预期 `EXPECTATION_INVALID`，场景 2 步 1 用小数机时 1.5 | 10（3） / 131,680 / 362,877 |

逐轮计分见 `live/<题号>/run-<轮号>/bench.json`，关卡明细和浏览器结果见同目录 `summary.json`，`usage.jsonl` 的 `output` 指向 `raw/NN.txt`。成功样本可查 `live/D03/run-1/L1/desktop.png`、`live/D09/run-1/L1/desktop.png`。D11 第 3 轮曾出现未声明角色，修复后最终首败取 `live/D11/run-3/L1/comparison.json` 中 `sc09_invalid_submit_inputs` 第 1 步。

## 跨题重复出现的五类失败

按每轮最终未解决的第一个阻断点归类，以下五类不重计，共覆盖 **27/34** 次失败。为定位契约路径，对 17 份 `contract-failure-2.json` 中的 `previousOutput` 逐一比对原文并只读调用仓库原有 `validateContract`。没有执行新一轮生成，也未改分。

1. **聚合表达式参数错误，11 轮、5 题。** D05 第 1、3 轮，D06 和 D08 各 3 轮，D11 第 1、2 轮，D12 第 2 轮。[表达式编译器](../../../code/kernel/runtime/expression.mjs) 需要 `sum` 依次接收实体、布尔过滤条件和数值表达式。生成结果把字段名或行数值放在过滤条件位、将字段名当作数值，或缺少一个参数。原文见 `live/D05/run-3/raw/02.txt`、`live/D06/run-1/raw/03.txt`、`live/D08/run-2/raw/03.txt`、`live/D11/run-1/raw/02.txt`、`live/D12/run-2/raw/03.txt`。这些错误都在内置修复后保留。
2. **全局不变量直接引用当前行，5 轮、3 题。** D01 全部、D03 第 2 轮、D07 第 1 轮。[契约校验器](../../../code/kernel/runtime/contract.mjs) 在无当前行的全局作用域编译 `invariants[].check`，生成结果直接读取 `row`。见 `live/D01/run-1/raw/02.txt`、`live/D03/run-2/raw/02.txt`、`live/D07/run-1/raw/02.txt`。上述两类共 16 轮中有 15 轮第一次诊断就只有 `TypeError: Invalid expression`，修复输入缺少定位路径，例如 `live/D06/run-1/L0/contract-failure-1.json` 与 `live/D01/run-1/L0/contract-failure-1.json`。这一点可从[管线](../../../code/kernel/gen/pipeline.mjs)保存的诊断核实，具体影响尚未做对照实验。
3. **同样拒绝，拒绝原因不一致，5 轮、5 题。** 输入类型、业务守卫、目标可见性在精确回放中对应不同错误码。D04、D07、D11 的空文本或零原价是 `TYPE` → `GUARD`，D09 份数越界方向相反，D05 重复取消是 `GUARD` → `TARGET`。见 `live/D04/run-3/L0/comparison.json`、`live/D05/run-2/L0/comparison.json`、`live/D07/run-3/L0/comparison.json`、`live/D09/run-3/L0/comparison.json`、`live/D11/run-3/L1/comparison.json`。这 5 轮均按分歧计失败，单凭该分歧不能推断发生了非法写入。
4. **绑定与本关检查所需的名称或范围不一致，4 轮、2 题。** D02 三次都用「物品」映射 `item`，题库列表按「收纳物品」查找，精确键缺失。D04 第 1 轮 L1 只查可见性、字段和通过动作，绑定却将提交说明的输入名标为歧义，触发[绑定校验](../../../code/kernel/ladder/bind.mjs)。见 `live/D02/run-1/L0/bindings.json`、`live/D02/run-2/L0/bindings.json`、`live/D02/run-3/L0/bindings.json`、`live/D04/run-1/L1/bindings.json`。另一次绑定层失败是上文的响应异常。
5. **独立预期的反例本身不符合场景格式，2 轮、2 题。** [场景值定义](../../../code/kernel/runtime/contract.schema.json) 不接受小数。D03 第 3 轮从预算 100.5 改为 10.5，D12 第 3 轮从机时 2.5 改为 1.5，修复前后都在场景校验时停止，尚未实测命令对这些输入的处理。见 `live/D03/run-3/L0/expectation-failure-2.json`、`live/D03/run-3/raw/03.txt`、`live/D12/run-3/L0/expectation-failure-2.json`、`live/D12/run-3/raw/04.txt`。

### 其余 7 次首败与限制

- D10 共 3 次。第 1、3 轮 L1 的独立预期要求拒绝 `2027/05/01`，实测均写入编号 1，随后查询可读。题面给出「格式如 2027-05-01」，严格排除其他格式是预期对示例的解释。见 `live/D10/run-1/L1/comparison.json`、`live/D10/run-3/L1/comparison.json` 和 `live/D10/run-3/L1/alignment-failure.json`。第 2 轮 L0 直接将该格式记入 `live/D10/run-2/L0/contract.json` 的 `gaps`。
- D07 第 2 轮新增枚举字段，`live/D07/run-2/L1/change.json` 记录 `layoutChanged=true`、`clearedRows=3`。预览在采用前停止，版本仍为 V1，未实际清空。D12 第 1 轮首先遇到守卫数组结构错误，见 `live/D12/run-1/L0/contract-failure-2.json`。同份输出也有 `sum` 错误，未重复计入第 1 类。
- D04、D09 各 1 次响应异常，位置及缺失用量列于上文。未补跑、未做单题修补或后续优化实验。以上结果只描述本版开发集和本次配置，留出集表现未测。
