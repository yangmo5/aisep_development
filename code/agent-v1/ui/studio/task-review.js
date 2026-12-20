// Read-only status for the current revision. The server alone decides whether
// the original creation turn warranted a review. Polling never requests one.
export function taskReviewPanel({api,base,working,el,tr}){
  let timer,caption,body,result,disposed=false,loading=false,open=false;
  const source=base.replace(/trials$/,'conversation')+'?'+new URLSearchParams({taskReview:working.hash,revision:working.revision});
  function paint(){
    if(!caption||disposed)return;
    body.replaceChildren();
    if(!result||result.status==='pending'){
      caption.textContent=tr(' · AI 正在核对范围，可继续试用',' · AI is checking scope while you try it');return;
    }
    if(result.status!=='reviewed'||result.hash!==working.hash||result.revision!==working.revision){
      caption.textContent=tr(' · AI 复核未核实',' · AI review unavailable');
      body.append(el('p','',tr('当前版本缺少有效的复核结果。可以继续试用，以下是独立回放记录。','This version has no AI review. You can keep trying it. See the replay below.')));return;
    }
    const gaps=result.gaps.length;
    caption.textContent=gaps?tr(` · AI 提醒核对 ${gaps} 项`,` · AI flagged ${gaps} for review`):tr(' · 查看 AI 复核',' · View AI review');
    const time=(result.elapsedMs/1000).toFixed(1);
    const current=result.evidenceStatus==='current';
    body.append(el('strong','',current?tr(`AI 复核 · ${time} 秒`,`AI review · ${time}s`):tr(`生成时的 AI 复核 · ${time} 秒`,`AI review at generation · ${time}s`)));
    if(!current){
      caption.textContent=tr(' · 查看生成时的 AI 复核',' · View initial AI review');
      body.append(el('p','',result.evidenceStatus==='changed'?
        tr('回放步骤已更新，以下意见基于生成时的检查。当前结果见下方。','The replay changed after this review. See the current results below.'):
        tr('这份意见保留了生成时的判断。与当前回放的覆盖范围可能不同，请对照下方结果。','This initial review may cover different steps. Compare it with the current replay below.')));
    }
    for(const message of result.observations)body.append(el('p','',message));
    if(gaps){
      body.append(el('strong','',current?tr('还要核对','Check these points'):tr('当时提出的问题','Issues raised at generation')));
      const list=el('ul');for(const gap of result.gaps)list.append(el('li','',gap));body.append(list);
    }
    body.append(el('small','',tr('复核依据为原始需求、操作入口和独立回放。请亲自确认业务结果。','Based on the request, available controls and isolated replay. Please verify the business outcome.')));
  }
  async function poll(){
    if(disposed||loading)return;loading=true;
    try{result=await api(source);}catch{result={status:'unverified'};}finally{loading=false;}
    if(disposed)return;
    paint();if(result.status==='pending')timer=setTimeout(poll,1250);
  }
  return {
    attach(block){
      block.open=open;block.addEventListener('toggle',()=>{if(block.isConnected)open=block.open;});
      caption=el('span','tf-review-status');caption.dataset.testid='review-status';
      body=el('section','tf-review');body.dataset.testid='task-review';
      block.querySelector('summary').append(caption);block.querySelector('p').after(body);
      paint();if(!result)void poll();
    },
    dispose(){disposed=true;clearTimeout(timer);},
  };
}
