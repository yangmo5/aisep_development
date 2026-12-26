# 4385 最终可试实例

## 08:44 实例 · 角色列对齐，当前可试

2026 年 12 月 23 日 **08:43:10.797（UTC+8）** 写入 `kernel-workspace.css`。中栏同一「项目理解」的任务行共享按角色文字宽度收缩的列。较长角色名达到列宽上限后自然折行，说明从同一左边界换行。字号、业务文字和规则入口保留原样。[CSS 变更指纹](role-layout/css-change.json)

先在 08:33 实例的独立 Chrome 上下文临时覆盖样式。计分 1280 的「记分员」从两行变为单行，角色列为 39 px。预约 1440 的两条「实验室同事」从 65 / 51.28 px 统一为 65 px，第二条角色名恢复单行，说明每行从同一位置起。仅在浏览器内替换长短标签时，单字角色收至 13 px，无空格的长英文和超长中文分别换成 5 行、4 行，DOM 核对文字均在列内。[临时覆盖 DOM](role-layout/chrome-preview-20261223004225042.json) · [单字实图](../../../visual/live-trials/final-four/20261223004225042-role-layout-preview/lab/03-short-labels-local.png) · [长名实图](../../../visual/live-trials/final-four/20261223004225042-role-layout-preview/lab/04-long-labels-local.png)

独占确认旧实例的活动写入、断连写入和发布任务均为 0。用原启动器安全重启后，隔离服务于 **08:44:31.187（UTC+8）** 就绪，实例 `27d4b6eb-902e-4fe4-9518-2748b4f9523f`，PID `206460`，数据根 `E:/AISEP_New/tmp/intent-ui/studio`。前一实例启动后，工作树中另有一处 08:38:16.719 的 `code/kernel/ladder/l4/export-studio.mjs` 变更。本轮样式补丁的文件范围为 `kernel-workspace.css`。[重启前对账](role-layout/pre-restart.json) · [新实例启动记录](role-layout/restart.json)

| 指纹 | SHA-256 |
| --- | --- |
| 完整生产树（1,350 路径，重启前磁盘、启动记录、实测后磁盘一致） | `539e6312741e141f94c586783c2e8d0877ac83ba86ff9ba8ee8b0f261172f4c4` |
| 启动器抽样 | `19a6c86015fdf427d1675cdb6109b87abc117853d40c14acc0d7c7713b80b98b` |
| `kernel-workspace.css`（四项目 Chrome 实收内容与磁盘一致） | `c3648f9e11d496a8659ad894ce303854e20348dbcd81cfba9ce9e0da49f7af65` |
| `expectation.mjs`（08:19:34.949） | `7c3747d4d0cbe7db19dc2f3ab255e65d2af1933980a7b96ff91d7cca3643e344` |

| 实际项目 | 最终用户版实图 1440×900 / 1280×800 | 对话、身份与开发者版 |
| --- | --- | --- |
| [乒乓球记分器](http://127.0.0.1:4385/?project=p_20261222_163582) | [1440](../../../visual/live-trials/final-four/20261223004439076/points/01-user-1440.png) · [1280](../../../visual/live-trials/final-four/20261223004439076/points/02-user-1280.png) | [任务与流程规则](../../../visual/live-trials/final-four/20261223004439076/points/10-conversation-rule.png) · [切换试用身份](../../../visual/live-trials/final-four/20261223004439076/points/09-switched-identity.png) · [开发者版](../../../visual/live-trials/final-four/20261223004439076/points/06-developer-1440.png) |
| [意见](http://127.0.0.1:4385/?project=p_20261222_a98a7a) | [1440](../../../visual/live-trials/final-four/20261223004439076/advice/01-user-1440.png) · [1280](../../../visual/live-trials/final-four/20261223004439076/advice/02-user-1280.png) | [任务与流程规则](../../../visual/live-trials/final-four/20261223004439076/advice/10-conversation-rule.png) · [切换试用身份](../../../visual/live-trials/final-four/20261223004439076/advice/09-switched-identity.png) · [开发者版](../../../visual/live-trials/final-four/20261223004439076/advice/06-developer-1440.png) |
| [报销本](http://127.0.0.1:4385/?project=p_20261222_760775) | [1440](../../../visual/live-trials/final-four/20261223004439076/expense/01-user-1440.png) · [1280](../../../visual/live-trials/final-four/20261223004439076/expense/02-user-1280.png) | [任务与流程规则](../../../visual/live-trials/final-four/20261223004439076/expense/10-conversation-rule.png) · [切换试用身份](../../../visual/live-trials/final-four/20261223004439076/expense/09-switched-identity.png) · [开发者版](../../../visual/live-trials/final-four/20261223004439076/expense/06-developer-1440.png) |
| [共享仪器预约](http://127.0.0.1:4385/?project=p_20261222_d7091f) | [1440](../../../visual/live-trials/final-four/20261223004439076/lab/01-user-1440.png) · [1280](../../../visual/live-trials/final-four/20261223004439076/lab/02-user-1280.png) | [任务与流程规则](../../../visual/live-trials/final-four/20261223004439076/lab/10-conversation-rule.png) · [切换试用身份](../../../visual/live-trials/final-four/20261223004439076/lab/09-switched-identity.png) · [开发者版](../../../visual/live-trials/final-four/20261223004439076/lab/06-developer-1440.png) |

系统 Chrome 159.0.8154.113 在两档桌面视图共核对 14 个角色标签，均为单行，同组列宽一致，说明左对齐。46 条任务和步骤、32 项标题和用途文字通过横向边界检查。旧图保留。[计分 1280 旧图](../../../visual/live-trials/final-four/20261223003459038/points/02-user-1280.png) · [计分 1280 最终图](../../../visual/live-trials/final-four/20261223004439076/points/02-user-1280.png) · [预约 1440 旧图](../../../visual/live-trials/final-four/20261223003459038/lab/01-user-1440.png) · [预约 1440 最终图](../../../visual/live-trials/final-four/20261223004439076/lab/01-user-1440.png)

最终实例在 1280×800 的真实预约页面另测两条超长标签。仅替换当前浏览器的角色文字，滚动让两行任务完整进入视口。长英文折为 6 行，长中文折为 5 行，文字均在角色列内。[完整长名实图](../../../visual/live-trials/final-four/20261223004731354-role-labels/lab-1280-long-labels.png) · [DOM 和加载指纹](role-layout/long-labels-20261223004731354.json)

四个项目均实际打开试用菜单和开发者版，身份切换及切回各取得能力读回。历史实答逐字与归档匹配，点击任务和步骤分别展开对应规则。两版生成审阅打开、返回合计八组，均匹配各自的 V1 契约哈希且审阅期间零请求。本轮模型调用、试用写入和正式操作均为零，四项目文件跨重启及只读巡检哈希一致。原计分终态与预约独立验收 1/6 保留。[48 张实图路径、DOM、请求和身份](../final-four/20261223004439076.json)

投票仍停在原题卡。复制原会话本地存储后读到三题草稿及 `CONTRACT_INVALID`，全新上下文显示未预选的题卡。投票工作版为空，失败归档、项目文件与原会话本地存储的哈希均一致。4385 保持可试，最终三个在途计数均为 0。[最终指纹、项目和题卡对账](role-layout/verification-20261223004437826.json)

## 08:33 实例 · 上一版换行修复对照

2026 年 12 月 23 日 08:31:50.661（UTC+8）修改 `kernel-workspace.css`。中栏的任务和步骤按钮共享宽度约束及换行规则，文字完整随宽度换行。用修复前的 CSS 字节重算生产树，所得哈希与旧实例一致，核对到这一个生产文件的变更。确认旧实例空闲后，用原启动器重启隔离 4385，新实例于 08:33:05.745 就绪，ID `12e6656c-8195-45ea-8d93-bd05bac54435`，PID `204868`。[重启前对账](wrap-fix/pre-restart.json) · [新实例启动记录](wrap-fix/restart.json) · [最终逐项对账](wrap-fix/verification-20261223003457674.json)

完整生产树指纹为 `6f7d5d440795196972f5ced2f8fee09951e78bcfac9ed3c084a0ee1828fa45cb`。启动器抽样指纹仍为 `19a6c86015fdf427d1675cdb6109b87abc117853d40c14acc0d7c7713b80b98b`，其中没有单列此 CSS。Chrome 在计分、预约中实际加载的 CSS 与磁盘 SHA-256 均为 `62a7aa63de10b974c035ea86005cdb3633c8664a9ba7a8310f746d03b3176a56`。`expectation.mjs` 仍为 `7c3747d4d0cbe7db19dc2f3ab255e65d2af1933980a7b96ff91d7cca3643e344`。完整生产指纹在启动记录、当前磁盘及最终核对中一致。[加载指纹与 DOM 样式](wrap-fix/verification-20261223003457674.json)

| 实际项目 | 用户版 1440×900 / 1280×800 | 流程与试用身份实图 |
| --- | --- | --- |
| [乒乓球记分器](http://127.0.0.1:4385/?project=p_20261222_163582) | [1440](../../../visual/live-trials/final-four/20261223003459038/points/01-user-1440.png) · [1280](../../../visual/live-trials/final-four/20261223003459038/points/02-user-1280.png) | [展规则](../../../visual/live-trials/final-four/20261223003459038/points/10-conversation-rule.png) · [换记分员](../../../visual/live-trials/final-four/20261223003459038/points/09-switched-identity.png) |
| [意见](http://127.0.0.1:4385/?project=p_20261222_a98a7a) | [1440](../../../visual/live-trials/final-four/20261223003459038/advice/01-user-1440.png) · [1280](../../../visual/live-trials/final-four/20261223003459038/advice/02-user-1280.png) | [展规则](../../../visual/live-trials/final-four/20261223003459038/advice/10-conversation-rule.png) · [换主持人](../../../visual/live-trials/final-four/20261223003459038/advice/09-switched-identity.png) |
| [报销本](http://127.0.0.1:4385/?project=p_20261222_760775) | [1440](../../../visual/live-trials/final-four/20261223003459038/expense/01-user-1440.png) · [1280](../../../visual/live-trials/final-four/20261223003459038/expense/02-user-1280.png) | [展规则](../../../visual/live-trials/final-four/20261223003459038/expense/10-conversation-rule.png) · [换负责人](../../../visual/live-trials/final-four/20261223003459038/expense/09-switched-identity.png) |
| [共享仪器预约](http://127.0.0.1:4385/?project=p_20261222_d7091f) | [1440](../../../visual/live-trials/final-four/20261223003459038/lab/01-user-1440.png) · [1280](../../../visual/live-trials/final-four/20261223003459038/lab/02-user-1280.png) | [展规则](../../../visual/live-trials/final-four/20261223003459038/lab/10-conversation-rule.png) · [换实验室同事](../../../visual/live-trials/final-four/20261223003459038/lab/09-switched-identity.png) |

系统 Chrome 在两档桌面视图共核对 46 条任务和步骤、32 项标题和用途文字的 DOM 文字边界。两条原先截断的说明文本逐字一致。计分 1280 的任务原先越过中栏边界约 26 px，修复后右沿位于卡片边界内约 23 px。预约 1440 的第二条任务原先越过中栏边界约 44 px，修复后右沿位于卡片边界内约 23 px。两条说明均显示完整两行。[计分旧图](../../../visual/live-trials/final-four/20261223002601204/points/02-user-1280.png) · [计分新图](../../../visual/live-trials/final-four/20261223003459038/points/02-user-1280.png) · [预约旧图](../../../visual/live-trials/final-four/20261223002601204/lab/01-user-1440.png) · [预约新图](../../../visual/live-trials/final-four/20261223003459038/lab/01-user-1440.png)

四项目的历史题卡实答逐字与归档一致，点击任务和流程步骤均展开并聚焦对应规则。四组身份切换及切回均取得实际能力读回。两种视图的生成审阅分别打开和返回，均匹配各自的 V1 契约哈希，审阅期间请求为零。四个 V1、项目文件和投票失败现场跨重启哈希一致，模型调用、试用命令及正式操作均为零。4385 继续可用，三个在途计数均为零。[48 张新图路径、菜单、DOM 和请求](../final-four/20261223003459038.json)

## 08:25 实例 · 修复前对照

2026 年 12 月 23 日 08:25:53（UTC+8），按授权用原启动器重启隔离 4385。重启前已核对实例身份，活动写入、断连写入和发布任务均为 0。系统 Chrome 159.0.8154.113 逐一从四条真实深链打开 V1。四个工作版的版本、请求号、契约、工作版哈希及项目文件哈希跨重启一致，浏览器检查前后也一致。此轮只有读请求，模型调用、试用命令和正式操作均为 0。[重启前基线](pre-restart.json) · [启动回执](restart.json) · [修复前逐项对账](verification-20261223002559940.json)

### 四个真实项目 · 修复前截图

新上下文实测 1440×900、1280×800 及「展开工作区」。四项目均可打开、关闭试用身份和「更多试用操作」菜单，未执行菜单内写操作。用户版和开发者版均对应 V1。两种视图分别打开生成审阅，均核对到当前契约哈希，八次打开和返回期间均为零请求。用户版返回右侧原型，开发者版按钮同样写「返回原型」，实际返回内核面板并恢复按钮焦点。返回用户版后的可见原型和控件状态与进入时一致。[40 张截图路径、菜单选项、请求与控制台](../final-four/20261223002601204.json) · [逐题规则与计分首项「AI 建议」的原实证](../answered-journey/README.md)

| 实际项目 | V1 独立检查留存 | 用户版实图 | 开发者版与审阅实图 |
| --- | --- | --- | --- |
| [乒乓球记分器](http://127.0.0.1:4385/?project=p_20261222_163582) | 7/7。右方 11 比 0 终态保留 | [1440](../../../visual/live-trials/final-four/20261223002601204/points/01-user-1440.png) · [1280](../../../visual/live-trials/final-four/20261223002601204/points/02-user-1280.png) | [过程](../../../visual/live-trials/final-four/20261223002601204/points/06-developer-1440.png) · [审阅](../../../visual/live-trials/final-four/20261223002601204/points/07-developer-review-open.png) |
| [意见](http://127.0.0.1:4385/?project=p_20261222_a98a7a) | 4/4。默认成员显示提交入口 | [1440](../../../visual/live-trials/final-four/20261223002601204/advice/01-user-1440.png) · [1280](../../../visual/live-trials/final-four/20261223002601204/advice/02-user-1280.png) | [过程](../../../visual/live-trials/final-four/20261223002601204/advice/06-developer-1440.png) · [身份菜单](../../../visual/live-trials/final-four/20261223002601204/advice/03-identity-menu.png) |
| [报销本](http://127.0.0.1:4385/?project=p_20261222_760775) | 5/5。原两条合成记录可读 | [1440](../../../visual/live-trials/final-four/20261223002601204/expense/01-user-1440.png) · [1280](../../../visual/live-trials/final-four/20261223002601204/expense/02-user-1280.png) | [过程](../../../visual/live-trials/final-four/20261223002601204/expense/06-developer-1440.png) · [审阅返回](../../../visual/live-trials/final-four/20261223002601204/expense/07-developer-review-return.png) |
| [共享仪器预约](http://127.0.0.1:4385/?project=p_20261222_d7091f) | 1/6。原失败提示和两台合成仪器保留 | [1440](../../../visual/live-trials/final-four/20261223002601204/lab/01-user-1440.png) · [1280](../../../visual/live-trials/final-four/20261223002601204/lab/02-user-1280.png) | [过程](../../../visual/live-trials/final-four/20261223002601204/lab/06-developer-1440.png) · [用户版审阅返回](../../../visual/live-trials/final-four/20261223002601204/lab/08-user-review-return.png) |

计分 1280×800 的记分员说明和预约 1440×900 的「选择仪器和起止时间提交预约」说明仍按 `nowrap` 渲染，文字末端分别超过中栏可视边界约 26、44 px。四个右栏原型在两档宽度下均无页面级横向溢出。计分页控制台仍有内联样式的 CSP 告警。所有采集上下文有测试拦截 WebSocket 后的 Vite 提示。[计分截断实图](../../../visual/live-trials/final-four/20261223002601204/points/02-user-1280.png) · [预约截断实图](../../../visual/live-trials/final-four/20261223002601204/lab/01-user-1440.png) · [DOM 实测与 CSS](verification-20261223002559940.json)

### 投票题卡与本地草稿

`poll-slots` 的服务端仍保留原三题，原卡号 `50273aa7-7fa3-4fd8-b2d3-f795cf419aa7`，工作版为空。以原作答 Chrome 的本地存储副本打开，逐题读到第 1 题自填全文及第 2、3 题各自原选项，错误详情为 `CONTRACT_INVALID`，界面仍明确提示可保留原答或只改一题。全新 Chrome 上只显示同一张未预选的题卡，右栏仍等提交；失败提示与三题草稿属于原会话的本地状态。原浏览器存储和项目文件的哈希均未变化。[保留提示与 Q1](../../../visual/live-trials/poll-slots/reanswer/20261223002559940-draft-readonly/01-copied-profile-q1.png) · [Q2](../../../visual/live-trials/poll-slots/reanswer/20261223002559940-draft-readonly/01-copied-profile-q2.png) · [Q3](../../../visual/live-trials/poll-slots/reanswer/20261223002559940-draft-readonly/01-copied-profile-q3.png) · [新会话](../../../visual/live-trials/poll-slots/reanswer/20261223002559940-draft-readonly/02-fresh-profile.png) · [唯一模拟改答的失败回执](../../poll-slots-reanswer/README.md)

### 修复前加载指纹

实例 `e869ebf5-b84c-4a14-9a50-071ae901f29d`，PID `216668`，隔离数据根 `E:/AISEP_New/tmp/intent-ui/studio`。启动器抽样指纹仍为 `19a6c86015fdf427d1675cdb6109b87abc117853d40c14acc0d7c7713b80b98b`，抽样文件和提示与复核时一致。补算启动器同一生产范围内 1,350 个路径，当前磁盘、重启前基线和启动记录的完整指纹一致，为 `7bbb0e559a76fdf2d02028e2003ae8fcaa3bbc7a71e5f4a51edc719666786ca8`，有别于改答运行时的 `7f4bb308…`。[启动记录](restart.json) · [源码对账](verification-20261223002559940.json)

| 抽样之外另验的文件 | SHA-256 | 核对情况 |
| --- | --- | --- |
| `code/kernel/gen/expectation.mjs` | `7c3747d4d0cbe7db19dc2f3ab255e65d2af1933980a7b96ff91d7cca3643e344` | 文件修改时间 08:19:34.949，包含在最终生产树对账内。最终浏览器步骤只读，未重新运行验收纠正 |
| `code/studio-prototype/src/kernel-workspace.css` | `367a314578817f91fb48703d77f9306e534b6297e335540c4cf22d83a8d9e60d` | 计分和预约页面中 Chrome 实收的样式内容与磁盘一致 |
