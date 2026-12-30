# 角色连续性独立复核

2026 年 12 月 30 日 · `refactor/aisep-20261230` · 开发与回归使用 GPT-6.1 Terra Max

## 结果

Studio 的协调与非协调守卫入口均在独立验收前复核新增角色和权限发生变化的既有角色。复核输入来自会话中的原话和实际回答，附待核角色及旧操作引用。复核结论与候选声明冲突时按现有预算进行一次修正，再核对来源和运行结果。只修改关系或例外也可以进入复验。归属仍未确定时，保留工作版并报告 `BUSINESS_REGRESSION` 及具体原因。恢复中断制页时，仅复用和同一候选及来源顺序匹配的复核。角色核心为 `b35f719c`，Studio 入口为 `15ba4739`，修订预算收口为 `f7606ab8`。

保持检查用旧版对照检验单角色的成功、越权拒绝、拒绝后无写入及写后读回。归档回放在内存中补齐教师本人删除、设置资料、换头像和读取资料四条原有能力后通过；放宽为可删除他人记录仍被拒。原始归档继续作为失败证据。见 [R9 用例](../../../../code/kernel/test/role-continuity-r9.test.mjs)与[角色和字段来源回执](../../2026-12-30-sprint/role-field-terra.md)。

## 验证

| 范围 | 结果 | 依据 |
| --- | --- | --- |
| 角色、独立预期、计量与 Studio 守卫集成 | 56/56 通过 | `tmp/2026-12-30-terra-role-regression/role-retest-4.log` |
| Studio 两条入口及独立验收计划绑定复验 | 20/20 通过。非协调入口从 `author → expectation → review` 后失败，改为 `author → review → revision → review → expectation` 后进入预览，工作库仍保持原版和原记录 | `tmp/2026-12-30-terra-role-regression/role-final-precommit.log`、`tmp/2026-12-30-role-continuity-integration-492a5f47d2294d4aaed7a2d9fbc4b75e/role-continuity-integration.log` |
| Studio 相关回归，含隔离 HTTP 服务 | 14/14 通过 | `tmp/2026-12-30-terra-role-regression/studio-first.log` |
| 扩展定向回归 | 首批 95/96 通过。`gen-modes.test.mjs` 的提示词前缀断言失败，调整顺序后复跑 96/96 通过 | `tmp/2026-12-30-terra-role-regression/broad-first.log`、`broad-retest.log` |
| 字面量守卫 | 首批 6/7 通过。通用标识命中领域词表，改名后守卫单项复跑 6/6 通过 | `tmp/2026-12-30-terra-role-regression/legacy-first.log`、`domain-retest.log` |

本轮使用模拟模型、隔离试用库和只读归档。真实模型请求为 0 次。真实模型加桌面浏览器的新项目全流程待验证。协调与非协调宿主均已验证一次元数据修正和运行复验。非协调修订改变界面公开接口时，预先生成的页面能否正确刷新，仍缺独立专项用例。

上述测试发生在并行开发的工作树，分组有重叠。固定提交的集成回归和提交由角色负责人统一接续。
