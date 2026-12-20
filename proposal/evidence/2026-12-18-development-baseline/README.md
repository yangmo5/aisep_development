# AISEP V2 开发前基线

2026 年 12 月 18 日 · 本机 Windows，Node.js 24.15.0。核对现有代码和上一轮隔离试验，未改 Studio 功能，未访问用户项目或请求模型。下列结果只适用于文中命令。

## 从仓库根目录复查

```powershell
npm --prefix code run config
$example = 'proposal/evidence/2026-12-18-class-visibility'
$again = node "$example/check.mjs"
if ($LASTEXITCODE -ne 0) { throw '留言可见性回放失败' }
Compare-Object -ReferenceObject (Get-Content -LiteralPath "$example/observations.json" -Encoding utf8) -DifferenceObject $again
```

- 只核对允许展示的启动项。当前为 `unified`、`workflow-v3`、`advisory`、`internal`。`internal` 表示本机工程执行入口，不能用来判断每次请求选择的模型。浏览器项目和模型服务均未启动。测试自行创建的本地服务和临时目录除外。
- 本次回放退出码为 0，逐行比较无差异。[四种查询配置，两组测试身份](../2026-12-18-class-visibility/observations.json)均与上轮一致。脚本的断言包含故意构造的失败。返回 0 表示复现了差异，四种配置中只有一种满足约定。测试里的详情按业务键查询，Studio 真正的[关联详情入口](../../../code/agent-v1/server/requirements/space/hci/linked-records.mjs#L289)另外依赖当前列表、版本和选择，尚需单独验证。

## 定向测试

在 `code/` 执行下面的命令。桌面浏览器用例需要 Node 可找到 Playwright，`CHROME_PATH` 和 `AISEP_CHECK_BROWSER` 指向已安装的浏览器可执行文件。不要把本机版本路径写入项目默认配置。

```powershell
node --test --test-reporter=spec agent-v1/tests/workspace-collaboration.test.mjs agent-v1/tests/workspace-rules.test.mjs agent-v1/tests/requirements-query-filters.test.mjs agent-v1/tests/expectation-evidence.test.mjs test/role-understanding.test.mjs test/prototype-view-host.test.mjs agent-v1/tests/development-task-plan.test.mjs
```

| 运行 | 通过 | 失败 | 跳过 | 说明 |
| --- | ---: | ---: | ---: | --- |
| [第一次](focused.log) | 77 | 0 | 1 | 当前 Node 没找到 Playwright，跳过一项浏览器用例 |
| [补齐测试环境后](focused-browser.log) | 78 | 0 | 0 | 当前进程指定本机 Playwright 和 Chromium。浏览器用例检查既有时间线组件、停止与回退，未验证留言板界面 |

两次为同一测试集，不累计。未运行新的全量回归。[上一轮全量记录](../2026-12-18-rdl-versions/test-summary.log)为 1,534 通过、2 失败、1 跳过。失败项是[统一入口的回退断言](../../../code/agent-v1/tests/unified-intake.test.mjs#L58)和 [Windows 复用启动测试](../../../code/test/studio-config.test.mjs#L113)。前者有[业务编号的单独复现](../2026-12-18-rdl-versions/intake.json)，后者所需的根目录启动脚本仍缺失。跳过的是系统不允许创建测试符号链接。定向测试不含这两个失败项。

## 技术方案示例检查

逐段取出[开发方案](../../plans/2026-12-18-aisep-v2-development.md)内 T1–T12 标有 `contract` 的 JavaScript 代码，分别以 `node --input-type=module -` 执行。[12 段示例](examples.json)退出码均为 0。这些只用内置断言的小例子用于说明预期，未导入新产品实现，不计入上方 78 项定向测试。T0 的启动命令需要待开发的脚本参数，未当作程序执行。
