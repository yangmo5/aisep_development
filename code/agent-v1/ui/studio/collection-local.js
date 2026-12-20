// Local file adapter for the same collection view and generated RDL runtime.
const {plan,key}=bundle;
const languages=document.querySelector('#offline-language');
let page,zh;
document.title=plan.title;
const host=document.getElementById('app');
const data={commands:ACTIONS,queries:QUERIES};
const actorRoles=['role.owner'];
let world=resolveWorld({}),snapshot=null,error='';
function redraw() {
  const query=runQuery('query.collection.list',{world,input:{},actorRoles});
  host.replaceChildren(page.render({data,rows:query.rows,busy:false,error}));
}
function refresh() {
  try {
    snapshot=localStorage.getItem(key);
    world=resolveWorld(snapshot===null?(bundle.initial??{}):JSON.parse(snapshot));error='';
  } catch {error=zh?'无法读取本地数据，请检查浏览器存储设置。':'Cannot read local data. Check browser storage.';}
  redraw();
}
function submit(op,input,accepted) {
  const run=(state,values)=>runCommand('action.collection.'+op,{world:state,actorRoles,input:values});
  const result=Array.isArray(input)?applyCollectionRows(world,input,run):run(world,input);
  if(result.batch?.failedRow)error=zh?`第 ${result.batch.failedRow} 条未通过检查，整批未写入。`:`Record ${result.batch.failedRow} failed. No rows were saved.`;
  else if(result.status!=='allowed')error=zh?'未通过业务规则，记录未更改。':'The operation was rejected. No data changed.';
  else try {
    if(localStorage.getItem(key)!==snapshot)error=zh?'其他窗口已修改记录，请先刷新。':'Another window changed these records. Refresh before saving.';
    else {
      const saved=JSON.stringify(result.state);localStorage.setItem(key,saved);
      snapshot=saved;world=result.state;error='';accepted();
    }
  } catch {error=zh?'没有保存成功，请检查浏览器存储空间。':'Could not save. Check browser storage.';}
  redraw();
}
function el(tag,cls,text) {
  const node=document.createElement(tag);
  if(cls)node.className=cls;
  if(text!==undefined)node.textContent=text;
  return node;
}
function setLanguage(locale) {
  zh=locale==='zh-CN';
  languages.value=locale;document.documentElement.lang=locale;
  languages.setAttribute('aria-label',zh?'界面语言':'Interface language');
  document.querySelector('footer span').textContent=bundle.initial
    ? (zh?'离线副本 · 文件含下载时的记录，后续修改仅存于此浏览器':'Offline copy · File includes the original records. Edits stay in this browser.')
    : (zh?'离线原型 · 数据只保存在此浏览器':'Offline prototype · Data stays in this browser');
  page=createCollectionView({plan,locale,standalone:true,el,selectable:node=>node,submit,refresh,redraw,initial:page?.snapshot()});
}
languages.addEventListener('change',()=>{
  setLanguage(languages.value);
  try {localStorage.setItem(key+'.lang',languages.value);} catch { /* Current page still works. */ }
  redraw();
});
let savedLanguage;
try {savedLanguage=localStorage.getItem(key+'.lang');} catch { /* refresh reports storage errors */ }
setLanguage(['zh-CN','en'].includes(savedLanguage)?savedLanguage:bundle.locale);
refresh();
