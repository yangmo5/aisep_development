# Studio 前端整合验收

2026 年 12 月 23 日，UTC+08:00。根工作树以 `7c7c5e4` 为 HEAD，构建包含当时已落盘的整合改动。23:42:03 收到四个 Inspector 相关源码更新，23:43:35 完成根 `code/studio-prototype/dist` 整合构建，指纹已同步 Hegel，演示在隔离目录另行构建。[整合产物指纹](latest/build-fingerprints.json) · [整合源码清单](latest/frontend-sources.json)

23:49:29 补构建纳入了 #8 旁的提示「原型可按身份核对该记录」。已从实际入口 JS 核对中英文，组件测试确认提示与同一 #8 的试用读回可以同时显示。补构建 `npm test` 152/152、Sites 4/4，零跳过。下列 Chrome 结果对应 23:43 的整合批次。[当前产物指纹](copy-refresh/build-fingerprints.json) · [补构建日志](copy-refresh/build.log) · [单测日志](copy-refresh/npm-test.log) · [Sites 日志](copy-refresh/sites.log)

| 检查 | 结果 |
| --- | --- |
| `npm run build` | 通过。已生成客户端入口、Sites Worker 和托管配置。Vite 报告入口 JS 为 883.25 kB 的体积提示。[构建日志](latest/build.log) |
| `npm test` | Studio 152/152 通过，零跳过。[最终单测日志](latest/npm-test-final.log) |
| `npm run test:sites` | 4/4 通过，零跳过。[Sites 日志](latest/sites.log) |
| 23:42 更新后定向 Chrome | Chrome 159.0.8154.113，22/22 通过，零跳过。覆盖核对、澄清和恢复、历史入口、进入原型及归档对话。[Chrome 日志](latest/chrome.log) |
| 23:38 批次 Chrome 全套，含四份归档 | 39/39 通过，零跳过。归档源的对话和工作库哈希前后一致。[全套日志](chrome-with-archives.log) · [归档源哈希](archive-source-hashes.json) |

在隔离留言板经由实际审核操作核对同一条 `#1`，当前理解页显示「陈晨 未读回 → 已读回」。展开可见两次核对的时间，摘要只展示编号、身份和结果。规则区仍显示原有「未测」。历史、同编号的另一项目、切换身份或引用、取消引用、清除、放弃及采用均有反例。切回原选择人可继续读取仍匹配的结果，切标签未增加查询。[1280 收起](latest/understanding-readback-1280.png) · [1440 展开](latest/understanding-readback-1440-expanded.png)

报销项目的历史轮从「全部规则」「变更对照」「知识库」都查到同一个旧请求，返回后恢复对应入口的键盘焦点。历史轮保持只读。当前轮经「原型 · 打开试用」回到同一 iframe，保留试用草稿，未发业务命令。[历史三个入口](latest/workspace/13-history-understanding-1440.png) · [返回实际原型](latest/workspace/14-back-to-live-trial-1440.png)

更新后单测首跑保留了三项影响表断言和一个 Windows 导出验收子进程退出。复跑中，引用正文、绑定及无关夹具的范围断言通过，Windows 子进程也通过。余下的一项由 Maxwell 订正旧场景预期，补回原场景已经证明的「作者可见」。最终全量通过，复验前后五份构建产物和 323 项构建输入哈希一致。[首轮失败](latest/npm-test.log) · [第二轮失败](latest/npm-test-recheck.log)

本轮接线位于 `KernelWorkspace.jsx`、`KernelObservations.jsx` 和 `kernel-observations.css`。Chrome 验收在 `kernel-observations.browser.mjs` 与 `kernel-workspace.browser.mjs`。测试使用隔离项目、本地固定响应和静止归档，外部模型调用为零。Git 未提交。[文件检查与哈希校验](latest/consistency.log)
