# K1-tidy 回执 · 2026-12-21

`kernel/K1-tidy` 从 `1bde4e4` 创建。先提交测试 `cbe2c4b`，再于 `f4dbd64` 把[六份手写契约](../../../code/kernel/test/fixtures/)原样迁移，Git 识别为 100% 重命名。测试和文档改用新路径，[ladder/board/](../../../code/kernel/ladder/board/) 只保留占位文件。未改 `code/agent-v1/`。检查的 106 个本地文档链接和内核 README 示例均通过。

在 `code/` 使用 Node v24.15.0。全量回归进程通过 `NODE_PATH` 使用已有的 Playwright，Chrome 用例通过。

| 命令 | 通过 | 失败 | 跳过 | 秒 |
| --- | ---: | ---: | ---: | ---: |
| `npm run test:kernel` | 40 | 0 | 0 | 0.821 |
| `npm test` 首次 | 2,148 | 2 | 1 | 228.360 |
| `node --test --test-concurrency=1 agent-v1/tests/phone-inspection-http.test.mjs agent-v1/tests/requirements-structural-synthesis.test.mjs` | 44 | 0 | 0 | 9.479 |
| `npm test` 原命令复跑 | 2,150 | 0 | 1 | 205.379 |

迁移前 13 项因新路径缺失而失败。临时让 `gen/tidy-probe.mjs` 引用 `../test/fixtures/sample.json`，旧守卫放行，[新守卫](../../../code/kernel/test/domain-guard.test.mjs)报告第 1 行并失败，探针已移除。首次全量中，既有流式 413 测试报 `ENOBUFS`，结构推理模拟用例报 `MODEL_TIMEOUT`，未改代码复跑均通过。两次全量均因 Windows 拒绝创建测试符号链接跳过同一既有用例，未改权限。

整理项已完成。新路径真实模型调用、归档重放、模拟模型、模型重试和 token 均为 0，测试数据为手写夹具，无真人确认。K2 及之后的能力未测。
