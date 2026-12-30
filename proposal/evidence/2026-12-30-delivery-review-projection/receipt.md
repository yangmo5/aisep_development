# 交付审阅：过时建议和未核实建议

## 结果与边界

V6 的历史建议“成员与访客角色都可以查看全部留言”来自 V1；已采用 V2 的相关查询移除了访客权限，且这一变化可追到实际原话和回答。旧审阅把它和当前建议一起要求“全部保留”。现按已采用版本的操作、角色、来源和规则变化，保留这条历史并显示为与现行规则冲突的历史建议；当前发布建议仍在确认列表中。只在依据足够时做这一投影：别名不明确、来源缺失、引用歧义、规则恢复或只有未采用预览时保持待核对。

fresh V1 的“署名仅作展示”等建议没有可核实的实现依据，另有“追加并高亮”虽引用了查询，但引用并不能证明整条建议实现。仍保留建议供核对，未推断其行为不存在。审阅文字明确总确认只针对当前原型实际存在的范围和暂定事项；未单独核验的建议不会因确认变为用户同意、已实现功能或验收依据。现行暂定项与未决项继续在列表中，已拒绝但仍可执行的行为继续阻断。未绑定并不自动等于未实现，因此本批采用负责人允许的限定确认范围方案，而非把所有未绑定条目断言为未带入功能。

服务端审阅摘要绑定版本、契约、当前列表、已识别的历史冲突及 `confirmationScope: implemented_working_version`。浏览器回传同一范围；若调用者显式声明其他范围则服务端拒绝。旧客户端可以省略范围字段，摘要仍绑定服务端的限定范围；审阅本身不会修改建议的 `decisionStatus`。项目理解端如需区分过时建议，可读取已有投影的 `relevance.status = historical_conflict`，本批未修改同事负责的项目理解组件。

## 验证

- 定向服务端：`node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/default-delivery-relevance.test.mjs code/kernel/test/default-projection-u4.test.mjs code/kernel/test/studio-delivery-evidence.test.mjs`，34/34 通过。覆盖来源、角色别名、歧义引用、恢复、未采用预览、拒绝阻断、无绑定、未决事项和确认范围。
- Chrome 组件：在 `code/studio-prototype` 运行 `node --test --test-concurrency=1 --test-reporter=spec tests/default-relevance-review.browser.mjs`，3/3 通过，覆盖当前/历史分区、未核实说明、提交 ID 与摘要失效。
- 隔离 Chrome 与实际服务：从 `studio-fresh-fallback-20261230-2145`、`studio-v6` 分别复制全新项目目录，复制时源稳定、文件逐字节一致、SQLite 完整性通过。隔离代码为 Git `259a042d686ff0e682a5af964df3931010f13151` 加本批五个产品文件。V1 有 6 条当前待核对建议，其中署名为 `unlinked/unverified`；V6 当前为 `postByMember`，历史为 `viewByMemberAndVisitor`。浏览器提交请求先被拦截，确认其 ID、范围和摘要；不确认、错误范围、过期摘要、漏项均得 `409 EXPORT_DEFAULT_REVIEW_REQUIRED`。两份副本随后单独模拟本机生成，HTTP 200，建议状态仍是 `provisional`，验收 `not_checked`；V1 导出的 expectations 未包含署名建议的完整文本。这些操作不是用户批准或实际验收。审阅和本机模拟无模型调用。
- 记录：`tmp/2026-12-30-delivery-review-terra/evidence/v1-scope/` 和 `v6-scope/` 含截图、浏览器请求结果和模拟服务结果。V6 此前另有“教师首次资料可自定不同显示名”的独立问题，本批未证明 V6 整体可交付。
- 全量 `npm test` 在较早同一隔离代码基线上为 1705 通过、2 跳过、1 失败；失败是 `route-turn.test.mjs:442` 的 `unexpected contract`，已在不含本批修改的 `259a042d` 原始归档基线复现。没有据此声称全量通过。日志 `tmp/2026-12-30-delivery-review-terra/evidence/npm-test.log`。

## 限制

角色权限历史冲突目前只识别可确定的角色移除或明确为 `false` 的条件；复杂过滤、自然语言同义词或无可追溯来源不会自动判为过时。规则引用只证明结构关联，不证明完整建议已实现。未核实建议仍需用户参照原型检查；本批没有做在线模型判断或新一轮正式应用独立验收。

## 英文审阅回归断言同步

`confirmation-u3.browser.mjs` 原先等待英文标题“Review these provisional decisions”。本批交付审阅将标题改为“Review the prototype and provisional decisions”，以对应对当前原型及暂定事项的核对；旧测试仍等待原文。现仅按标题角色更新这一定位，原有业务、确认、拒绝及身份检查保留。`node --check code/studio-prototype/tests/confirmation-u3.browser.mjs` 与 `git diff --check` 通过。当前已有集成浏览器套件串行运行，本次没有并行启动浏览器；旧失败的具体堆栈及修订后的完整浏览器结果仍待集成复跑，不把静态检查当作浏览器通过。
