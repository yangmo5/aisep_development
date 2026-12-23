// Display vocabulary only. Rule membership, conditions and outcomes always come from the contract.
export const legacyActions = {
  post:'发布', send:'发送', create:'新增', insert:'新增', add:'添加', delete:'删除', remove:'删除', update:'更新',
  approve:'通过', reject:'拒绝', review:'审核', publish:'发布', list:'查看', view:'查看', read:'查看',
};
const names = {
  visitor:'访问者', guest:'访客', member:'成员', outsider:'外部人员', outside:'外部人员', user:'用户', admin:'管理员',
  student:'学生', teacher:'老师', classmate:'同学', author:'作者', reader:'读者', librarian:'馆员',
  ...legacyActions,
  message:'留言', messages:'留言', note:'记录', entry:'记录', book:'图书', loan:'借阅', title:'标题',
  status:'状态', state:'状态', text:'正文', body:'正文', content:'内容', pending:'待审核', approved:'已通过',
  published:'已发布', rejected:'已拒绝', _createdBy:'创建人', _createdAt:'创建时间', _id:'编号', _rev:'修订号',
};
export function label(value, zh) {
  const id = String(value);
  if (zh && Object.hasOwn(names, id)) return names[id];
  // A known word inside an unfamiliar identifier is not a translation of that identifier.
  return id.replace(/([a-z])([A-Z])/gu, '$1 $2').replace(/[ _]+/gu,' ').trim();
}
// Labels are optional display data. They must never change quoted business values or rule ids.
export function validCaption(text) {
  return typeof text === 'string' && !!text.trim() && !/[<>\p{Cc}]/u.test(text) && [...text].length<=40;
}
export function term(labels, group, key, zh, fallback) {
  const text = (!zh && labels?.originals?.[group+'.'+key]) || labels?.[group]?.[key];
  return validCaption(text) && (zh || !/\p{Script=Han}/u.test(text))
    ? text.trim() : fallback;
}
