以下仅针对所给 diff 中可复现的确定问题，按严重度列出 3 条：

1. **[中] 试算表预览进入报错态（含修改/追加已有方案时清空必填项）后，「项目理解」中的输出公式定位全部失效**
   - **文件**：`worksheet-view.js`、`business-prototype.js`、`trial-guide.js`、`project-summary.js`
   - **触发步骤**：打开试算表原型，在任一输入项填入触发校验/计算失败的值，或点击已有方案的「修改」/「追加」后清空任一必填输入项（因 `if (!extending && !current && ...)` 跳过 `pending` 分支而进入 `catch(e)`）；随后点击中栏「项目理解」中任意输出公式按钮（「在原型中查看」）。
   - **实际**：`update()` 先执行 `preview.replaceChildren()`，进入 `catch(e)` 后仅渲染纯文本 `<span class="ws-muted">`，页面中不再有任何 `data-trial-rule="worksheet.output.<k>"` 节点；点击公式条目后，`locateRule` 匹配数为 0 并返回 `false`，原型区无任何滚动或高亮反馈。
   - **预期**：输入非法或编辑/追加时清空必填项后，点击「项目理解」中的输出公式按钮仍应能定位到对应输出占位（如在报错提示上方保留带 `data-trial-rule="worksheet.output.<k>"` 的占位项），与未编辑时的 `pending` 状态保持一致。

2. **[中] 试算表有未填必填项时，界面已展示的实时输出卡片无法通过「选择元素」选中**
   - **文件**：`worksheet-view.js`、`business-prototype.js`
   - **触发步骤**：打开包含未填必填项的试算表原型（或点击「清空输入」），此时计算器卡片中已渲染出各输出项占位卡片（`标签 — 单位`）；开启原型区「选择元素」模式，尝试点击任一实时输出卡片添加引用。
   - **实际**：`worksheet-view.js` 的 `pending` 分支只给占位卡片设置了 `item.dataset.trialRule = 'worksheet.output.' + f.key`，未设置 `dataset.referenceKey`（及 `aria-label`），而 `business-prototype.js` 的元素选择器仅通过 `[data-reference-key]` 识别非交互结果容器，导致所有实时输出卡片在填齐有效输入前都无法选中。
   - **预期**：`pending` 分支的输出卡片应与 `breakdown(entry, 'live')` 一致，补充 `item.dataset.referenceKey = 'live.' + f.key` 和 `aria-label`，使用户在初始空白状态或清空输入后也能直接选中输出项添加引用。

3. **[低] 单资源时段预约在中文「项目理解」中遗漏「同一资源」限定，导致规则展示失真**
   - **文件**：`trial-guide.js`
   - **触发步骤**：在中文界面下打开仅有主资源（无 `p.secondary`）且存在多个同类资源（如 `p.capacity > 1`，多间会议室/多台设备）的时段预约原型，查看「项目理解」中的资源冲突规则。
   - **实际**：`when` 在 `!p.secondary` 时的中文文案改为 `'同一天，'`，显示为「同一天，两次预约至少间隔 X 分钟。」或「同一天，预约不能重叠，可首尾相接。」（同行的英文文案仍保留 `'For the same resource on the same day, '`），会误导用户以为不同资源在同一天也不能重叠或须留出间隔。
   - **预期**：中文文案应保留「同一资源」限定（如「同一天使用同一资源，」），与同一日期资源相同时才校验间隔/重叠的实际规则及英文文案保持一致。
