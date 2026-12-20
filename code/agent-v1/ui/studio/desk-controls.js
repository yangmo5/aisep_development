// The form's unsent fields are local to the active desk, person and record.
// Saved business data always comes from the authorized projection.
export function deskControls({tr,el,button,submit,redraw,storageKey},prefix){
  const drafts=new Map();let notice;
  const mark=(node,k)=>{node.dataset.testid=prefix+'-'+k;return node;};
  const box=(style,...kids)=>{const n=el('div','sv-'+style);n.append(...kids.filter(v=>v!=null));return n;};
  const head=s=>el('h3','sv-heading',s),note=s=>el('p','sv-note',s),money=n=>'¥'+String(n);
  const act=(k,label,run,main=false)=>{const b=mark(button(label,main?'primary small':'ghost small',run),k);b.type='button';return b;};
  const read=k=>{if(!drafts.has(k)){try{drafts.set(k,JSON.parse(sessionStorage.getItem(k))??{});}catch{drafts.set(k,{});}}return drafts.get(k);};
  const keep=(k,v)=>{const next=Object.assign(read(k),v);try{sessionStorage.setItem(k,JSON.stringify(next));}catch{ /* live edits remain in this tab */ }};
  const reset=k=>{drafts.delete(k);try{sessionStorage.removeItem(k);}catch{}};
  const today=()=>{const d=new Date();return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,10);};
  const whole=s=>/^\d+$/.test(s)&&Number.isSafeInteger(Number(s))?Number(s):NaN;
  function clearAll(){
    for(const k of drafts.keys())reset(k);
    // Clear earlier drafts from this project too, including roles which
    // have not been opened again since a page refresh.
    try{for(const k of Object.keys(sessionStorage))if(k.startsWith('[')){
      try{const [outer]=JSON.parse(k);if(outer===storageKey||typeof outer==='string'&&outer.startsWith('[')&&JSON.parse(outer)[0]===storageKey)reset(k);}catch{}
    }}catch{}
    notice=null;
  }
  function start({roleId,participant,actorId,surface,title},busy,error){
    const key=JSON.stringify([storageKey,roleId,actorId,participant]),root=mark(box('root'), 'view');root.inert=busy;
    const saved=read(key),keepView=v=>keep(key,v);
    const change=v=>{keepView(v);notice=null;redraw();};
    function form(id){
      const k=JSON.stringify([key,id]);const values=read(k),set=v=>keep(k,v),clear=()=>reset(k);
      const val=(name,defaultValue='')=>String(values[name]??defaultValue).trim();
      const field=(name,label,type='text',initial='',onInput)=>{
        const wrap=el('label','sv-field'),select=Array.isArray(type),n=el(select?'select':type==='textarea'?'textarea':'input','sv-input');
        n.name=name;if(select){for(const entry of type){const [id,title]=Array.isArray(entry)?entry:[entry,entry];n.add(new Option(title,id));}}
        else if(type==='textarea'){n.rows=6;wrap.classList.add('sv-wide');}else if(type==='whole'){n.inputMode='numeric';n.autocomplete='off';}else n.type=type;
        if(type==='checkbox'){n.className='';n.checked=values[name]??(initial===true);}else n.value=values[name]??initial;
        const update=()=>{set({[name]:type==='checkbox'?n.checked:n.value});onInput?.(n);};
        if(select||type==='checkbox')n.onchange=update;else n.oninput=update;
        wrap.append(el('span','',label),n);return wrap;
      };
      return {field,val,values,set,clear};
    }
    const warn=text=>{notice={key,text,error:true};redraw();};
    const bind=(op,values)=>Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v]));
    function send(op,values,text,done,before=[]){
      return write(op,{event:crypto.randomUUID(),at:Math.floor(Date.now()/60000),...values},text,done,before);
    }
    function write(op,values,text,done,before=[]){
      const input=bind(op,values);notice=null;
      return submit({actionId:'action.interaction.'+op,...(before.length?{batch:[...before,input]}:{input})},next=>{done?.(next.surface);notice={key,text};});
    }
    const tabs=items=>{const bar=box('tabs');for(const [id,label,active,go] of items){const b=act('tab-'+id,label,go);b.setAttribute('aria-pressed',String(active));bar.append(b);}return bar;};
    const feedback=()=>{const message=error||(notice?.key===key&&notice.text);if(message){const n=mark(box(error||notice?.error?'bad':'ok',message),'notice');n.setAttribute('role','status');n.classList.add('sv-feedback');root.append(n);}};
    const fact=(label,value)=>box('fact',el('small','',label),el('strong','',String(value)));
    return {title,roleId,root,plan:surface.plan,saved,keepView,change,form,send,write,bind,tabs,feedback,warn,fact};
  }
  return {tr,el,act,mark,box,head,note,money,redraw,today,whole,start,reset:clearAll};
}
