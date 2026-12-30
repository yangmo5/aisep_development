# R7 读权限与上下文等价增量回执

日期：2026-12-30（本地时间）
范围：仅 `code/server/core/kernel-preservation.mjs` 与 `code/kernel/test/preview-read-preservation.test.mjs` 的本轮定向增量；不提交、不推送，未触及 H/G 的邻近文件。

## 结果

- 读范围扩大先于普通结果差异判别。没有按候选实际行值生成普通标量诊断；诊断为 `UNVERIFIED_READ_SCOPE`，且只含 `rule/step/reason`，不带实际行。
- 同一角色、同一查询和同一记录关系可从先前独立成功读取复用：要求当前行能由先前已验证读取的同一记录重建，新增行有当前来源支持的读授权，且中间没有写入。
- 发生中间写入后不复用先前读取；原反例保持 `UNVERIFIED_READ_SCOPE`。
- 未扩大权限的同角色读者不能借另一读者授权；既有匿名化反例仍通过。
- 角色一一映射、同记录多字段补验、命令补验和结果上下文定向组保持通过。

## 验证

定向命令：

`node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/preview-read-preservation.test.mjs code/kernel/test/preservation-actor-bijection-q7.test.mjs code/kernel/test/preservation-operation-bridge-q7.test.mjs code/kernel/test/preservation-outcome-evidence.test.mjs code/kernel/test/role-preservation.test.mjs`

结果：32/32 通过。

语法与空白检查：`node --check` 两个本轮文件通过；`git diff --check` 通过。

关键文件 SHA-256：

- `code/server/core/kernel-preservation.mjs`: `8AAA6A9315BA6A5C1527C77C67E59F9E1616A5035144646A8ADE3676FEC105BF`
- `code/kernel/test/preview-read-preservation.test.mjs`: `9F5CE798F29755091F015AD31E04BF16BF886768A7767456B1E6328A11A431CE`

## 报销八轮边界

`code/kernel/test/preview-chain.test.mjs` 仍为 10/16。首个阻断：

- `over_limit_first_approval` 第 3 步
- `queries.pendingApprovals`
- `OUTCOME_EVIDENCE_MISSING`

旧档案的记录是“培训、201 元”，当前独立成功组对应的是另一组合成输入“case 201”。两者不能证明同一记录，因此没有自动迁移待办行、删除旧审批调用或把候选结果写成旧预期。该阻断连带影响 5 个预览链回归；原始失败保留，未跑全量。

## 运行边界

没有调用真实模型，没有修改 .env、私有配置、真实项目或浏览器项目；未提交、未推送。未运行会直接写入固定 `evolution-v2/tests` 的旧硬编码输出测试，以免覆盖 R8 的隔离目录修订。

