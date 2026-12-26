# 取样、版本与复验方法

[返回汇总](visual-summary.md) · [实费清单](manifest.json) · [逐次请求摘要和浏览器历史](audit-check-XGZgI5.json) · [交叉核验](evidence-check.json)

## 输入与查重

- 画框取自 4385 合成项目归档。[最终契约](../../studio/frame/requests/ad77edf9-acdc-4a92-b61b-ed6b609f24ed/snapshot/contract.json)、[设计](../../studio/frame/requests/ad77edf9-acdc-4a92-b61b-ed6b609f24ed/snapshot/design.json)和[标签](../../studio/frame/requests/ad77edf9-acdc-4a92-b61b-ed6b609f24ed/snapshot/labels.json)均与[最后一次修订](../../studio/frame/requests/ad77edf9-acdc-4a92-b61b-ed6b609f24ed/model/808accbd-2f7f-4327-a7ea-d879040792e7/raw/06.txt)匹配。`computeTotal` 取自该修订的 [extern](frame/extern.json)，仅供本机执行。归档原有 4 个场景全部通过。另手算 2 × (37 + 58) × 4 = 760 厘米，2 × (46 + 73) × 3 = 714 厘米，重开 SQLite 后逐行核对。试用运行于隔离的本地临时库。
- 首轮三个历史契约均使用原 `design.json`，同源标签缺失，三组都未传。第四题 [A](frame/A/request-1.json)、[B](frame/B/request-1.json)、[C](frame/C/request-1.json) 均含同一完整设计、真实 `design.direction` 与标签。A 采用冻结旧指引及绑定，B 在 A 末尾加指定简短指导。C 另带生产 `direction.business`，其中焦点是三个输入与总米数。画框实践列表为空，未人为补入。前三题 [冰箱 C′](food/C/request-1.json)、[记分 C′](score/C/request-1.json)、[留言 C′](board/C/request-1.json) 与首轮 C 的指导和方向均有变化。
- 所有首稿仅含业务资料、提示和绑定。没有 `scenarios`、测试步骤、预期、浏览器记录、归档 HTML 或 `brief`。唯一的[修复请求](food/C/request-2.json)附上原首稿和通用截断诊断。模型收到的测试资料为空。浏览器试用身份和步骤固定在各题的 `check.json` 中。
- 归档 Studio 两次制页在新版指引之前，且有单独 `brief`，早一稿契约也不同。通过项目实验账本检查完整请求，以模型、强度、系统提示及序列化业务数据的 SHA-256 定位。网络发送前独占登记。实费前六份新输入无精确命中。结束后[零费用复查](../dry-second-4WkO5l/manifest.json)六份均指向本轮首稿，账本仍为首轮 11 条加本轮 7 条。

## 时间与源码

按归档主机当地时间 2026 年 12 月 23 日（UTC+8）。[首次离线预检](../dry-second-ZjXckY/manifest.json)冻结约 02:29 的新版指导。[第一次启动](../live-second-kXclTB/blocked.json)因 02:41 的身份提示变化，在计量前拦下，0 次调用。随后生产代码还调整了 `design.direction` 的传递。实验保留预检版完整设计与已核验提示，同时校验生产提供的契约、方向、标签和绑定。[第二次预检](../dry-second-VbeASS/check-Di21oU/summary.json)通过 22 项，12 份首稿输入与首次预检、正式运行逐字节一致。实际生成从 02:48:10 到 02:51:37，时间精度见 [summary.json](summary.json)。

下表是 SHA-256 前 12 位。完整摘要见 [manifest.json](manifest.json) 的 `sourceProof` 和 `sources`。实际发出内容以每个 `request-*.json` 为准。实费进程中磁盘版 `uiPrompt` 的新增身份说明未加入这轮四个 C 输入。

| 对象 | 首轮生产版 | 此次采用的预检版 | 实费启动时磁盘版 |
|---|---|---|---|
| `gen/prompts.mjs` | `e84ea343bf43` | `abe3789dd049` | `6354cfa4fde7` |
| `uiPrompt` 文本，未拼契约绑定 | `c4040c41b1ba` | `6ad22250c1af` | `5a7bf07a29a2` |
| `gen/view-design.mjs` | `45da108ef741` | `a5fcbf944d64` | `a5fcbf944d64` |
| `client/aisep-base.css` | `b712319bd5e3` | `7078c2544c2c` | `7078c2544c2c` |

[制页指引源码](layout-ad7sgs/ui-section.txt) · [方向源码](layout-ad7sgs/view-design.mjs.txt) · [实际基础样式](layout-ad7sgs/aisep-base.css.txt) · [首轮清单](../live-X02Z7O/manifest.json)

## 检查口径

- [统一双窗口检查](check-tu7KO8/summary.json)使用 Chrome 159.0.8154.113。旧 A/B 的 5 页均按首轮 HTML 摘要复用，10/10 通过。[旧冰箱 B](../live-X02Z7O/food/B/usage.jsonl) 两次上限截断，两个窗口未测。六个新页 10/12 通过。另用生产 `validateUi` 把所有 11 页在 480、760、1440 像素宽下重新渲染，33 项[布局采样](layout-ad7sgs/summary.json)未报告问题。
- [计分首次失败](check-gvp0RU/score/C/studio/result.json)因加分键在记录外。查询 `limit=1` 且唯一可见记录 ID 匹配时允许页级工具栏，逐次核对真实提交 ID。[画框 A 首次失败](check-QhHRHB/frame/A/studio/result.json)因同一操作区还有清空键，改用归档命令标签精确区分。两处均只修复验收定位，重新执行原 HTML。[原始脚本](initial-checker.mjs.txt) · [单记录修订](single-record-checker.mjs.txt) · [统一复查脚本](dual-window-checker.mjs.txt)
- [冰箱 C′ 首次失败](check-ZlGUGK/food/C/studio/result.json)源于[生成 HTML](food/C/ui/index.html)中的认领按钮没有 `data-aisep-command`。严格版仍失败。[补测](check-XGZgI5/summary.json)只允许目标行内唯一可见按钮且没有额外输入。检查第 1 件实际提交 ID、认领回读、第 2 件仍可操作，以及第二位居民看到的状态和拒绝。记录 `protocolGaps`，不算协议通过。
- [计量审计](audit-check-XGZgI5.json)中的 `strict` 是最后一次严格检查，`latest` 仅在上述两个窗口选用补测。按 22 条完整业务路径计，共 120 张步骤原图、22 次 Tab + Enter、158 次鼠标点击、180 次写入后页面回查、28 次刷新和 16 次独立内核拒绝。22 次键盘提交前均采到可见焦点，截图采样未见整页横向溢出。失败和重复执行另留，未加进此数。[画框额外 6 次拒绝](check-zrRSKa/summary.json)直接在页面输入 0 并点击计算，另计。尺寸采样不能代替整套键盘无障碍测试。

## 离线复查入口

从项目根目录运行。每次创建新的检查目录。第一条浏览器命令会返回失败状态，原因是冰箱 C′ 的两项命令标记缺失。以下命令不会调用模型。

```powershell
$e = 'proposal/evidence/2026-12-23-intent-ui'
$r = "$e/visual/live-second-tmsabS"
node "$e/visual-check.mjs" $r
node "$e/visual-check.mjs" $r --case food --arm C --row-button claimFood
node "$e/visual-check.mjs" $r --case frame --reject-zero frameCount
node "$e/visual/recheck.mjs" $r
node "$e/visual.mjs" --dry-run --round2
```

[执行脚本](../../visual.mjs) · [第二轮输入与查重](../second.mjs) · [当前离线浏览器检查](../../visual-check.mjs) · [布局复查](../recheck.mjs) · [统计脚本](../measure.mjs) · [拼图和索引](../contact.py) · [索引自检](gallery-check.json)