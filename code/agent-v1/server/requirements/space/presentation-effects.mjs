// Keep the user's requested outcome separate from any proposed field names.
// A missing outcome must survive even if a modeller returned only the columns.
const triggers = new Map([
  ['download.other', /(?:导出|下载|export|download).{0,16}?(?:xlsx|pdf|xml|json|excel|word|docx|压缩包|图片|报表)/iu],
  ['download.csv', /(?:导出|下载|另存|生成|保存为|export|download|save as).{0,28}?\bcsv\b|\bcsv\b.{0,14}?(?:导出|下载|export|download)/iu],
  ['navigate.url', /(?:点|打开|点击|访问|跳转).{0,15}(?:网页|网址|链接|网站|原文|跳转|打开)|(?:click|open|follow).{0,45}(?:title|link|url|site|webpage|page|bookmark)/iu],
  ['preview.color', /(?:色号|配色|颜色代码|色值|hex|colou?r).{0,22}(?:预览|显示|看到|看出|看颜色|色块|preview|swatch)|(?:preview|显示|预览).{0,15}(?:colou?r|色号|颜色)/iu],
  ['preview.markdown', /(?:markdown|md\b).{0,20}(?:预览|渲染|preview|render)|(?:preview|render|预览|渲染).{0,20}markdown/iu],
  ['reveal.card', /翻面|翻转.{0,8}(?:答案|卡片)|(?:点击|点一下).{0,12}(?:揭晓|答案)|\b(?:flip|reveal)\b.{0,22}(?:card|answer)|flashcards?/iu],
  ['plot.location', /地图|\bmap\b/iu],
  ['play.audio', /试听|(?:audio|sound).{0,14}(?:play|preview)|play.{0,14}(?:audio|sound)/iu],
  ['download.srt', /(?:导出|下载|export|download).{0,12}srt\b|srt\b.{0,10}(?:导出|下载|export)/iu],
]);
const denied=/(?:禁止|无需|不需要|不允许|不要|不必|不用|不能|不可|不提供|不支持|不做|不含|不想|取消|排除|不|\b(?:no|never|without|do not|don't|cannot)\b)\s*(?:再|提供|支持|自动|允许|添加|任何|功能|the|a|an|to|be able to|using)?\s*$/iu;
export function requestedEffects(text) {
  const requested=[];
  for(const [kind,re] of triggers){
    const matches=[...text.matchAll(new RegExp(re.source,'giu'))];
    const hit=matches.find(m=>!denied.test(text.slice(0,m.index)));
    if(hit)requested.push({kind,quote:hit[0]});
  }
  return requested;
}
const shape={
  'format.number':[1,9], 'derive.rate':[1,1], 'download.csv':[1,16], 'navigate.url':[2,2], 'preview.color':[1,1], 'preview.markdown':[1,1],
  'reveal.card':[2,2], 'plot.location':[2,2], 'play.audio':[1,1], 'download.srt':[3,3],
};
export function validEffects(effects,model,sources){
  if(!Array.isArray(effects)||!effects.length||effects.length>12||!Array.isArray(sources)||!Array.isArray(model?.queries)||!Array.isArray(model.entities))return false;
  const seen=new Set();
  return effects.every(e=>{
    if(!e||e.version!==1||!Object.hasOwn(shape,e.kind)||!/^effect\.[a-z0-9.-]+$/u.test(e.id)||seen.has(e.id)||
      Object.keys(e).some(k=>!['id','kind','sourceId','quote','queryId','fieldIds','version','formats',...(e.kind==='derive.rate'?['rate']:[])].includes(k)))return false;
    seen.add(e.id);
    const source=sources.find(s=>s?.id===e.sourceId);
    if(typeof source?.text!=='string'||typeof e.quote!=='string'||!e.quote.trim()||!source.text.includes(e.quote))return false;
    const q=model.queries.find(q=>q?.id===e.queryId);
    if(!q||!Array.isArray(e.fieldIds))return false;
    const table=model.entities.flatMap(t=>Array.isArray(t?.fields)?t.fields:[]).find(f=>f?.id===(q.sourceFieldId??q.source?.id));
    const cols=q.resultType?.elementType?.fields??table?.element?.fields??table?.valueType?.elementType?.fields;
    const [min,max]=shape[e.kind],ids=new Set(e.fieldIds);
    if(!Array.isArray(cols)||ids.size!==e.fieldIds.length||ids.size<min||ids.size>max)return false;
    const type=id=>{const f=cols.find(c=>c?.id===id);return f?.type??f?.valueType?.kind;};
    if(e.kind==='derive.rate'){
      const rate=e.rate;
      if(!rate||Object.keys(rate).length!==5||e.queryId!=='query.collection.list'||type(e.fieldIds[0])!=='integer'||rate.fieldId!==e.fieldIds[0]||
         typeof rate.label!=='string'||!rate.label.trim()||rate.label.length>40||!Number.isInteger(rate.percent)||rate.percent<1||rate.percent>=100||
         !['nearest','truncate','exact'].includes(rate.rounding)||typeof rate.exported!=='boolean'||rate.exported&&!effects.some(x=>x?.kind==='download.csv'&&x.queryId===e.queryId))return false;
      return true;
    }
    if(e.kind==='format.number'){
      if(!Array.isArray(e.formats)||e.formats.length!==ids.size||e.queryId!=='query.collection.list')return false;
    }else if(!e.fieldIds.every(id=>typeof id==='string'&& (e.kind==='download.csv'?!!type(id):type(id)==='text')))return false;
    if(e.formats!==undefined&&(!Array.isArray(e.formats)||new Set(e.formats.map(f=>f?.fieldId)).size!==e.formats.length||
       !e.formats.every(f=>f&&Object.keys(f).length===3&&ids.has(f.fieldId)&&type(f.fieldId)==='integer'&&['decimal','money'].includes(f.kind)&&Number.isInteger(f.scale)&&f.scale>=1&&f.scale<=6&&(f.kind!=='money'||f.scale===2))))return false;
    return true;
  });
}
export function resolveEffects({expectations,bindings=[],model,sources}){
  const bound=[],gaps=[];
  for(const expected of expectations){
    const hit=bindings.find(b=>b.kind===expected.kind&&b.quote===expected.quote&&(!expected.sourceId||b.sourceId===expected.sourceId));
    if(hit&&validEffects([hit],model,sources))bound.push(hit);else gaps.push(expected);
  }
  return {bound,gaps};
}

// New installs keep the unit alongside the query even when the request has no download.
// Existing intake plans are recompiled verbatim, so previous draft identities stay stable.
export function retainNumberFormats(text,plan){
  if(plan.effects?.some(e=>e.kind==='download.csv'))return;
  const formats=[...plan.fields,...(plan.calculation?[plan.calculation]:[])]
    .filter(f=>['money','decimal'].includes(f.kind)).map(f=>({fieldId:f.id,kind:f.kind,scale:f.scale??2}));
  if(!formats.length)return;
  (plan.effects??=[]).push({id:'effect.format.number',kind:'format.number',version:1,sourceId:'source.user.1',quote:text,
    queryId:'query.collection.list',fieldIds:formats.map(f=>f.fieldId),formats});
}
export function collectionEffects(text,plan,proposed=[]){
  const {fields,states,calculation}=plan;
  const expected=requestedEffects(text);
  const fail=()=>{throw Error('A requested interaction needs full analysis.')};
  if(!Array.isArray(proposed)||proposed.some(p=>!expected.some(e=>e.kind===p?.kind)))fail();
  if(/(?:导出|下载|export|download).{0,16}(?:xlsx|pdf|xml|json|excel|word|docx|压缩包|图片|报表)/iu.test(text))fail();
  return expected.map(({kind,quote})=>{
    const suggestion=proposed.find(p=>p.kind===kind);
    const pick=(re,def)=>fields.find(f=>re.test(f.label))?.id??def;
    const txt=fields.filter(f=>f.kind==='text');
    const single=txt.length===1?txt[0].id:null;
    const first=txt[0]?.id;
    if(suggestion && (!Array.isArray(suggestion.fields)||Object.keys(suggestion).some(k=>!['kind','fields'].includes(k))))fail();
    const names=suggestion?.fields?.map(name=>fields.find(f=>f.label===name)?.id);
    let fieldIds;
    switch(kind){
      case 'download.csv':
        if(/(?:只|仅|只要|仅需|仅限).{0,7}导出.{1,12}(?:字段|列|部分|名称|金额|日期)|export only|分组导出/iu.test(text))fail();
        fieldIds=[...fields.map(f=>f.id),...(calculation?['result']:[]),...(states.length?['status']:[])];break;
      case 'navigate.url': {
        const target=pick(/网址|网页地址|链接|url|link|website|address/iu,names?.[1]);
        fieldIds=[pick(/标题|名称|题名|title|name/iu,names?.[0]??txt.find(f=>f.id!==target)?.id),target];break;
      }
      case 'preview.color':fieldIds=[names?.[0]??pick(/色号|色值|颜色代码|hex|colou?r code/iu,single)];break;
      case 'preview.markdown':fieldIds=[names?.[0]??pick(/内容|正文|markdown|笔记内容|body|content/iu,single)];break;
      case 'reveal.card':fieldIds=[pick(/正面|单词|题面|问题|front|word|question|term/iu,names?.[0]??first),pick(/背面|答案|释义|译文|answer|back|definition|translation/iu,names?.[1]??txt[1]?.id)];break;
      case 'plot.location':fieldIds=[pick(/纬度|latitude|^lat$/iu,names?.[0]),pick(/经度|longitude|^(?:lon|lng)$/iu,names?.[1])];break;
      case 'download.srt':{
        if(fields.length!==3||!plan.edit||states.length||!fields.every(f=>f.required&&f.kind==='text'))fail();
        const a=pick(/开始|起始|起点|入点|start|^in$/iu),b=pick(/结束|截止|终止|终点|出点|end|^out$/iu);
        fieldIds=[a,b,fields.find(f=>f.id!==a&&f.id!==b)?.id];break;
      }
      default:fail();
    }
    if(!fieldIds.every(Boolean)||new Set(fieldIds).size!==fieldIds.length)fail();
    const formats=[...fields,...(calculation?[calculation]:[])].filter(f=>fieldIds.includes(f.id)&&['money','decimal'].includes(f.kind)).map(f=>({fieldId:f.id,kind:f.kind,scale:f.scale??2}));
    return {id:`effect.${kind}`,kind,sourceId:'source.user.1',quote,queryId:'query.collection.list',fieldIds,version:1,...(formats.length?{formats}:{})};
  });
}
