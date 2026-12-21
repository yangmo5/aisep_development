// Only installed in the Studio frame. Use the markup already on screen. Never
// click, focus, synthesize input, call a query or decide whether a write is allowed.
export function locateTrialAgent() {
  let marks=[];
  window.addEventListener('message',event=>{
    if (event.source!==window.parent) return;
    if (event.data?.type==='aisep:pick' && event.data.active) {
      for (const mark of marks) mark.cancel();
      marks=[];
      return;
    }
    if (event.data?.type!=='aisep:locate') return;
    const {group,id,entity,seq}=event.data;
    if (!['queries','commands'].includes(group) || !id || !Number.isSafeInteger(seq)) return;
    for (const mark of marks) mark.cancel();
    const visible=el=>el.getClientRects().length && (!el.checkVisibility || el.checkVisibility({visibilityProperty:true,opacityProperty:true}));
    const find=(selector,property,key)=>Array.from(document.querySelectorAll(selector)).filter(el=>el.dataset[property]===key && visible(el));
    let targets=group==='commands' ? find('[data-aisep-command]','aisepCommand',id) : find('[data-aisep-query]','aisepQuery',id);
    let match=targets.length ? 'exact' : 'none';
    if (group==='queries' && entity && !targets.length) {
      targets=find('[data-aisep-entity][data-aisep-id]','aisepEntity',entity);
      if (targets.length) match='records';
    }
    targets[0]?.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
    const outline={outline:'2px solid #337965',outlineOffset:'2px'};
    const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const keyframes=reduced ? [outline,outline] : [outline,{...outline,offset:0.75},{...outline,outlineColor:'transparent'}];
    marks=targets.map(el=>el.animate(keyframes,1800));
    window.parent.postMessage({type:'aisep:located',seq,match,count:targets.length},'*');
  });
}

// Match query and targeted action IDs, never text or row position. A match is
// an explanation of a rule, not an assertion of eligibility for this record.
export function relatedRules(kernel,actor,entity) {
  const spec=(kernel.preview ?? kernel.current).contract;
  const roles=kernel.actors.find(a=>a.id===actor)?.roles ?? [];
  return ['queries','commands'].flatMap(group=>spec[group].filter(rule=>
    (group==='queries' ? rule.entity : rule.target?.entity)===entity && rule.roles.some(role=>roles.includes(role))
  ).map(rule=>`${group}.${rule.id}`));
}

export function trialLocator({kernel,actor,term,tr,send,say}) {
  let ready=false,seq=0,pending;
  const contract=(kernel.preview ?? kernel.current).contract;
  return {
    reset() { ready=false;pending=undefined; },
    cancel() { pending=undefined; },
    ready() { if (!ready && pending) send(pending); ready=true; },
    locate({group,id,role}) {
      pending=undefined;
      const rule=['commands','queries'].includes(group) && contract[group].find(r=>r.id===id);
      if (!rule || !rule.roles.includes(role)) return say(tr('这条规则已变化，请查看当前版本。','This rule changed. See the current version.'));
      if (!kernel.actors.find(a=>a.id===actor())?.roles.includes(role)) {
        return say(tr(`请切换到「${term('roles',role)}」身份再定位。`,`Switch to ${term('roles',role)} to locate this area.`));
      }
      pending={type:'aisep:locate',seq:++seq,group,id,...(group==='queries' && {entity:rule.entity})};
      if (ready) send(pending);
      else say(tr('等原型加载后定位…','Locating when the prototype loads…'));
    },
    result(data) {
      if (!pending || pending.seq!==data.seq) return;
      const {group,id}=pending;
      pending=undefined;
      const name=term(group,id), n=data.count;
      if (data.match==='exact' && Number.isSafeInteger(n) && n>0) {
        return say(tr(`已标出「${name}」${n>1?`的 ${n} 处位置`:''}。`, `Highlighted ${name}${n>1?` in ${n} places`:''}.`));
      }
      if (data.match==='records' && group==='queries') {
        return say(tr('已标出相关记录，当前页面没有单独标记这个查询区域。','Highlighted related records. This view has no separate marker for this query.'));
      }
      say(tr(`当前页面没有可见的「${name}」区域。`,`No visible area for ${name} on this page.`));
    },
  };
}
