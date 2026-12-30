# G7 · 原生展开、时分输入与真实项目副本回执

多人共享工作区，未提交、推送或修改原项目。旧业务契约、权限和原始截图保留。本轮有一次真实模型局部请求；其余为归档重放、合成对照与自动 Chrome 操作，均不代表真人批准。涉及的共享文件还含并行改动，不把整份 Git 差异归为本轮。

## 结果与仍未解决的问题

1. **Enter 展开丢失已修复。** [原测试 10 次](enter-before-repeat.log)有 5 次失败。另做 [12 次 Chrome 事件追踪](enter-before-trace.json)：12 次均发生重绘，其中 8 次最终又折叠。原因是浏览器先改变 `details.open`，而 `toggle` 尚未送达时焦点刷新替换了节点；脱离文档的旧节点还可能迟到送事件。修复在重绘前读取实际展开状态，忽略已脱离节点的迟到事件，并在只读焦点刷新时恢复 summary 焦点。[修后 10 次原测试](enter-after-repeat.log)均通过，[12 次追踪](enter-after-trace.json)均保持展开；新增确定性的先切换后同步重绘、关闭及 Enter 对照。
2. **时分输入有明确的可选 P 绑定。** 真实旧项目的两个输入在契约里是整数、旧 P 是 `number`；标签与字段名不能证明一般整数是时刻，因此旧版不会自动变换。通过现有 `form.fields[].widget` 和 `table.columns[].kind` 的 `minute-of-day` 值，只有明确标记的整数可按当天零点起的分钟选择与展示；提交仍是整数。列表、详情和搜索使用对应列的格式，未标记的数字不变。`24:00` 有显式选择；其他超出一天范围的旧值保留原数字并可用分钟数输入，避免静默截断或丢弃旧约定。P 校验拒绝把该格式绑定到非整数。模型生成提示只在有明确语义依据时允许使用，不能把时长、计数或普通整数当时刻。
3. **日期校验仍缺失。** 归档契约的日期是必填文本，guard 只检查非空；[隔离反例](date-counterexample.json)中 `2026-02-30` 实际写入并读回。当前没有声称浏览器或内核具备日历校验，也没有为旧项目追加未经确认的业务约束。后续需依据用户明确要求或可核实的业务决定，在契约及服务端落实有效日期和必要的修复/迁移，再独立验证；仅把输入换成日期控件不足以保护接口。
4. **生成期入口自动检查仍有边界。** [同契约对照](ui-check-comparison.json)中旧数字表单为 `actionable`，带时分辅助按钮的表单被保守标为 `observed/ambiguous-binding`。它没有错误宣称成功，但也尚不能自动证明新入口；本轮没有放宽唯一动作或防自动写入的保护。用户实际操作、Studio 和独立验收分别有下述 Chrome 证据。

## 真实模型与项目副本

原始需求、问答、契约和页面来自 [R4 设备预约实测](../routing-effort/receipt.md)。该记录原来在 09:39 拒绝后弹窗仍打开；本轮当前渲染器重放时，拒绝反馈已显示在弹窗内并保留输入，见 [1280 截图](legacy-1280.png)。原截图不能证明当时弹窗内已有提示。

在隔离工作中给出明确外观要求：“开始和结束都按时分显示和选择，这两个整数是从当天零点起的分钟数；列表和详情也按时分显示，其他数字、业务规则和已有内容保持不变。”通过现有 `generateNativePresentation` 的局部补丁路径发出 **1 次真实 DeepSeek Flash 请求**，未重试，798 ms，输入 1,775 / 输出 222 / 合计 **1,997 tokens**，另有少量本地处理；[usage](live-local-patch/usage.jsonl)、[原始响应](live-local-patch/raw/01.txt)、[结果](live-local-patch/result.json) 保留。模型实际标记了两个输入及对应的两个列表列，没有手编该模型输出。该调用是独立局部接口实测，不是通过 Studio 对话提交的完整局部变更链。

用 SQLite 一致备份复制原项目数据库，实际模型 P 输出经当前渲染器生成页面。真实 Chrome 在 1440×900 和 1280×800 均验证：保留原 3 条记录；新建同设备 09:00–09:30；09:39 提交值 579，`GUARD` 拒绝且查询前后不变、弹窗内提示并保留 09:39；09:40 提交值 580 并成功，列表与详情一致；另一设备 09:39 成功。见 [观察](live-copy-observations.json)、[拒绝](live-copy-rejected-1280.png)、[详情](live-copy-detail-1440.png)。另在真实 Studio 右栏以 `previewChange` 对隔离数据库**模拟采用**此模型补丁，两个尺寸重复同一业务对照，见 [观察](studio-observations.json) 和 [右栏截图](studio-rejected-1280.png)。首个 Studio 脚本在响应到弹窗关闭之间再次定位按钮导致严格定位失败，[失败](studio-first.log)保留；等待弹窗关闭后 [复验通过](studio-second.log)。这不是产品用户批准，也未走完整 Studio 对话预览/采用流程。

独立导出包使用合成账户及空数据库，在 Chrome 测试 09:39 拒绝、输入保留、09:40 成功和刷新读回，[1/1](export-first.log)；不是正式交付或部署。旧数字字段、未标记显示、24:00、越界数字及错误类型绑定另有合成对照。原项目的日期缺口不因这些时分结果而解决。

## 验证与范围

工作区根目录执行：

```powershell
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/g7-disclosure.browser.mjs code/kernel/test/g7-minute-presentation.test.mjs code/kernel/test/g7-time-input.browser.mjs code/kernel/test/g7-studio-time.browser.mjs code/kernel/test/g7-ladder-time.browser.mjs code/kernel/test/action-scope.browser.mjs
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/domain-guard.test.mjs code/kernel/test/dsl-presentation-and-stability.test.mjs code/kernel/test/native-presentation-pipeline.test.mjs code/kernel/test/internal-quality-upgrades.test.mjs code/kernel/test/g3-native-console.browser.mjs code/kernel/test/g3-native-ux.browser.mjs code/kernel/test/g5-native-guard.browser.mjs code/kernel/test/g6-focus-refresh.browser.mjs code/kernel/test/g6-visibility.browser.mjs code/kernel/test/g6-studio-visibility.browser.mjs code/kernel/test/g6-trim-prompt.test.mjs code/kernel/test/p2-change-scope.browser.mjs
git diff --check -- code/kernel/dsl/presentation.mjs code/kernel/gen/presentation-gen.mjs code/kernel/render/native-runtime.js code/kernel/render/native-app.css code/kernel/ladder/browser.mjs
```

相关回归 [62/62](g7-regression-first.log)，发生在最后补充独立验收适配之前；最终专用集合 [56/56](g7-final-targeted.log)，无跳过。`git diff --check` 通过。独立验收原先将整数直接填入时间控件，[反例](ladder-red.log)失败；现按控件类型转换，仍核对实际请求整数、页面自己发起的读回、授权记录及同字段可见内容，并覆盖 0、579、1440、越界原数字和错误字段反例；[定向 2/2](ladder-second.log)。未跑全量。

本轮局部改动 `code/kernel/render/native-runtime.js`、`native-app.css`、`code/kernel/dsl/presentation.mjs`、`code/kernel/gen/presentation-gen.mjs` 的可选格式说明，及 `code/kernel/ladder/browser.mjs` 的独立验收适配；专用测试为 `g7-disclosure.browser.mjs`、`g7-minute-presentation.test.mjs`、`g7-time-input.browser.mjs`、`g7-studio-time.browser.mjs`、`g7-ladder-time.browser.mjs` 和其归档夹具辅助文件。`presentation-gen` 与 ladder 的改动限上述真实接线需求，不改变其他生成管线或验收标准。

检查时 SHA-256：`presentation.mjs` AB9C6E8D3EED406E81791A413AB0112ACEA26C88396FE6AEAF98FC17F89C86F5；`presentation-gen.mjs` 39DBBD40087B53FA32E1AAB2BEA0DBD418FDAEAEEC7016196D95CA6EABBF009A；`native-runtime.js` 7BDE0569E517558C8A3D126B6A6F7979DC420A166BC3DAF9C4BA884259FB31DD；`native-app.css` 0A1028FCF9DAE5193D3D01D78FE2623B3184353E8FFE8ACC67F9FBC7E8ECF971；`ladder/browser.mjs` E447721ACC202007B944C498553B17361C806BBEB735CB3F2E2561E4EAE9E0D8。原归档 `workbench.json` 为 51348C9A5C7307151AA19CA60A2C8A63DFFBD7CF69AAD871C9973710A512F71D，源 `working.sqlite` 为 B5486C5623E3E89D8044CBCA965DE178CCEE17B067A253338E50C9882B1EE3B1，副本测试前后哈希一致。
