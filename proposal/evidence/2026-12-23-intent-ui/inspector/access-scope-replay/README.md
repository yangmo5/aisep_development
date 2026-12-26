# ACCESS_SCOPE React 离线回放

这组证据把画框归档的原始 2/3 与放开创建人过滤后的历史 3/3 分开保存。当前 React 界面保留 2/3，并将 `ACCESS_SCOPE_UNPROVEN` 或 `ACCESS_SCOPE_CONFLICT` 放入已有规则检查区域。

## 结果

- 用户版给出当前项目解释，说明同一笔记录是否应让同角色的另一人看到仍待确认。它不展示模型身份、查询名或实际记录内容。
- 开发者版沿已有独立检查区域显示查询名、场景和步骤、记录编号、场景创建者、实测查询者、独立预期、观察结果和修正未采纳原因。
- 题卡只在能由当前回执中的同一答案精确关联时显示相关问题。没有来源时只显示未确认状态。
- 原始 2/3、查询观察为空和历史归档 3/3 分开保留。历史版与无验证版本不会借用当前版本的检查。

## 入口

- [机器报告](report.json)
- [画框回放脚本](replay-frame.mjs)
- [画框回放夹具](../../../../code/studio-prototype/tests/fixtures/frame-access-scope.json)
- [用户版 1440×900 简中](screenshots/1440x900-frame-zh-user.png)
- [开发者版 1440×900 简中](screenshots/1440x900-frame-zh-developer.png)
- [用户版 1280×800 英文](screenshots/1280x800-frame-en-user.png)
- [开发者版 1280×800 英文](screenshots/1280x800-frame-en-developer.png)

## 回放与验证

以下结果均来自隔离目录、离线浏览器和固定归档响应。没有打开 4385、真实项目或模型，也没有执行业务写入、设置、命令或批准。

- `node replay-frame.mjs` 保留当前契约并确认 `ACCESS_SCOPE_UNPROVEN`、2/3、完整 disagreement、工作版本持久化和工作台投影。
- 目标单元回归 5/5。现有 Studio 测试串行 100/100。
- 离线 Chrome 12/12，包含本轮 1440×900、1280×800、中英文和历史/未实测版本。
- 内核原有可见范围与拒绝码回归 13/13。
- `npm run build` 通过。Vite 原有主包体积提示仍存在。

串行测试前曾把构建和测试并行运行，Sites 测试因隔离 `dist` 时序竞争失败一次。随后不改代码串行运行 100/100。失败日志没有收入本组证据。
