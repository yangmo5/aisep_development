### 总体结论

随附差异存在 **4 处明确的功能回归或错读风险**，覆盖原话丢失、无用排名、引用定位与历史兼容；离线导出（`server/core/collection-export.mjs`）在随附差异内未见运行期阻断（`record-search.js` 仅含 `export function`，拼接去导出与 `referenceToken` 缺省均安全；因未附 `<style>` 与 `record-board.js` 源码，无法确认 `.cp-exact` 离线样式及 `matchesRecord` 是否同步 NFKC 归一化，此处不猜测）。

---

### 1. 代理键判定用全局宽正则误杀真实多列场景，且存在“未命中词表 / 无附加约束”两类原话丢失

- **涉及文件**：`server/requirements/space/hci/record-key.mjs`、`server/requirements/space/hci/linked-records.mjs`
- **问题与复现**：
  1. **直接打穿背景中的手工皂与装修备案场景**：`record-key.mjs` 用 `numbered = /号|编号|编码|代码|序列|标识|主键|\b(?:ids?|numbers?|no\.?|codes?|keys?|identifiers?|serials?|sku)\b/iu` 扫描整个项目的所有用户原话、回答与反馈（`model.sources`）。
     - **手工皂反例**：用户真实说出“登记手工皂，填写**批次编号**、名称和数量”，模型生成 `id`（批次ID）+ `batchCode`（批次编号）。因原话包含“批次编号”命中 `numbered`，`incidentalRecordKey` 返回 `false`，表单仍逼用户手填两个号。`tests/managed-record-key.test.mjs` 的 `{label:'批次ID', extra:['批次编号']}` 之所以通过，是因为它沿用了默认 `basic = '登记样品，记录名称和数量。'`，原话里根本没写“批次编号”。
     - **误杀与后续反馈退化反例**：装修备案原话只要提到“业主**房号**、**手机号**、**10号**前提交”，或英文含常见词 `"no approval needed"`（命中 `\bno\.?\b`）、`"number of items"`（命中 `\bnumbers?\b`），或者多表项目里另一张表提到单号，甚至已有自动生成 `id` 的项目在后续 `feedback` 里出现单个“号”字，都会瞬间把 `incidental` 翻成 `false`，表单突然露出 `id` 要求手填。
  2. **原话丢失（漏杀）**：
     - **词表外业务标识被吞**：原话写“录入维修单，填**车牌**和故障”或“记账填**凭证**、金额”或“录商品填**条形码**”（均不命中 `numbered`），若模型把它落到 `id` 且标签取为“车牌编号/凭证编号/条形码编号”（命中 `generic`），`incidentalRecordKey` 会判 `true` 并用 UUID 静默替掉用户要求手填的业务号。
     - **`!constraints.length` 绕过全部护栏**：`linked-records.mjs` 仍保留 `auto: eligible && (!constraints.length || incidental)`。在非 composable 草稿或旧空间中，若 `id`（或 `order_id`/`batchId`）的 guard 只有唯一检查而无 `nonBlank`（`constraints.length === 0`），会直接跳过 `incidentalRecordKey`，无视用户原话、非 `id` 列名与多列拷贝，直接静默生成 UUID。
- **正确边界**：
  - 区分“同表是否已有覆盖原话的显式业务编号列”与“当前 `id` 是否被原话指定”，不要拿单字 `号` 或英文否定词 `\bno\b`/`\bnumber\b` 扫整份跨表项目与后续 `feedback`；
  - 同表已有独立业务编号列且 `id` 仅为无其他引用的内部插入键时，应允许自动生成 `id`（即使原话提到了那个独立业务号）；表内无其他业务号列时，对“车牌/条形码/凭证/ref”等显式标识词也应视为用户要求输入，禁止隐藏；
  - `linked-records.mjs` 的 `auto` 判定不应因 `!constraints.length` 绕过原话与纯代理键检查。

---

### 2. 关联表排名漏传字段元数据致“业务号完全匹配优先”失效，且 `businessNumberField` 漏认“车牌”等常见号列

- **涉及文件**：`ui/studio/linked-records.js`、`ui/shared/record-search.js`、`ui/studio/collection-prototype.js`
- **问题与复现**：
  1. **关联表 `rank = 0` 为死代码**：`recordMatch(values, token, fields = [])` 依赖第 3 参 `fields` 判断是否为业务号列（`rank = 0` vs `rank = 1`），但 `linked-records.js` 调用时只传了 2 个参数：`recordMatch(fields.map(c=>display(row[c])), term).rank`。
     - **复现**：关联表有较早记录 1 `{orderNo:'A-100', note:'加急'}` 和较新记录 2 `{orderNo:'T-20', note:'A-100'}`。搜 `A-100` 时，`filtered.reverse()` 把记录 2 放前面，两条都得 `rank = 1`，稳定排序后**备注为 `A-100` 的 `T-20` 仍排在单号为 `A-100` 的记录之前**。`tests/record-search.test.mjs` 只测了 `M-4`（rank 1）对 `M-4-i`（rank 2），未测“编号列完全匹配 vs 非编号列完全匹配”。
  2. **业务号列识别规则过窄又漏排除**：`businessNumberField` 仅认结尾 `编号|号|编码|代码|条码|\b(?:number|code|id|no\.?|plate|sku)$`。
     - **复现**：汽修场景列名写 **`车牌`**（而非 `车牌号`），或列名含括号说明如 `单号（手填）`、驼峰 `OrderID`、`条形码`，全被判 `false`；而同表若有 `型号`、`房号` 等以 `号` 结尾的列会被判 `true`。结果一是搜车牌无法优先于非编号列完全匹配，二是 `collectionCaptions` 会跳过 `车牌` 去用 `型号` 生成引用标题（如全变成 `SUV · #1/3`）。
- **正确边界**：
  - `linked-records.js` 应将列元数据（含列展示标签/名称）传给 `recordMatch`，保证单表与关联表的编号完全匹配优先级一致；
  - `businessNumberField` 应兼容常见无“号”后缀的编号词（如 `车牌`、`条形码`）、驼峰英文（`OrderID`/`BatchNo`）以及尾部括号备注，并对 `型号` 等明显非单号词做排除。

---

### 3. 单表引用切到 `surface.collection` + 全字段哈希 `stamp` 导致历史引用断链、`detailed` 态拒定位及改状态即失效

- **涉及文件**：`ui/studio/collection-prototype.js`、`ui/studio/business-prototype.js`
- **问题与复现**：
  1. **历史兼容回归**：旧单表控件以 `pageId: 'records.query.collection.list'`、无 `stamp` 的 `elementId`（如 `records.query.collection.list.edit.1`）保存；现全部改为 `pageId: 'surface.collection'` 且行控件 `elementId` 追加 `.${stamp}`。升级后打开既有项目，即使数据从未修改或重置，历史对话里的所有单表行引用都无法按 `elementId` 命中新节点。
  2. **`detailed` 态定位回归**：`business-prototype.js` 在 `else if(pageId.startsWith('surface.'))` 内、**`detailed=false;` 之前**插入了 `if(pageId==='surface.collection'&&(state.busy||detailed||!collectionAvailable(state.data)))return false;`。
     - **复现**：用户处于 `detailed` 视图时点击一条新生成的单表引用，直接返回 `false` 定位失败，无法像其他 `surface.*` 那样先退出 `detailed` 再定位。
  3. **同条记录正常操作后引用失效**：`stamp` 对 `[row.status, ...fields.map(f=>row[f.id])]` 全量哈希。
     - **复现**：用户先引用某条记录的勾选框/条目/编辑按钮，随后在右侧试用里给这条记录点勾选改状态或修正备注，记录并未删除或重置，但 `elementId` 的哈希立刻改变，原引用随即失效。
- **正确边界**：
  - 防“重置试用数据后 `rowId` 从 1 复用导致选错记录”，应把稳定锚点绑定到“重置世代/表实例标识 + 不可变记录标识”（或至少不含频繁变更的 `row.status` 与备注字段），避免正常改状态/编辑就弄断引用；
  - 在 `detailed === true` 且 `collectionAvailable(state.data)` 为真时，应允许切回单表视图并重绘/重新注册节点后再查 `elementId`，而非直接 `return false`；
  - 对升级前不含 `stamp` 的历史引用应有明确的兼容或“已过期需重选”提示边界。

---

### 4. 历史手填 ID 兼容一刀切关闭整表 `autoKey`，混存新 UUID 后会污染搜索与列表，且遗漏 `!constraints.length` 旧项目

- **涉及文件**：`server/requirements/space/hci/linked-records.mjs`、`ui/studio/linked-records.js`
- **问题与复现**：
  1. **混存新 UUID 污染搜索与展示**：当旧项目存在任意 1 条手填单号（如 `'S-A1'`）时，`manual` 为 `true`，返回整表 `autoKey: false`，但新建表单仍保持 `create[0].auto === true`（继续自动填 36 位 `crypto.randomUUID()`）。
     - **复现**：旧项目保留 1 条 `'S-A1'` 后，用户继续新建若干条记录（表单写入 UUID）。因表级 `autoKey` 为 `false`，`linked-records.js` 的 `searchColumns` 会把 `id` 列纳入**所有行**的搜索；用户搜索短词（如 `a1`、`4b`、`00`、`12`）时会大量误命中新行的随机 UUID 片段，且列表直接把大段 UUID 和 `'S-A1'` 混排展示。
  2. **兼容漏口**：`preserveManualKeys` 仅在 `plan.create.some(c=>c.incidental)` 时设置；对走 `!constraints.length` 路径获得 `auto: true` 的旧项目，若表里已有手填 ID，`manual` 不会触发，旧手填 ID 依然被 `autoKey: true` 隐藏。
- **正确边界**：
  - 保留历史手填 ID 不应通过“整表关掉 `autoKey`”实现，而应在展示与 `searchColumns` 匹配时**按值过滤自动生成的 UUID**（只对非 UUID 的历史手填值展示与建索引），避免新生成的代理 UUID 泄漏进搜索与业务列；
  - 历史手填键保留逻辑应对所有自动键路径一致生效，而非只覆盖 `incidental` 分支。
