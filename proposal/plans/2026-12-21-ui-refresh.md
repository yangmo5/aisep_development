# 界面改进方案 · Studio 与原型参考模板落地

2026-12-21 · 参考模板见 [reference/README.md](../../code/docs/ui/reference/README.md) · 适用桌面浏览器 Web 端（1440×900、1280×800）

## 一、现状问题

基于 2026-12-20 实测截图（[首轮提问态](../evidence/2026-12-20-audience/smoke5-1280-p_20261220_f4c46c.png)、[维修工单试用态](../evidence/2026-12-20-audience/repairContinuous-team.png)）与 K4 生成观察：

- **Studio**：薄荷绿/青绿强调色铺满激活项、主按钮和「AI 建议」文字；问题卡为圆角卡片内嵌独立选项框（框套框）；右侧空状态居中大字「等你补充需求」造成整栏空旷；中栏偏窄，左栏项目名截断；`design-tokens.json` 定义了蓝色强调色（`#3457ce`），实际界面却是绿色，token 与实现脱节；`DESIGN.md` 长达 145 行叠加约定，难以直接对照落地。
- **原型**：旧原生原型采用渐变头栏 + 图标方块 + 大标题的典型 AI 模板样式，卡片套卡片，行尾箭头与操作按钮争抢位置，元信息散乱。
- **K4 生成的原型**：缺少共享基础样式表，每次都要从零编写整套 CSS（单页输出 11–13k token，也是触发长度截断的原因之一），且风格随机。

## 二、目标与原则

以**简约、大方、克制、无明显 AI 痕迹**为目标，具体遵循 [reference/README.md](../../code/docs/ui/reference/README.md) 中的共享 token、设计原则、去 AI 痕迹清单和文案规则：

- 暖灰中性底色 + 白底内容区 + 单一蓝色强调（`#2f5bd3`），主按钮墨色（`#1c1917`）。
- 1px 细线分隔，不用浮动阴影和框套框；文字 + 小圆点表示状态。
- 原型与 Studio 边界清晰：业务界面不出现 AISEP 品牌，宿主控件在原型框外。

## 三、参考模板

- Token 与样式：[tokens.css](../../code/docs/ui/reference/tokens.css) · [studio.css](../../code/docs/ui/reference/studio.css) · [aisep-base.css](../../code/docs/ui/reference/aisep-base.css)
- 静态页面：[studio.html](../../code/docs/ui/reference/studio.html) · [studio-question.html](../../code/docs/ui/reference/studio-question.html) · [prototype.html](../../code/docs/ui/reference/prototype.html)
- 渲染截图：[Studio 试用态 1440](../../code/docs/ui/reference/screenshots/studio-1440.png) · [Studio 试用态 1280](../../code/docs/ui/reference/screenshots/studio-1280.png) · [Studio 提问态 1440](../../code/docs/ui/reference/screenshots/studio-question-1440.png) · [原型 1440](../../code/docs/ui/reference/screenshots/prototype-1440.png)

## 四、落地任务卡

### U1 · 原型基础样式（K4 合入后、K5 前，Codex 在 `code/kernel/` 执行）

1. 将 `code/docs/ui/reference/aisep-base.css` 复制到 `code/kernel/client/aisep-base.css`。
2. `code/kernel/http.mjs` 的 `pages()` 在原型 `<head>` 中、模型自有 `<style>` 之前注入该基础样式为内联 `<style>`（沿用现有 CSP 哈希自动计算逻辑）。
3. 更新 `code/kernel/gen/prompts.mjs` 的 `uiPrompt`：要求使用语义 HTML 与基础类，页面特定样式不超过 40 行，不写全局重置或颜色体系；示例片段仅限图书借阅领域。
4. 将 `code/kernel/test/domain-guard.test.mjs` 的字面量守卫扩展到 `client/`。

**验收**在同一冻结阶梯上重跑三轮。相对 `live-3`，**同层级（L0–L1）输出 token 中位数或扣除思考后的 HTML 正文 token 中位数下降 ≥ 40%** 即满足用量目标。两项均按 `usage.jsonl` 中每次 `stage=ui` 调用计，含修复。前者只取 L0、L1 的 `completionTokens`，后者对全部层级逐次计算 `completionTokens - reasoningTokens` 后取中位数。两项分别报告，缺失用量不按零计。不得引入新的 `validateUi` 失败，回执附 1440×900 并排截图。

### U2 · Studio 壳层翻新（并入 K6）

接入 `kernel` 后端时，按 `studio.html` / `studio-question.html` / `studio.css` 统一调整 Studio 壳层：

1. 将 `code/agent-v1/ui/shared/design-tokens.json` 更新为 `tokens.css` 对应的值，运行 `node agent-v1/scripts/build-ui-tokens.mjs` 重新生成 CSS。
2. 收敛 shell、studio、conversation 相关样式，对齐项目列表行、问题卡、项目理解、输入框引用标签、宿主工具栏和空状态。

**验收**：按 [acceptance.md](../../code/docs/ui/acceptance.md) 在 1440×900 与 1280×800 下用鼠标和键盘走通真实任务，并在回执附上新旧截图对比。

### U3 · 设计约定精简（随 U2）

将 `code/docs/ui/DESIGN.md` 重写为 ≤ 1 页的现行规则并链接到参考模板，旧内容迁至 `code/docs/ui/DESIGN-history.md`。

## 五、本轮不做

- 暗色主题与主题切换
- 第三方图标库或外部字体 CDN
- 入场动效与装饰性微交互
- 移动端或平板适配

## 六、待决定

- **品牌标识是否改为单色墨色**：参考模板默认将左侧 `AISEP` wordmark 改为单色墨色（移除原绿色图标块）。若需保留绿色，只需改这一处，不影响其他 token 和布局。
