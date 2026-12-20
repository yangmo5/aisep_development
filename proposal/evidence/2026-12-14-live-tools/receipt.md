# 2026 年 12 月 14 日 · 从一句话到报价器和可拖动看板

## 实际结果

新版原型增加逐条试算、固定结果比较、复用原方案、按状态分列和拖动。交互复用 AISEP 试用动作。脚本在独立目录中使用真实配置的 DeepSeek 生成，未请求用户确认需求或交付。[验收原话](./cases.json)在实现之前写定，作者同时参与开发，三个生成任务和两个分流反例均为小样本。这次没有新增直接 Harness 运行，比较基线仍是[上一批](../2026-12-14-quick-prototypes/receipt.md)。

| 任务与项目 | 首次查询前耗时 | 回合总 tokens | Studio | 断网 HTML | 结果 |
| --- | ---: | ---: | --- | --- | --- |
| 印刷报价初测 `p_20261214_b17f84` | 3.092 秒 | 856 | 原生检查通过，发现份数缺少最小值 | 未下载 | 单列为语义遗漏 |
| [印刷报价复测](http://127.0.0.1:4331/?lang=zh-CN&project=p_20261214_417015) | 4.118 秒 | 1,364 | 6/6 | 6/6 | 份数下限为 1 |
| [选题看板](http://127.0.0.1:4331/?lang=zh-CN&project=p_20261214_e20d04) | 1.494 秒 | 658 | 5/5 | 5/5 | 拖动一张，另一张保留 |
| [装箱计算](http://127.0.0.1:4331/?lang=en&project=p_20261214_31f772) | 2.316 秒 | 859 | 2/2 | 2/2 | 纯整数乘减，无货币单位 |

表中耗时从本机客户端创建项目到首次试用查询返回，未计浏览器渲染。项目皆经首页使用的 API 路径生成，使用 `deepseek-flash` 高推理，每回合一次。[最初三项](./generation.jsonl)与[报价复测](./print-repeat.jsonl)共 3,737 tokens，三条最终验收回合为 2,881 tokens。金额以整数分计算。归档保存工作版摘要、规范化结果及服务返回的用量，未保存原始模型回复。首次报价虽通过内置回放，约束仍有遗漏，故不能用 13 项最终通过替代首次成功率。

**追加体验。** 另从真实[首页](./screens/photo-prompt.png)填入摄影约拍原话，点击到首次可填写约 3.07 秒。该任务在实现以后选取，与上表计时不同。需求回合另计 661 tokens。5 次模型需求回合合计 4,398 tokens，含缓存，未核算账单或可能的独立标题等后台开销。[页面读取与计时](./photo.json) · [回合用量](./photo-meta.json) · [空看板](./screens/photo-initial.png) · [五条模拟记录及预览](./photo-saved.txt)。

[摄影看板](http://127.0.0.1:4331/?project=p_20261214_25dfb5&lang=zh-CN)保存了五条虚构数据，刷新后待拍摄、修图中和已交付各 2、2、1 条。演示时可拖动、用状态选项代替拖动、切换列表、进入全屏。项目显示名已缩短，原始需求不变。脚本发送“把客人名字上限改成 12 字。”进入[核对](./screens/photo-preview.png)后取消，保留工作版 r2。[桌面](./screens/photo-final.png) · [全屏](./screens/photo-focus-final.png) · [英文](./screens/photo-en.png) · [窄屏](./screens/photo-mobile.png)。

## 观察与边界

- [试算](./screens/studio-print-compare.png)显示 12.35 × 3 + 2.05 为 39.10。固定后改为 4 份是 51.45，增加 12.35，没有写入。禁止零份和三位小数单价。加 0.20 后合计 39.30。搜索、改写、删除与刷新通过。[以此试算](./screens/print-final.png)把已存的 51.45 作为基准，改回 3 份显示减少 12.35，原行保留。切到[英文](./screens/print-en.png)保留未保存输入和差值。装箱计算 7 × 12 − 5 得 79，9 × 12 − 5 得 103，刷新仍在。[英文装箱](./screens/studio-boxes-saved.png)
- 看板和列表查询同一批记录。Chrome 鼠标事件将“街角的声音”从灵感移到制作中，另一张保持原状。随后改状态、刷新、搜索、切换布局、改名与删除。[拖动后](./screens/studio-board-moved.png) · [断网拖动后](./screens/offline-board-moved.png)。[首页](./screens/home-zh.png)、[英文](./screens/home-en.png)及[移动布局](./screens/home-mobile.png)的示例支持填入和修改，测试记录见[首页检查](./home.txt)。模拟视口仅检查宽度与交互，未覆盖实体触摸设备或无障碍用户研究。
- 在临时重放的选题看板上，脚本输入“把标题上限改成 5 字。”，核对[新增和编辑](./screens/change-preview.png)。取消后保留句子和 r2。再次预览并模拟点击采用，r3 保留旧记录、状态和未提交草稿。[6 字被拒](./screens/change-rejected.png)，5 字可写，重载后仍保留两条。服务复核原句、字段、工作版和候选摘要。不将脚本操作视为真人审批。该路径支持中英文有限句式，复合反馈不应被拆取其中一项。
- 对“份数（正整数）”和英文括注增加临近字段检查。用首次遗漏的等价输入做确定性回归，同时检验“价”和“单价”重名后缀。复测为新的真实回答，不能分离程序与模型输出变化的贡献。显式等式核对左右名称、运算次序和范围，无法证明自由文字中的公式或所有数值归属。单条只支持一个只读结果，最多六个二元加减乘节点。相加减需同类，两个金额不能相乘。除法、百分比、跨行计算、多角色授权和受限状态迁移仍需完整流程。[分流核对](./verify.mjs)只验证两条反例不会进入快速路径，未对完整路径做付费生成或交付验收。
- 新旧实验都记录到未采用需求时的 `build-inspection` 预读提示，未阻止试用。尚未解决这一旧提示。离线文件初始为空，数据仅在当前浏览器，Studio 与离线文件相互独立。未检验跨设备同步、生产部署、跨版本数据迁移或多人并发。

## 可重复的检查

[Studio 操作](./studio.jsonl)与[断网操作](./offline.jsonl)各通过 13 项。下载由真实页面按钮触发，Chrome 在 `file:` 页面加载前模拟断网。[下载摘要](./downloads.jsonl) · [报价器](../../../code/data/studio-live-7sHg6v/exports/print.html) · [选题看板](../../../code/data/studio-live-7sHg6v/exports/board.html) · [装箱计算](../../../code/data/studio-live-7sHg6v/exports/boxes.html)。

[新回放](./replay.jsonl)用三份归档的规范化计划重建模型接口输入、经过当前编译器后草稿摘要与原来一致，含 13 项界面检查与一次局部变更。该过程不复现原始推理。[旧批回放](./previous-replay.jsonl)保留四份草稿摘要且通过原有 23 项及阅读清单变更。[语言回归](./previous-language.jsonl)覆盖编辑、搜索、消息、工作页、窄屏与首页草稿。[全量回归](./regression-summary.txt)共 759 项，758 通过，0 失败，1 项因 Windows 不允许建立模拟符号链接跳过。[附加测试](./additional-tests.txt)6 项通过。

在项目根目录执行以下命令。核验脚本只读。两个回放在临时目录运行，均不请求模型。Chrome 脚本需要 Python、`websocket-client` 和 Chrome，可用 `CHROME_PATH` 指定浏览器。实测环境为 Windows、Node.js 24.15.0 和 Python 3.14。

```powershell
node proposal/evidence/2026-12-14-live-tools/verify.mjs --local
node proposal/evidence/2026-12-14-quick-prototypes/verify.mjs --local
node proposal/evidence/2026-12-14-semantics-and-dispatch/verify.mjs --local
Set-Location code
npm test
node --test experiments/requirement-trace/forum-hide.test.mjs experiments/requirement-trace/studio-request.test.mjs experiments/quick-prototype/source-rule.test.mjs
node experiments/live-tools/replay.mjs
node experiments/quick-prototype/replay.mjs
python -X utf8 experiments/live-tools/accept.py --offline data/studio-live-7sHg6v/exports
```

[生成脚本](../../../code/experiments/live-tools/generate.mjs)的 `--live --port=端口号` 会创建新项目并消耗真实模型额度。实测项目已经有记录。需要再次执行有写入的[浏览器验收](../../../code/experiments/live-tools/accept.py)或[采用修改](../../../code/experiments/live-tools/change.py)时使用独立空项目或上述回放。回放成功与历史证据一致性均不能替代未见需求对照。
