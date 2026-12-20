结论：废除“特判+黑名单+丢more”分支，从surface单点提取白名单“业务契约”(权限/动作/输入域/公式/结果)，统一驱动版本哈希、历史摘要与检查器发布复核。

确定问题：①错绑/误升：business-versions L24仅2类入哈希，L112/trial-guide L414展4类；L26-27仅删layout/display。反例：workspace改recheck仍绑V1；改title(L65)升V2，无prior改外观建V1(L84)。②丢细则/崩溃：L418未判空且丢more(L253丢权限/L267缺键)，L113/L4235无兜底；project-summary L51重出publication。反例：改公式rows不变、more被丢致历史无差；缺workingHash/fields返null致500。
推测：summarize L71改surface时delta空；L417仅{locale}致relationCaption或错、L57重出rules；check-estimate L26仅{copy:true}，漏测改公式/外观/旧档。

1.三层规则：业务版仅对影响终端结果与检查器断言的契约求哈希；可见设计(title/layout等)不入契约，仅刷工作版(无prior不建V1)；个人筛选留于trial态，历史用空trial投影。
2.公式可见与免堆逻辑：单一空安全提取器替特判、黑名单与双轨拼接(缺键返空防500)；公式与范围留于more，跨版产delta高亮“旧→新”、未变折叠；同一契约直通执行计划与检查器，贯通实验、原型与正式应用复核。
