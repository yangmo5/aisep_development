# R5 非浏览器全量快照失败清单

快照于 2026-12-30 06:19:24–06:21:59（UTC+08）执行，源码清单 SHA-256 `55f1f1f5bdf5a1b77f0972b9c25763d032b74d358a8909d701b6f642fea5a02c`，Node v24.15.0；[机器可读结果](../selection-final/isolated-npm-result-3.json)、[源码清单](../selection-final/isolated-code-sha256-3.txt)、[完整日志](../selection-final/isolated-npm-3.log)。独立源码、依赖、HOME、npm 配置、缓存和临时目录；未复制本机私有配置及真实项目。`npm test` 第一阶段 1,534 项：1,517 通过、13 失败、4 跳过；因为第一阶段失败，Studio 构建与测试没有运行。并行工作持续进行，此清单只描述该快照，不推断当前代码状态、根因或归属。

| # | 测试 | 观察到的失败 | 说明 |
| --- | --- | --- | --- |
| 1 | `kernel/test/bench.test.mjs:96` | 三个归档主题均在 `ui` 层失败，期望 3 个通过，实际 0 个 | 一个测试失败，内部有三次归档回放；15 次模拟调用不能计作真实出站。 |
| 2 | `kernel/test/context-and-adapters.test.mjs:141` | Harness 健康检查断言 `false !== true` | 当时隔离环境中的现象，尚未确认根因。 |
| 3–6 | `kernel/test/overnight-epoch1.test.mjs:161,237,335,434` | D1、D2、D6、D7 的 VM 桩均缺少 `window.addEventListener` | 四个独立测试失败，未进入其原业务断言。 |
| 7 | `kernel/test/policy-and-attachments.test.mjs:71` | Python 报 `ModuleNotFoundError: No module named 'fitz'` | 隔离 HOME 中未找到 PyMuPDF；不能据此判断用户原环境。 |
| 8–9 | `kernel/test/preview-chain.test.mjs:265,617` | 两项报告 `BUSINESS_REGRESSION`，诊断中有 `OUTCOME_EVIDENCE_MISSING` | 分别为八轮归档回放和按确切来源恢复的回放；需在当前版本定向核查。 |
| 10 | `kernel/test/server-batch2.test.mjs:245` | 6-act 子进程退出码 `3221226505`，预期 0 | Windows 子进程异常退出，日志本身未确定原因。 |
| 11 | `kernel/test/studio-delivery-evidence.test.mjs:296` | `DELIVERY_NATIVE_ACCEPTANCE_FAILED`，HTTP 409，断言期望 200 | 未判断是测试预期、测试隔离还是交付实现变化。 |
| 12 | `kernel/test/studio.test.mjs:489` | 恢复反馈回答时 `UI_INVALID`，诊断 `UI_CHANGE_SCOPE` | 未验证新旧预期何者应调整；不要据此放宽范围保护。 |
| 13 | `test/studio-config.test.mjs:73` | 复制 `code/.env.example` 时 ENOENT | 快照脚本遗漏公开样例文件，是快照环境缺口；没有读取或复制本机 `.env`。 |

此前第一次快照因担心 npm 读取默认用户配置而中断，无法证明其是否尝试读取；第二次误排除依赖包内 `dist`，结果无效；[R5 回执](../selection-final/receipt.md)保留过程。单独的 Chrome 集合 2/3 及旧拾取器测试失败也记在 R5 回执，不混入上述非浏览器统计。
