# 界面提示对照复跑

在项目根目录运行。生成脚本会打印本次目录，把该目录传给浏览器脚本。浏览器复验可用 `--case food` 或 `--arm C` 缩小范围，每次都会新建检查目录。

```powershell
node proposal/evidence/2026-12-23-intent-ui/visual.mjs --dry-run
node proposal/evidence/2026-12-23-intent-ui/visual-check.mjs <本次目录>
```

只跑第四组时，传入新的合成契约配置。示例同时检查文字、整数和枚举录入。

```powershell
node proposal/evidence/2026-12-23-intent-ui/visual.mjs --dry-run --fourth proposal/evidence/2026-12-23-intent-ui/visual/fourth-example.json
node proposal/evidence/2026-12-23-intent-ui/visual-check.mjs <第四组本次目录>
```

配置包含 `contract` 和本机 `check`。可附上同源 `design`、`labels` 以及供 dry run 使用的 `dryHtml` 或同目录 `dryHtmlFile`。离线检查选用一个免参数且返回 `_id` 的查询，用真实提交返回的 ID 定位后续记录。查看 [第四组配置](fourth-example.json) 及 [前三组动作](cases.json)。缺少离线 HTML 时，dry run 仍会保存三个请求预览，并记录页面回放缺项。

## 请求和证据

- 三组共用合成契约和历史 `design.json`。同源标签存在时全组使用。A 使用冻结提示和绑定，B 在其末尾增加指定指引，C 由当前生产函数生成提示与 `direction`。场景、验收预期、测试输入和归档 HTML 留在本机。试用身份在浏览器执行时固定。
- Dry run 让项目 meter 回放归档或手写 HTML。食品 B 人工注入一次截断以核对首稿与修复留存。正式请求使用项目 meter 和 Studio 同款配置，初稿及最多一次常规修复均为 `low`。只有收到明确启动消息后才使用 `--live`。配置一致性只记录布尔值。
- `manifest.json` 保存来源及摘要值。每个单元保存请求、`usage.jsonl`、原始首稿、失败记录和可用 HTML。浏览器 `result.json` 保存真实提交、页面回读、持久化对照、键盘焦点、拒绝检查和计算后的 CSS。失败保留截图。浏览器只连接该单元的本机隔离服务。
- 对照 1280×800 的真实 Studio 右栏与 1440×900 的独立窗口。用同一动作走空态、处理过程、结果与刷新。拒绝项同时核对界面的可用操作和内核裁决。视觉层级、措辞和构图仍需人工看图。

## 本次离线结果

- 前三组 9 个 HTML，10 次模拟 meter 调用，0 次真实调用。18 项浏览器检查通过，84 张截图，102 次真实本机写入并回读。截图采样未发现整页横向溢出。[生成汇总](dry-pcwIMx/summary.json) · [Chrome 汇总](dry-pcwIMx/check-xBgvWn/summary.json)
- 第四组独立完成 3 个 HTML 与 6 项浏览器检查，0 次真实调用。[生成汇总](dry-fJriH1/summary.json) · [Chrome 汇总](dry-fJriH1/check-ROqRYc/summary.json)
- 各组 dry run 复用同一份离线 HTML。截图和业务回放用于验证执行脚本。A/B/C 的实际界面差异待真实生成后评估。
