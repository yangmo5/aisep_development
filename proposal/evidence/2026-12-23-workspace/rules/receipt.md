# DSL 与变更视图验收

2026 年 12 月 23 日。实际 React Studio、Kernel SQLite 工作版和本机 Chrome。测试服务绑定 `127.0.0.1` 的随机端口，数据根目录为临时目录。报销项目和输入都是合成数据，服务的模型客户端为空。

## 实测范围

| 路径 | 核对结果 |
| --- | --- |
| 活跃预览 → DSL → 文件 | 条件分支显示预览契约里的 `amount ≤ 500`，点击条件定位到 `/commands/0/effects/0/set/status/1`，源码显示同版内容并可打开代码与交付。切到已采用 V2 后显示 `≤ 200`，读取采用版文件省略 `requestId`。 |
| 变更 → 基版与预览 | V2 的 200 与预览的 500 来自契约叶节点差异。审批命令、本人读取及角色等八项保持来自契约对照。独立业务检查 1/1 来自单独编写的合成验收场景及其内核重放结果。 |
| 历史 V1 → 同版页面修订 | `ui/index.html` 内容有变化，`contract.json` 内容保持。页面修订仍为 V1。该版缺少业务与页面检查记录，界面分别显示未测与未记录。 |
| 未落实的改动 | 合成反例让旧契约的内核重放实际未通过，变更面板显示失败 0/1。预期和实际各返回一行，界面提示仍有差异并保留行内容的边界。 |
| 数据与权限 | 键盘能切到数据关系、打开已有 `ref(centre)` 引用，并查看角色资格矩阵。原型依据当前身份和内核执行规则判断具体记录的可用操作。英文暗色和默认中文亮色均通过实测。 |
| 文件与绑定缺口 | 返回 404 时仍可看到同一预览的工作版契约。历史文件可查看已声明的标记。HTML 注释里的标记不计入绑定，历史轮不提供在当前原型定位的入口。 |

Chrome 通过真实 HTTP 路由读取工作版、对话和源码。用例审计浏览器请求，允许的 POST 只有原型的能力和查询读取。合成候选的业务验收通过内核重放计算，页面截图记录工作台显示状态。

## 截图和日志

- 1440×900 中文亮色。[展开 DSL](01-dsl-expanded-1440-zh.png) · [预览源码](02-source-preview-1440-zh.png) · [变更对照](03-changes-preview-1440-zh.png) · [同版页面修订](04-page-revision-1440-zh.png) · [业务检查失败](05-change-failure-1440-zh.png)
- 1280×800 英文暗色。[数据关系](06-data-narrow-1280-en-dark.png) · [权限矩阵](07-permissions-narrow-1280-en-dark.png)
- 860×800 桌面窄窗中，流程区域宽 470 CSS 像素，分支改为两行且无横向溢出。[英文暗色条件分支](08-flow-narrow-860-en-dark.png)
- [专项 Chrome 日志](browser-tests.txt) · [首次窄栏测量失败](browser-narrow-first.txt) · [整页加载超时](browser-load-timeout.txt)

认可稿的蓝色条件节点、分支连线、并列版本值和按需展开的依据用于视觉对照。业务文字和数字由所选快照提供。第一轮 Chrome 有两处测试定位错误，分别是 500 命中多个节点和矩阵行选择器范围不正确。补测窄栏时发现 1050 像素窗口会隐藏侧栏，流程仍有约 597 像素。另一次在页面加载阶段达到测试超时，测试改为等待 DOM 和所验控件，保留失败日志。

## 复跑

在 `code/studio-prototype` 运行以下命令。`AISEP_RULES_EVIDENCE` 可设为截图的输出目录。

```powershell
node --test tests/kernel-rules.test.mjs
node --test --test-concurrency=1 --test-reporter=spec tests/kernel-rules.browser.mjs
node --test --test-concurrency=1 --test-reporter=spec tests/kernel-resume.browser.mjs tests/project-link.browser.mjs
npm test
```

专项单测 4/4，专项 Chrome 4/4，续画与项目链接 Chrome 回归 18/18，React Studio `npm test` 110/110。各组均无跳过。

真实模型、用户项目的实际采用、正式导出部署与现场盲评未测。
