# Render recovery 对照回执

日期为 2026-12-23。实验只在本目录运行，没有修改 Studio 默认档位、`pipeline`、`.env`、旧项目或历史归档，也没有提交或推送。

## 目的与边界

使用 task-first 冻结的 `lab-r2` 和 `points-r5` UI 输入，各实发一次 DeepSeek Flash。除推理开关外，保留原始 system/user 输入、模型、温度、`max_tokens: 32768`、检查、计量和真实 Chrome 复验标准。没有自动重试，已知 token 上限为 85,000。

两份冻结输入与原低档请求的指纹见 [plan.json](live/plan.json)。请求发送审计见 [claims](live/claims/)。

## 实际请求与计量解释

两次请求均实际发送了 `thinking: { type: "disabled" }`，没有发送 `reasoning_effort`。这由每个结果的 `sent` 字段和对应的 wire SHA 记录。原低档 wire SHA 仍保存在 `baselineWireSha256`，off wire SHA 只改变推理设置。

`usage.jsonl` 中的 `reasoningEffort` 是计量器在隔离包装前按原产品策略计算出的标签。`lab-r2` 仍记录 `high`，`points-r5` 仍记录 `low`，它们不是实际发送给供应商的设置。实际 wire 以 `sent.thinking` 和 `reasoningEffortSent: false` 为准。

| 项目 | 原低档归档 | 本轮 off | 本轮结果 |
| --- | ---: | ---: | --- |
| `lab-r2` token | 36,327 | 8,023 | 生成完整 HTML，UI 检查通过 |
| `lab-r2` 耗时 | 109,720 ms | 9,969 ms | 业务复验暴露权限视图问题和 9 次 CSP 违规 |
| `lab-r2` 推理 token | 32,768 | 0 | 返回 `completion_tokens_details.reasoning_tokens: 0` |
| `points-r5` token | 28,877 | 6,606 | HTML 完整，但被 `UI_RECORD_BINDING` 拒绝 |
| `points-r5` 耗时 | 78,301 ms | 5,552 ms | 诊断回放完成，但不能作为合格生成页 |
| 合计 | 65,204 | 14,629 | 两次均无自动重试 |

完整原始结果保存在 [summary.json](live/summary.json)，逐案结果在 [lab-r2/result.json](live/lab-r2/result.json) 和 [points-r5/result.json](live/points-r5/result.json)。

## `lab-r2` 结果

- 三个窗口尺寸 `480×712`、`760×800`、`1440×900` 都完成了真实 Chrome 回放。
- 管理员建立和修改记录、成员预约、重叠预约拒绝、相接时间成功、跨角色只读和刷新均完成了操作检查。
- 成员仍看到可提交的“新建仪器”表单，管理员仍看到可提交的“预约仪器”表单。内核直接拒绝了越权写入，但页面没有按身份隐藏或禁用表单。
- 三个尺寸均记录 9 条内联样式 CSP 违规。页面把 `style="margin-top:8px"` 写进 HTML，而隔离宿主禁止 style 属性。
- 页面没有 JavaScript page error，业务拒绝没有写入数据库，输入保留。

回放报告在 [browser-off-UpJDmc/lab-r2](browser-off-UpJDmc/lab-r2/)，其中 [1440 截图](browser-off-UpJDmc/lab-r2/1440/02-inventory-maintained.png)保留了实际画面。

## `points-r5` 结果

- 三个窗口尺寸都完成了首笔、右方先得分、10:10、11:10、左方终局、重开、右方 11 分终局、刷新和终局后拒绝写入。
- off 返回了完整 HTML，且没有 CSP 或 JavaScript 错误。
- 页面没有把 `Game` 查询返回的 `_id` 绑定到可见记录容器，因此被独立 UI 检查拒绝。浏览器回放只作为诊断证据，不能视为合格生成页面。
- 真实画面显示重复加分按钮在终局后仍占据最大视觉权重，重开按钮较弱。188.4 像素的位移发生在空库页的首分按钮切换为常态加分按钮时，左右加分操作同时向上移动，之后的重复加分位置保持稳定。
- 本轮生成页已正确显示左方和右方的终局结果，没有再出现“胜方：未定”占位文案。

回放报告在 [browser-off-SmnY7G/points-r5](browser-off-SmnY7G/points-r5/)，终局截图见 [左方终局](browser-off-SmnY7G/points-r5/1440/05-left-terminal.png)和[右方终局](browser-off-SmnY7G/points-r5/1440/07-right-terminal.png)。

## 结论

off 能显著减少本轮生成耗时和 token，并让 `lab-r2` 避免了低档推理耗尽。但 `points-r5` 证明关闭推理后仍可能返回业务上看似完整、契约绑定却不合格的页面。`lab-r2` 又证明页面检查通过也不能替代跨身份浏览器复验。

因此本次不把 off 引入生产，也不把它放进自动 UI 截断重试。正式策略仍是自动档按现有结构选择 low/high，纯截断的下一次 UI 请求沿用 high，显式配置只接受现有 low/high。关闭推理仅作为以后另行设计、另行验收的实验路径。

## 生产侧收口

- `meter.test.mjs` 19/19 通过。
- `usage.test.mjs` 13/13 通过。
- `generation.test.mjs` 45/45 通过。
- `npm run test:kernel` 803/803 通过。
- `npm test` 2,985/2,986 通过，1 项因 Windows 禁止创建测试符号链接而跳过。没有失败项。
- 本轮清除了临时的 off 红测。保留的 `effort: 'off'` 断言只验证正式 meter 会忽略不支持的 look-alike 配置，不会发送 off。
- 为使当前 UI prompt 的既有措辞与测试保持一致，更新了两条过时的 UI prompt 测试断言。没有修改产品 prompt 或生产推理策略。

尚未在本回执中把 off 页面改写成可交付页面，也没有把诊断回放结果当作上线证据。
