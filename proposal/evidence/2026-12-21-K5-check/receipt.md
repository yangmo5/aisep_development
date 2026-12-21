# K5-check · 界面复用与姊妹领域实测

2026-12-21，`kernel/K5-check`。先以 `e730c8b` 单独冻结[输入与检查](../../../code/kernel/ladder/sisters.md)，测试提交 `65af4fd`、`4e08b4d`，实现 `8347385`、`90ef424`。两个领域各真实运行一轮，均从空项目连续通过首轮和改口，四次 1440×900 Chrome 冒烟通过。与[留言板 K5](../2026-12-21-K5/receipt.md)一样均通过各自全部冻结检查，未触发[方案第 7 节](../../plans/2026-12-21-kernel-and-board-ladder.md)暂停条件。两级样本与四级样本的难度不同，各一轮不足以估计稳定性。

## 真实模型与桌面操作

以下命令在根目录执行。每域上限保持 20 次、400,000 token。`deepseek-flash`，零提问、零人工干预。脚本采用仅供实验。

```powershell
node code/kernel/ladder/run.mjs --suite repair --to L1 --runs 1 --out proposal/evidence/2026-12-21-K5-check/repair
node code/kernel/ladder/run.mjs --suite signup --to L1 --runs 1 --out proposal/evidence/2026-12-21-K5-check/signup
```

| 领域与检查 | 通过 | 契约尝试 | 界面调用 | 产品调用 / token | 绑定调用 / token | 秒 | Chrome |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| [报修首轮](repair/L0/checks.json) | 19/19 | 2 | 1 | 3 / 17,320 | 1 / 2,912 | 35.041 | [报修](repair/L0/desktop.png) |
| [报修改口](repair/L1/checks.json) | 35/35 | 1 | 0 | 1 / 6,990 | 1 / 2,522 | 19.269 | [存量与新单](repair/L1/desktop.png) |
| [报名首轮](signup/L0/checks.json) | 10/10 | 2 | 1 | 3 / 15,634 | 1 / 1,231 | 32.242 | [报名](signup/L0/desktop.png) |
| [报名改口](signup/L1/checks.json) | 30/30 | 1 | 0 | 1 / 5,424 | 1 / 1,307 | 16.015 | [补最后一席](signup/L1/desktop.png) |

- [报修结果](repair/summary.json)与[用量](repair/usage.jsonl)共 6 次、29,744 token，含思考 6,502。L0 [契约初稿](repair/raw/01.txt)的 `invalidInputAndRole` 第 1 步漏写拒绝的 `ruleId`，收到[诊断](repair/L0/contract-failure-1.json)后[一次修复](repair/raw/02.txt)通过。L1 [改口](repair/raw/05.txt)仅改读取条件。[两次预览](repair/L1/change.json)中维修员甲多见 2 号、乙多见 1 号，员工都没变化。放弃后重开 V1，采用后 V2 保留三行，重复结单被拒，新结单也能跨维修员查看。
- [报名结果](signup/summary.json)与[用量](signup/usage.jsonl)共 6 次、23,596 token，含思考 4,708。选用单场共享名额 2 → 3。L0 [契约初稿](signup/raw/01.txt)的 `count` 缺少筛选条件，[校验失败](signup/L0/contract-failure-1.json)后[一次修复](signup/raw/02.txt)通过。L1 [改口](signup/raw/05.txt)改变命令守卫和不变量。[预览](signup/L1/change.json)试填第三人后放弃，V1 再报仍拒绝。采用后原有两人计入上限，独立检查与桌面从不同副本各补一人，满额拒绝前后行哈希相同。
- 两域首次契约通过率含一次修复分别为 2/2，首稿均为 1/2。四次预览前后工作库字节哈希一致。两域均复用原页面并重新通过 Chrome 初始化校验，未写死权限、审核流程或名额上限。未改旧运行的生成页面。

## 回归、偏差与边界

- [界面判断](../../../code/kernel/gen/change.mjs)覆盖实体字段、类型和枚举，命令输入和目标，查询投影和输入，以及接口增删和显式要求。空查询输入与省略输入等价。仅规则变化沿用页面。[提示词](../../../code/kernel/gen/prompts.mjs)采用中性标签。界面重新生成不解决跨布局迁移，K5 仍只迁移同布局试用库。
- **模拟**。界面测试先失败 10 项，修复后定向测试 63/63。姊妹领域先失败 4 项，接入后含原阶梯 21/21。反例确认向其他员工泄露已结单会在改口第 6 条被拦截，输入类型错误不能充当名额拒绝。
- **归档副本复核**。[额外桌面操作](archive-controls.json)零模型调用。报修全部结单后 `ids` 为空，[生成页面](repair/L1/ui/index.html)仍显示三个结单按钮。报名满额时[页面](signup/L1/ui/index.html)保留输入，却建议核对姓名。两次提交均被 `GUARD` 拒绝且未改数据。原始输出未修改，两个界面反馈问题尚未解决，未纳入冻结计分。
- **回归**。在 `code/` 依次执行 `npm run test:kernel` 159/159，3.952 秒，`npm run test:browser` 12/12，78.127 秒。`npm test` 2,268 通过，0 失败，1 跳过，246.001 秒。Windows 拒绝创建合成符号链接，相关用例未执行。
- K4、U1、K5 的 586 份旧证据逐文件哈希不变。未修改 `code/agent-v1/`、契约格式、原阶梯或预算。未做陌生需求盲测、跨布局迁移、真人批准和正式交付。
