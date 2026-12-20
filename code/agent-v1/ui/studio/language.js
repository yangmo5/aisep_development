const supported=['zh-CN','en'];
export function studioLanguage(search,stored,browser='en') {
  const requested=new URLSearchParams(search).get('lang');
  if(supported.includes(requested))return requested;
  if(supported.includes(stored))return stored;
  return /^zh(?:-|$)/iu.test(browser)?'zh-CN':'en';
}
export function withLanguage(href,locale) {
  if(!supported.includes(locale))throw new TypeError('Unsupported language');
  const url=new URL(href);url.searchParams.set('lang',locale);return url.href;
}
const key='aisep.studio.language';
export function initialLanguage() {
  let stored;
  try {stored=localStorage.getItem(key);}catch { /* The URL still works in private browsing. */ }
  const locale=studioLanguage(location.search,stored,navigator.language);
  document.documentElement.lang=locale;
  // Older embedded tools still use displayLocale(location.search).
  if(new URLSearchParams(location.search).get('lang')!==locale)history.replaceState(history.state,'',withLanguage(location.href,locale));
  return locale;
}
export function mountLanguage({locale,beforeSwitch,onError,onTranslate}) {
  const zh=locale==='zh-CN';
  const select=document.querySelector('#studio-language');
  select.value=locale;
  if(zh&&onTranslate){
    const item=new Option('翻译此项目为中文（缺词时使用 AI）','translate-zh');
    item.hidden=true;select.append(item);
  }
  select.setAttribute('aria-label',zh?'界面语言':'Interface language');
  select.addEventListener('change',async()=>{
    const next=select.value;
    if(next===locale)return;
    if(next==='translate-zh'){
      select.value=locale;select.disabled=true;
      try{await onTranslate();}catch(error){onError(error.message);}finally{select.disabled=false;}
      return;
    }
    select.disabled=true;
    try {
      await beforeSwitch();
      try {localStorage.setItem(key,next);}catch { /* explicit lang survives reload */ }
      location.replace(withLanguage(location.href,next));
    } catch(error) {
      select.value=locale;select.disabled=false;onError(error.message);
    }
  });
  if(!zh)return;
  const copy={'studio-tab-prototype':'试用原型','studio-tab-understanding':'规则详情','studio-tab-build':'工程','studio-tab-app':'应用',
    'studio-refresh':'刷新项目','studio-review-open':'生成应用','studio-release-title':'准备生成应用','studio-review-close':'返回',
    'studio-new-iteration':'新一轮需求','studio-other-proposals':'重新起草与审阅详情','hci-quote-selection':'引用所选内容','studio-status':'正在加载项目…'};
  for(const [id,text] of Object.entries(copy))document.getElementById(id).textContent=text;
  document.querySelector('.studio-skip').textContent='跳至主要内容';
  document.querySelector('.studio-composer-field .visually-hidden').textContent='消息';
  for(const [selector,name] of [['#studio-settings-toggle','设置'],['#studio-more','更多视图'],['.studio-send','发送'],['#studio-sidebar-toggle','项目列表'],['.studio-canvas-tabs','工作区'],
    ['#studio-project-sidebar','项目列表'],['#studio-canvas','画布'],['.studio-top-actions','工作区面板'],
    ['#studio-composer-config','模型设置'],['#studio-project-select','选择项目'],
    ['#hci-conversation','需求对话'],['#studio-conversation-pane','对话'],['textarea[name="message"]','消息']]) {
    const node=document.querySelector(selector);node.setAttribute('aria-label',name);if(node.title)node.title=name;
  }
}
