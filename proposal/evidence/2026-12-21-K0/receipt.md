# K0 回执 · 2026-12-21

在 `kernel/K0` 从 `24953b9` 起步。用 Node v24.15.0 和 npm 11.14.0 在 `code/` 实测。骨架、测试入口与字面量守卫完成。`git check-attr text eol` 核对文本 LF、PowerShell CRLF，未批量重写原工作区。

- 先写测试。最初 `npm run test:kernel` 缺脚本，`node --test kernel/test/*.test.mjs` 缺 `runtime/`。补齐后在 `runtime/k0-probe.mjs` 第一行临时放入“留言”，`npm run test:kernel` 报出文件、行号与命中词，退出 1。删除探针后 1/1 通过（91 ms）。
- `npm test` 含守卫，2,110 通过，0 失败，2 跳过（217.6 秒，退出 0）。Windows 拒绝创建测试符号链接。Playwright 起初未在 `NODE_PATH`，仅在测试进程指定已有依赖目录后，`node --test --test-name-pattern="local Chrome exercises" test/prototype-view-host.test.mjs` 单独 1/1 通过，不重复计数。
- 无卡内未完成项。真实模型调用、归档模型重放、模拟模型调用均为 0。探针为人工构造的测试数据。生成阶梯和真人确认未测。
