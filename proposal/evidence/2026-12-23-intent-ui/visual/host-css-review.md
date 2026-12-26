# 宿主基础 CSS 离线复验

**工具柜编号框实高从 120px 恢复到作者写的 34px，登记和工具列表回到同一首屏区域。** 在 Chrome 中用 `prototypeHtml` 的注入顺序加载原页，只替换浏览器内的宿主 CSS。21 份归档 HTML 和磁盘上的基础样式复验前后 SHA-256 一致。历史截图取自真实试用，下面两张使用相同合成记录。 [历史截图](../trials/tools/recovery3-1440/two-tools.png) · [注入入口](../../../../code/kernel/client/page.mjs#L10) · [尺寸与动作记录](../../../../tmp/intent-ui-css-compare-82d15c12/run-lKVjwP/summary.json)

生成页的 `.add-form` 开启 flex 和换行，方向交给 CSS 默认值。宿主裸 `form` 增加 `flex-direction:column`，把输入框 `flex:1 1 120px` 的基准用在纵轴。恢复横轴后，宿主带属性条件的高度规则仍优先于作者的 `input { height:34px }`，所以还要降低宿主规则优先级。两步分别验证。 [基础样式第 80、90 行](../../../../code/kernel/client/aisep-base.css#L80)

| 浏览器内替换 | 主轴 | 编号框实高 | 整表实高 |
| --- | --- | ---: | ---: |
| 原版 | 纵向 | 120px | 191.1px |
| 仅纵排改为显式启用 | 横向 | 36px | 36.3px |
| 仅把宿主常规样式放入底层 `@layer` | 纵向 | 120px | 191.1px |
| 两项一起 | 横向 | 34px | 36.3px |

480px 和 760px 的结果一致。横排让「编号」「放入工具」和刚登记的记录靠在一起，一眼能看到输入、提交、结果。 [480px 改前](host-css-aLVjsH/tools-480-baseline.png) · [480px 改后](host-css-aLVjsH/tools-480-combined.png) · [只改纵排](host-css-aLVjsH/tools-760-form.png) · [只降优先级](host-css-aLVjsH/tools-760-layer.png)

![760px 原宿主样式，单行编号框被拉成 120px](host-css-aLVjsH/tools-760-baseline.png)

![760px 组合对照，编号、输入和放入工具在同一行](host-css-aLVjsH/tools-760-combined.png)

两种宽度的原版和组合版都连接隔离内核。四次回放均用 Tab 找到带可见焦点的编号框，Enter 提交一次，页面发起查询并读回新记录。鼠标重复提交收到 `GUARD`，编号仍在输入框，库内仅新增一件。刷新后能读回，另一居民只能看列表中的公共字段，管理表单和他人的归还入口不可达。 [拒绝后保留输入](host-css-aLVjsH/tools-760-combined-denied.png) · [复验脚本](../../../../tmp/intent-ui-css-compare-82d15c12/compare.mjs)

## 归档页面受影响的范围

扫描 21 份不同 HTML，覆盖 480、760、1440px。用合成授权和查询行完成初始化，比较可见元素的计算样式、边框尺寸、整页横向溢出及首屏启用控件的中心点命中。组合版有 **6 页**发生变化，其中 **4 页**控件尺寸变化。采样范围内新增横向溢出和丢失命中均为零。真实写入、拒绝、刷新与身份回放的范围是上节的工具柜四组。缺正式页的旧 Studio 计分和两轮冰箱 B 未计入。 [逐页测量](../../../../tmp/intent-ui-css-compare-82d15c12/run-lKVjwP/full-observations.json)

| 组合版变化 | 760px 样例 |
| --- | --- |
| 工具柜、实验室仪器预约 | 工具柜登记区少占约 155px。仪器登记表由 264px 降到 57.4px，预约区提前约 207px 到达。预约图日期是合成样本。 [仪器原版](host-css-aLVjsH/studio-lab-baseline.png) · [组合版](host-css-aLVjsH/studio-lab-combined.png) |
| 练琴、冰箱 C′ | 练琴两个字段由 36px 恢复为 38px。冰箱食品名由 36px 恢复为 42px。 [冰箱原版](host-css-aLVjsH/round2-food-C-baseline.png) · [组合版](host-css-aLVjsH/round2-food-C-combined.png) |
| 报销、留言 A | 报销输入恢复作者内边距、边框和行高。留言输入恢复 16px 字号和自定义内边距，自己的留言行高由 58.2px 增至 70.2px。两轮留言 A 的 HTML 相同，按一页计。 |

| 其他宿主规则 | 干扰面与处置顺序 |
| --- | --- |
| 裸 `main`、`dl` | 容器的最大宽、居中、内边距和断行，定义列表的固定两列、字号及间隔，会改变页面构图。组合版再将两者改为显式启用，累计 11 页计算样式变化。另做兼容复验。 |
| 控件、标签、焦点 | `width:100%`、固定高度、`textarea` 最小高度、标签 `display:block`、字体、边框、占位色、焦点与禁用态都可能影响作者样式。组合版再移除全局宽高兜底，累计 15 页变化，画框和多版留言依赖默认尺寸。首批保留低优先级兜底，保留键盘可见焦点。 |
| 标题、正文与表格重置，通用类名 | `h1` 至 `p` 的间距和层级、表格的全宽与单元格内边距，以及 `.row`、`.toolbar`、`.tag`、`.notice`、`.empty`、`ul.list` 可撞上作者自用类名。留言 A 已测出 `ul.list` 影响行内边距。先降常规样式优先级，后续布局助手使用明确采用的类名。 |

## 修复优先级

1. **先修宿主级表单干扰。** 纵排由明确的布局类启用，其余常规样式作为低优先级兜底，让作者声明决定高度和布局。保持 `prototypeHtml` 独立的 `[hidden]` 行为及 `until-found` 例外，核对层内 `!important` 的顺序。同步基础样式参考件，复跑工具柜、仪器预约及四个其余受影响页面，再用右栏和独立窗口验键盘、拒绝、刷新与角色。 [参考样式](../../../../code/docs/ui/reference/aisep-base.css) · [样式一致性测试](../../../../code/kernel/test/ui-guidance.test.mjs#L118)
2. **冰箱 C′ 的绑定缺口单独修。** 真动作及选择标记由行为验收负责。下一轮模型对照的各版本统一用同一份宿主 CSS，便于独立读出指令差异。 [生成与动作复验](second-read.md)
