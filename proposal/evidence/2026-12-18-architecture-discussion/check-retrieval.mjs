// 从仓库根目录运行 node proposal/evidence/2026-12-18-architecture-discussion/check-retrieval.mjs
// 逐句独立查询两个入口。这里不调用生成模型，查询结果也不会被写入任何工作版。
import { createTemplateRagIndex } from '../../../code/agent-v1/server/requirements/space/hci/rag.mjs';
import { practiceEntries, currentPractices, applicablePracticeEntries } from '../../../code/agent-v1/server/knowledge/practices.mjs';
import { positiveText } from '../../../code/agent-v1/server/requirements/knowledge/template-aliases.mjs';
const inputs = [
  "我想做一个轻量的留言板软件。",
  "我想做个地方，大家都能写几句话，别人能跟在那条下面接着聊。",
  "我想做个婚礼现场的留言板，只留祝福，不要回复，也不用登录。",
  "我想做一个点格子就能编鼓点的小工具。",
  "我有个小录音棚，想算一下客人这次录音应该收多少钱。",
  "登记作品名称和价格，支持导出 CSV。",
  "留言和回复需要区分同名记录，回复只挂在选中的那条下面。",
  "我想做个不用注册的留言板，但每个人对同一条留言只能点一次赞。",
  "每次按播放时循环打鼓，再按停止，声音立即停下。",
  "我想做个反馈墙，大家写下意见，别人在下面接着回。",
  "I want a lightweight message board.",
  "我想做个留言板，不用注册，但每个人对同一条留言只能点一次赞。",
  "不用注册的留言板",
  "留言板，不用注册",
  "留言板，不允许回复。",
  "不要给留言板加回复。",
  "我想做一个留言板，只给我自己看。",
  "我想做一个留言板，只有管理员可以看见大家发的留言。"
];
const templates = createTemplateRagIndex();
const observations = inputs.map(request => ({
  request,
  practiceIds: practiceEntries(request).map(p => p.id),
  templateQuery: positiveText(request).trim(),
  templateCandidates: templates.search(request, {limit: 4}).map(p => p.clauseId)
}));
// 以下字段由讨论者手工指定。它们只用于比较重选与过滤，不代表用户的原话或任何模型的真实输出。
const club = '我想给社团做个随手记每笔开销的小工具。';
const fixtures = [
  ['我想做一个轻量的留言板软件。', [{label: '留言', kind: 'text'}, {label: '回复', kind: 'text'}]],
  [club, [{label: '本次支出', kind: 'money', unit: '元'}]],
  [club, [{label: '本次支出', kind: 'integer', unit: '积分'}]],
  ['登记作品名称和价格，支持导出 CSV。', [{label: '价格', kind: 'integer', unit: '积分'}]]
];
const ids = matches => matches.map(practice => practice.id);
const manualContexts = fixtures.map(([request, fields]) => {
  const first = practiceEntries(request);
  return {
    request, fields, first: ids(first),
    filterExisting: ids(applicablePracticeEntries(first, request, {fields})),
    reselect: ids(practiceEntries(request, {fields}))
  };
});
console.log(JSON.stringify({
  practiceCount: currentPractices.length,
  templateCount: templates.templateCount,
  clauseCount: templates.documentCount,
  observations, manualContexts
}, null, 2));
