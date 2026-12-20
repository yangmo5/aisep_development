# 双录音标记局部视图的单次真实生成

2026 年 12 月 15 日，上海时间 19:00:32 至 19:01:15。**生成失败，未取得可运行候选。两种桌面尺寸的原生回退均通过。** [旧回执](../receipt.md)中的时间轴和播放器来自预写的合成回答，两次实验分开计量。旧目录的六份文件已逐一核对 SHA-256，内容未变。

## 输入与单次请求

> 把两段录音的标记放在同一时间轴，点某个标记从对应片段试听。

[独立发起脚本](../../../../../code/agent-v1/scripts/generate-prototype-view-once.mjs)使用当前 Studio 配置解析器与模型路由器，在独立空目录读取设置。没有启动 Studio 服务、打开已有项目或发起工程构建。[生成函数](../../../../../code/agent-v1/server/requirements/space/agents/workflow/view-fragment.mjs)使用 `prototype-view/2` 通用宿主提示，明确了面板尺寸、受限语法和布局计算规则。[实际请求体](request.json)只有系统协议和一条用户消息。用户消息含上面的原话、`timeline.1` 合成接口 `markers`、`pin`、`play` 和按类型自动生成的样例。未发送身份范围、测试标记值、录音、旧答案、验收代码或项目记录。

| 指标 | 本次实测 |
| --- | --- |
| 选择与返回模型 | `deepseek-official`，请求和返回均为 `deepseek-flash`，请求 `reasoning_effort=high` |
| 生成与传输 | 1 次真实调用，1 次 HTTP 请求，0 次重试，0 次工具调用，未调用其他模型 |
| 设置 | `max_tokens=12000`，JSON 对象，非流式，温度 0，禁用重定向 |
| 结果 | HTTP 200，`finish_reason=length`，可见正文 0 字节，生成耗时 42,911 毫秒 |
| 输入 | 713 token，缓存命中 0，未命中 713 |
| 输出 | 12,000 token，其中 12,000 为推理 token |
| 合计 | 12,713 token，推理用量已包含在输出中 |

[生成与传输记录](generation.json)包含请求标识、模型返回的用量明细、时间、摘要和校验结果。[响应字段](response.json)由该记录和[原样正文](response.txt)汇集。正文确为空，文件长度为 0，未保存内部推理、请求头或密钥。传输记录中的 `success` 仅指获得了服务响应。`generateViewFragment` 因输出截断返回 `ok=false`、`error.code=response` 和 `fragment=null`。没有修补、重试或换用合成答案。

## 同一浏览器的回退实测

[离线脚本](../../../../../code/agent-v1/scripts/check-prototype-view-host.mjs)核对请求体、正文、生成模块和宿主摘要，用归档字段离线复现生成拒绝。然后将空结果 `fragment=null` 交给[原浏览器宿主](../../../../../code/agent-v1/ui/studio/prototype-view-host.js)，验证即使误传空候选也能保住原生表单。这里的 `source` 是宿主对空内容的拒绝，和生成阶段的 `response` 分开记录。浏览器版本、宿主源码、两份合成 WAV 的摘要与[原实验](../desktop/receipt.json)一致。

| Chrome 159.0.8154.58 | 操作 | 结果 |
| --- | --- | --- |
| [1440 × 900](desktop/fallback-1440.png) | 编辑保留的草稿，鼠标点击保存 | 页面回显更新后的原生记录 |
| [1280 × 800](desktop/fallback-1280.png) | 编辑保留的草稿，Tab 和 Enter 保存 | 页面回显更新后的原生记录 |

[浏览器回执](desktop/receipt.json)记录 `ok=false`、`fallbackOk=true`、`candidateTest=not-run-no-candidate`。两个窗口都提示可继续使用原生视图。均未创建 iframe 或 Worker，局部视图查询、命令写入、播放、外部请求、页面错误、构建和真实模型调用均为 0。原生保存仅在独立页面内回显。没有验证真实生成的时间轴、播放位置、播放结束或真人听感，也未验证共享 Studio 入口。单次结果不足以估算成功率。

集成时仅在 `result.ok` 且有 `result.fragment` 时调用 `mountPrototypeView`。遇到本次的 `response` 错误，保留现有原生视图与输入并显示生成失败提示，避免自动重发。计量应读取模型客户端返回的完整 `usage`，生成函数的简化 `meta.usage` 不含嵌套推理用量。

## 离线复核

本次定向测试 16 项全过，无跳过。原有浏览器测试使用合成回答。未跑全量。以下命令从 `code/` 运行，需本机 Chrome 和可解析的 Playwright。省略输出目录会在系统临时目录新建回执。命令不加载真实发起脚本。

```powershell
node --test test/prototype-view-host.test.mjs
node agent-v1/scripts/check-prototype-view-host.mjs --replay-rejection ../proposal/evidence/2026-12-15-effects/fragments/flash-high
```