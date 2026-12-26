# 选择元素的记录反馈

选择模式把主题色轮廓画在最近一次鼠标移动或键盘焦点所在的业务记录上。`outline` 和 `box-shadow` 只参与绘制，无新增文案或常驻标记。临时 Tab 停靠点只加在未设 `tabindex` 的记录上。已有节点取得或失去记录标记时同步更新，取消选择后只清理客户端添加的属性。

## 离线真实工作台回放

Chrome 159 在 1440×900 的真实 React 工作台回放了两份原始 HTML。两页的 iframe 和记录坐标、尺寸在同一选择模式内的空闲、悬停、Tab 焦点三种状态中逐项相等。进入和退出选择模式时，宿主原有的临时说明占用 37.8 px。回放使用隔离 SQLite 与回环 HTTP，页面错误和实际模型调用均为 0。[JSON 证据](selection-feedback-replay/verified/selection-feedback-evidence.json)

- **浅色冰箱 C′。** 卡片原有 `tabindex=-1`。从工具栏按 5 次 Tab 到第二张同名卡片的「认领」按钮时，按钮保留原生焦点，整张卡片增加橙色轮廓。按钮没有命令标记。鼠标点击与 Enter 各只发出一次 `select Food #2`，食品仍未被认领。另一位居民在隔离库认领后，提交旧引用返回 `STALE_REFERENCE`，草稿保留并可改选第 1 条。选择中切换身份清掉旧引用和轮廓。
- **深色比分 C′。** 从工具栏按 4 次 Tab 到比分面板，绿色轮廓包住整条记录。点面板内的状态字段只发出 `select game #1`。选择中点击面板外的加分按钮、在面板上按 Esc，两次均无业务写入。退出后点击同一个加分按钮只发出一次 `add_point`，左方比分从 1 变为 2。

| 页面 | 试用中 | 选择模式空闲 | 悬停 | Tab 焦点 | 引用完成 |
| --- | --- | --- | --- | --- | --- |
| 同名食品 | [进入前](selection-feedback-replay/verified/food-before.png) | [空闲](selection-feedback-replay/verified/food-idle.png) | [橙色轮廓](selection-feedback-replay/verified/food-hover.png) | [第二个认领按钮](selection-feedback-replay/verified/food-keyboard.png) | [食品 #2](selection-feedback-replay/verified/food-after.png) |
| 深色比分 | [进入前](selection-feedback-replay/verified/score-before.png) | [空闲](selection-feedback-replay/verified/score-idle.png) | [绿色轮廓](selection-feedback-replay/verified/score-hover.png) | [比分面板](selection-feedback-replay/verified/score-keyboard.png) | [比分记录 #1](selection-feedback-replay/verified/score-after.png) |

## 验证命令

从仓库根目录运行回放，再串行执行定向测试。

```powershell
node proposal/evidence/2026-12-23-intent-ui/visual/selection-feedback-replay.mjs
cd code
node --test --test-concurrency=1 --test-reporter=spec kernel/test/selection-feedback.browser.mjs
node --test --test-concurrency=1 --test-reporter=spec --test-name-pattern="an actual filtered read|desktop follows chat locations" kernel/test/studio.browser.mjs
node --test --test-concurrency=1 --test-reporter=spec kernel/test/ui-guidance.test.mjs kernel/test/form-values.test.mjs kernel/test/http.test.mjs
```

- 沙箱 Chrome 定向回归 1/1 通过。覆盖动态挂载、为现有节点补标记、移除标记、页面自带焦点、`hidden`、鼠标移出和 Esc。初次使用 `about:blank` 内的沙箱 `srcdoc` 时 Chrome 在 `has_site_` 检查处崩溃，改用 Playwright 拦截的普通文档后通过。[测试代码](../../../../code/kernel/test/selection-feedback.browser.mjs) · [终验输出](selection-feedback-replay/verified/browser-tests.txt)
- 既有 Studio 定向回归 2/2 通过。覆盖放弃外观预览后恢复草稿、同名记录鼠标和键盘引用、身份切换及筛选条件隔离。[用例输出](selection-feedback-replay/verified/studio-focused-tests.txt)
- 基础 CSS、表单和值转换、HTTP/CSP 定向回归 23/23 通过。两份 CSS 字节一致。[测试输出](selection-feedback-replay/verified/static-tests.txt)

## 证据范围

连续移动经过原型空白处并移出后，Chrome 清理了轮廓。单独把回放的 `page.mouse.move(10, 10, { steps: 24 })` 改为单次 `page.mouse.move(10, 10)` 时，Chrome 把 `pointerout` 发给了工作台的 iframe 元素，沙箱页没有收到离开事件，轮廓残留。该边界只在这种跳转下复现，退出模式仍会清理。

真实选择交互复验两页。现有 [21 页宿主 CSS 回归](host-css-production-TKOtez/summary.json) 保留 lab 与 tools 结果。[选择路径报告](selection-path.md) 说明冰箱的命令标记缺口与引用协议的关系。[上一轮鼠标回放](selection-feedback-replay/selection-feedback-evidence.json) 单独保留。[先前 studio-entry 综合套件超时](next-results.md#studio-entry-综合套件未通过) 仍单列。
