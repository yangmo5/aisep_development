import {deskControls} from './desk-controls.js';
import {moneyUnits,shareProjection} from '../shared/sharing.js';
import {businessDay} from '../shared/orders.js';
const uuid=()=>crypto.randomUUID();
export function createSharingView(options){
 const {tr,el,act,mark,box,head,note,today,start,reset}=deskControls(options,'share');
 function render(data,busy,error){
  const {plan:p,root,title,saved,write,bind,keepView,change,form,feedback,warn,fact}=start(data,busy,error);
  const {books}=data.surface,book=books.find(b=>b.id===saved.book)??books.at(-1),id=book?.id;
  const money=n=>(n/100).toFixed(2)+' '+p.currency;
  const openBook=book=>({book,creating:false,adding:false,managing:false,selected:null,voiding:null});
  const header=box('bar',el('h2','sv-title',title));root.append(header);feedback();
  function enter(row,cb){row.onkeydown=e=>{if(e.key==='Enter'&&e.target.tagName==='INPUT'&&!e.isComposing){e.preventDefault();cb();}};return row;}
  if(!book||saved.creating){
   const entry=form('book');const add=()=>{const name=entry.val('book');if(!name)return warn(tr('请填写账本名。','Enter a book name.'));
    const id=uuid();write('book',{id,name},tr('账本已建好。','Book created.'),()=>{entry.clear();keepView(openBook(id));});};
   root.append(enter(box('section',head(tr('新建账本','New book')),entry.field('book',tr('账本名','Book name')),
    box('actions',act('book',tr('创建账本','Create book'),add,true),book?act('back',tr('返回','Back'),()=>change({creating:false})):null)),add));return root;
  }
  const selector=mark(el('select','sv-input'),'books');selector.setAttribute('aria-label',tr('账本','Book'));
  for(const v of books)selector.add(new Option(v.name,v.id));selector.value=id;selector.onchange=()=>change(openBook(selector.value));
  header.append(box('actions',selector,act('new',tr('新建账本','New book'),()=>change({creating:true}))));
  const {members,entries,total,original,transfers}=shareProjection(data.surface,id),active=members.filter(m=>!m.disabled),effective=entries.filter(e=>!e.voided);
  const manage=saved.managing||!active.length,adding=!!saved.adding&&!!active.length;
  if(!adding&&members.length){
   const tools=box('actions',act('manage',manage?tr('收起','Done'):tr('管理','Manage ')+p.member,()=>change({managing:!manage})));
   if(active.length)tools.append(act('new-entry',tr('记一笔','Log expense'),()=>change({adding:true,managing:false,voiding:null}),true));
   root.append(box('bar',head(`${p.member} · ${active.length}`),tools));
  }
  if(manage&&!adding){
   const addForm=form('member-'+id);const addMember=()=>{const name=addForm.val('member');if(!name)return warn(tr('请填写姓名。','Enter a name.'));
    if(members.some(m=>m.name===name))return warn(tr('这个名字已存在，请换一个。','That name is already used.'));
    write('member',{id:uuid(),book:id,name},tr('已添加。','Added.'),()=>{addForm.clear();keepView({managing:true});requestAnimationFrame(()=>document.querySelector('[data-testid=share-view] input[name=member]')?.focus());});};
   const editor=box('section',enter(box('actions',addForm.field('member',p.member+tr('姓名',' name')),act('add',tr('添加','Add'),addMember,true)),addMember));
   for(const m of members){const remove=()=>{if(confirm(m.used?tr(`停用 ${m.name}？已有分摊将保留。`,`Deactivate ${m.name}? Keep all past shares.`):tr(`移除 ${m.name}？`,`Remove ${m.name}?`)))write(m.used?'disable':'removeMember',{id:m.id},tr('已更新。','Updated.'));};
    editor.append(box('bar',el('strong','',m.name),m.disabled?note(tr('已停用','Inactive')):act('remove-'+m.id,m.used?tr('停用','Deactivate'):tr('移除','Remove'),remove)));}
   root.append(editor);
  }
  if(adding){
   const draft=form('entry-'+id),{field,val}=draft,choices=active.map(m=>[m.id,m.name]);
   const payer=field('payer',tr('付款人','Paid by'),choices,choices[0][0]);
   const choose=box('share-choices');for(const m of active)choose.append(field('m-'+m.id,m.name,'checkbox',true));
   const post=()=>{
    const amount=moneyUnits(val('amount')),day=val('day',today()),title=val('title'),paid=val('payer',choices[0][0]);
    if(!title||!businessDay(day))return warn(tr('请填写说明和有效日期。','Enter a description and valid date.'));
    if(!(amount>0&&amount<=moneyUnits(p.maximum)))return warn(tr(`金额大于零，最高 ${p.maximum}，最多两位小数。`,`Use a positive amount up to ${p.maximum} with at most two decimals.`));
    if(!active.some(m=>m.id===paid))return warn(tr('请选择一位在用的付款人。','Choose an active payer.'));
    const selected=active.filter(m=>draft.values['m-'+m.id]!==false);
    if(!selected.length)return warn(tr('至少选择 1 名分摊人。','Select at least one participant.'));
    if(!p.proxy&&!selected.some(m=>m.id===paid))return warn(tr('付款人必须参与分摊。','Include the payer in the split.'));
    const key=uuid();const parts=selected.map(m=>bind('part',{id:uuid(),book:id,entry:key,member:m.id}));
    write('expense',{id:key,book:id,payer:paid,amount,day,title},tr('已记账，分摊和结算建议已更新。','Saved and recalculated.'),()=>{draft.clear();keepView({adding:false,selected:key});},parts);
   };
   root.append(box('section',head(tr('登记','New ')+p.item),box('grid',field('title',tr('说明','Description')),field('day',tr('日期','Date'),'date',today()),field('amount',tr('金额','Amount')+' · '+p.currency),payer),
    head(tr('参与分摊','Split between')),choose,note(p.remainder==='first'?tr('均摊到分，余下的按加入顺序每人多分一分。','Split equally. Allocate spare cents in join order.'):tr('均摊到分，余下的按加入顺序倒序分配。','Split equally. Allocate spare cents in reverse join order.')),
    box('actions',act('save',tr('保存','Save'),post,true),act('cancel',tr('返回','Back'),()=>change({adding:false})))));return root;
  }
  if(!entries.length)return root;
  const amounts=box('facts',fact(tr('有效合计','Active total'),money(total)),fact(tr('有效笔数','Active entries'),effective.length));
  if(p.void)amounts.append(fact(tr('原始合计','Gross recorded'),money(original)));
  const balances=mark(box('section',amounts),'balances');
  for(const m of members){const status=m.net>0?tr('应收','Receives '):m.net<0?tr('应付','Owes '):tr('已平','Even');
   const line=box('share-line',el('strong','',m.name),note(tr(`垫付 ${money(m.paid)} · 分摊 ${money(m.share)}`,`Paid ${money(m.paid)} · Share ${money(m.share)}`)),el('strong',m.net<0?'sv-alert':'sv-state',status+(m.net?' '+money(Math.abs(m.net)):'')));
   balances.append(line);
  }root.append(balances);
  const outgoing=mark(box('share-transfer',head(tr('结算建议','Suggested transfers'))),'transfers');
  for(const t of transfers)outgoing.append(box('bar',el('span','',`${t.sender}  →  ${t.receiver}`),el('strong','',money(t.amount))));
  if(!transfers.length)outgoing.append(note(tr('已平账。','All settled.')));root.append(outgoing);
  const history=mark(box('section',head(tr('全部记录','All entries'))),'entries');
  for(const e of entries.toReversed()){
   const label=e.title+' · '+e.paidBy,active=e.id===saved.selected;
   const show=act('entry-'+e.id,label,()=>change({selected:active?null:e.id,voiding:null}));show.setAttribute('aria-expanded',String(active));
   history.append(box('bar',show,note(`${e.day} · ${e.shares.length} ${tr('人','people')}`),el('strong',e.voided?'sv-voided':'',money(e.amount)),e.voided?el('span','sv-alert',tr('已作废','Voided')):null));
   if(active){const detail=box('card',note(e.shares.map(m=>m.name+' '+money(m.amount)).join(' · ')));
    if(e.voided)detail.append(note(tr('作废原因 · ','Reason · ')+e.reason));
    else if(saved.voiding===e.id){const entry=form('void-'+e.id);const apply=()=>{const reason=entry.val('reason');if(!reason)return warn(tr('请写明作废原因。','Provide a reason.'));
     write('void',{id:e.id,reason},tr('已作废，分摊已重新计算。','Voided. Balances updated.'),()=>{entry.clear();keepView({voiding:null});});};
     detail.append(box('actions',entry.field('reason',tr('作废原因','Reason')),act('confirm-void',tr('确认作废','Confirm void'),apply,true),act('keep',tr('取消','Cancel'),()=>change({voiding:null}))));}
    else if(p.void)detail.append(act('void',tr('作废','Void'),()=>change({voiding:e.id})));
    else detail.append(act('delete',tr('删除此笔','Delete entry'),()=>{if(confirm(tr(`删除「${e.title}」并重算？`,`Delete “${e.title}” and recalculate?`)))write('remove',{id:e.id},tr('已删除。','Deleted.'));}));
    history.append(detail);
   }
  }root.append(history);return root;
 }
 return {render,reset};
}
