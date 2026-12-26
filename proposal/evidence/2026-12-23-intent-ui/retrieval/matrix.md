# 开发集逐项对照

C、D 各 16 份首次复核输入。相同首轮草案 16 份，D 记录复用 C 复核 10 份。回放与两组输入、展示记录和相关代码指纹全部吻合 16 题。缺少可解析概念的题号为 12、13。

每个计数单位是一题与一条知识的配对。相邻项仅有部分适用性，直接召回的分母来自 [人工判读](rubric.json)。下表都剔除了每题固定的 first-data 和 open-decisions。

## 专项实践

| 方法 | 送入 | 直接 | 相邻 | 无关 | 直接精确率 | 含相邻精确率 | 直接召回 |
|---|---:|---:|---:|---:|---:|---:|---:|
| D 归档 | 7 | 2 | 2 | 3 | 28.6% | 57.1% | 2/9 |
| 现行只用原话 | 2 | 1 | 1 | 0 | 50.0% | 100.0% | 1/9 |
| 现行原话与概念 | 7 | 2 | 2 | 3 | 28.6% | 57.1% | 2/9 |
| 候选一 | 6 | 4 | 0 | 2 | 66.7% | 66.7% | 4/9 |
| 候选二 | 4 | 4 | 0 | 0 | 100.0% | 100.0% | 4/9 |
| 候选三 | 4 | 4 | 0 | 0 | 100.0% | 100.0% | 4/9 |
| 候选三只用原话 | 1 | 1 | 0 | 0 | 100.0% | 100.0% | 1/9 |

## 条件检查

| 方法 | 送入 | 直接 | 相邻 | 无关 | 直接精确率 | 含相邻精确率 | 直接召回 |
|---|---:|---:|---:|---:|---:|---:|---:|
| D 归档 | 12 | 6 | 1 | 5 | 50.0% | 58.3% | 6/22 |
| 现行只用原话 | 5 | 4 | 0 | 1 | 80.0% | 80.0% | 4/22 |
| 现行原话与概念 | 12 | 6 | 1 | 5 | 50.0% | 58.3% | 6/22 |
| 候选一 | 10 | 9 | 0 | 1 | 90.0% | 90.0% | 9/22 |
| 候选二 | 10 | 10 | 0 | 0 | 100.0% | 100.0% | 10/22 |
| 候选三 | 11 | 11 | 0 | 0 | 100.0% | 100.0% | 11/22 |
| 候选三只用原话 | 6 | 6 | 0 | 0 | 100.0% | 100.0% | 6/22 |

## 原话与同一份概念的对照

题号链接指向 C 的原始草案。D 列链接指向本题首次复核输入。复用情况来自该题 result.json 的 shared。候选列只列离线预测。

| 题 | 概念数 | D 复核 | D 专项 | 候选一专项 | 候选二专项 | 候选三专项 | D 条件检查 | 候选三条件检查 |
|---|---:|---|---|---|---|---|---|---|
| [01](../first/dev/C/01/product-draft.md) | 5 | [单独复核](../first/dev/D/01/input-2.json) | change-history | — | — | — | correction | correction、quantities |
| [02](../first/dev/C/02/product-draft.md) | 6 | [单独复核](../first/dev/D/02/input-2.json) | scoped-visibility | — | — | — | visibility、completion | visibility |
| [03](../first/dev/C/03/product-draft.md) | 6 | [复用 C](../first/dev/D/03/input-2.json) | — | — | — | — | — | — |
| [04](../first/dev/C/04/product-draft.md) | 5 | [复用 C](../first/dev/D/04/input-2.json) | — | record-identity | — | — | — | — |
| [05](../first/dev/C/05/product-draft.md) | 7 | [单独复核](../first/dev/D/05/input-2.json) | record-identity | record-identity | record-identity | record-identity | correction | — |
| [06](../first/dev/C/06/product-draft.md) | 5 | [复用 C](../first/dev/D/06/input-2.json) | — | — | — | — | quantities | quantities |
| [07](../first/dev/C/07/product-draft.md) | 4 | [复用 C](../first/dev/D/07/input-2.json) | — | — | — | — | — | — |
| [08](../first/dev/C/08/product-draft.md) | 4 | [复用 C](../first/dev/D/08/input-2.json) | — | reserve-release | reserve-release | reserve-release | — | resource-conflict、correction |
| [09](../first/dev/C/09/product-draft.md) | 6 | [单独复核](../first/dev/D/09/input-2.json) | change-history | — | — | — | quantities、correction | — |
| [10](../first/dev/C/10/product-draft.md) | 6 | [单独复核](../first/dev/D/10/input-2.json) | guarded-transitions | concurrent-edits、scoped-visibility | scoped-visibility | scoped-visibility | visibility、completion | visibility |
| [11](../first/dev/C/11/product-draft.md) | 5 | [单独复核](../first/dev/D/11/input-2.json) | scoped-visibility、board-move | scoped-visibility | scoped-visibility | scoped-visibility | visibility | visibility |
| [12](../first/dev/C/12/product-draft.md) | 0 | [复用 C](../first/dev/D/12/input-2.json) | — | — | — | — | — | quantities |
| [13](../first/dev/C/13/product-draft.md) | 0 | [复用 C](../first/dev/D/13/input-2.json) | — | — | — | — | — | — |
| [14](../first/dev/C/14/product-draft.md) | 6 | [复用 C](../first/dev/D/14/input-2.json) | — | — | — | — | quantities | quantities |
| [15](../first/dev/C/15/product-draft.md) | 6 | [复用 C](../first/dev/D/15/input-2.json) | — | — | — | — | correction | — |
| [16](../first/dev/C/16/product-draft.md) | 4 | [复用 C](../first/dev/D/16/input-2.json) | — | — | — | — | — | quantities |

## 逐题判断与仍缺的直接项

| 题 | 判断依据 | 候选三仍缺的专项 | 候选三仍缺的检查 |
|---|---|---|---|
| 01 | 撤回末次增量要扣回，清零要重置。没有新旧规则，也不需要历史单据。 | — | — |
| 02 | 顾虑支持检查谁读意见及身份。尚未指定读者、匿名或截止时间，显式限读实践的适用条件未齐。 | — | — |
| 03 | 资源和时段共同决定冲突。未要求多人编辑草稿。 | interval-policy | resource-conflict |
| 04 | 确认人、版本和确认状态共同制约开印。改稿重审有别于新规则追溯适用。角色检查涵盖谁能执行。 | guarded-transitions | visibility |
| 05 | 同名对象按册区分，独占领取，已经领走不能再领。未要求撤销。 | — | resource-conflict、completion |
| 06 | 长度乘无量纲件数后换算单位，不涉及可编辑几何或金额。 | — | — |
| 07 | 必须核对明确的终局和重开，禁止套用其他标准赛制。 | — | completion |
| 08 | 订单占用有限用料且取消要释放。检查所需数量、短缺与剩余占用。没有多处库存调拨。 | — | quantities |
| 09 | 写分钟和自己打勾均已确定，未要求计算或完成判定。 | — | — |
| 10 | 本人作品和隐藏评论人姓名构成行及字段限制。提交后可反馈有轻微交接关系，未给审批状态、截止或拒绝流转。 | — | — |
| 11 | 借还绑定操作者、设备和状态，其他人只读两个字段。编号可用于定位但没有同名或相似编号的前提。 | guarded-transitions | resource-conflict |
| 12 | 主管审批依赖严格大于的阈值。货币单位和排他可见性没有明说，未提规则变更。 | guarded-transitions | visibility |
| 13 | 同一次移动跨两个地点和在途状态，不能两端同时占用。经手人待定。 | stock-consistency | quantities、resource-conflict |
| 14 | 各行长度乘件数后合计换算，不需要分摊、金额或坐标操作。 | — | — |
| 15 | 需检查手工清除与自动终局之间的分歧，不能挪用另一个运动的标准。通用记分提醒可辅助。 | — | completion |
| 16 | 一张订单对应多次实绩，要核对累计与剩余的边界。没有参与人分摊、库存预占、库存间调拨或单据重试。 | — | — |

## 现行检索的局部干预

每次沿用本题原话，只做表中变化，概念列是全部输入。左侧题号不传给检索。

| 题 | 干预 | 概念 | 送入实践 | 条件检查 | 排除记录 |
|---|---|---|---|---|---|
| 01 | 仅保留撤销概念 | 单笔撤销 | — | correction | — |
| 01 | 仅保留否定概念 | 无历史 | change-history | correction | — |
| 01 | 对照肯定概念 | 历史 | change-history | correction | — |
| 09 | 仅保留完成概念 | 勾选完成 | change-history | correction | — |
| 10 | 移除角色词，保持禁止披露姓名 | — | — | — | — |
| 10 | 移除原话角色词，保留一个角色概念 | reviewer anonymity | guarded-transitions | visibility、completion | — |
| 10 | 仅加强可见性句式 | — | guarded-transitions、scoped-visibility | visibility、completion | — |
| 16 | 只保留累计概念 | 款色码累计 | — | — | form-errors、game-scoring-rules |
| 16 | 通用数量概念对照 | 数量 | — | quantities | form-errors |
| 16 | 改用英文的数量概念 | quantities | — | quantities | form-errors |

## 同题单侧翻译

仅取首轮有概念的 14 题，保留一侧原文，只对另一侧做[人工翻译](translations.json)。原话翻译与概念翻译分别运行，两组不合并。末列列出直接命中的题号和实践。

| 输入 | 方法 | 直接实践 / 送入 | 直接召回 | 条件检查直接命中 / 送入 | 直接命中的实践 |
|---|---|---:|---:|---:|---|
| 原始双侧 | 现行原话与概念 | 2/7 | 2/7 | 6/12 | 05/record-identity、11/scoped-visibility |
| 原始双侧 | 候选三 | 4/4 | 4/7 | 10/10 | 05/record-identity、08/reserve-release、10/scoped-visibility、11/scoped-visibility |
| 仅译概念 | 现行原话与概念 | 4/10 | 4/7 | 10/17 | 03/interval-policy、08/reserve-release、10/scoped-visibility、11/scoped-visibility |
| 仅译概念 | 候选三 | 1/2 | 1/7 | 5/6 | 11/scoped-visibility |
| 仅译原话 | 现行原话与概念 | 3/8 | 3/7 | 6/12 | 05/record-identity、10/scoped-visibility、11/scoped-visibility |
| 仅译原话 | 候选三 | 3/3 | 3/7 | 8/8 | 08/reserve-release、10/scoped-visibility、11/scoped-visibility |

## 人工构造的中英文对照

箭头从原话语言指向概念语言。成绩按整组专项集合精确相等计。括号内是两边缺一不可的正例数，分别去掉概念或原话都不能独立命中。排除与干扰项也按完整集合判断。

### 首批反例

| 组别 | 现行 | 候选一 | 候选二 | 候选三 | 候选三失败序号 |
|---|---:|---:|---:|---:|---|
| zh→en | 3/3（0） | 3/3（3） | 2/3（2） | 2/3（2） | 1 |
| en→zh | 3/3（0） | 3/3（2） | 2/3（2） | 2/3（2） | 6 |
| exclusion | 6/10 | 9/10 | 10/10 | 10/10 | — |
| contrast | 3/8 | 6/8 | 8/8 | 8/8 | — |

### 候选二固定后追加的反例

| 组别 | 现行 | 候选一 | 候选二 | 候选三 | 候选三失败序号 |
|---|---:|---:|---:|---:|---|
| zh→en | 3/3（0） | 3/3（0） | 3/3（2） | 3/3（2） | — |
| en→zh | 3/3（0） | 3/3（0） | 3/3（2） | 3/3（2） | — |
| exclusion | 2/4 | 2/4 | 3/4 | 4/4 | — |
| contrast | 1/2 | 1/2 | 0/2 | 2/2 | — |

### 候选三固定后追加的正反对

| 组别 | 现行 | 候选一 | 候选二 | 候选三 | 候选三失败序号 |
|---|---:|---:|---:|---:|---|
| positive | 8/10 | 9/10 | 9/10 | 8/10 | 9、13 |
| exclusion | 4/10 | 5/10 | 5/10 | 8/10 | 12、20 |

每对只改原话里的要求，概念完全相同。样本序号按一正一反展开。两边都正确才算通过。

- 现行原话与概念通过 4/10 对。
- 候选一通过 4/10 对。
- 候选二通过 4/10 对。
- 候选三通过 6/10 对。

## 错配概念的压力测试

每条原话依次配其他题非空的概念组，共 210 对。每对只要送入一条无关专项就记一次。相邻项不计入。原话与别题概念可能相关，这些组合不是新用户样本。

- 现行原话与概念有 81 对出现无关专项，共 81 条。
- 候选一有 43 对出现无关专项，共 47 条。
- 候选二有 7 对出现无关专项，共 7 条。
- 候选三有 0 对出现无关专项，共 0 条。

详见 [逐项数据](audit.json)、[初批对照](probes.json)、[追加对照](challenge.json) 和 [正反对](pairs.json)。
