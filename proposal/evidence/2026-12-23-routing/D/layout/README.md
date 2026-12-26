# 记分板协作图布局复验

2026 年 12 月 23 日 18:48（北京时间）。建议保留新版布局。

对照的是同一次真实运行 `07e3514f-50d3-423d-96b2-8b38c46949d8`。Chrome 159 使用真实 Studio 路由和项目归档副本，打开指定运行。准备试用移到两支及其调用下方。两列中，独立预期仍在核验侧，两次设计和界面检查排在制页侧。较晚的同列调用沿中间空隙走。两条实线仍从核验与制页直接汇合。 [原图](../../chain/terminal-graph.png) · [原有连线读回](../../chain/terminal-graph-dom.json)

| 窗口 | 画布 | 读回 |
| --- | --- | --- |
| 1440 × 900 | 469 × 522 CSS px | [首屏](01-scoreboard-1440.png) |
| 1280 × 800，右栏收窄 | 419 × 486 CSS px | [两列](02-scoreboard-1280.png) |
| 1280 × 800，展开工作区 | 845 × 410 CSS px | [全图与汇合点详情](03-scoreboard-expanded-1280.png) |

三种尺寸均完整显示 9 个节点和 9 条记录连线。Chrome 路径采样检出交叉和穿卡均为 0。汇合点详情仍显示真实的两个前置。展开时汇合线沿外侧留白，窄栏时两列阅读顺序更直接。仅修改布局模块、相关 CSS 与两项定向测试，归档对话校验逐字节一致。

旧版首败记录到「准备试用」的 y 坐标为 287，最后一个节点为 467。尝试让展开布局的汇合线穿过中央时新增两处交叉，最终保留外侧走线。定向单测 7/7，协作 Chrome 4/4，包括原 4387 归档、并行与替代回放、真实本地打包、报销深链和本次记分板。 [首败](chrome-before.log) · [走线试验](chrome-layout-02.log) · [最终 Chrome](chrome.log) · [最终单测](unit.log)

在 `E:/AISEP_New/tmp/swarm-work/code/studio-prototype` 可重跑记分板用例。

```powershell
$env:AISEP_COLLAB_CHAIN_ARCHIVE = 'E:/AISEP_New/tmp/route-real-chain/data/projects/p_20261223_be09e8/kernel'
node --test --test-reporter=spec --test-name-pattern='archived scoreboard' tests/kernel-collaboration.browser.mjs
```
