# 本机交付登录边界回执

日期：2026-12-30。针对 fresh V1 的真实反例，本机交付审阅和生成结果均使用同一段提示：“本机应用需账号登录，预设角色不代表匿名开放。若需求包含免登录访问，本机应用尚不支持，不能计为已验收。”提示位于审阅对话框固定区域，长列表滚动后仍可见；只在选择 `kernel-native` 时显示，切换到 `deepseek-harness` 立即隐藏。生成结果按实际提交的方式使用相同提示，避免“自动检查通过”被误读为匿名体验通过。导出包 README 同步说明并要求核查未登录请求被拒绝。

本批不新增匿名权限，也不更改业务规格、用户实答或独立验收状态。提示适用所有本机应用；是否存在免登录需求仍需对照具体项目，未试图从角色名推断。工程生成的登录和匿名能力不由此提示作判断。

## 依据与验证

- 真实 fresh V1 曾明确选择“所有访客可直接浏览”。在修复后的审阅中模拟限定范围确认并生成本机包后，独立未登录浏览器看到登录页，查询返回 HTTP 401 `SESSION_REQUIRED`；登录 visitor 能查询不等于匿名直读。该业务整体未通过；包内自动检查没有覆盖此反例。独立复测及版本对照见 `proposal/evidence/2026-12-30-sprint/integration.md` 的 21:57—22:02 节，以及本机 `tmp/astra-integration/board-next/fresh-native-verify-2159/`。
- Chrome 组件回归 `node --test --test-concurrency=1 --test-reporter=spec tests/default-relevance-review.browser.mjs`：4/4 通过。覆盖默认本机、工程生成可用时来回切换、两种生成结果、本机提示和独立验收文字；确认函数为模拟，不调用模型、不代表用户授权。新增用例先运行失败，再实现并通过。
- 服务端关联测试 `node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/studio-delivery-evidence.test.mjs`：15/15 通过；覆盖自动检查、独立依据、审阅摘要及阻断。
- 实际 Studio：从 `studio-fresh-fallback-20261230-2145` 新克隆 31 文件，源稳定且逐字节一致、2 个 SQLite 完整性通过。使用隔离代码 `259a042d` 加交付审阅产品文件和本批 UI/README，在独立端口 `52150`、Chrome 1440×900 打开 fresh V1。滚动至审阅末尾时提示仍位于对话框固定区域；审阅请求 1 次，生成及对话请求 0 次。截图和记录在 `tmp/astra-integration/board-next/native-auth-terra-2210/native-auth-review.png`、`native-auth-review.json`。该隔离环境的 DeepSeek Harness 未就绪，切换工程方式由上述组件回归模拟覆盖，不声称实际工程生成已测。没有勾选确认或生成，测试进程已停。

限制：本批未解决 fresh V1 的匿名访问，也未执行新一轮正式包业务验收。V7 的保持检查及资料姓名来源仍是独立阻塞，不能因为提示或自动检查通过而宣布交付。
