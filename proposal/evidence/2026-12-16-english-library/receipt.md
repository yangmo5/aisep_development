# 英文知识库与模板库审阅回执

2026 年 12 月 16 日 · [英文 Studio](http://127.0.0.1:4347/?lang=en) · [中文 Studio](http://127.0.0.1:4347/?lang=zh-CN) · [实践索引](../../../code/software_engineering_templates/practices/README.md) · [模板目录](../../../code/software_engineering_templates/template_catalog.md) · [逐份决策和反例](../../../code/software_engineering_templates/PPT_tables.md) · [33 条专项检查](review-matrix.md)

**结论**　团队维护的 59 份工作模板和 16 条当前工程实践已有英文正文。Studio 保留中英文检索与实践展示。24 条指定短句中，完整需求分析的检索结果包含目标模板的次数从 4 增至 24。对照同时改动了正文、选取规则和检索排序。题目在开发中可见，结果只说明这批检索路径得到了修正。没有调用真实 DeepSeek 生成新原型或应用，没有新增真人审签。

## 1. 内容审阅与使用边界

| 原有问题 | 调整 | 核对方式 |
| --- | --- | --- |
| 通用写作要求和反复出现的交付文件名占据检索结果，难以据此核对业务 | 每份工作模板分别说明适用条件、决策规则、关键歧义、算例、反例、变更影响与交付证据。12 份模板再展开 33 条操作检查 | [逐份清单](sources.json)记录改动前后 SHA-256、字段数和条款数。59 个算例正文互异，513 个可检索段落，旧版 594 个。段数不代表质量 |
| 检索到的例子容易被当成业务要求 | 7 条旧实践重写，新增时段、记录身份、预占与释放、分摊、名单快照、标注定位、对账、坐标单位和并发编辑 9 条。每条列出适用范围、建议、例外、检查与出处边界 | [2.0.0 英文](../../../code/software_engineering_templates/practices/2.0.0.json)与[中文展示](../../../code/software_engineering_templates/practices/2.0.0.zh-CN.json)分开校验。用户原话和已确认的选择优先 |
| 相同词根、行业名或单个关键词会带来无关建议 | 结合当前动作、否定条件、已有字段和单位选取。检索可覆盖同一请求的多个主题。英文按词首查找，避免 `reserve` 命中 `preserve` | [选择与检索测试](../../../code/test/english-libraries.test.mjs)另查明确排除、复合条件、历史版本和本地发布覆盖。词表仍有限，复杂否定与跨句指代需继续验证 |
| 模板检查曾放过失效映射 | [首次失败](mapping-red.log)含 5 条不同的失效测试路径。原断言只检查对象存在。改为核对 `templatesCurrent` 和实际诊断，并检查正文变化、查询证据和质量缺口 | [映射测试](../../../code/test/template-mapping.test.mjs)和[当前清单](../../../code/agent-v1/server/requirements/template-manifest.mjs)覆盖 4 个字段适配器和 3 个审阅投影。其余 52 份为参考。外部业务验证仍为 `pending` |

**如何进入系统**　普通首轮经[实践选择](../../../code/agent-v1/server/knowledge/practices.mjs)按需取英文建议和例外，可以为零。测试用替身在统一理解的调用入口核对了原话和建议。未把整份模板、示例数值、网址或检查步骤塞进首轮实践文本。完整分析与手动查询通过[条款检索](../../../code/agent-v1/server/requirements/space/hci/rag.mjs)和[工作流](../../../code/agent-v1/server/requirements/space/agents/workflow/knowledge.mjs)按需取带来源的正文。桌面场景自动推荐跳过移动端参考。检索、附加和模拟均没有批准效力。

**如何逐条核对**　例如，用户说“只估算用料，无需库存预占”，应保留用量换算并排除预占建议。明确改成“按订单预占再领用”后，检查预占和实物库存是否分别更新。在约定预占减少可用量时，12 件现货预占 5 件，发出其中 2 件，可用量仍为 7 件。释放余下 3 件两次，可用量应停在 10 件。这是[预占规则](../../../code/software_engineering_templates/inventory_management_template.md#material-reservations)的示例判据，真实项目按其约定另验。类似检查见[操作审阅表](review-matrix.md)。

## 2. 对照方法与结果

从[上一批运行归档](../2026-12-15-cross-domain/final02.zip)在隔离目录恢复 1,112 个文件。与[改动前快照](before.zip)中的 71 个文件逐字节相同，见[基线摘要](baseline.json)。[诊断程序](audit.mjs)在两套实际模块上运行同一组输入。下表保留第一次修订和修正后的结果。

| 检查 | 原版 1.1.0 | 首次修订 | 现版 2.0.0 | 能说明什么 |
| --- | ---: | ---: | ---: | --- |
| 中英文题名和主要中文别名首位命中 | 65/118 | 118/118 | 118/118 | 同一套 59 个英文标题和 59 个中文别名，检查目录可达性 |
| 24 条指定短句的目标模板在工作流返回中 | 4/24 | 22/24 | 24/24 | `retrieve` 最多返回 4 条，按实际来源判断。仅核对目标模板，未给每句全部条件打分 |
| 12 个反例误选指定实践 | 3/12 | 0/12 | 0/12 | 每题只检查指定的不适用项。原错误为数据看板、英文留言板触发移动卡片，库存批次追溯触发历史变更 |
| 公开首句至少找到一条模板候选 | 20/48 | 42/48 | 48/48 | 索引前四条中有任一候选，不保证命中最合适的操作 |
| 公开首句至少选中一项首轮实践 | 30/48 | 38/48 | 38/48 | 其余 10 句允许空选，没有全覆盖目标 |
| 48 句的首轮实践正文长度合计 | 3,245 | 18,189 | 18,189 | 只加总 `entry.text.length` 的 UTF-16 代码单元，未计完整提示、缓存、回复和重试 |

[初次结果](audit-first.json) · [补词后](audit-operations.json) · [最终汇总](audit.json) · [逐题原始对照](paired.json) · [公开题原文](../../plans/2026-12-15-aisep-cases.json)

- 24 条诊断和 12 个反例由本次审阅编写。首次漏掉计划停机与服务健康、受控发布两题。增加领域词组并降低宽泛单词的权重后同题通过。首次修订对 48 条公开开场白仍漏点名、翻面、试听、实时预览、递归关系、小数计量。补充六个独立段落后重测。
- 公开组取历史 30 题和公开开发 18 题的 `firstMessage`，没有把后续规格作为输入。R-F 的地图清单首位是通用记录管理，D04 的跨夜工时首位是预约时段。前者没有证明地图定位，后者没有证明跨日工时分配。不能把 48/48 写成需求理解正确率。
- 新版实践含更多例外，文本也由中英混合变为英文。字符增长值得跟踪。没有增加单独的模型请求环节。本次新增真实生成调用为 0。实际 token 差额、费用、延迟和用户返工均未知。上一批留出 0/12 和另抽 0/4 仍按[原始业务判据](../2026-12-15-cross-domain/receipt.md)保留。

## 3. 来源、兼容和旧项目影响

- [出处检查](references.json)记录 2026 年 12 月 16 日对 18 个不同公开链接的访问。18 个返回 HTTP 200，预设正文词组和两个页内定位通过。个别网页标题缺失或为占位文本。该检查不能代替逐项专家复核。实践的 `basis` 说明外部资料支持的概念和 AISEP 自定的选择。[注册表](../../../code/software_engineering_templates/registry.json)的来源和许可状态仍保留 `unknown`。本轮未授予认证、许可或合规结论。
- 更新 59 份模板和 3 份目录说明的内容摘要。58 份带字段清单的模板逐项对比，字段名称与顺序保持。另 1 份[可运行验收](../../../code/software_engineering_templates/runnable_acceptance_template.md)保留 R1 至 R8。30 个不可变模板发布均可按原引用解析。历史实践 1.0.0、1.1.0 保留。此前的 1.2.0 候选仍未发布。已发布的本地工作副本优先。
- [项目知识](../../../code/project_knowledge/README.md)按来源语言保留。Galaxy 1.4.0 的 7 份文档、2 份标准可核验。9 条原始陈述中 8 条包含中文，9 条均有英文解释，5 项仍未决。没有翻写原件或替业务负责人定案。
- [影响预览](../../../code/agent-v1/scripts/practice-impact.mjs)只读核对 30 个合成展示项目。18 个未绑定实践，12 个共绑定 15 条 1.1.0 引用，均可解析。需要改用新实践时复核差异。模板正文摘要改变后，对应的旧审批、运行和需求包不能自动算作新版本的证据。没有迁移项目或重置试用数据。
- [现版局部快照](edition.zip)包含 98 份资料、相关源代码和定向测试，逐文件标识见[快照清单](edition.json)。供复核和对比使用，不含应用数据、运行环境或完整项目。

## 4. Studio 与测试记录

[英文实践](review-en-practice.png) · [中文实践](review-zh-CN-practice.png) · [英文模板](review-en-template.png) · [中文界面检索英文原文](review-zh-CN-template.png) · [浏览器记录](review-result.json)

在 4347 独立数据目录运行新版。英文 1440×900，中文 1280×800。通过键盘和鼠标查询、展开库存和论坛条款、恢复空结果、Esc 关闭、刷新再打开。两组均显示 60 份资料和 16 项实践，未观察到横向溢出、写请求或页面报错。可在左侧 Knowledge 搜 `reserve`，会出现库存与预约留座两份资料及一条实践。中文搜“预占”返回库存资料和一条实践。英文搜 `message board` 或中文搜“留言板”，打开 Web Application 的 `Posts and replies`。原有 4345、4346 进程和项目未重启或切换。

[早期搜索失败](initial-result.json)、[英文单复数失败](wording-red-result.json)以及[后续数量差异](delivery-result.json)保留。纳入留座条款后，`reserve` 有两个合理来源，最终[检查脚本](check-studio.mjs)逐项核对来源 ID。终版[五文件定向回归](checked-final.log)58/58。[最终 npm test](regression-release.log)共 1,308 项，1,307 通过、0 失败、1 跳过，约 184 秒。Windows 拒绝创建测试用符号链接。

一次[中途全量运行](regression-delivery.log)在历史运行状态测试第 400 行得到 `view.permittedActions.start === false`。原因未定。[独立复测](historical-isolated.log)、[后续回归](regression-verified.log)、[映射修正后回归](regression-mapped.log)及终版均未复现该失败，原断言未放宽。

## 5. 复核方式和下一项实验

在项目根目录执行下列命令。基线准备检查既有文件字节，诊断程序重写本目录的 `audit.json`、`paired.json` 和 `sources.json`。影响检查依赖本机 30 个合成项目。没有对应数据的环境需要分别注明缺失项。

```powershell
python proposal/evidence/2026-12-16-english-library/prepare-baseline.py tmp/english-library/baseline
node proposal/evidence/2026-12-16-english-library/audit.mjs
```

在 `code/` 运行 `node studio.mjs --port 4347 --data-dir data/studio-english-library --reuse` 可重新打开隔离服务。回到项目根目录，在可加载 Playwright 和 Chrome 的环境运行 `node proposal/evidence/2026-12-16-english-library/check-studio.mjs recheck`，会另写带 `recheck` 前缀的记录。`references.py` 可重新访问公开出处并更新 `references.json`。定向和全量命令见[团队维护说明](../../../code/software_engineering_templates/practices/README.md)。

下一批建议先锁定未参与本轮编辑的需求、反例和变更判据。固定模型、推理档位、可用回答与预算，分别运行关闭默认实践、历史版与 2.0.0，记录实际送达的建议、首次正确操作、违反用户排除项的次数、变更保持、用量和耗时。要分辨英语本身的作用，还需在相同内容和选取规则下单独改变语言。对直接 Harness 的结论另做等条件对照。
