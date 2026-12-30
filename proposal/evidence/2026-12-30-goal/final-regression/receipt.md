# R9 最终隔离非浏览器全量回归回执

执行窗口为 **2026-12-30 08:19:00–08:22:42（UTC+08）**。R9 使用隔离入口 [isolated-check.mjs](../nonbrowser-regression/isolated-check.mjs) 复制代码、公开 `.env.example`、已登记的合成归档和依赖到临时快照，使用空 `HOME` 与空 npm 配置；没有读取、打印或复制私有 `.env`、密钥或真实项目数据。

## 快照与版本

- 工作树起始记录：[start-version.json](start-version.json)；结束记录：[end-version.json](end-version.json)。
- 分支 `main`，起止 HEAD 均为 `50e1bd268aafc73d7be2431ec47246a26f5fe177`。
- 隔离快照：`C:\Users\MoreYoung\AppData\Local\Temp\aisep-r7-aiLBo1`；共 1,787 个文件，审计测试文件 290 个。
- 快照清单：[r9-final-0818-sha256.txt](../nonbrowser-regression/r9-final-0818-sha256.txt)，清单 SHA-256：`7787cd0e4745851131b25fdf94c190a1a0f8ed7de8b3a186f3582a8e8f3181c4`。
- 诊断文件 `tmp/goal-20261230/evolution-v2/tests/preservation-failure.json` 起止均为 SHA-256 `F839EAB67518BD6264A52388CF02600366F2C5865942B337766FD93A46639FEC`、186 bytes、最后写入 `07:45:27.3028085+08:00`，本轮未被回归改写。
- 共享工作树仍有并发未提交修改；R9 没有执行源代码写入命令。状态数量从 274 条观察为 275 条，不能把共享状态变化归因给 R9；本回执只新增本目录证据。

## 三段全量结果

| 段 | 命令 | 结果 | 日志 |
|---|---|---|---|
| Kernel/root | `node --test --test-concurrency=4 test/*.test.mjs kernel/test/*.test.mjs` | exit 1；1,607 tests，1,600 pass，7 fail，0 skipped，0 cancelled | [r9-final-0818-kernel.log](../nonbrowser-regression/r9-final-0818-kernel.log) |
| Studio build | `npm --prefix studio-prototype run build` | exit 0；4,657 modules transformed，Vite build 完成 | [r9-final-0818-studio-build.log](../nonbrowser-regression/r9-final-0818-studio-build.log) |
| Studio tests | `npm --prefix studio-prototype test` | exit 0；167 tests，167 pass，0 fail，0 skipped | [r9-final-0818-studio-test.log](../nonbrowser-regression/r9-final-0818-studio-test.log) |

入口在 Kernel/root 失败后继续执行了 build 和 Studio tests。两组测试合计 **1,774 tests，1,767 pass，7 fail，0 skipped**；build 不计入测试分母。

## Kernel/root 失败清单

1. `kernel/test/policy-and-attachments.test.mjs:71` — `document-skill: ingests PNG, TXT/CSV, text PDF, scanned PDF (PyMuPDF vision), DOCX & XLSX`。隔离环境中的 `python` 没有 `fitz`，失败发生在测试夹具生成前的 Python import。
2. `kernel/test/preservation-role-recovery-v2.test.mjs:445` — `an expectation format retry consumes the review budget and fails closed without a third request`。实际 `true`，期望 `false`。
3. `kernel/test/preview-chain.test.mjs:334` — `local preservation requests bounded independent evidence and keeps an unresolved change blocked`。实际 `VIEW_INTERRUPTED`，期望 `BUSINESS_REGRESSION`。
4. `kernel/test/preview-chain.test.mjs:366` — `an amount-equivalent but differently keyed control cannot replace 培训/201 evidence`。实际规则 `invariants.withinLimitApproved`，期望 `over_limit_first_approval`。
5. `kernel/test/preview-chain.test.mjs:386` — `local preservation can replay a source-supported focal query before making a preview`。实际抛出 `VIEW_INTERRUPTED`。
6. `kernel/test/preview-chain.test.mjs:425` — `the eight-round expense replay preserves the archived contract boundaries and historical records`。实际 `BUSINESS_REGRESSION`；诊断为 `OUTCOME_EVIDENCE_MISSING`，期望 `TARGET`，实际 `GUARD`，恢复建议 `COMPARABLE_CONTROL_UNAVAILABLE`。
7. `kernel/test/preview-chain.test.mjs:683` — `HTTP keeps an unverified change as a durable delivery block until exact retry or explicit withdrawal`。实际 `traceable_expectations`，期望 `unverified_expectations`。

## 定点重试

- [preservation-role-recovery-v2.log](point-retries/preservation-role-recovery-v2.log)：同一隔离快照、串行单测仍失败，`true !== false`，不是全量并发偶发。
- [preview-chain-serial.log](point-retries/preview-chain-serial.log)：同一隔离快照串行运行 18 tests，13 pass、5 fail；失败集合与全量中的 5 个 `preview-chain` 失败一致。
- [document-skill-isolated.log](point-retries/document-skill-isolated.log)：保持空 user-site 的严格隔离条件，仍因 `ModuleNotFoundError: No module named 'fitz'` 失败。
- [document-skill-public-pythonpath.log](point-retries/document-skill-public-pythonpath.log)：仅显式加入机器已有的公开 PyMuPDF site-packages 路径，空 `HOME` 和空 npm 配置不变，1 test、1 pass；未安装或修改任何包。
- 定点结果汇总：[document-skill-results.json](point-retries/document-skill-results.json)。

没有为失败降低断言、跳过测试或修改生产代码；没有运行浏览器测试，也没有在定点重试后重跑三段全量。

## 原始证据索引

- 三段结果：[r9-final-0818-result.json](../nonbrowser-regression/r9-final-0818-result.json)。
- 本回执所列文件校验：[r9-files-sha256.txt](r9-files-sha256.txt)。
- Kernel/root、build、Studio test 的原始日志均保留，失败和环境限制按原样记录。
