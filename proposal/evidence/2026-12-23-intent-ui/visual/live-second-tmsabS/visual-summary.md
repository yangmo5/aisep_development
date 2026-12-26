# 第二次视觉对照

[六页横向大图](new-pages.png) · [原图索引和旧 A/B 对照](index.html) · [逐次计量与浏览器记录](audit-check-XGZgI5.json) · [方法和版本](method.md)

六个新页面均已生成，五个首稿通过。冰箱 C′ 首稿截断，修复一次后可用，但认领按钮缺少命令标记。统一检查通过 20/22，按单件 ID 补测的两次认领都成功，标记缺失仍算失败。旧冰箱 B 上轮两稿都截断，保留缺页，未重发。

大图按行展示六个新页。每行从左到右是旧版 `agent-v1` Studio 右栏的首屏和操作后、独立窗口的首屏和操作后。右栏截自 1280×800 旧壳，内部可用 653×677，独立窗口为 1440×900。索引可切换窗口并点击查看未裁切原图。未连接 4385，也未测试新工作台的嵌入效果。

## 看图与操作

| 任务 | 本轮观察 | 复核入口 |
|---|---|---|
| 同名食品 | C′ 登记后焦点回到名称框。居民看到两份青苹果，第一件置灰，第二件仍可领。第一件的状态和按钮重复显示“已被认领”。旧 A 另有行内成功回执。 | [A](right-pane/food-A-1.png) · [C′](right-pane/food-C-1.png) · [标记失败](check-tu7KO8/food/C/studio/result.json) · [按行补测](check-XGZgI5/food/C/studio/result.json) |
| 乒乓球记分 | C′ 在 10 平及 11 比 10 时仍显示进行中，到 12 比 10 才标胜方。分数和加分键位置稳定，结束后大块禁用键仍比清零键更醒目。旧 B 直接按比分区加分。 | [10 平](check-tu7KO8/score/C/studio/03-deuce.png) · [领先 1 分](check-tu7KO8/score/C/studio/04-lead.png) · [终局](right-pane/score-C-1.png) · [旧 B](right-pane/score-B-1.png) |
| 两人留言 | C′ 正文下显示真实作者，只在自己的记录上出现删除键。发送与删除后焦点回到输入框。旧 B 用正文首字，两位作者都显示“周”。 | [旧 B](right-pane/board-B-1.png) · [C′](right-pane/board-C-1.png) · [删除后](check-tu7KO8/board/C/standalone/05-after-delete.png) |
| 画框用料 | A 的结果最突出，拒绝后明示上一笔已保存。B 在独立窗口左右分栏，拒绝时只给整表提示。C 使用数字输入，结果紧凑，拒绝时聚焦框数，重复提示两次下限。 | [A](right-pane/frame-A-1.png) · [B 宽窗](check-tu7KO8/frame/B/standalone/02-computed.png) · [C](right-pane/frame-C-1.png) · [A 拒绝](check-zrRSKa/frame/A/studio/06-denied.png) · [B 拒绝](check-zrRSKa/frame/B/studio/06-denied.png) · [C 拒绝](check-zrRSKa/frame/C/studio/06-denied.png) |

画框三组在两种窗口都算出 7.60 米和 7.14 米，逐次刷新一致。再把框数改为 0，六次点击均收到 `GUARD`，保留填写值，刷新后仍是上一笔 3 框、7.14 米。[拒绝及刷新](check-zrRSKa/summary.json) · [输入、焦点与回读](evidence-check.json)

## 本轮新增实费调用

全程使用 Studio 同配置的 DeepSeek Flash，`low`，并发峰值 2。计量器记录 7 个不同请求，包含 6 个首稿和 1 次修复。生成历时 207.634 秒。下表耗时为模型请求累计时间，含修复。点击组别可见原始计量。

| 单元 | 调用 / 修复 | 输入 token | 输出 token | 合计 | 秒 | 首稿与失败 |
|---|---:|---:|---:|---:|---:|---|
| [冰箱 C′](food/C/usage.jsonl) | 2 / 1 | 9,376 | 41,199 | 50,575 | 130.350 | [首稿](food/C/raw/01.txt) · [截断](food/C/ui-failure-1.json) · [修复](food/C/raw/02.txt) |
| [记分 C′](score/C/usage.jsonl) | 1 / 0 | 3,738 | 11,489 | 15,227 | 34.809 | [首稿](score/C/raw/01.txt) |
| [留言 C′](board/C/usage.jsonl) | 1 / 0 | 2,536 | 13,782 | 16,318 | 41.847 | [首稿](board/C/raw/01.txt) |
| [画框 A](frame/A/usage.jsonl) | 1 / 0 | 2,777 | 28,671 | 31,448 | 89.821 | [首稿](frame/A/raw/01.txt) |
| [画框 B](frame/B/usage.jsonl) | 1 / 0 | 2,857 | 20,254 | 23,111 | 57.792 | [首稿](frame/B/raw/01.txt) |
| [画框 C](frame/C/usage.jsonl) | 1 / 0 | 2,698 | 11,323 | 14,021 | 33.830 | [首稿](frame/C/raw/01.txt) |
| **合计** | **7 / 1** | **23,982** | **126,718** | **150,700** | **388.449** | 无未知用量 |

历史三题 C′ 合计 82,120 token，画框三组 68,580 token。历史 A/B 复查新增 0 次调用。浏览器检查与实费生成分开计数。各单元仅一次独立生成，所见差别不能用来推断稳定优劣。全部操作使用合成资料，不代表真人批准。