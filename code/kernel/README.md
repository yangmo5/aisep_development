# AISEP 业务内核

[runtime/](runtime/) 可整体复制，支持六份手写 JSON 契约与 K2 的 `extern` 测试。使用 Node.js 24 的 `node:sqlite`。在 `code/` 运行 `npm run test:kernel`，完整回归运行 `npm test`。这里的回放只执行契约，Studio 接入和从原话生成见[阶梯方案](../../proposal/plans/2026-12-21-kernel-and-board-ladder.md)。

## 跑一份契约

以下示例在 `code/` 作为 ES 模块运行，可交给 `node --input-type=module` 的标准输入。

```js
import { readFileSync } from 'node:fs';
import { openKernel } from './kernel/runtime/runtime.mjs';
import { replay } from './kernel/runtime/replay.mjs';

const contract = JSON.parse(readFileSync('kernel/test/fixtures/board/L2.json', 'utf8'));
const now = '2026-12-21T00:00:00.000Z';
console.log(replay(contract, contract.scenarios, { now }));

using k = openKernel(contract, { now });
const a = { id: 'a', roles: ['student'] };
const b = { id: 'b', roles: ['student'] };
const t = { id: 't', roles: ['teacher'] };
const { id } = k.command('post', a, { body: '图书馆见' }, { idempotencyKey: 'first' });
console.log(k.query('feed', b, {}, { id })); // 审核前为空
console.log(k.caps(t).commands.find(x => x.id === 'approve').ids);
console.log(k.command('approve', t, { id }));
console.log(k.query('feed', b, {}, { id })); // 只返回查询声明的列
```

`openKernel` 默认使用内存库，可传 `filename` 使用独立 SQLite 文件。`now` 可传 UTC 时间字符串或返回该字符串的函数。`using` 在作用域结束时关闭数据库，也可显式调用 `close()`。身份由调用方提供，`actor.id` 是稳定标识，`roles` 由可信宿主分配，`attrs` 是可选属性。目前由调用方提供身份，尚无 HTTP 和登录层。

## 读写与回放

- [Schema](runtime/contract.schema.json) 约束结构。[编译器](runtime/contract.mjs) 检查来源、字段、外键、操作引用和表达式类型。表达式用 JSON 标量或前缀数组，例如 `["eq",["row","_createdBy"],["actor.id"]]`。`count`、`exists` 在指定实体上计算条件，`sum` 再给出求和项。聚合内的 `row` 指向当前被统计的记录。
- `command(id, actor, input, { idempotencyKey })` 成功返回 `{status:'ok', id}`。有目标时返回所选记录编号，否则返回最后插入的编号。同一身份、命令和幂等键重试会复用已提交的结果，参数改变会拒绝。失败返回 `{ status, code, ruleId }`。`modifies` 列出业务字段，新增和删除覆盖整行，包括带默认值的字段。`ensures` 读取写入后状态，全部通过才提交。
- `query(id, actor, input, { id })` 在同一查询上加编号条件，按可见性过滤，再排序、限量和投影。目标命令须有至少一个授权查询能看到该行。`caps(actor)` 对只需编号的命令逐行试执行并回滚。还需填写参数时标记 `needs-input`，实际提交仍走完整校验。
- `replay(contract, scenarios, { now })` 每个场景使用独立内存库。可在 `initial` 中提供含系统列的完整初始记录。步骤逐个记录 `expected`、`actual`、`passed`，不改写期望。磁盘库不加载场景初始数据。已有表结构不兼容时停止打开，避免猜测迁移。

## 执行 extern

`openKernel(contract, { externDir })` 和 `replay(contract, scenarios, { now, externDir })` 接受宿主指定的本地 `extern/` 目录路径或文件 URL。启动时读取 `impl.extern` 指定的 `<name>.mjs`，模块导出 `export default function (ctx)`。缺少实现返回 `EXTERN`。在 `code/` 运行 `node --test kernel/test/extern.test.mjs` 可重现[热度回放](test/fixtures/board/ranking.mjs)、[算法](test/fixtures/board/extern/heat.mjs)与拒绝用例。

- `ctx` 包含本次 `input`、`actor`、`now` 与 `queries`。查询只收到自己按角色和 `where` 过滤、按 `fields` 投影的数组。命令取得目标或 `modifies` 所涉实体上，本人有权、能用当前输入执行的查询结果。没有数据库句柄。
- 查询可返回不重复的编号数组或完整投影行数组。内核核对可见集合、字段和值，检查 `order` 声明的顺序，同值时允许算法自定次序。按编号读取在算法筛选后、`limit` 前执行。夹具独立核对置顶与完整排列，通用查询也允许子集。
- 命令返回一份 `{op, entity, id?, set}` 补丁。新增省略编号，更新和删除必须匹配命令选中的目标。删除可省略 `set`。内核按原事务审计实际写入，核对类型、后置断言和不变量。没有目标的新增命令可从 `modifies` 唯一确定实体时，后置断言能引用 `row`。
- [每次执行](runtime/extern.mjs)使用独立工作线程和 [VM 模块](runtime/extern-worker.mjs)，线程有资源上限，等待上限为 1 秒。禁用模块导入，未提供宿主函数或环境变量。异常、超时和不合规结果分别返回 `EXTERN_THROW`、`EXTERN_TIMEOUT`、`EXTERN_RESULT`。这是本地测试隔离，未验证为运行任意不可信代码的生产安全边界。同步等待会占用调用线程。

## 对照入口

[手写契约](test/fixtures/)只供测试与对照。`gen/` 不得引用它们。[ladder/board/](ladder/board/) 留给 K4 的冻结话术和抽象检查。

| 夹具 | 重点 |
| --- | --- |
| [L0](test/fixtures/board/L0.json) · [L1](test/fixtures/board/L1.json) | 即时可见、空正文、归属删除、班外拒绝 |
| [L2](test/fixtures/board/L2.json) · [L3](test/fixtures/board/L3.json) | 构想两张表、按编号核对、既有待审记录 |
| [报修工单](test/fixtures/repair/contract.json) | 报修人、实际结单人和另一名维修员 |
| [活动报名](test/fixtures/signup/contract.json) | 两场活动、名额恰好用尽、超额拒绝与报名明细 |

[独立操作断言](test/fixtures.test.mjs)另外从 L2 写入实际数据，再用 L3 规则重开同一库。[拒绝测试](test/runtime.test.mjs)通过第二个只读连接逐行计算哈希。手写夹具使用预先分配的身份和示例数据，不代表用户已确认规则，也不计入生成阶梯成绩。
