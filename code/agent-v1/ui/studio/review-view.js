// Draft fields are isolated per simulated identity. No cross-role lookups:
// only the result sets present in this role's current projection are available.
export function createReviewView({tr,el,button,submit,redraw,storageKey}){
  const keys=new Set();let notice=null;
  const tag=(node,id)=>{node.dataset.testid='peer-'+id;return node;};
  const box=(cls,...children)=>{const node=el('div','pr-'+cls);node.append(...children);return node;};
  const act=(id,text,run,primary=false)=>tag(button(text,primary?'primary small':'ghost small',run),id);
  function reset(){notice=null;for(const key of keys)try{sessionStorage.removeItem(key);}catch{}}
  function render({surface,roleId},busy,issue){
    const {plan,rows}=surface,owner=roleId==='role.owner',root=tag(el('section','pr-review'),'view');root.inert=busy;
    const key=storageKey+':'+roleId+(plan.kind==='sharedDraft'?':'+surface.me:'');keys.add(key);let draft={};
    try{draft=JSON.parse(sessionStorage.getItem(key))||{};}catch{}
    const patch=data=>{Object.assign(draft,data);try{sessionStorage.setItem(key,JSON.stringify(draft));}catch{}};
    const editor=(name,title,initial='',long=false)=>{
      const field=el('label','pr-field',title),node=el(long?'textarea':'input','pr-input');node.name=name;
      node.value=draft[name]??initial;node.autocomplete='off';node.oninput=()=>patch({[name]:node.value});
      if(long)node.rows=4;field.append(node);return {node,field};
    };
    function run(op,values,clear,success){
      notice=null;return submit({actionId:'action.interaction.'+op,input:Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v]))},()=>{
        patch(clear);notice={key,text:success};
      });
    }
    const fail=text=>{notice={key,text,failed:true};redraw();};
    if(issue||notice?.key===key){const msg=el('div',issue||notice?.failed?'pr-error':'pr-success',issue||notice.text);msg.setAttribute('role','status');root.append(msg);}
    if(plan.kind==='sharedDraft'){
      const {sharing,teamEdit,confirm}=plan,privateDraft=sharing==='submit';
      root.classList.add('pr-writing');
      const title=editor('title',tr('标题','Title')),body=editor('body',tr('内容','Content'),'',true);
      const visibility=privateDraft?tr('仅自己可见','Private'):teamEdit?tr('成员可见、可编辑','Shared · Members can edit'):tr('成员可见，仅作者可编辑','Shared · Only the author can edit');
      const save=act('draft',tr('保存草稿','Save draft'),()=>{
        const name=title.node.value.trim(),text=body.node.value.trim();
        if(!name||!text)return fail(tr('请填好名称和内容。','Enter a name and content.'));
        return run('create',{id:crypto.randomUUID(),name,body:text},{title:'',body:''},tr('已保存。','Saved.'));
      },true);
      const paper=box('paper',el('h2','pr-title',plan.item),title.field,body.field,box('actions',el('span','pr-muted',visibility),save));
      paper.dataset.trialRule='draft.editor';root.append(paper);
      for(const r of [...rows].reverse()){
        const mine=r.author===surface.me,editing=draft.edit===r.id&&!r.submitted&&(mine||teamEdit);
        const heading=el('strong','pr-copy',r.name);heading.dataset.referenceKey='draft.title';
        const card=box('entry',heading,el('span','pr-index',mine?tr('我','Me'):tr('其他成员','Peer')));card.dataset.id=r.id;
        const local='content-'+r.id;
        if(editing){
          const control=editor(local,tr('内容','Content'),r.body,true);
          card.append(control.field,act('save-'+r.id,tr('保存修改','Save changes'),()=>{
            const value=control.node.value.trim();if(!value)return fail(tr('请填写内容。','Enter content.'));
            return run('edit',{id:r.id,body:value},{edit:null,[local]:null},tr('已保存。','Saved.'));
          },true),act('cancel-'+r.id,tr('取消','Cancel'),()=>{patch({edit:null,[local]:null});redraw();}));
        }else{
          const copy=el('p','pr-copy',r.body);copy.dataset.referenceKey='draft.body';
          copy.setAttribute('aria-label',`${r.name} · ${tr('内容','Content')}`);card.append(copy);
          if(!r.submitted&&(mine||teamEdit))card.append(act('edit-'+r.id,tr('修改','Edit'),()=>{patch({edit:r.id});redraw();}));
          if(privateDraft){
            const state=el('span','pr-state',r.active?tr('已生效','Active'):r.submitted?tr('待确认','Pending confirmation'):tr('仅自己可见','Private'));
            state.dataset.state=r.active?'active':r.submitted?'pending':'private';state.dataset.referenceKey='draft.state';card.append(state);
            if(!r.submitted&&mine){
              card.append(el('span','pr-muted',tr('提交后共享并锁定','Shared and locked on submission')),
                act('submit-'+r.id,confirm?tr('提交确认','Submit for review'):tr('提交并生效','Submit and activate'),()=>run('submit',{id:r.id},{},confirm?tr('已提交，等待其他成员确认。','Waiting for peer confirmation.'):tr('已生效。','Active.')),true));
            }
            if(r.submitted&&!r.active&&!mine)card.append(act('confirm-'+r.id,tr('确认生效','Confirm'),()=>run('confirm',{id:r.id},{},tr('已确认。','Confirmed.')),true));
          }
        }
        root.append(card);
      }
      return root;
    }
    if(plan.kind==='sequenceFlow'){
      const {states,original=states,reopen,reason}=plan;
      const name=editor('record',plan.item);
      root.append(el('h2','pr-title',plan.item),el('p','pr-muted',states.join(' → ')),
        box('actions',name.field,act('create',tr('新建','Create'),()=>{
          const value=name.node.value.trim();
          if(!value)return fail(tr(`请填写${plan.item}。`,`Enter ${plan.item}.`));
          return run('create',{id:crypto.randomUUID(),name:value},{record:''},tr('已新建。','Created.'));
        },true)));
      for(const r of [...rows].reverse()){
        const card=box('entry',el('strong','pr-copy',r.name),el('span','pr-index',r.status));
        const target=original.slice(original.indexOf(r.status)+1).find(s=>states.includes(s));
        if(r.count)card.append(el('span','pr-muted',tr(`重开 ${r.count} 次`,`Reopened ${r.count} times`)+(r.reason?' · '+r.reason:'')));
        if(target)card.append(act('advance-'+r.id,'→ '+target,()=>run('advance',{id:r.id,target},{},tr(`已进入${target}。`,`Moved to ${target}.`)),true));
        else if(reopen<0||r.count<reopen){
          const key='reason-'+r.id,why=editor(key,tr('重开原因','Reason'));
          if(reason)card.append(why.field);
          card.append(act('reopen-'+r.id,tr(`退回${states.at(-2)}`,`Return to ${states.at(-2)}`),()=>{
            const value=reason?why.node.value.trim():'';
            if(reason&&!value)return fail(tr('请先填写重开原因。','Give a reason first.'));
            return run('reopen',{id:r.id,reason:value},{[key]:''},tr('已重开原记录。','Reopened the same record.'));
          }));
        }else if(reopen)card.append(el('span','pr-muted',tr('已达重开次数上限','Reopening limit reached')));
        root.append(card);
      }
      return root;
    }
    if(plan.kind==='stockFlow'){
      const {stock}=surface;
      root.append(el('h2','pr-title',plan.order),el('p','pr-muted',plan.hold?tr('新订单会预占库存，取消后释放。','New orders hold stock until fulfilled or cancelled.'):tr('接单不预占，取货时扣库存。','Stock changes only on collection.')));
      const item=editor('item',plan.item),qty=editor('qty',tr('初始库存','Starting stock'));
      root.append(box('actions',item.field,qty.field,act('stock',tr('入库','Add stock'),()=>{
        const balance=Number(qty.node.value),name=item.node.value.trim();
        if(!name||!qty.node.value.trim()||!Number.isSafeInteger(balance)||balance<0)return fail(tr('填写名称和非负整数库存。','Enter a name and nonnegative whole stock.'));
        return run('stock',{id:crypto.randomUUID(),name,balance},{item:'',qty:''},tr('库存已登记。','Stock recorded.'));
      },!stock.length)));
      for(const s of stock){
        const who='customer-'+s.id,n='amount-'+s.id,customer=editor(who,tr('订单名称','Order name')),units=editor(n,tr('数量','Quantity'),'1');
        const item=box('entry',el('strong','pr-copy',s.name),el('span','pr-muted',tr('可用库存','Available')),el('strong','pr-result',String(s.balance)));
        item.append(box('actions',customer.field,units.field,act('order-'+s.id,tr('接单','Order'),()=>{
          const name=customer.node.value.trim(),amount=Number(units.node.value);
          if(!name||!Number.isSafeInteger(amount)||amount<1)return fail(tr('填写订单名称和正整数数量。','Enter an order name and a positive whole quantity.'));
          if(plan.hold&&amount>s.balance)return fail(tr('可用库存不足，请调整数量。','Insufficient available stock. Adjust the quantity.'));
          return run('book',{id:crypto.randomUUID(),sku:s.id,name,units:amount},{[who]:'',[n]:'1'},tr('已接单。','Order saved.'));
        },true)));root.append(item);
      }
      for(const r of [...rows].reverse()){
        const s=stock.find(s=>s.id===r.sku),card=box('entry',el('strong','pr-copy',r.name),el('span','pr-muted',`${s?.name} × ${r.units}`));
        if(r.status==='open')card.append(el('span','pr-index',r.held?tr('已预占','Reserved'):tr('待取','Ready')),act('collect-'+r.id,tr('取货','Collect'),()=>{
          if(!r.held&&s.balance<r.units)return fail(tr('库存不足，订单仍待取。','Not enough stock. The order stays open.'));
          return run('collect',{id:r.id},{},tr('已取货。','Collected.'));
        }),act('cancel-'+r.id,tr('取消','Cancel'),()=>run('cancel',{id:r.id},{},tr('已取消。','Cancelled.'))));
        else card.append(el('span','pr-index',r.status==='collected'?tr('已取货','Collected'):tr('已取消','Cancelled')));
        root.append(card);
      }
      return root;
    }
    if(plan.kind==='partsLoan'){
      const who=editor('name',tr('借用人或借单名称','Borrower or loan')),size=editor('size',tr('件数','Pieces'),plan.single?'1':'2');
      root.append(el('h2','pr-title',plan.item+tr('借还',' loans')),box('actions',who.field,size.field,act('lend',tr('借出','Lend'),()=>{
        const name=who.node.value.trim(),n=Number(size.node.value);
        if(!name||!Number.isSafeInteger(n)||n<(plan.single?1:2))return fail(tr(`请填名称，至少借 ${plan.single?1:2} 件。`,`Enter a name and at least ${plan.single?1:2} item(s).`));
        return run('lend',{id:crypto.randomUUID(),name,size:n},{name:'',size:null},tr('借出已登记。','Loan recorded.'));
      },true)));
      for(const r of rows){
        const card=box('entry',el('strong','pr-copy',r.name),el('span','pr-index',r.remaining?tr(`未还 ${r.remaining} / ${r.size}`,`${r.remaining} / ${r.size} outstanding`):tr('已结清','Closed')));
        const returned=new Set(surface.returns.filter(v=>v.loan===r.id).map(v=>v.part));
        const back=part=>returned.has(part)?fail(tr('这件已经归还。','Already returned.')):run('back',{id:crypto.randomUUID(),loan:r.id,part},{['part-'+r.id]:''},tr(`${part} 号已归还。`,`Piece ${part} returned.`));
        if(r.size<=12){for(let part=1;part<=r.size;part++)card.append(returned.has(part)?el('span','pr-muted',tr(`${part} 号已还`,`#${part} returned`)):act(`back-${r.id}-${part}`,tr(`还 ${part} 号`,`Return #${part}`),()=>back(part)));}
        else if(r.remaining){const piece=editor('part-'+r.id,tr(`件号 1–${r.size}`,`Piece 1–${r.size}`));card.append(piece.field,act('back-'+r.id,tr('归还','Return'),()=>back(Number(piece.node.value))));}
        root.append(card);
      }
      return root;
    }
    if(plan.kind==='pairedNotes'){
      root.append(el('h2','pr-title',plan.item),el('div','pr-muted',owner&&plan.early?tr('可查看每一份已提交的批注。','Each submitted comment is available.'):tr('同一份材料两人交齐后公开双方批注。','Comments are shared once both submit on the same record.')));
      if(owner){const title=editor('title',tr('标题','Title'));root.append(box('actions',title.field,act('register',tr('登记','Register'),()=>title.node.value.trim()?run('register',{id:crypto.randomUUID(),title:title.node.value.trim()},{title:''},tr('已登记。','Registered.')):fail(tr('请输入标题。','Enter a title.')),true)));}
      const op=roleId==='role.first'?'first':'second';
      for(const row of rows){
        const card=box('editor',el('strong','pr-copy',row.title)),pair=surface.released.find(v=>v.id===row.id);
        for(const [k,label] of [['first',tr('甲',' A')],['second',tr('乙',' B')]]){
          const comment=pair?.[k]??surface[k]?.find(v=>v.id===row.id)?.note;
          if(comment)card.append(el('p','pr-body',`${plan.writer}${label} · ${comment}`));
        }
        if(!owner&&!surface[op].some(n=>n.id===row.id)){
          const key='note-'+row.id,note=editor(key,tr('我的批注','My comments'),'',true);
          card.append(note.field,act('submit-'+row.id,tr('提交批注','Submit comments'),()=>note.node.value.trim()?run(op,{id:row.id,note:note.node.value.trim()},{[key]:''},tr('批注已提交。','Comments submitted.')):fail(tr('请填写批注。','Enter your comments.')),true));
        }else if(!pair)card.append(el('span','pr-muted',tr('等待交齐','Waiting for both submissions')));
        root.append(box('entry',card));
      }
      if(!owner&&!rows.length)root.append(el('p','pr-muted',tr(`请先用${plan.editor}身份登记材料。`,`First register an entry as ${plan.editor}.`)));
      return root;
    }
    if(plan.kind==='editions'){
      const drafts=surface.drafts;
      if(owner&&drafts){
        const draftRow=drafts.at(-1),name=editor('title',tr('标题','Title'),draftRow?.title),body=editor('body',tr('正文','Content'),draftRow?.body,true);
        const save=act('draft',tr('保存草稿','Save draft'),()=>{
          const title=name.node.value.trim();if(!title)return fail(tr('请填写标题。','Enter a title.'));
          return run('draft',{id:crypto.randomUUID(),title,body:body.node.value},{title:null,body:null},tr('草稿已保存，读者还看不到改动。','Draft saved. Readers cannot see the changes yet.'));
        });
        const publish=act('publish',tr('发布版本','Publish'),()=>{
          if(!draftRow||draftRow.title!==name.node.value.trim()||draftRow.body!==body.node.value)return fail(tr('有未保存的修改。请先保存草稿。','Save pending changes first.'));
          return run('publish',{id:crypto.randomUUID(),draftId:draftRow.id},{title:null,body:null},tr('已发布，读者可以查看。','Published. Readers can now view this version.'));
        },true);
        publish.disabled=!draftRow||rows.some(r=>r.draftId===draftRow.id);
        root.append(box('editor',el('h2','pr-title',tr('编辑草稿','Edit draft')),name.field,body.field,box('actions',save,publish)));
      }
      root.append(el('h2','pr-title',tr(`已发布 · ${rows.length} 版`,`Published · ${rows.length}`)));
      if(!rows.length)root.append(el('p','pr-muted',tr('还没有发布内容。','Nothing has been published yet.')));
      rows.forEach((row,i)=>{
        const publication=box('entry',el('span','pr-index','V'+(i+1)),box('copy',el('strong','',row.title),el('p','pr-body',row.body)));publication.dataset.edition=row.id;
        if(owner&&plan.restoreDraft)publication.append(act('restore-'+i,tr('另存为草稿','Restore as draft'),()=>{
          const current=drafts.at(-1);
          if((draft.title!=null&&draft.title!==current?.title)||(draft.body!=null&&draft.body!==current?.body))return fail(tr('请先保存正在编辑的内容。','Save the current edits first.'));
          return run('fork',{id:crypto.randomUUID(),edition:row.id},{title:null,body:null},tr(`已从 V${i+1} 新建草稿。`,`Draft created from V${i+1}.`));
        }));
        root.append(publication);
      });
      return root;
    }
    root.append(el('h2','pr-title',owner?tr('评审进度','Review progress'):tr('独立评分','Independent scoring')));
    if(owner){
      const {node,field}=editor('title',plan.item+tr('名称',' name'));
      const add=act('register',tr('登记','Register'),()=>{
        if(!node.value.trim())return fail(tr('请填写名称。','Enter a name.'));
        return run('register',{id:crypto.randomUUID(),title:node.value.trim()},{title:''},tr('已登记，切换到评委身份试评。','Added. Switch to a judge to try scoring.'));
      },true);node.onkeydown=e=>{if(!e.isComposing&&e.key==='Enter')add.click();};root.append(box('actions',field,add));
    }
    root.append(el('div','pr-muted',owner?tr('两位评委均提交后才能查看平均分。','Averages appear only after both judges submit.'):tr('只能查看自己的分数。提交后不能重复评分。','Only your own scores are visible. Submitted scores are final.')));
    for(const [i,row] of rows.entries()){
      const card=box('entry',el('span','pr-index',String(i+1).padStart(2,'0')),el('strong','pr-copy',row.title));card.dataset.entry=row.id;
      if(owner){const result=surface.results.find(r=>r.id===row.id);
        if(!result)card.append(el('span','pr-muted',tr('待交齐','Pending')));
        else{
          if(plan.reviewAbove!=null&&result.gap>plan.reviewAbove){const note=el('span','pr-flag',tr(`分差 ${result.gap} · 请复核`,`Gap ${result.gap} · Review`));note.dataset.flag='';card.append(note);}
          const score=el('strong','pr-result',String(result.sum/2));score.dataset.average='';card.append(el('span','pr-muted',tr('平均分','Average')),score);
        }
      }else{
        const op=roleId==='role.first'?'first':'second';const submitted=surface[op]?.find(r=>r.id===row.id);
        if(submitted)card.append(el('span','pr-muted',tr('我的评分','My score')),el('strong','pr-result',submitted.score));
        else if(surface[op]){
          const key='score-'+row.id,{node,field}=editor(key,tr('分数','Score'));node.inputMode='numeric';field.classList.add('pr-score');
          card.append(field,act(key,tr('提交','Submit'),()=>{
            if(!/^\d+$/.test(node.value)||!Number.isSafeInteger(Number(node.value)*2))return fail(tr('请填写非负整数分数。','Enter a non-negative whole score.'));
            return run(op,{id:row.id,score:Number(node.value)},{[key]:null},tr('已提交本人评分。','Your score was submitted.'));
          },true));
        }
      }
      root.append(card);
    }
    return root;
  }
  return {render,reset};
}
