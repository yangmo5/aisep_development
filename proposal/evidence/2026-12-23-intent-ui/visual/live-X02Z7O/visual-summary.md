# 真实视觉对照 · 3 个历史契约 × A/B/C

9 个单元共发出 **11 条不同请求**，均为 `low`，用量合计 **253,267 token**。首稿通过生成检查 **7/9**，一次修复后共有 **8/9** 份完整 HTML。8 份页面均通过 Studio 右栏和独立窗口的实际业务操作，共 **16/16** 项已执行的 Chrome 检查。共享冰箱 B 两次截断，两个窗口均无完整候选页可验。

## 输入与用量

A 采用冻结旧提示及绑定指引，B 加指定的简短指引，C 采用当前生产提示和生产函数计算的 `direction`。每案三组传入同一历史合成契约和同一份原始 `design.json`。三案的历史 design 均无 `direction` 字段，labels 均缺，因此三组均省略 labels。试用身份和动作取值固定，由离线检查读取。作者请求中省略 `scenarios`，验收数据留在本机。Studio 模型配置一致性为 `true`。付费启动前通过 `--preflight` 复核了 9 份真实首轮请求。 [dry run 核对](../dry-OVD5YA/preflight.json) · [真实运行清单](manifest.json)

| 组 | 真实调用 | 修复 | 输入 token | 输出 token | 合计 token | 首稿通过 | 最终 HTML | Chrome 已测通过 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A | 3 | 0 | 9,093 | 38,738 | 47,831 | 3/3 | 3/3 | 6/6 |
| B | 5 | 2 | 17,634 | 126,935 | 144,569 | 1/3 | 2/3 | 4/4 |
| C | 3 | 0 | 9,222 | 51,645 | 60,867 | 3/3 | 3/3 | 6/6 |

用量均已知，输出 token 包含模型计入的推理 token。以下链接是各单元的原始 meter 明细，同级目录保留 `request-1.json`、`raw/01.txt` 和生成结果。

| 契约 | A | B | C |
| --- | ---: | ---: | ---: |
| 共享冰箱 | [14,899](food/A/usage.jsonl) | [35,585 + 35,621](food/B/usage.jsonl) | [15,911](food/C/usage.jsonl) |
| 乒乓球记分 | [15,891](score/A/usage.jsonl) | [19,315](score/B/usage.jsonl) | [32,206](score/C/usage.jsonl) |
| 成员留言墙 | [17,041](board/A/usage.jsonl) | [35,440 + 18,608](board/B/usage.jsonl) | [12,750](board/C/usage.jsonl) |

- 共享冰箱 B 首稿为空，修复返回了部分 HTML。两次都到达 32,768 个输出 token 上限，最终标为 `UI_INVALID`。 [首稿诊断](food/B/ui-failure-1.json) · [修复诊断](food/B/ui-failure-2.json) · [修复原文](food/B/raw/02.txt)
- 留言墙 B 首稿截断。唯一一次修复通过生成检查和两种窗口的业务验收。 [首稿及诊断](board/B/ui-failure-1.json) · [修复原文](board/B/raw/02.txt) · [最终 HTML](board/B/ui/index.html)

## 真实页面与截图

Chrome 159.0.8154.113。Studio 窗口为 1280×800，实测右栏 iframe 为 653×677，独立窗口为 1440×900。74 张截图的实际 CSS 采样均无整页横向溢出。8 份候选另通过内核生成检查的 480、760 和 1440 像素布局采样，采样未报告布局问题。

检查走了登记、认领与第二人拒绝，比分到 11 后锁分再重开，以及两人留言与仅作者可删。检查记录了浏览器提交、页面发起的查询、独立 SQLite 核对、刷新和键盘焦点。 [共享冰箱检查](check-zNXKu5/summary.json) · [乒乓球检查](check-3zNHDi/summary.json) · [留言墙检查](check-RMadb2/summary.json)

[Studio 右栏横向看图](studio-comparison.png)的每一行截取同一业务状态。下表链接到未经裁切的原图。

| 截图状态 | A | B | C |
| --- | --- | --- | --- |
| 共享冰箱 · 认领后 | [右栏](check-zNXKu5/food/A/studio/04-claimed.png) · [独立](check-zNXKu5/food/A/standalone/04-claimed.png) | [生成失败](food/B/result.json) | [右栏](check-zNXKu5/food/C/studio/04-claimed.png) · [独立](check-zNXKu5/food/C/standalone/04-claimed.png) |
| 乒乓球 · 11 比 0 结束 | [右栏](check-3zNHDi/score/A/studio/03-finished.png) · [独立](check-3zNHDi/score/A/standalone/03-finished.png) | [右栏](check-3zNHDi/score/B/studio/03-finished.png) · [独立](check-3zNHDi/score/B/standalone/03-finished.png) | [右栏](check-3zNHDi/score/C/studio/03-finished.png) · [独立](check-3zNHDi/score/C/standalone/03-finished.png) |
| 留言墙 · 两条留言 | [右栏](check-RMadb2/board/A/studio/04-two-messages.png) · [独立](check-RMadb2/board/A/standalone/04-two-messages.png) | [右栏](check-RMadb2/board/B/studio/04-two-messages.png) · [独立](check-RMadb2/board/B/standalone/04-two-messages.png) | [右栏](check-RMadb2/board/C/studio/04-two-messages.png) · [独立](check-RMadb2/board/C/standalone/04-two-messages.png) |

画面中，冰箱 A 把认领回执放在食品卡内，C 把回执放在列表上方并在记录内保留状态。记分 C 将加分做成比分下方的独立按钮，终局保留按钮的禁用外观，并用橙色突出胜方和重开。留言墙三组都把发送放在上方，A 将作者和删除压在一行，B 用头像和作者标签区分留言，C 将发送反馈放在列表上方。以上观察范围为这三案各一次生成及其修复。
