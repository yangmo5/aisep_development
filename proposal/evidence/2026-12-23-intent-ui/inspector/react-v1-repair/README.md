# 报销本 V1 · React 工作台修复验收

2026 年 12 月 23 日 03:39:36–03:39:46（UTC+8）。Chrome 159.0.8154.113 用两份隔离构建连接 4385 上同一已回答的报销本工作版。确认了原问题卡、合成答复的入库轮次、当前版本及契约哈希。两版均使用默认同事身份，工作版始终是 V1。截图遮盖了右栏查询返回的记录内容。

## 实测结果

- **中英项目理解。** 旧版英文在两种尺寸下均丢失目标、2 项任务与 4 步的业务表述。新版两种语言均显示同一工作版的完整目标、任务和 4 步。英文界面用「Original wording」保留业务原句，读得到本人登记和查阅、200 元门槛、先点头生效及点头后退出待办。点击步骤仍会打开本版对应规则。离线验证中，未发送的对话和改答草稿在换语言后逐字保留，原型仍使用同一会话。
- **完整的答复出处。** 三张题卡逐字匹配同一轮入库的答案，旧版的「已提问」更新为「已回答」。待答显示「待回答」。处理中或续画中断沿用该次提交的实际状态。历史轮只按选中轮的题号和记录配对。无匹配答案时保留提问时点，缺关联时显示「提问未关联」。
- **键盘。** 规则的 Q 只定位题卡，筛选从现有题卡按钮发起。Q1、Q2、Q3 仍分别关联 2、2、3 项规则。四组均用 Tab、Enter 验证定位题卡、清除筛选回到发起筛选的按钮、打开同一原型后聚焦「试用原型」标签。定位后按 Tab 可以继续操作，焦点可见。所测容器无横向溢出，Chrome 页面异常为 0。

| 桌面 | 英文项目理解 | 简中项目理解 | 答后状态与键盘 |
| --- | --- | --- | --- |
| 1440 × 900 | [旧版](before/1440x900-en-flow.png) · [新版](after/1440x900-en-flow.png) | [旧版](before/1440x900-zh-flow.png) · [新版](after/1440x900-zh-flow.png) | [旧状态](before/1440x900-zh-choices.png) · [已回答](after/1440x900-zh-choices.png) · [规则 Q3](after/1440x900-zh-q3-rules.png) · [题卡焦点](after/1440x900-zh-q3-focus.png) · [试用焦点](after/1440x900-zh-trial-focus.png) |
| 1280 × 800 | [旧版](before/1280x800-en-flow.png) · [新版](after/1280x800-en-flow.png) | [旧版](before/1280x800-zh-flow.png) · [新版](after/1280x800-zh-flow.png) | [旧状态](before/1280x800-en-choices.png) · [Answered](after/1280x800-en-choices.png) · [题卡焦点](after/1280x800-en-q3-focus.png) · [试用焦点](after/1280x800-en-trial-focus.png) |

[修复前机器回执](before/report.json) · [修复后机器回执](after/report.json) · [22 张图片的尺寸与回放包哈希复核](logs/artifact-check.json)

## 实测边界

脚本对 4385 只转发 expense 的工作台和对话 GET、同一会话的原型 GET，以及固定身份的无参数 POST caps 和 POST query myClaims。前后合计 8 次 caps、8 次 myClaims，均为 200。业务命令、身份切换、设置、批准和模型调用均为 0。名单由已知的合成项目元数据在浏览器内提供。下载和 WebSocket 关闭，其他网络请求默认截断。正式记录与模型运行资料由服务原处保管。

校核了该已初始化内核的读取路径。V1 契约没有 extern。caps 和 myClaims 只读取业务数据，打开内核时的追踪表与触发器是连接内临时对象。在用同一契约初始化的隔离 SQLite 中跑两条真实处理路径后，工作库字节和目录持久条目完全一致。[只读路径复核](logs/read-proof.log)

此处的真实结果覆盖默认身份的原型加载、能力与列表回读，以及工作台展示和导航。页面列出的 5/5 是版本已有的独立检查，现场采集过程只读取其展示。续画、历史和其他身份隔离由离线夹具覆盖。现有 4385 进程仍在使用原环境，前后两份静态前端由各自的 Chrome 会话载入。

## 离线检查

| 检查 | 结果 |
| --- | --- |
| 先写回归，在旧实现运行 | 英文缺原句和两组键盘用例失败，答卡状态用例读到「已提问」。[Chrome 失效回执](logs/red-chrome-checked.log) · [状态失效摘录](logs/red-unit-excerpt.log) |
| 隔离 npm run build | 前后构建均通过，保留 Vite 的主包体积提示。[修复前](logs/build-before-checked.log) · [修复后](logs/build-final.log) |
| 隔离 npm test | 96 项通过，0 跳过。[测试日志](logs/npm-test-final.log) |
| 离线 Chrome | 9 项通过，含原续画路径、语言切换、同题追溯及双向焦点。[测试日志](logs/chrome-verified.log) |
| 原 Inspector Chrome 离线夹具 | 两个尺寸、中英、历史版与检查展示通过。48 张夹具图，外部请求和页面异常均为 0。[夹具回执](logs/legacy-fixtures.log) |

## 回放

[前后两份静态客户端](client-builds.zip)只含构建页面、静态资源和字体许可。Chrome 配置、项目数据库、会话、API 响应与试用记录没有进入归档。脚本以已归档的原问题卡、答复请求和契约哈希为准，4385 以外的地址与非白名单请求都不转发。

从仓库根目录执行。需要已安装的 Chrome 和项目本地 Playwright。实时回放要求 4385 仍提供这份答后 V1，并使用新目录输出。

~~~powershell
$evidence = (Resolve-Path 'proposal/evidence/2026-12-23-intent-ui/inspector/react-v1-repair').Path
$replayDir = Join-Path (Resolve-Path 'tmp').Path ('expense-v1-replay-' + [guid]::NewGuid().ToString('N'))
New-Item -Path $replayDir -ItemType Directory | Out-Null
Expand-Archive -LiteralPath (Join-Path $evidence 'client-builds.zip') -DestinationPath $replayDir
$capture = Join-Path $evidence 'capture-expense.mjs'
node $capture before (Join-Path $replayDir 'client-before') $replayDir
node $capture after (Join-Path $replayDir 'client-after') $replayDir
~~~

[实时只读回放脚本](capture-expense.mjs) · [隔离读取证明](verify-read-path.mjs) · [Chrome 夹具与回归入口](../../../../../code/studio-prototype/tests/kernel-resume.browser.mjs) · [问答状态回归](../../../../../code/studio-prototype/tests/kernel-inspector.test.mjs) · [离线回环守卫](offline-loopback.cjs)

现有 Chrome 回归可在具备本地依赖的隔离代码副本直接运行。以 [离线回环守卫](offline-loopback.cjs)设置子进程的 NODE_OPTIONS 预加载路径和 AISEP_RECHECK_NETWORK_LOG 诊断文件，将 TEMP、TMP 和 npm 缓存指向隔离目录。先运行 npm run build，再运行 npm test 与 node --test --test-reporter=spec tests/kernel-resume.browser.mjs。离线夹具使用本地合成输入，无需 4385。
