# 宿主身份属性边界（2026-12-30）

本批只补充身份属性的平台事实，不改变运行时、业务字段授权或拒绝码。默认 Studio 试用身份及本机应用默认 CLI 建号提供 `id`、`roles`，不保证 `attrs`；账号标识不能自动当作姓名或其他业务值。已有可信可用的属性来源应保留。属性来源未接通属于未落实；来源或业务取值没有依据时保留未决。只有原话或实际回答明确允许并限定适用条件时，才可使用账号标识回退。模拟身份带属性不证明实际宿主已提供属性。

真实 V7 二次失败的独立预期在 `scenario_2` 构造了有姓名属性的合成身份，但默认试用身份没有该属性。`actor.attr` 读取缺失键时报 `EXPRESSION`，不能先读属性再以 `null` 比较实现回退。用户还要求班级提供姓名、缺失时按账号显示并保留已有姓名；不能为了规避属性错误而将有姓名场景统一改成账号，也不能从模型建议推定用户授权。原始 [请求、预期和对照](../../../tmp/astra-integration/board-next/v7-retry-real-2219/studio/projects/p_20261230_3d2179/kernel/1aa5188f-183e-405d-b05d-27d76c6e64e7/) 是失败归档，不是本批通过证据。

同次 `scenario_1` 的独立验收接口声明了可选 `name`，候选实际接受并写入用户禁止自填的值，`GUARD` 对照应保留；目录另一个未声明该输入的 `contract.json` 不能与当时的验收接口混为同一候选。本批未修改这条对照。

## 改动和定向验证

- 在 `code/kernel/gen/platform-invariants.mjs` 增加共享身份属性事实，供普通契约作者和独立验收调用；随后在 `code/kernel/gen/plan-and-revise.mjs` 的 surgical 定向修订分支直接复用同一条规则，不拼接整套平台长提示；不改 `field-authority.mjs`。
- `node --no-warnings --test --test-concurrency=1 --test-reporter=spec code/kernel/test/platform-identity-boundary.test.mjs`：**6/6 通过，无跳过、无 TODO**。模拟调用捕获普通作者、独立验收及 surgical 修订的实际提示，确认收到同一事实；验收未收到候选 guard/effects，修订仍收到原始分歧和候选，且该规则恰好出现一次。接线前将 TODO 转为正式断言，实测以缺少该规则失败，接线后通过；无真实模型调用。
- 使用隔离临时 Studio 项目调用真实试用服务：默认身份只有 `id`、`roles`；依赖未提供属性的命令返回 `error/EXPRESSION`，查询仍为空。隔离导出包用真实 CLI 创建账号后认证，默认身份同样没有属性；另用内部账号接口显式注入的合成属性可以保存和读取，**不代表默认 CLI、Studio 或现场项目已接通此来源**。
- 独立来源明确区分有值和缺失时：单纯读取属性的候选在缺失分支失败；单纯使用账号的候选在有属性分支失败；两者都保留旧值对照。独立预期没有跟随候选实现改写。首次编写反例时因测试场景缺少反例触发了格式校验；补充来源支持的另一人不可见对照后通过。
- `node --no-warnings --test --test-concurrency=1 --test-reporter=spec code/kernel/test/g5-platform-guidance.test.mjs code/kernel/test/domain-guard.test.mjs`：**8/8 通过**。`node --no-warnings --test --test-concurrency=1 --test-reporter=spec --test-name-pattern='surgicalPrompt locks' code/kernel/test/guidance-module-a.test.mjs`：**1/1 通过**。`node --no-warnings --test --test-concurrency=1 --test-reporter=spec code/kernel/test/role-alignment-sprint.test.mjs`：**3/3 通过**。
- 未运行全套回归、浏览器或在线模型。当前提示补充不是属性来源接入，也不是强制阻断所有虚构属性的确定性校验；真实模型是否遵循尚未测量。

## 边界与现场版本

定向对齐修订 `reviseContractForAlignment` 的 surgical 分支此前使用独立提示而漏掉该共享事实；现已在模拟调用中验证接线。三处提示共享平台事实，独立预期仍须按原话和实际回答判断，不能以模拟结果证明宿主拥有属性或以候选规则代替独立验收。

现场 4338 演示冻结为 **`8d914762`**，4339 独立候选为 **`ca9f3663`**，两者均不包含本批身份事实与 surgical 接线增量，详见 [启动记录](launch.md)。V7 仍未通过、未采用；模拟操作不是用户批准。本批未改动或暂存 `code/kernel/gen/expectation.mjs`。
