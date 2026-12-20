1. persona误显游客表单(linked-surface.js)
反例：persona无roleId但有角色时，!data.roleId为真，仍显并首推登录/注册表单。缺口：未见persona的roleId来源与测试。修复：persona改按无roleIds判游客。

2. 同动作后续样本除零漏测(rule-boundaries.mjs)
反例：条件除法样本1未进分支、样本2进分支；首轮只测首样本除数，24次预算被比较耗尽漏测样本2。缺口：测试未明示同动作多样本。修复：阈值展开前先对rest测除零。

3. 正则误隐合法表单(linked-surface.js)
反例：已登录时，公开「注册设备」(含口令)命中identityForm被隐藏。缺口：未见负向测试。修复：用显式游客标记。

