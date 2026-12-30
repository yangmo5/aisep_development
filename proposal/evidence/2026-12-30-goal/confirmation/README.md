# U3 确认交付回执

## 范围和来源

- 运行时间：2026-12-30，本机隔离临时数据目录与随机空闲端口，未使用 4761 或原有项目数据。使用真实 Studio、Kernel 服务和本机导出应用。
- 数据与页面来自 `kernel-library-fixture.mjs` 的合成样本；暂定事项和操作均由测试构造。模型客户端为遇调用即报错的桩，计数为 0。浏览器只允许访问本机地址。
- 勾选和确认由自动化模拟，不是真人批准。工程方式选项截图中的 Harness 可用状态为浏览器桩，仅检查设置，没有执行 Harness 或请求模型。

## 通过的定向检查

- `code/studio-prototype`：`node --test --test-concurrency=1 tests/confirmation-u3.browser.mjs`，1/1 通过。Chrome 桌面 1440×900、1280×800，检查弹窗未越界且无横向溢出。
- 首次审阅、重开与审阅请求失败均不生成应用；有暂定项时默认未勾选，拒绝无审批字段的直接生成，明确勾选后传递版本、哈希、摘要与项目 ID。无暂定项也可以生成。
- 打开审阅后修改暂定内容或移除全部暂定项，前端提交前的重新读取使旧确认失效。另一标签采用新版本后，旧页确认失效；预览期间入口禁用。最终请求网络中断后，必须重新获取并勾选。
- 返回后同一 iframe、试用身份、未发送对话草稿和表单输入保留。审阅和返回模型调用为 0。
- 实际生成本机交付包，创建合成账号并登录。正式库最初为空；超限请求被拒绝且未写入，合法数量写入并读回。自动检查 1 次，场景 1 个、2 步，独立性未知，不能称为独立验收。未进行部署。
- `code/kernel`：`node --test --test-name-pattern "default review is version and content bound" test/studio-delivery-evidence.test.mjs`，1/1 通过，覆盖有暂定项时服务端对摘要变更的拒绝。
- `code/studio-prototype`：`npm run build -- --outDir C:/Users/MoreYoung/AppData/Local/Temp/aisep-u3-build-terra-final`，通过，不写共享 `dist`。`git diff --check` 对本轮跟踪的源码通过。

## 仍需对接和限制

1. **H3 空审阅的原子绑定未通过。** `node --test tests/confirmation-u3-h3-boundary.test.mjs` 实测 0/1。先读取有暂定项的审阅，再从同一合成项目中移除该项，提交旧的版本、哈希、摘要和 ID，服务端返回 200，预期 409。原因是 `defaultsReviewAccepted` 对当前空列表直接返回 true。前端提交前重新读取可阻止一般过期，但两次请求之间仍有竞态。需 H3 在服务端对空列表同样原子校验审阅摘要、版本与 ID，并重新运行此测试；旧客户端没有审阅凭据时如何兼容应保持不得把过期页面当作有效确认的产品约束。
2. `KernelNavigation.jsx` 的既有导出入口提示仍有“通过验收”文案，其依据可能只是自动检查。该文件不在本轮写入范围，生成结果窗口已按实际证据标明自动检查和独立验收的区别，需导航负责方同步修正。
3. 合成夹具自带的 HTML 未捕获被拒绝命令抛出的异常，因而未显示行内拒绝提示；服务端响应为 `INVARIANT`，查询结果证明无写入。这不是对通用生成界面拒绝反馈的通过结论。
4. 旧的 `node --test --test-concurrency=1 tests/kernel-delivery-preview.browser.mjs` 未通过，停在旧的“开发者版”按钮选择器，当前入口已移入设置。该旧测试本身未改；本轮专用 Chrome 用例已覆盖预览禁用与旧页失效。
5. 真实 Harness 工程生成、部署与真人验收均未执行。进度截图为了留足拍摄时间，将真实生成响应延迟返回 1.2 秒；没有模拟生成结果。

## 截图和机器回执

- [暂定事项审阅 1440](01-review-defaults-1440.png)
- [英文深色审阅 1280](02-review-english-dark-1280.png)
- [旧页确认失效 1280](03-old-review-rejected-1280.png)
- [无暂定项审阅 1440](04-review-no-defaults-1440.png)
- [生成进行中 1440](05-generation-in-flight-1440.png)
- [生成结果 1440](06-generation-result-1440.png)
- [合成应用运行结果 1440](07-generated-app-synthetic-data.png)
- [模拟 Harness 可用时的工程设置 1280](08-synthetic-harness-settings-1280.png)
- [Chrome 机器回执](u3-browser-result.json)
