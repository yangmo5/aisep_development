// Match operations rather than industry names. A later exclusion can suppress
// a pinned suggestion without enrolling a project in unrelated new practices.
const operationsByPractice={
  'interval-policy':/排班|排期|排课|排重|撞期|跨(?:零点|天|日|午夜)|时间.{0,3}(?:撞|冲突|不能重叠)|(?:会议室|房间|工位|场地|场馆|设备).{0,8}(?:预约|预订|订)|(?:日期|时间段|时段).{0,10}(?:预约|预订|订|占用|冲突|重叠|撞期)|(?:预约|预订|场地|场馆).{0,10}(?:时段|重叠|冲突|时间|时长|撞期)|时段.{0,8}(?:占用|冲突|重叠|安排)|轮值|\b(?:shifts?|rota|bookings?|time slots?|overlapping (?:times?|intervals?))\b/iu,
  'record-identity':/同名|重名|重号|前导零|按(?:单号|编号).{0,6}(?:选|改|删|查)|\b(?:same name|names? repeat|repeated names?|namesakes?|duplicate (?:names?|identifiers?)|leading zeros?|stable (?:id|key)s?)\b/iu,
  'reserve-release':/预占|冻结(?:货品|库存|物料)|解冻余量|预留(?:物料|库存|数量)|锁库|释放(?:余量|库存)|\b(?:reserv(?:e|ing) (?:the )?(?:stock|materials?|inventory)|(?:stock|material|inventory) reservations?|partial fulfillment)\b/iu,
  'allocation-total':/分摊|(?:运费|账单|费用|快递费|成本|款项).{0,12}(?:重量|人数|比例|份额).{0,3}分|按(?:比例|重量|人数|份额).{0,4}分(?:给|配|担)|均摊|平摊|分账|尾差|余分|\b(?:split(?:ting)? (?:a |the )?(?:(?:shipping|delivery|freight|shared|transport) )?(?:bills?|costs?|expenses?|fees?|charges?)|apportion(?:ment)?|weighted (?:shares?|split)|cost allocation)\b/iu,
  'snapshot-membership':/(?:名单|名册).{0,8}(?:历史|版本|快照|冻结|锁定|变更)|(?:必到|当次|每次|冻结|锁定).{0,6}(?:名单|名册|花名册)|\b(?:(?:roster|membership|attendance|participant list) (?:versions?|snapshot|revisions?|history)|freeze (?:the )?roster)\b/iu,
  'anchored-segments':/标注|批注|圈注|播客.{0,10}片段|(?:点图|图上|照片|图片).{0,8}(?:圈|标记)|(?:片段|分段).{0,8}(?:标记|标下|试听|播放)|字幕校对|分段转写|逐段.{0,5}字幕|录音片段|时间码|\b(?:annotat(?:e|ions?|ing)|time[ -]?coded|(?:audio|video|transcript) segments?|timecodes?)\b/iu,
  'row-imports':/批量导入|去重|坏行|导入.{0,8}(?:表|文件|csv|excel)|(?:csv|excel).{0,8}导入|\bimport(?:ing)? (?:csv|spreadsheets?|rows?)\b/iu,
  'table-reconciliation':/对账|对不上的行|两份.{0,6}表.{0,12}(?:不一致|冲突|差异)|(?:两份|新旧).{0,6}(?:表格|词表|清单).{0,10}(?:差异|对比|冲突|不一致|打架)|核对两(?:张|份)?表|双表|两张表.{0,8}(?:匹配|差异|核对)|\b(?:reconcil(?:e|ing|iation)|match (?:two |the )?(?:tables|spreadsheets))\b/iu,
  'coordinate-units':/折线(?!图)|(?:移动|拖动|共享|共用|拉|连接|挪动|线段|线条)端点|吸附|坐标(?!轴)|比例尺|实际长度|字间距|\b(?:polyline|grid coordinates?|shared endpoints?|snap to grid|scale drawing)\b/iu,
  'concurrent-edits':/并发(?:编辑|修改|提交|写入)|同时(?:修改|编辑|抢|预订)|冲突覆盖|版本冲突|\b(?:concurrent (?:edits?|updates?|writers?)|stale (?:updates?|edits?|versions?)|lost updates?|simultaneous edits?)\b/iu,
};
export function requestedOperations(text) {
  const decisions=new Map();
  for(const phrase of text.split(/[，,。；;！!？?\n]|\.\s+|但是|但要|改为|\bbut\b|\s+(?=without\b)/iu)) {
    const split=phrase.search(/不需要|不再|不做|不预占|无[需须]|取消(?![^，。]{0,10}(?:后|时|则|释放))|不涉及|去掉|不用|不要(?!\s*(?:撞期|重叠|冲突))|排除|\b(?:without|exclude|no(?!\s+overlapping\b)|remove|do not|don't)\b/iu);
    for(const [id,re] of Object.entries(operationsByPractice)) {
      const hit=phrase.match(re);
      if(hit)decisions.set(id,split<0||hit.index<split);
    }
  }
  // A subject and its comparison may be separated by a pause, e.g. two files, then a discrepancy.
  if (!decisions.has('table-reconciliation') && /(?:两(?:份|张)|新旧).{0,8}(?:表|清单|文件)[^。；;!！?？\n]{0,28}(?:核对|差异|不一致|不相同|对不上|冲突|打架)/u.test(text)
    && !/(?:不需要|不用|无[需须]|不要|不做).{0,8}(?:核对|对比|对账|比较|差异)/u.test(text)) decisions.set('table-reconciliation',true);
  return decisions;
}
// A practice can point to a more detailed template clause. Never manufacture
// clause text or suggest an absent passage in a locally published document.
const references = {
  'interval-policy': 'enterprise_workflow_app:booking-intervals',
  'record-identity': 'crud_admin_system:repeated-names',
  'reserve-release': 'inventory_management:material-reservations',
  'allocation-total': 'financial_reporting:weighted-allocations',
  'snapshot-membership': 'data_model:roster-snapshots',
  'table-reconciliation': 'data_pipeline:table-reconciliation',
  'coordinate-units': 'ui_ux_flow:geometry-and-scale',
  'concurrent-edits': 'crud_admin_system:concurrent-edits',
  'row-imports': 'data_pipeline:row-imports',
};
// These narrower concepts have a template clause without a separate intake default.
const additionalTopics = [
  [/点名册|出勤|考勤|按人按天|\b(?:attendance|roll call)\b/iu, 'data_model:attendance-by-date'],
  [/翻面|看答案|显示答案|错题卡|单词卡|\b(?:flash[ -]?cards?|reveal (?:the )?answer)\b/iu, 'ui_ux_flow:reveal-and-reset'],
  [/试听|本地播放|预听|预览音频|\b(?:preview.{0,16}(?:audio|video|media)|local playback)\b/iu, 'ui_ux_flow:local-media-preview'],
  [/markdown|实时预览|同步预览|\b(?:live preview|side-by-side preview)\b/iu, 'ui_ux_flow:source-and-preview'],
  [/家谱|族谱|多级展开|组织架构树|树形结构|父子节点|\b(?:family tree|tree structure|recursive hierarch\w*|org chart)\b/iu, 'data_model:recursive-relationships'],
  [/跑步距离|跑步的距离|里程|公里|千米|公升|毫升|\b(?:distance[s]? in|kilomet(?:res?|ers?)|millilit(?:res?|ers?)|decimal measures?)\b/iu, 'domain_modeling:decimal-measures'],
  [/留言板|论坛|发帖|回帖|主题帖|\b(?:discussion forum|forum|message board|discussion board|threaded replies)\b/iu, 'web_application:posts-and-replies'],
  [/借用|借还|借阅|归还|借出|\b(?:equipment loans?|library loans?|loans and returns|borrow(?:ing)? (?:books?|equipment|tools?))\b/iu, 'inventory_management:loans-and-returns'],
  [/喝水|饮水|每日目标|每天的目标|每日提醒|定时提醒|\b(?:hydration|water intake|daily (?:goals?|reminders?|targets?))\b/iu, 'data_dashboard:daily-goals-and-reminders'],
  [/记账|收支|家庭账本|个人账本|\b(?:personal ledger|expense tracker|household budget|income and expenses)\b/iu, 'financial_reporting:personal-ledger'],
  [/选座|座位图|留座|候补|补位|名额|\b(?:wait[ -]?lists?|seat reservations?|assign seats?|last slot)\b/iu, 'enterprise_workflow_app:capacity-and-waiting-lists'],
  [/评委|盲审|独立打分|分别.{0,6}打分|\b(?:independent (?:reviews?|scoring)|blind (?:reviews?|judging)|judges?|score independently)\b/iu, 'security_review:independent-reviews'],
  [/报价|价目表|单价|金额.{0,8}(?:舍入|小数|精度)|\b(?:unit prices?|price list|rounding policy|quote totals?)\b/iu, 'domain_modeling:amounts-and-rounding'],
  [/分装|拆批|合批|追到.{0,6}批|批次.{0,3}追溯|\b(?:lot lineage|trace a lot|repack(?:ing)?|split lots?)\b/iu, 'inventory_management:lot-lineage'],
  [/旧版|发布的版本|版本历史|历史版本|\b(?:published (?:revisions?|versions?)|previous versions?|revision history)\b/iu, 'internal_knowledge_base:published-revisions'],
  [/桌签|裁切|分页打印|打印.{0,8}(?:排版|标签|几页)|纸张.{0,6}排版|\b(?:print layout|print.{0,20}labels?|page margins?)\b/iu, 'ui_ux_flow:print-layout'],
  [/分界线|前后对比|修图.{0,6}(?:前后|对比)|\b(?:before and after images|comparison slider|overlay images)\b/iu, 'ui_ux_flow:visual-comparison'],
  [/退回|重新打开工单|重新提交|确认预约|入场.{0,10}出场|\b(?:editorial workflow|review submissions?|reviewers?.{0,30}return|return (?:a |the )?draft|reopen a (?:ticket|case))\b/iu, 'enterprise_workflow_app:guarded-workflow'],
  [/水温|室温|体温|温度|电表|表读数|按天合计|每日合计|每天.{0,12}(?:总量|变化|用量)|\b(?:meter readings?|daily (?:readings?|increments?|totals?)|temperature readings?)\b/iu, 'data_dashboard:readings-and-increments'],
  [/(?:食材|材料|原料|配料|配方).{0,8}(?:用量|比例|换算)|\b(?:ingredient quantities|scale (?:a |the )?recipe|batch size)\b/iu, 'domain_modeling:dependent-quantities'],
  [/调(?:整)?顺序|多次出现|重复曲目|歌单|播放列表|\b(?:playlists?|reorder(?:ing)? (?:a |the )?list|repeated tracks?)\b/iu, 'data_model:ordered-occurrences'],
  [/(?<!数据|指标|统计)看板|移卡|移动卡片|\b(?:kanban|task board|move (?:a |the )?card)\b/iu, 'ui_ux_flow:board-movement'],
];
export function operationClauses(text) {
  const requested = requestedOperations(text);
  const clauses = new Set();
  for (const [id,wanted] of requested) if (wanted && references[id]) clauses.add(references[id]);
  if (requested.get('anchored-segments')) {
    if (/录音|音频|视频|录像|字幕|转写|时间码|播客|试听|\b(?:audio|video|transcript|timecodes?|time[ -]?coded)\b/iu.test(text)) clauses.add('ui_ux_flow:time-based-annotations');
    if (/图片|图像|照片|扫描件|相片|点图|图上|\b(?:image|picture|photo|scan)s?\b/iu.test(text)) clauses.add('ui_ux_flow:image-annotations');
  }
  for (const [pattern, clause] of additionalTopics) if (pattern.test(text)) clauses.add(clause);
  return clauses;
}
