# D2 变更范围回执显示复核

## 结果

- 项目理解胶囊、规格的界面 DSL、八元组 P 入口统一读取 `stabilityReceipt.verdict`。`PASS` 显示范围核验通过，`UNKNOWN_SCOPE` 显示待核实，`BLOCKED_SCOPE_VIOLATION` 显示已知越界或校验问题；未记录或无法识别的 verdict 不从 `passed` 猜测通过或失败。三态分别使用绿、琥珀和红色，缺失结果为中性色，支持深色和英文。
- 仅 `PASS` 展示 `frozenReport` 中实际带布尔核验结果的完好数和核验数。空数组显示核验 0 项，缺失数组不虚构计数。样式审计只把 `SURVIVED_EXACT` 算作精确保留，不把允许移除、待核实或失去目标算作保留。
- 仍需会话侧对接：当前服务端 `scopeReviewNotice` 会将详细差异拼进 `turn.result.message`，`kernel-conversation-reply.mjs` 在用户版照显。因此用户对话中仍可能看到较长原始技术差异。本次未改对话侧文件或服务端；不能把规格入口的精简展示视作该问题已经解决。

## 验证

从 `code/studio-prototype` 执行：

```powershell
node --test --test-reporter=spec tests/stability-receipt-d2.test.mjs tests/kernel-tuple8-evidence.test.mjs tests/kernel-rules.test.mjs
node --test --test-concurrency=1 --test-reporter=spec tests/stability-receipt-d2.browser.mjs
node --test --test-concurrency=1 --test-reporter=spec tests/kernel-rules.browser.mjs
npm run build -- --outDir C:/Users/MoreYoung/AppData/Local/Temp/aisep-d2-scope-build
```

分别为 9/9、1/1、4/4、构建通过。新 Chrome 用例以合成回执挂载三个真实组件，检查三态、缺少 verdict、错误旧计数、样式未核实/移除、中英文、深色与历史模式；不连接模型或业务数据。截图为组件夹具：

- [中文待核实，1440](synthetic-unknown-1440.png)
- [英文深色待核实，1280](synthetic-unknown-1280-en-dark.png)

从项目根运行 `node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/p2-change-scope.browser.mjs` 通过 2/2。该现有隔离 Chrome 用例另经真实 Studio 与 Kernel 服务核对未知范围预览、刷新、采用后刷新；使用模型桩，不代表真人确认。范围内已跟踪文件的 `git diff --check` 通过。未运行全量测试，未修改服务端。
