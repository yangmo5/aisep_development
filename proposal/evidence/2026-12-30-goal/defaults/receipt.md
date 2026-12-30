# U4 暂定事项与版本事实回执

2026-12-30。用户版项目理解、开发者规格和生成审阅现在按同一已采用版本及其来源投影暂定建议。历史版取自己的事实，当前版不带入已放弃的候选；模型写了规则引用或请求关闭，不等于该建议已落实、已测过或已关闭。生成审阅仍使用服务端版本和摘要绑定，须用户明确同意，未改验收成功口径。模型调用、浏览器点击及答复均为合成或归档回放，不是真人批准。

## 实现和反例

- 工作版快照保存暂定项，旧档依照已采用版本、真实澄清关系和当前预览链恢复；找不到来源关系时保留来源不确定，不能把废弃候选当现行规则。首轮建议与实答建版建议不再互相覆盖，同名改口保留先前内容，旧建议的关闭请求不自动套到内容不同的新建议。净结果只改外观时不吸收中间业务候选。
- 用户全貌、历史胶囊、开发者规格和生成审阅显示建议待核对与未单独核验；关闭请求采用后仍需证据证明结果，不能由模型标记直接当成已关闭。参见[当前](01-current-1440.png)、[生成审阅](02-delivery-review-1440.png)、[历史](03-history-1280.png)、[开发者](04-developer-1280.png)、[关闭请求](08-revocation-unconfirmed-1280.png)和[英文深色](09-revocation-en-dark-1280.png)。
- 留言板 round2 为真实模型产生的合成项目，只读复制后，三处都能看到 `list-order` 和 `nonEmptyContent`，并提示未单独核验。[开发者](05-board-developer-1280.png)、[用户](06-board-user-1280.png)、[审阅](07-board-review-1280.png)。这只证明界面和版本投影一致，不证明规则已满足原话或已获独立验收。
- round3 的标题问题出在 L2 失败之前。已有 V2 时，L2 澄清轮结束触发自动标题模型，`project.json` 在该轮完成后 0.293 秒记下“班级留言板与老师审核”；之后回答执行失败，V2 保留且没有审核。新代码在已有工作版时不再用后续澄清或预览改名。旧档仅在时间与版本链指向未采用轮次时，显示首轮澄清档案中已有的业务理解标题；不匹配关键词，不覆盖手工命名，不写回旧档。若旧档缺乏这些证据，保留原名而非猜测。项目列表和对话使用同一投影。
- round3 隔离副本的标题恢复为“轻量留言板”，当前仍是 V2。[用户全貌](10-board-round3-current-1440.png)。开发者执行记录的失败轮带 `baseRevision=2` 和与当前工作版一致的 `baseHash`，因此规格页明确显示 V2 被保留，并可点回真实 V2 规格：[失败轮](11-board-round3-failed-1280.png)、[回看](12-board-round3-returned-1280.png)。若无法核对基线哈希，只说明没有该轮快照并提供当前版入口，不声称历史基线即当前版。

## 验证

在工作区根目录执行：

```powershell
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/default-projection-u4.test.mjs code/kernel/test/studio-delivery-evidence.test.mjs code/kernel/test/project-title-version-u4.test.mjs code/kernel/test/project-title-summarizer.test.mjs
node --test --test-concurrency=1 --test-reporter=spec --test-name-pattern='P1-7:' code/kernel/test/internal-quality-upgrades.test.mjs
```

分别 27/27 与 1/1 通过。`code/studio-prototype` 下运行的理解模型、U2、U3/H3、稳定性与开发者定向测试 44/44 通过；`tests/defaults-u4.browser.mjs`、`tests/confirmation-u3.browser.mjs` 和 `tests/version-regression-u4.browser.mjs` 各 1/1。Vite 使用临时 `--outDir C:/Users/MoreYoung/AppData/Local/Temp/aisep-u4-build-final` 构建通过，未写共享 dist。`git diff --check` 无空白错误，另有共享文件换行提示。

U4 场景用真实 Studio HTTP、Kernel 与本机 Chrome。初次澄清和实答建版由测试专用 HTTP 包装调用真实 `createKernelTrial({designReview:true})`，后续预览、放弃、采用、刷新、历史和审阅走 Studio API；模型回复为固定桩，未外发。检查了新增预览放弃、关闭预览放弃、重启恢复、同名改口、历史、过期确认拒绝和预览中拒绝审阅。两份留言板档案的 SQLite 均使用只读源在线备份并 `quick_check=ok`，源目录前后哈希一致；[round2 投影与哈希](browser-facts.json)、[round3 投影与哈希](board-round3-version-facts.json)。round3 回看只读，模型调用和标题模型调用均为 0。截图反映隔离副本，未操作原项目或 4761。

## 保留的问题

- [八轮报销回放失败](expense-replay-recheck.txt)，保持检查对 `queries.myClaims` 的 `own_and_pending_visibility` 第 4 步报告 `BUSINESS_REGRESSION / OUTCOME_EVIDENCE_MISSING`。临时 loader 在内存中禁用本轮默认项快照和传给生成器的默认项后此前仍复现同一失败；这不足以证明全部因果。未修改保持检查或放宽判定。
- 先前一次完整 `server-batch2` 中，旧六幕演示导出命中 `EXPORT_DEFAULT_REVIEW_REQUIRED`。收尾时针对当前共享工作区[单独重验](six-act-recheck.txt)已通过 1/1；共享工作区存在并行修改，因此不将先前失败视为当前仍复现，也不能归因于本轮。未绕过确认，未修改该演示脚本。
- 该轮未重新请求真实模型；历史截图不能证明模型在新输入下稳定产生正确规格。全貌的权限变化表达与开发者任务图的进一步可读性另按 U5 处理。
