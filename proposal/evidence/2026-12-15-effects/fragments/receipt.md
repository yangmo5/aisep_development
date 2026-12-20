# v12 任务 5 · 双录音时间轴独立试验

2026 年 12 月 15 日，桌面 Chrome 159.0.8154.58。原话为“把两段录音的标记放在同一时间轴，点某个标记从对应片段试听”。本次只验证这项局部交互。宿主提供标记查询、按标记播放和记下当前标记三个独立绑定。最后一个操作用来核对写入边界。

**两种窗口下均可试用。** 点击和按键能从对应录音的正确位置起播，失败时原生表单的草稿仍然可用。试验使用独立本机页面、合成数据和预写的模型回答。未接 Studio 共享入口，未读取项目或调用模型。没有用户批准、真人听感结论、正式交付证据或未见题对照。

[原始回执](desktop/receipt.json) · [获准声明和合成回答](desktop/synthetic.json) · [1440 × 900](desktop/timeline-1440.png) · [1280 × 800](desktop/timeline-1280.png) · [失败时保留草稿](desktop/fallback-1280.png)

## 观察结果

| 核对项 | 浏览器及宿主实测 |
|---|---|
| 同一时间轴 | 直接读取按钮中心和轨道的位置。甲位于 25%，乙位于 62.5%。重新挂载同一候选并将甲改为 0.875 秒后移至 43.75% |
| 播放进度与文件 | 甲由鼠标触发，从 0.50 秒起播，两个窗口分别观测到 0.622、0.623 秒，随后切到乙。乙用 Enter 从 1.25 秒起播，收到结束事件且播放器时间为 2 秒。分别读取播放器实际加载的字节，SHA-256 对应 440 和 660 Hz 的两份 64,044 字节合成 WAV |
| 操作 | Space 记下乙的标记 `m2`。整个错误和恢复流程结束后仍然只有这一笔合成写入。加载时擅自提交、未声明的字段、被移除的绑定和变更后的字段类型均被拒绝 |
| 隔离 | 通过 `sandbox="allow-scripts"` 的独立框架创建 Worker。Worker 实测源为 `null`，无 `document` 和 `localStorage`，访问本机探测地址失败，IndexedDB 打开返回 `SecurityError`。无额外 HTTP 请求和未捕获页面错误 |
| 切换与销毁 | 切角色后 Worker 关闭，两份播放器资源均释放，撤销两个对象地址。查询等待中切换同角色成员，旧结果返回 `stale`。移除挂载点后无法继续调用。定向测试另测项目、工作版、主动撤销和有效期 |
| 恢复 | 源摘要改变、加载失败、执行超时、点击回调异常时提示可继续用原生视图。错误后原生草稿原样提交。此前通过的候选能重新挂载。浏览器刷新后由试验宿主再次提供已保存的候选，不会再次生成 |

桌面实验执行一次合成生成回调，耗时 1 毫秒。真实模型请求、重试、构建和人工批准均为 0。合成回答没有 token 用量。完整两窗口实验约 13.8 秒，含浏览器启动、播放、负例和刷新，不代表模型延迟。时间及摘要见原始回执。

## 集成约定

- [候选校验和生成](../../../../code/agent-v1/server/requirements/space/agents/workflow/view-fragment.mjs)只接收已经确认规则和授权的单项局部需求。调用方先判断原生和现有组合能力是否足够。`request` 是可提供给模型的交互摘录，不要传真实记录、秘密或完整项目。模型只收到这段摘录、签名、绑定版本和按形状产生的合成值。
- `validateViewFragment({candidate, declaration})` 同步检查 `{version, html, css, js}`，返回 `{ok, fragment, error}`。`generateViewFragment({request, declaration, generate, signal, timeoutMs})` 异步返回相同字段及 `meta`。只在显式请求中调用一次注入的 `generate({messages, signal})`，兼容现有 `modelClient.chat(messages, [], {signal, responseFormat:'json_object', temperature:0})` 的 `{content, usage}`。未提供生成器、取消、过期、截断和带工具调用的回复均不会安装。`meta.calls` 统计注入函数的调用次数，实际模型及传输重试需从调用方计量。
- `declaration` 包含非空字符串 `version` 及 `queries`、`commands`、`effects` 三张由 ID 指向 `{input, output}` 的表。`input` 是对象。叶子可用 `string`、`number`、`boolean`，单项数组表示列表形状，`output: null` 丢弃返回体。输入多余字段拒绝，输出只投影已声明字段。可选 `scope` 限定 `projectId`、`roleId`、`actorId`，`expiresAt` 为 Unix 毫秒时间戳。声明和源码分别校验 SHA-256。摘要用于匹配版本，授权始终由宿主提供。
- [浏览器宿主](../../../../code/agent-v1/ui/studio/prototype-view-host.js)的 `mountPrototypeView({container, fragment, declaration, getContext, query, command, emit, signal, onFallback, title})` 返回 `{ready, refresh, destroy}`。`await handle.ready` 得到 `{ok, error}`。`handle.refresh()` 同步核对活跃身份，失效即撤销。`await handle.destroy()` 立即停止接收操作并等待移除框架。每次替换前销毁旧实例。`onFallback({code, message})` 便于宿主获知启动或运行中的失败。
- `getContext()` 必须实时返回 `{projectId, version, roleId, actorId}` 四个非空字符串，缺少有效身份时停止挂载。建议 `version` 取工作版哈希，`actorId` 区分同角色的 `participant`。使用 persona 时由宿主将有效角色范围、`personaId` 与 `contextHash` 映射为稳定的身份标识，保留服务端原来的 persona 校验。三种回调均接收 `(id, input, {context, signal, onDispose})`。按绑定从已授权数据读取，操作提交前另核对业务条件和记录权限。异步资源用 `onDispose(fn)` 注册释放，传输使用 `signal`。撤销会丢弃旧响应，已经由后端提交的写入不会自动回滚。
- 建议在 [mountBusinessPrototype](../../../../code/agent-v1/ui/studio/business-prototype.js) 旁保留独立挂载点，避免 `post()` 触发的重绘反复装载或重查。`requestIdentity` 开始切换时立即销毁旧实例，完成切换后根据新授权挂载。宿主销毁时一并清理。查询和命令沿用 [原生试用接口](../../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs)，保留原有试用 `version`、`expectedRevision`、`requestId`、`working` 和身份校验。视图绑定版本不替代这些请求字段。事件由宿主管理本机媒体。可直接查看[独立脚本](../../../../code/agent-v1/scripts/check-prototype-view-host.mjs)的 `install` 和 `observePlayer`。

生成的 JS 只在 Worker 内运行。渲染器接受受限的布局、文本和按钮，通过 `ui.add`、`ui.style`、`ui.text`、`ui.on` 交互。业务入口限 `view.query`、`view.command`、`view.emit` 和 `view.onDestroy`。每次真实按钮事件最多转交一个命令或事件，浏览器自动化点击只作为测试。校验成功未保证视觉结果正确。未验证任意 HTML、复杂 CSS、任意脚本资源消耗、其他浏览器或完整 Studio 的身份切换和草稿恢复。已安装版本的持久化、宿主重新授权、真实业务权限和入口均由集成方负责。

## 复跑

从 `code/` 运行，需 Node.js 24、本机 Chrome 及可解析的 Playwright。可设置 `NODE_PATH` 指向已有包目录，`CHROME_PATH` 指向本机 Chrome。缺少依赖时定向测试会明确跳过浏览器项。独立脚本默认在系统临时目录新建回执，可用 `--output` 指向父目录已存在的新目录。

```powershell
node --test test/prototype-view-host.test.mjs
node agent-v1/scripts/check-prototype-view-host.mjs
```

[定向测试](../../../../code/test/prototype-view-host.test.mjs) 16 项均通过，含实机 Chrome。初次 `npm test` 为 947 项中 943 通过、3 失败、1 跳过。失败集中在并行开发中的 `requirements-effect-tasks.test.mjs`，涉及效果任务、分派前检查和依赖诊断。该文件随后单独复跑 9 项均通过。系统拒绝创建用于测试的符号链接，相关用例跳过。

第二轮 `npm test` 发现 959 项，955 通过、3 失败、1 跳过。新增的 16 项本轮均通过。全量运行期间工作区仍在并行变更，两个总数对应不同时间的代码。跳过原因仍是操作系统拒绝创建符号链接。

| 第二轮未通过的文件 | 实际差异 | 后续串行核对 |
|---|---|---|
| `phone-inspection-generated-runtime.test.mjs` | 文件匹配检查拒绝了被固定的文件，错误种类与用例预期不同 | 该同名用例的 4 个输入均通过 |
| `publication-evidence.test.mjs` | 读取 `state.development.publication` 时值缺失 | 对应用例通过 |
| `requirements-workflow-v3-integration.test.mjs` | 第 533 行 `requirements.current` 为假 | 第一次串行重跑到第 631 行，重启后的交付仍被 `DELIVERY_REQUIREMENTS_RELEASE_STALE` 和 `PLAN_STALE` 拦下。同一时段可见其他工作流和任务计划代码变动，未判定因果关系 |

最后单独执行 `node --test --test-name-pattern="V3 HTTP intake, trial, scoped adoption" agent-v1/tests/requirements-workflow-v3-integration.test.mjs`，仍在第 561 行调用的第 533 行断言失败，实际为 `false`。本次保留该集成问题供协调方核对，没有修改共享实现或测试预期。以上全量和重跑结果与独立时间轴的实测结果分开记录。
