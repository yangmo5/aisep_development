// A display brief is optional. An invalid reference invalidates the brief, never
// the executable contract. In particular a query id cannot stand in for a command.
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function short(value, limit) {
  if (typeof value !== 'string' || /[<>\p{Cc}]/u.test(value) || [...value].length > limit) return;
  return value.trim() || undefined;
}

const directionKeys = ['focus', 'action', 'result', 'tone'];
const briefKeys = ['goal', 'tasks', 'flow', 'layout', 'visual'];

export function designDirection(value) {
  if (!record(value)) return;
  const clean = {};
  for (const key of directionKeys) {
    const text = short(value[key], key === 'tone' ? 120 : 100);
    if (text) clean[key] = text;
  }
  return Object.keys(clean).length ? clean : undefined;
}

export function productDesign(contract, value) {
  if (!record(value) || !contract) return;
  const view = designDirection(value.direction);
  if (view && !briefKeys.some(key => Object.hasOwn(value, key))) return { direction: view };
  const goal = short(value.goal, 160), layout = short(value.layout, 240), visual = short(value.visual, 200);
  if (!goal || !layout || !visual || !Array.isArray(value.tasks) || !value.tasks.length ||
      value.tasks.length > 16 || !Array.isArray(value.flow) || !value.flow.length || value.flow.length > 8) return;
  const allowed = (role, group, id) => contract[group].some(rule => rule.id === id && rule.roles.includes(role));
  const tasks = [], flow = [];
  for (const item of value.tasks) {
    if (!record(item) || !contract.roles.includes(item.role)) return;
    const {role, commands = [], queries = []} = item, task = short(item.task, 100);
    if (!task || !Array.isArray(commands) || !Array.isArray(queries) || !commands.length && !queries.length ||
        !commands.every(id => allowed(role, 'commands', id)) || !queries.every(id => allowed(role, 'queries', id))) return;
    tasks.push({role, task, commands:[...new Set(commands)], queries:[...new Set(queries)]});
  }
  for (const item of value.flow) {
    if (!record(item) || !contract.roles.includes(item.role) || Object.hasOwn(item,'command') === Object.hasOwn(item,'query')) return;
    const {role} = item, step = short(item.step, 72), key = Object.hasOwn(item,'command') ? 'command' : 'query';
    if (!step || !allowed(role, key === 'command' ? 'commands' : 'queries', item[key])) return;
    flow.push({role, step, [key]:item[key]});
  }
  return {goal, tasks, flow, layout, visual, ...(view && { direction: view })};
}

export const displayLanguageInstructions = `按用户最近一次明确指定的界面语言展示，包括明确要求中文或英文。未指定时，首轮跟随用户原话的语言，后续沿用现有界面语言。看不到现有界面时沿用已有项目的展示语言，缺少依据时参考首轮原话。参考资料和格式示例的语言不代表用户偏好。保留用户原话、专名、业务值与单位。`;

export const designInstructions = `${displayLanguageInstructions} design 和 labels 使用同一展示语言。
在业务输出的顶层，与 labels 并列给出一份短 design，改口时也给出本版完整说明。goal 一句话说明解决什么问题。tasks 每项包含角色编号 role、任务短句 task、可用的命令编号数组 commands 和查询编号数组 queries，空列表用 []。flow 选 1 至 5 个关键节点，表达允许的操作、可替代操作和条件结果。每项写 role、短句 step 及一个实际 command 或 query 编号。只有契约规定先后时才写顺序，任选动作写成并列。不要把某个正例的人名、一侧、数值或顺序写成必须步骤，可保留决定结果的边界值。初始化、后台查询和刷新无需写进用户流程。layout 说明关键对象、动作与结果的相对位置及可用空间，visual 说明阅读密度和状态改变后该突出什么。
桌面操作入口清晰可见，鼠标单击和键盘均可完成，不能要求长按等特殊手势或依赖震动反馈。可选 direction 包含 focus、action、result、tone，分别说明关注对象、关键操作、可见结果和视觉气质。说清空库与常态如何衔接、状态更新后哪些元素留在原位，按业务需要省略缺项。改口时 previous.design 提供旧版描述，只改变本轮涉及的部分，已有页面的实际实现由制页时的旧稿提供。动作短句必须和本版实际命令语义一致。不得写 HTML、代码、验证结论和用户未确认的承诺。design 仅作展示与页面设计参考，权限、条件和结果始终由契约决定。
新增记录时内核自动保存创建者编号 _createdBy。查询未返回身份只说明该查询不提供此字段。按角色、行条件和各查询的返回字段限定可见范围，不能把对某人隐藏身份写成不留存或永不可追踪。用户明确要求绝不保存创建者身份或保证无法追踪时，将该要求按原话列入 gaps，保留为未实现，不能以隐藏字段替代。`;
