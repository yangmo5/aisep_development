# U6 / G8 Studio 混合回归收尾回执

2026-12-30 08:09，本回执覆盖 U6 Studio 对话回归、G8 混合测试接手、R7 来源语义复核和 P6 工作台原始 JSON 处理。运行均使用隔离源码快照、随机端口、隔离 Chrome、合成数据或既有只读归档；本轮模型调用为 0，没有连接 4761，没有改原始历史记录，没有真人批准或独立验收替代。

## 当前 Studio 整套状态

07:19:47 的 26 文件浏览器清单见 [u6g8-full-index.txt](u6g8-full-index.txt)。该轮是 22 个退出成功、4 个退出失败。四个失败项之后均做了定向复验，不能把不同时间的定向结果合并称为一次全量通过。

| 测试文件 | 当前证据 | 状态 |
| --- | --- | --- |
| `batch2-visuals.browser.mjs` | [u6g8-batch2-browser-7.log](u6g8-batch2-browser-7.log) | 3/3 通过 |
| `chat-regression-u6.browser.mjs` | [u6g8-full-chat-regression-u6.log](u6g8-full-chat-regression-u6.log) | 通过 |
| `confirmation-u3.browser.mjs` | [u6g8-full-confirmation-u3.log](u6g8-full-confirmation-u3.log) | 通过 |
| `conversation-interrupt.browser.mjs` | [u6g8-full-conversation-interrupt.log](u6g8-full-conversation-interrupt.log) | 通过 |
| `conversation-recovery.browser.mjs` | [u6g8-full-conversation-recovery.log](u6g8-full-conversation-recovery.log) | 通过 |
| `conversation-reference.browser.mjs` | [u6g8-rerun-references-3.log](u6g8-rerun-references-3.log) | 3/3 通过 |
| `defaults-u4.browser.mjs` | [u6g8-full-defaults-u4.log](u6g8-full-defaults-u4.log) | 通过 |
| `delivery-record.browser.mjs` | [u6g8-full-delivery-record.log](u6g8-full-delivery-record.log) | 通过 |
| `developer-evidence-d2.browser.mjs` | [u6g8-full-developer-evidence-d2.log](u6g8-full-developer-evidence-d2.log) | 通过 |
| `developer-workspace.browser.mjs` | [u6g8-full-developer-workspace.log](u6g8-full-developer-workspace.log) | 通过 |
| `frame-readiness-p4.browser.mjs` | [u6g8-full-frame-readiness-p4.log](u6g8-full-frame-readiness-p4.log) | 通过 |
| `kernel-collaboration.browser.mjs` | [u6g8-rerun-collaboration-4.log](u6g8-rerun-collaboration-4.log) | 3 通过，2 因未指定归档跳过 |
| `kernel-delivery-preview.browser.mjs` | [u6g8-full-kernel-delivery-preview.log](u6g8-full-kernel-delivery-preview.log) | 通过 |
| `kernel-library.browser.mjs` | [u6g8-full-kernel-library.log](u6g8-full-kernel-library.log) | 通过 |
| `kernel-observations.browser.mjs` | [u6g8-full-kernel-observations.log](u6g8-full-kernel-observations.log) | 通过 |
| `kernel-resume.browser.mjs` | [u6g8-full-kernel-resume.log](u6g8-full-kernel-resume.log) | 通过 |
| `kernel-rules.browser.mjs` | [u6g8-full-kernel-rules.log](u6g8-full-kernel-rules.log) | 通过 |
| `kernel-workspace.browser.mjs` | [u6g8-kernel-workspace-current-1.log](u6g8-kernel-workspace-current-1.log) | 3 通过，1 跳过 |
| `project-link.browser.mjs` | [u6g8-full-project-link.log](u6g8-full-project-link.log) | 通过 |
| `project-understanding.browser.mjs` | [u6g8-full-project-understanding.log](u6g8-full-project-understanding.log) | 通过 |
| `project-understanding-default.browser.mjs` | [u6g8-full-project-understanding-default.log](u6g8-full-project-understanding-default.log) | 通过 |
| `project-understanding-u5.browser.mjs` | [u6g8-full-project-understanding-u5.log](u6g8-full-project-understanding-u5.log) | 通过 |
| `proto-picker-capture.browser.mjs` | [u6g8-full-proto-picker-capture.log](u6g8-full-proto-picker-capture.log) | 通过 |
| `selection-final.browser.mjs` | [u6g8-full-selection-final.log](u6g8-full-selection-final.log) | 通过 |
| `stability-receipt-d2.browser.mjs` | [u6g8-full-stability-receipt-d2.log](u6g8-full-stability-receipt-d2.log) | 通过 |
| `version-regression-u4.browser.mjs` | [u6g8-full-version-regression-u4.log](u6g8-full-version-regression-u4.log) | 通过 |

G8 新快照的三项接手测试结果如下：

- `trial-actor-aliases.browser.mjs`、`ui-layout-comparison.browser.mjs` 的 Studio 子项合计 8/8 通过，保留真实可见页面交互保护。模拟提交仍不能替代真人点击；没有可见交互时命令不会写入。
- `export.browser.mjs` 仍在 L4 工作台准备后的真实导出链被 `BUSINESS_REGRESSION / queries.messages / ROLE_REMOVED` 拒绝。工作版保留，导出没有被假装成功，见 [u6g8-final-g8-export.log](u6g8-final-g8-export.log)。
- `studio-entry.browser.mjs` 2/3 通过，1 项在修正归档实验页面时返回 `VIEW_INTERRUPTED` 409。日志明确 `workingPreserved:true`、`canResumeView:true`，属于可恢复的页面中断，不代表整个 Studio 不可用，见 [u6g8-final-g8-entry.log](u6g8-final-g8-entry.log)。

## R7 来源语义

`batch2-visuals.test.mjs` 当前工作区定向结果为 6/6，通过日志见 [u6g8-r7-current-unit-1.log](u6g8-r7-current-unit-1.log)。第三快照里原先的 wording / `ai_default` 混淆已按来源证据处理：

- 只有带 `ruleOriginVerified:true`、仍处于有效状态且规则路径匹配的默认项才显示 `ai_default`。
- 规格来源文字必须和非 blocked 轮次的原话精确对应才显示 `wording`；和实答对应显示 `answer`。
- 只有模型给出的 `ruleRefs`、被阻塞原话或无法对应的契约来源时，保留 `inferred` / `pending` 等未核实语义，不把模型线索当成用户来源。

对应修复前后证据保留在 [u6g8-r7-provenance-before.log](u6g8-r7-provenance-before.log) 和 [u6g8-r7-provenance-after.log](u6g8-r7-provenance-after.log)。

## P6 原始 JSON

P6 工作台截图里的原始 JSON 已处理。它来自留言板旧助手 `result.message` 自动附加的未核实技术视觉差异，不是用户原话，也不是已经采用的业务结论。用户聊天隐藏这类机器差异，保留业务文字和范围未核实提示；开发者证据仍可查看技术差异。原始档案没有被重写，前后记录见 [u6g8-p6-json-before.log](u6g8-p6-json-before.log)、[u6g8-p6-json-after.log](u6g8-p6-json-after.log)，真实隔离 Studio / Chrome 复验 1/1 见 [u6g8-p6-browser-2.log](u6g8-p6-browser-2.log)。截图位于 `u6g8-p6-browser-2-screenshots/`，含 1440 和 1280 两个尺寸。

## 本轮收尾修改与验证

本轮只补了 `kernel-workspace.browser.mjs` 的旧标题定位，将规格页断言从旧的“可执行契约”改为当前实际标题“本轮规格与依据”，没有删除业务断言。定向 Chrome 复验为 3 个通过、1 个跳过，保留草稿、引用、身份、中英文、深色、交付审阅和无业务写入检查，见 [u6g8-kernel-workspace-current-1.log](u6g8-kernel-workspace-current-1.log)。

R7/P6 相关源码改动和测试来自前一轮 U6 收尾，未重写历史归档。本轮执行的源码检查 `git diff --check` 通过；隔离构建通过，输出在 `C:/Users/MoreYoung/AppData/Local/Temp/aisep-u6g8-build-20261230-0759`，日志见 [u6g8-build-0759.log](u6g8-build-0759.log)。

## 可复跑路径

在 `E:\AISEP_New` 执行，使用新唯一 `-RunId`，不要复用正在运行的快照：

```powershell
& powershell -NoProfile -File 'E:\AISEP_New\tmp\goal-20261230\chat-regression\full-u6g8.ps1' -RunId 'final-20261230'
```

定向复跑：

```powershell
& powershell -NoProfile -File 'E:\AISEP_New\tmp\goal-20261230\chat-regression\run-u6g8.ps1' `
  -Root 'C:\Users\MOREYO~1\AppData\Local\Temp\<snapshot>' `
  -Label 'kernel-workspace-current' `
  -Files 'code/studio-prototype/tests/kernel-workspace.browser.mjs'

node --test --test-concurrency=1 --test-reporter=spec code/studio-prototype/tests/batch2-visuals.test.mjs
```

所有复跑使用隔离 HOME/LOCALAPPDATA、随机端口、本地网络限制和隔离合成档案。完整 26 文件套件尚未在本轮最新源码上重新整体执行；接近最终版时应按上述唯一 `RunId` 统一复跑，并把 L4 业务范围拒绝与 `VIEW_INTERRUPTED` 恢复路径继续单列。
