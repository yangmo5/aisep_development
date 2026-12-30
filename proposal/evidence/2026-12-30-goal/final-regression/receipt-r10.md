# R10 最终隔离非浏览器全量回归回执

R10 基于当前共享工作区执行，包含角色恢复预算最小修复及其他现有未提交变更。全量窗口为 **2026-12-30 08:57:03–09:00:20（UTC+08）**，定点重试随后完成。使用 [isolated-check.mjs](../nonbrowser-regression/isolated-check.mjs) 默认隔离模式，没有读取私有 `.env`、密钥或真实项目数据；没有运行浏览器测试。

## 快照与版本

- 起始记录：[start-version-r10.json](start-version-r10.json)；结束记录：[end-version-r10.json](end-version-r10.json)。
- 分支 `main`，起止 HEAD 均为 `50e1bd268aafc73d7be2431ec47246a26f5fe177`。HEAD 未变化，因为当前改动仍未提交。
- R10 隔离快照：`C:\Users\MoreYoung\AppData\Local\Temp\aisep-r7-FrNtDe`；1,787 个文件，审计测试文件 290 个。
- 清单：[r10-final-0856-sha256.txt](../nonbrowser-regression/r10-final-0856-sha256.txt)，SHA-256：`42afad52356b171bd87ea4d165661215d78db55df114ab88ac4c676e3d505dc3`。
- 诊断文件 `tmp/goal-20261230/evolution-v2/tests/preservation-failure.json` 起止均为 SHA-256 `F839EAB67518BD6264A52388CF02600366F2C5865942B337766FD93A46639FEC`、186 bytes、最后写入 `07:45:27.3028085+08:00`。
- R10 没有执行源代码写入命令；共享工作树继续存在并发修改，状态数量是观察值，不能归因给本轮。新增证据集中在本目录和隔离临时目录。

## 三段结果

| 段 | 命令 | 结果 | 日志 |
|---|---|---|---|
| Kernel/root | `node --test --test-concurrency=4 test/*.test.mjs kernel/test/*.test.mjs` | exit 1；1,607 tests，1,605 pass，2 fail，0 skipped，0 cancelled | [r10-final-0856-kernel.log](../nonbrowser-regression/r10-final-0856-kernel.log) |
| Studio build | `npm --prefix studio-prototype run build` | exit 0；4,657 modules transformed，Vite build 完成 | [r10-final-0856-studio-build.log](../nonbrowser-regression/r10-final-0856-studio-build.log) |
| Studio tests | `npm --prefix studio-prototype test` | exit 0；167 tests，167 pass，0 fail，0 skipped | [r10-final-0856-studio-test.log](../nonbrowser-regression/r10-final-0856-studio-test.log) |

入口在 Kernel/root 失败后继续执行了 build 和 Studio tests。两组测试合计 **1,774 tests，1,772 pass，2 fail，0 skipped**；build 不计入测试分母。

## 当前仍失败的两项

1. `kernel/test/policy-and-attachments.test.mjs:71` — `document-skill: ingests PNG, TXT/CSV, text PDF, scanned PDF (PyMuPDF vision), DOCX & XLSX`。严格隔离环境中 `python` 找不到 `fitz`，失败发生在测试夹具生成前的 import；这仍是隔离 Python 依赖缺口。
2. `kernel/test/preview-chain.test.mjs:428` — `the eight-round expense replay preserves the archived contract boundaries and historical records`。全量和串行定点均为 `BUSINESS_REGRESSION`，诊断为 `archived_over_limit_first_approval` 第 4 步 `OUTCOME_EVIDENCE_MISSING`：期望 `denied/TARGET`，实际 `denied/GUARD`，恢复 `COMPARABLE_CONTROL_UNAVAILABLE`。这是仍未解决的业务回归。

## 定点重试

- [document-skill-isolated.log](point-retries/r10/document-skill-isolated.log)：严格空 user-site 条件下 1 test、0 pass、1 fail，`ModuleNotFoundError: No module named 'fitz'`。
- [document-skill-public-pythonpath.log](point-retries/r10/document-skill-public-pythonpath.log)：只显式加入机器已有公开 PyMuPDF site-packages 路径，空 `HOME` 与空 npm 配置保持不变，1 test、1 pass；没有安装或修改包。
- [preview-chain-eight-round.log](point-retries/r10/preview-chain-eight-round.log)：同一 R10 快照串行 1 test、0 pass、1 fail，仍为上述 `BUSINESS_REGRESSION`。
- 定点结果：[r10-point-results.json](point-retries/r10/r10-point-results.json)。

## R9 → R10 差异

- R9 Kernel/root：1,607 tests，1,600 pass，7 fail；R10：1,607 tests，1,605 pass，2 fail。
- 总体从 R9 的 1,767/1,774 pass 提升到 R10 的 1,772/1,774 pass；Studio build 和 Studio tests 两轮均保持通过。
- 已消失的 5 个失败为：角色恢复预算重试断言、preview-chain 的 bounded evidence、不同 key 的控制证据、source-supported focal query、HTTP unverified delivery block。
- R9 与 R10 的 HEAD 都是 `50e1bd268aafc73d7be2431ec47246a26f5fe177`，但快照清单从 R9 的 `7787cd0e...3181c4` 变为 R10 的 `42afad52...5dc3`，说明未提交工作树内容已被纳入新快照。
- R9 中的 document-skill 失败与八轮 expense preservation 仍保留；后者的测试行从 R9 的 425 变为 R10 的 428，失败诊断仍指向同一条 archived expense 证据缺口。

## 原始证据索引

- 三段结果：[r10-final-0856-result.json](../nonbrowser-regression/r10-final-0856-result.json)。
- 文件校验：[r10-files-sha256.txt](r10-files-sha256.txt)。
- 本轮未降低断言、未跳过失败、未重跑浏览器测试。
