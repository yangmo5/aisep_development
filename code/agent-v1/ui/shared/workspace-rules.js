// Shared lexical evidence, independent of the model's answer. A number alone
// (an example, a date, a page size) is never enough to install a write rule.
const numerals='零一二三四五六七八九';
function integer(token){
  if(/^\d+$/.test(token))return Number(token);
  const parts=token.replaceAll('两','二').split('十');
  const unit=s=>s.length===1?numerals.indexOf(s):NaN;
  return parts.length===1?unit(token.replace('两','二')):parts.length===2?(parts[0]?unit(parts[0]):1)*10+(parts[1]?unit(parts[1]):0):NaN;
}
const number='(\\d+|[零一二两三四五六七八九十]+|one|two|three|four|five|six|seven|eight|nine|ten)';
const words='zero one two three four five six seven eight nine ten'.split(' ');
const limit=new RegExp('(?:最多|至多|不超过|不能超过|不得超过|限额|限收|限报|上限|限量|限借|限放|限住|上限改成|\\b(?:up to|at most|no more than|max(?:imum)?(?: of)?|limit(?:ed)? to|cap(?:ped)? at|capacity(?: of)?))\\s*(?:放入|容纳|同时|可|能|允许|存放|最多|登记|添加|报名|借用|借出|收|放|住|存|借|为|是|改成|调整为|改为|[:：]){0,5}\\s*'+number+'(?![.．]\\d|[0-9零一二两三四五六七八九十百千万])','giu');
// An actor and an event are distinct dimensions. "最多报名一次" belongs
// to the actor when the sentence also names a person and a unit. It cannot
// become the total capacity of that event. Keep calendar limits separate.
const calendarPeriod=/(?:每天|每日|每周|每月|每年|一天|小时|每个?工作日|每季度|每(?:个)?星期|\b(?:daily|day|week|month|hour)\b)/iu;
export function hasCalendarLimit(text){return calendarPeriod.test(text);}
const actorMarker=/(?:每人|同一人|每位|每个(?=[\p{Script=Han}]{1,8}(?:对|在|给)?每))/u;
const limitException=/(?:例外|除外|除非|豁免|不受限制|不受此限|不限次数|不再限制|可以多次|可多次)/u;
const repetition=/(?:只能|至多|最多|仅能|只可|仅可|限|只允许|只可有|只有|有)(?:再)?([\p{Script=Han}]{0,6}?)([0-9零一二两三四五六七八九十]+)(次|票)(?![\d十百千])/u;
export function personInteraction(clause){
  if(hasCalendarLimit(clause)||limitException.test(clause)||/不再|取消限制|不限|不限制|多次|改投|不需要/u.test(clause))return null;
  const who=clause.match(actorMarker);if(!who)return null;
  const value=clause.slice(who.index+who[0].length);
  const match=value.match(repetition);if(!match||!['一','1'].includes(match[2]))return null;
  const verb=/^(?:投|投票)?$/u.test(match[1])&&match[3]==='票'||match[1]==='投'?'投票':match[1];
  if(!verb||match[3]==='票'&&verb!=='投票'||/^(?:提交|添加|登记|参加|操作|有|获得|查看|显示|容纳|放入)$/u.test(verb))return null;
  const prefix=clause.slice(0,who.index),suffix=value.slice(0,match.index);
  if((prefix+suffix).split('每').length!==2)return null;
  const where=prefix.includes('每')?prefix:suffix;
  const unit=where.match(/每(?:一)?[次场门个件条份项张本篇幅节期]([\p{Script=Han}]{1,10}?)(?:中|上|里|内)?$/u)?.[1];
  const round=/每(?:一)?轮(?:评选|投票|比赛|活动)?(?:中|内|里)?$/u.test(where);
  if(!round&&!unit)return null;
  return {verb,...(round?{round:true}:{unit})};
}
// Account for each dimension clause by clause. A valid unit in one clause
// must never authorize ignoring another limit elsewhere in the request.
export function unrepresentedRepetition(text){
  const clauses=text.split(/[，。；,;.!！\n]/u);
  return clauses.some(clause=>{
    const match=clause.match(repetition);if(!match)return false;
    if(limitException.test(text)||hasCalendarLimit(clause))return true;
    if(personInteraction(clause))return false;
    if(/每(?:一)?[轮场次门件节期幅]/u.test(clause)||clause.split('每').length>2)return true;
    if(!actorMarker.test(clause))return false;
    if(!['1','一'].includes(match[2]))return true;
    return !/整场|全场|总共|总计|合计|整个|同一|对每|给每|在每/u.test(clause);
  });
}
export function matchesInteractionUnit(name,claim){
  if(claim.round)return /^(?:投票|比赛|活动|评选)?轮(?:次)?$/u.test(name);
  if(!claim.unit)return true;
  return name===claim.unit || claim.unit.length>=2 && name?.endsWith(claim.unit);
}
export function quantityEvidence(text){
  const hits=[...text.matchAll(limit)].filter(hit=>!/^\s*(?:次|票)/u.test(text.slice(hit.index+hit[0].length)));
  if(!hits.length)return null;
  const n=hits[0][1].toLowerCase(),value=words.includes(n)?words.indexOf(n):integer(n);
  const invalid=hits.length!==1||!Number.isSafeInteger(value)||value<1||/(?:每天|每日|每周|每月|每小时|同一时间段|当天|同一天|例外|除外|除非|豁免|不受限制|不用限制|不要限制|不限|\b(?:per day|daily|weekly|except|unless|per hour)\b)/iu.test(text)||/^(?:\s*)(?:字|元|天|分钟|小时|%|％|毫升|characters?|minutes?|hours?|days?|kg\b)/iu.test(text.slice(hits[0].index+hits[0][0].length));
  return {limit:value,invalid,raw:hits[0][0]};
}
const canonical=s=>s.toLowerCase().replace(/\s+/gu,'');
export function namesParent(text,name){
  const key=canonical(name),words=canonical(text);
  if(/^[a-z ]+$/iu.test(name))return text.toLowerCase().match(/[a-z]+(?: [a-z]+)*/g)?.some(part=>new RegExp('(?:^| )'+name.toLowerCase()+'s?(?: |$)').test(part))??false;
  return words.includes(key)||key.length>1&&/\p{Script=Han}$/u.test(key)&&(words.replace(/每(?:个|一|张|场|台|只|间)/gu,'每').includes('每'+key.at(-1))||words.includes('每个'+key[0]+'最多'));
}
export function capacityRequest(text,data){
  const table=data?.linkedRecords?.tables?.[0];
  if(!table||table.queryId!=='query.work.q0'||!table.related.length||data.mode!=='role'||typeof text!=='string')return null;
  const name=id=>data.queries.find(q=>q.id===id)?.name;
  const parent=name(table.queryId);if(!parent)return null;
  // In a conversation, “change it to 3” refers to one established count
  // limit. No number-only substitution for sums, dates, rates or releases.
  const old=table.capacity,one=old?.limit&&!old.sum&&!old.excludeFlag;
  const brief=one&&/^(?:请|把|将|现在|再|每组|每个|每|的|上限|名额|限额|改为|改成|调整为|设为|设置为|换成|\s)*(?:\d+|[一二两三四五六七八九十]+)\s*[件个张位台名份人条]?[。.!！]?$/u.test(text.trim())&&/上限|名额|限额|改为|改成|调整为|设为|设置为|换成/u.test(text);
  const phrase=brief?'上限'+text.match(/\d+|[一二两三四五六七八九十]+/u)[0]:text;
  const evidence=quantityEvidence(phrase);if(!evidence||evidence.invalid)return null;
  if(!brief&&(!namesParent(text,parent)||!/(?:每|各|\b(?:each|every|per)\b)/iu.test(text)))return null;
  const available=table.related.filter(r=>r.queryId.startsWith('query.work.q')&&r.create.length===1);
  const matches=available.filter(r=>text.toLowerCase().includes(name(r.queryId)?.toLowerCase()));
  const child=brief?available.find(r=>r.queryId===old.child):matches.length===1?matches[0]:available.length===1?available[0]:null;
  if(!child||old&&(old.child!==child.queryId||!one))return null;
  if(!brief){
    const rest=text.toLowerCase().replace(evidence.raw.toLowerCase(),'').replaceAll(parent.toLowerCase(),'').replaceAll(name(child.queryId).toLowerCase(),'')
      .replaceAll('每'+parent.at(-1),'每').replaceAll('每个'+parent[0],'每个')
      .replace(/(?:今后|以后|从现在起|请|把|将|每个|每一|每[个张场台只间]?|统一|调整|设置|改为|改成|的|可|最多|组|仅限|[件个条张位台名份人]|旧记录|历史记录|已有记录|原来|已放进去|已经放进去|旧数据|已有数据|保留|不变|不动|已满|满了|满员后|拒绝|禁止|不能|不再|超出|超额|新登记|再登记|新增|登记|添加|报名|后|了|再|\b(?:s|a|an|the|please|each|every|per|allow|now|from now on|set|only|with|keep|existing|old|records|entries|unchanged|when full|reject|new|additions|in|to|and)\b|[\s，,。.!！;；])/giu,'');
    if(rest||/(?:不再|不能|禁止|不)保留|(?:不再|取消|不要)限制/u.test(text))return null;
  }
  return {kind:'capacity',queryId:table.queryId,child:child.queryId,limit:evidence.limit};
}

// Resolve simple edits directly against fields the current role can see. A
// phrase containing any other business request belongs to full analysis.
export function designRequest(text,data){
  const table=data?.linkedRecords?.tables?.[0];if(table?.queryId!=='query.work.q0'||!text)return null;
  const q=data.queries.find(q=>q.id===table.queryId);if(!q)return null;
  const fields=q.columns.filter(c=>/^f\d+$/.test(c.id)&&table.columns.includes(c.id));
  const edit={};let rest=text.trim().toLowerCase();
  for(const c of fields){
    const key=c.name.toLowerCase();
    for(const pattern of ['按'+key+'分组','按照'+key+'分组','group by '+key,'grouped by '+key])if(rest.includes(pattern)){
      if(edit.groupBy)return null;edit.groupBy=c.id;rest=rest.replace(pattern,'');
    }
  }
  for(const [k,choices] of Object.entries({accent:{jade:/绿色|青绿|翡翠绿|\b(?:green|jade)\b/u,blue:/蓝色|\bblue\b/u,indigo:/靛蓝|紫色|\bindigo\b/u,amber:/琥珀色|橙色|\bamber\b/u,slate:/灰色|\bslate\b/u,rose:/粉色|玫红|\brose\b/u},layout:{cards:/卡片|\bcards?\b/u,list:/列表|\blist(?: view)?\b/u},density:{compact:/紧凑|\bcompact\b/u,regular:/宽松|\bregular\b/u}})){
    for(const [value,pattern] of Object.entries(choices))if(pattern.test(rest)){
      if(edit[k])return null;edit[k]=value;rest=rest.replace(pattern,'');
    }
  }
  const n=rest.match(/([1-4一二两三四])\s*(?:列|[- ]?columns?\b)/u);if(n){edit.columns=integer(n[1]);rest=rest.replace(n[0],'');if(edit.layout==='list')return null;edit.layout='cards';}
  if(!Object.keys(edit).length)return null;
  rest=rest.replace(q.name.toLowerCase(),'').replace(/(?:请|把|给|将|显示|展示|改为|改成|换成|换为|切换到|切换成|切换|使用|设为|排版|布局|模式|采用|用|的|并|\b(?:a|the|to|please|use|make|switch|change|in|and|layout)\b|[\s，,。.!！;；])/giu,'');
  if(rest)return null;
  return edit;
}

// A single replacement of a per-user limit can be resolved from the user's
// sentence. Leave changes with exceptions, periods or other actions to intake.
export function explicitInteractionLimit(text){
  if(typeof text!=='string')return null;
  const m=text.trim().match(/^(?:请)?(?:改成|改为|调整为|现在)?(?:每人|每位(?:成员|用户|同学|学生)|每个用户|同一人)(?:(?:在)?(?:整场|全场|整个)(?:评选|活动|比赛)?(?:中)?(?:总共|合计|总计)?|总共|合计|总计|(?:对|给|在)每(?:一)?[个件条份项张本场篇]([\p{Script=Han}]{1,8})?)(?:只能|最多|仅能)(?:投一票|(?:投票|投|点赞|评价|评分|表决|打分|报名|推荐|回复|评论)(?:一|1)次)[。.!！]?$/u);
  if(!m||/每天|每日|每轮|每周|每月|每年|小时|每场|除了|除外|取消|撤销|不能|禁止|不得|不再|只能.*只能/u.test(text))return null;
  return {parent:m[1]??null};
}

// A single, explicit authorship decision. Match the object against the
// working model before applying this to a parent, never infer child rights.
export function removalRequest(text){
  const raw=String(text??'').trim().replace(/[。.!！]$/u,'').trim();
  const request=raw.match(/^(?:请)?(?:(?:只有|仅限|只允许|仅允许)(?:原)?(?:作者|本人|创建者|发布者|发帖人|创建人|提交人)(?:才)?(?:能|可以|可)?删除(?:(?:他|她)?自己(?:创建|发布|提交|写|发)?的)?|(?:用户|成员|每个人|所有人|每人|大家)?只(?:能|可以|可)删除自己(?:创建|发布|提交|写|发)?的)([\p{Script=Han}A-Za-z0-9]{1,18})$/u);
  if(request)return {item:request[1],zh:true};
  const en=raw.match(/^(?:only (?:the )?(?:original )?(?:author|creator|owner) (?:may|can) (?:delete|remove) (?:their (?:own )?|an? |the )?|(?:members|users|people) (?:may|can) only (?:delete|remove) their own )([a-z][a-z -]{0,40})$/iu);
  if(en)return {item:en[1],zh:false};
  return null;
}

// Only regular English number variants are interchangeable. A partial noun
// or another record in the same conversation must never transfer authority.
export function sameWorkItem(left,right){
  const a=left?.trim().toLowerCase(),b=right?.trim().toLowerCase();
  if(!a||!b)return false;
  if(a===b)return true;
  if(!/^[a-z][a-z -]*$/u.test(a)||!/^[a-z][a-z -]*$/u.test(b))return false;
  const plural=s=>/[^aeiou]y$/u.test(s)?s.slice(0,-1)+'ies':s+(/(?:ch|sh|s|x|z)$/u.test(s)?'es':'s');
  return plural(a)===b||plural(b)===a;
}
