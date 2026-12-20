正在等待两组定向回归测试（`open-decisions` 等 7 个文件与 `collection-prototype` 等 4 个文件）完成，结果返回后继续收尾检查并汇报。
第一批定向回归测试已全部通过（63/63），正在等待第二批（`collection-prototype`、`keyed-handoff`、`flow-prototype`、`front-desk`）完成。
**执行者推理等级说明**  
在当前 Orchestrator (Neon) 规划/执行模式中，`exit_plan_mode` 会自动交由系统执行模型接管，**不提供**将执行者显式指定为 `gemini-4-neon-high` 的参数，因此实际无法指定执行者的模型/推理等级。

### 实际变更文件（仅限 `code/agent-v1/{server,ui,tests}`）

新增（6）：
- [rule-expression.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/rule-expression.mjs)：有界、无 JS 执行的声明式表达式解析器（安全整数运算、短路逻辑、`let` 展开与环检测、变量防遮蔽、集合操作、危险标识符拦截、`eq` 方向归一化）。
- [composable-draft.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/composable-draft.mjs)：通用 `{"rules": {...}}` → 原生 AISEP-RDL 草稿编译器（表/实体/查询/命令/原子多行 `update`、跨记录 `invariants`、短路 `checks` 与首错 `notices`、示例 `examples`、`input.ref` 存在性校验）。
- [coverage-audit.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/coverage-audit.mjs)：无行业词的结构化覆盖审查与片段提取（`computation` / `schedule-conflict` / `lifecycle-action` / `ordered-transitions` / `multi-record-atomic` / `linked-operations`）。
- [composable-change.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/composable-change.mjs)：`space.llm.rules` 的后续规则修改预览与采用（复用 `linked-display` 预览/采用与 `carryTrial` 数据保留）。
- [arithmetic-v2.test.mjs](file:///E:/AISEP_New/code/agent-v1/tests/arithmetic-v2.test.mjs)：安全整数新算子与 `worksheet.mjs` / 脚手架运行时一致性测试。
- [composable-rules.test.mjs](file:///E:/AISEP_New/code/agent-v1/tests/composable-rules.test.mjs)：琴房预约结账、打印取件计费、双向调班跨记录不变量与改规、单项对照、半成品拦截与无损交接、安全拒绝、默认/open 模式端到端测试。

修改（14）：
- [value-language-v2.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/value-language-v2.mjs)：扩展 `divFloor`、`divCeil`、`mod`、`min`、`max`、导出 `dividedIntegerUnit`，BigInt 精确求值与除零 `DIVISION_BY_ZERO`。
- [draft-schema.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/drafting/draft-schema.mjs)：同步注册上述算子与量纲校验，表达式节点上限从 `512` 提到 `2048`。
- [application-scaffold-seeder.mjs](file:///E:/AISEP_New/code/agent-v1/server/harness/application-scaffold-seeder.mjs)：生成的便携应用运行时同步使用 BigInt 同语义算子；约束违背时若无动作拒绝提示则回退返回 `constraint.text`。
- [allocation-draft.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/allocation-draft.mjs)：`gapMinutes` 兼容「留 N 分钟打扫/清扫/缓冲」等措辞。
- [collection-intake.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/collection-intake.mjs)：接入 `auditCoverage` 与 `extractShortcutFragments`；在编译前异常及审查未过时均保留 `shortcut.answers` / `fragments` / `missing`；`reviewCandidate` 明确标 `independentVerification: false` 与 `coverageAudit`。
- [unified-intake.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/unified-intake.mjs)：在默认 `unified`、`open` 和 `expanded` 提示词中加入通用 `rulesGuide`，编译 `result.rules`，在 `covered` 中对全部 space 执行 `auditCoverage`。
- [coordinator-v2.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/agents/workflow/v2/coordinator-v2.mjs)：在 `draft` 与 `intake` 两路均透传 `shortcut` 并注入 `dynamic.unverifiedShortcut`。
- [trial-flow.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/trial-flow.mjs)：`trialOperation` 传入 `includeConstraintFailures: true` 并在无动作提示时回填 `constraint.text`；自声明示例回放显式标 `origin: 'declared-example'`、`independent: false`。
- [linked-records.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/linked-records.mjs)：支持 `space.llm.rules` 多表投影，并新增 `inputPickers`（将未绑定为单行按钮的 `ref` 输入映射到对应表查询）。
- [prototype-trials.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/prototype-trials.mjs)：`space.llm.rules` 自动 ID 托管、输出 `composableRules: true`、把不变量与拒绝提示投影进 `businessRules`、`forkWorkingTrial` 允许 `space.llm.rules` 预览分叉。
- [linked-display-change.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/linked-display-change.mjs)：接入 `composable` 规则变更的预览与采用。
- [linked-records.js](file:///E:/AISEP_New/code/agent-v1/ui/studio/linked-records.js)：对 `pickers` 中的外键输入渲染基于稳定业务键的下拉选择器。
- [trial-guide.js](file:///E:/AISEP_New/code/agent-v1/ui/studio/trial-guide.js)：展示 `invariant` / `guard` 规则，并在仅有声明示例且无独立核对时明确提示「尚未独立核对业务结果」。
- [linked-display.js](file:///E:/AISEP_New/code/agent-v1/ui/shared/linked-display.js)：对 `data.composableRules === true` 的非提问/非采用指令返回 `'composable'`。

### 模型如何使用 `{"rules": {...}}`（最简通用示例）

```json
{
  "rules": {
    "title": "记录流转与结算",
    "summary": "登记条目，满足条件后原子更新状态并计算结果。",
    "tables": [
      {
        "key": "items",
        "label": "条目",
        "fields": [
          {"key": "units", "label": "数量", "type": "integer", "default": 0},
          {"key": "amount", "label": "金额", "type": "integer", "default": 0},
          {"key": "done", "label": "已完成", "type": "bool", "default": false}
        ]
      }
    ],
    "actions": [
      {
        "key": "create",
        "label": "登记",
        "inputs": [{"key": "units", "label": "数量", "type": "integer", "min": 1}],
        "effects": [{"op": "insert", "table": "items", "values": {"units": "units"}}]
      },
      {
        "key": "finish",
        "label": "完成结算",
        "inputs": [
          {"key": "itemId", "label": "条目", "type": "text", "ref": "items"},
          {"key": "actual", "label": "实计数量", "type": "integer", "min": 1}
        ],
        "let": {"target": "find(items, r => r.id == itemId)"},
        "checks": [{"when": "!target.done", "message": "已完成，不能重复结算。"}],
        "effects": [
          {
            "op": "update",
            "table": "items",
            "where": "id == itemId",
            "set": {"units": "actual", "amount": "divCeil(actual, 10) * 5", "done": true}
          }
        ]
      }
    ],
    "invariants": [
      {"key": "nonNegative", "label": "金额不能为负", "when": "every(items, r => r.amount >= 0)"}
    ],
    "examples": [
      {
        "name": "登记后结算并拒绝重复",
        "steps": [
          {"action": "create", "input": {"id": "i1", "units": 8}, "expect": "allowed"},
          {"action": "finish", "input": {"itemId": "i1", "actual": 11}, "expect": "allowed"},
          {"action": "finish", "input": {"itemId": "i1", "actual": 5}, "expect": "denied"}
        ]
      }
    ]
  }
}
```

多记录原子交换在同一张表上使用 `cases: [{when, set}, ...]`；所有 `set` 均基于操作前状态计算。

### 已跑结果（离线定向测试，均退出码 `0`）

1. `node --test code/agent-v1/tests/arithmetic-v2.test.mjs code/agent-v1/tests/composable-rules.test.mjs` → **13 通过 / 0 失败 / 0 跳过**
2. `node --test code/agent-v1/tests/open-decisions.test.mjs code/agent-v1/tests/allocation-trial.test.mjs code/agent-v1/tests/worksheet-intake.test.mjs code/agent-v1/tests/business-claims.test.mjs code/agent-v1/tests/unified-intake.test.mjs code/agent-v1/tests/unified-resolved.test.mjs code/agent-v1/tests/requirements-text-length.test.mjs` → **63 通过 / 0 失败 / 0 跳过**
3. `node --test code/agent-v1/tests/collection-prototype.test.mjs code/agent-v1/tests/keyed-handoff.test.mjs code/agent-v1/tests/flow-prototype.test.mjs code/agent-v1/tests/front-desk.test.mjs` → **53 通过 / 0 失败 / 0 跳过**

### 局限

- 全量测试、真实模型实测（原版完整分析 vs 快捷入口）、独立盲测及桌面浏览器实操未在此轮执行，交由 Codex 继续验证。
- `rules` 表达式层采用精确安全整数（含 `divFloor`/`divCeil`/`mod`/`min`/`max`）；有理数/小数试算仍走 `worksheet` 或以最小整数单位表达。
- `coverage-audit.mjs` 是确定性结构缺口检查，不等同于完整语义证明；`reviewCandidate` 仍如实标注 `semanticAudit: false` 与 `independentVerification: false`。
- `arithmetic-v2.test.mjs` 对脚手架求值器做的是语义镜像对照与源码关键字校验，未运行完整应用构建或启动外部服务。
