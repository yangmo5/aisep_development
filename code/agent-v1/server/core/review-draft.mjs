import {interaction,at,pathOf,flag} from './interaction-kit.mjs';
import {input,insert,update,col,compare,requireShape,label,read,int,when} from './process-kit.mjs';
const num=(id,name)=>col(id,name,'integer');
const owner='role.owner';
export function reviewDraft(text,design){
  const {kind,title}=design,zh=/\p{Script=Han}/u.test(text),item=label(design.item);
  if(kind==='editions'){
    const plan={kind,title,item,restoreDraft:design.restoreDraft??false};
    requireShape(Object.keys(design).every(k=>Object.hasOwn(plan,k)));
    const {tr,id,roles,list,add,command,test,finish}=interaction(text,plan,zh?`编辑先保存${item}草稿，手动发布。读者只能查阅已发布的各个版本。`:`Editors save a draft before publishing. Readers only see published versions of ${item}.`);
    const reader='role.reader';roles[0].name=tr('编辑','Editor');roles.push({id:reader,name:tr('读者','Reader')});
    const key=col('title',tr('标题','Title')),body=col('body',tr('内容','Content'));
    list('rows',tr('已发布版本','Published versions'),[key,body,col('draftId',tr('来源草稿','Draft ID'))],[owner,reader]);
    list('drafts',tr('草稿','Drafts'),[key,body]);
    add('draft',tr('保存草稿','Save draft'),'drafts',{optional:['body']});
    const src=at('drafts',input('publish','draftId'));
    command('publish',tr('发布版本','Publish'),[id,col('draftId',tr('草稿编号','Draft ID'))],
      [{nonBlank:input('publish','id')},{not:{hasKey:at('rows',input('publish','id'))}},{not:{hasKey:{from:{field:pathOf('rows')},key:{draftId:input('publish','draftId')}}}},{hasKey:src}],
      [insert(pathOf('rows'),{id:input('publish','id'),draftId:input('publish','draftId'),title:read(src,'title'),body:read(src,'body')})]);
    const draft={id:'d1',title:'A',body:'B'},published={id:'v1',draftId:'d1'};
    test('draft',draft,s=>s.drafts.push(draft));test('publish',published,undefined,[reader]);test('publish',published,s=>s.rows.push({...published,title:draft.title,body:draft.body}));
    if(plan.restoreDraft){const edition=at('rows',input('fork','edition'));
      command('fork',tr('恢复为新草稿','Restore as draft'),[id,col('edition',tr('版本号','Edition ID'))],
        [{nonBlank:input('fork','id')},{not:{hasKey:at('drafts',input('fork','id'))}},{hasKey:edition}],
        [insert(pathOf('drafts'),{id:input('fork','id'),title:read(edition,'title'),body:read(edition,'body')})]);
      test('fork',{id:'d2',edition:'v1'},s=>s.drafts.push({...draft,id:'d2'}));
    }
    return finish(tr('读者只读已发布版本','Readers only access published versions'));
  }
  requireShape(kind==='blindScore'&&design.judges===2);
  const plan={kind,title,item,judges:2,...(design.reviewAbove!==undefined?{reviewAbove:design.reviewAbove}:{})};
  requireShape(Object.keys(design).every(k=>Object.hasOwn(plan,k)));
  const {tr,id,roles,list,command,test,finish}=interaction(text,plan,zh?`主办方登记${item}，两位评委分别提交一次。只有两份都到齐，主办方才能查看平均分。`:`Two judges independently score each ${item} once. Hosts receive the average only after both submissions.`);
  roles[0].name=tr('主办方','Host');roles.push({id:'role.first',name:tr('评委甲','Judge A')},{id:'role.second',name:tr('评委乙','Judge B')});
  const name=col('title',item),score=num('score',tr('分数','Score'));
  list('rows',tr('参评项目','Entries'),[name],roles.map(r=>r.id));
  list('results',tr('完整结果','Completed results'),[num('sum',tr('合计分','Total')),num('gap',tr('分差','Difference')),col('complete',tr('已交齐','Complete'),'bool')],[owner],[{fieldId:'complete',equals:true}]);
  const work=input('register','id'),titleInput=input('register','title');
  command('register',tr('登记作品','Register entry'),[id,name],[{nonBlank:work},{nonBlank:titleInput},{not:{hasKey:at('rows',work)}}],
    [insert(pathOf('rows'),{id:work,title:titleInput}),insert(pathOf('results'),{id:work,sum:int(0),gap:int(0),complete:flag(false)})]);
  for(const [op,other,i] of [['first','second',1],['second','first',2]]){
    const current=roles[i];list(op,current.name+tr('的评分',' scores'),[score],[current.id]);
    const entry=input(op,'id'),value=input(op,'score'),peer=at(other,entry),complete={hasKey:peer},second=read(peer,'score'),result=at('results',entry);
    const gap={if:[compare('gte',value,second),{sub:[value,second]},{sub:[second,value]}]};
    command(op,current.name+tr('提交评分',' submit score'),[id,score],[{hasKey:at('rows',entry)},{not:{hasKey:at(op,entry)}},compare('gte',value,int(0))],
      [insert(pathOf(op),{id:entry,score:value}),update(result,{sum:{if:[complete,{add:[value,second]},int(0)]},gap:{if:[complete,gap,int(0)]},complete})],[current.id]);
  }
  const row={id:'one',title:'A'};
  test('register',row,s=>{s.rows.push(row);s.results.push({id:row.id,sum:0,gap:0,complete:false});});
  test('first',{id:'one',score:4},s=>s.first.push({id:'one',score:4}),['role.first']);
  test('first',{id:'one',score:6},undefined,['role.first']);
  test('second',{id:'one',score:7},s=>{s.second.push({id:'one',score:7});Object.assign(s.results[0],{sum:11,gap:3,complete:true});},['role.second']);
  return finish(tr('独立提交，完整后汇总','Independent scoring and complete summaries'));
}
