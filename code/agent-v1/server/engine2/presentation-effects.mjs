// This projection is derived from the reviewed query and working presentation.
// It grants no access and never supplies its own verification result.
import {canonicalHash} from '../requirements/identity.mjs';
import {requestedEffects,validEffects} from '../requirements/space/presentation-effects.mjs';

const observations = {
  'format.number': ['render', 'fixed-point decimal', '按业务列分别处理录入和显示精度。', '录入最小单位并刷新，核对尾零及整数存储值，超出声明位数须提示且不写入。'],
  'derive.rate': ['render', 'money (scale 2)', '保留原价及已存记录。', '重启后核对原价和派生价，验证不足整分时的处理。'],
  'download.csv': ['activate', 'text/csv;charset=utf-8', '按声明顺序导出当前筛选的全部授权查询结果，UTF-8 表头用业务名称，正确转义引号、逗号和换行。', '刷新后实际下载 CSV，独立读回表头、行数、顺序和业务值。'],
  'navigate.url': ['click-or-enter', 'http(s) URL', '用第一列显示文字，第二列为同一行的 HTTP(S) 地址，无效地址禁止跳转。', '刷新后鼠标点击和键盘回车都抵达对应 URL，并验证无效地址不能打开。'],
  'preview.color': ['render', 'color swatch', '按绑定色值绘制色块。', '比对色块实际颜色与输入值，并核对无效色值提示。'],
  'preview.markdown': ['render', 'sanitized Markdown', '仅呈现安全的 Markdown 内容。', '核对标题、列表的实际结构和不可信内容的处理。'],
  'reveal.card': ['activate', 'card face', '初始只显示正面，主动翻面后才显示对应答案。', '逐张翻面核对答案和再次隐藏行为。'],
  'plot.location': ['render', 'map marker', '按绑定经纬度绘制位置。', '比对标记坐标与原值，并检查无效坐标。'],
  'play.audio': ['activate', 'audio playback', '主动播放本行绑定的音频。', '核对音源、播放进度及播放失败提示。'],
  'download.srt': ['activate', 'application/x-subrip', '按开始、结束和字幕内容生成 SRT。', '实际下载并独立解析字幕序号、时间码和正文。'],
};
const fail=(code,message)=>{throw Object.assign(new Error(message),{code:`PRESENTATION_EFFECT_${code}`,status:409});};
const same=(a,b)=>canonicalHash(a??null)===canonicalHash(b??null);
const roundingRules={exact:'不足整分时显示待确定，禁止导出含该未定值的文件',nearest:'四舍五入到分',truncate:'向零截断到分'};

// A rate always reads cents, even when its source is absent from the CSV.
export function effectFormats(effects){
  const formats=new Map();
  for(const {queryId,formats:declared=[],rate} of effects){
    const entries=rate?[...declared,{fieldId:rate.fieldId,kind:'money',scale:2}]:declared;
    for(const format of entries){
      const key=JSON.stringify([queryId,format.fieldId]);
      const previous=formats.get(key);
      if(previous && (previous.kind!==format.kind || previous.scale!==format.scale)) fail('INVALID',`Conflicting formats for ${format.fieldId}.`);
      formats.set(key,format);
    }
  }
  return [...formats.values()];
}

function validFormats({kind,formats,fieldIds}){
  if(formats===undefined)return kind!=='format.number';
  if(!Array.isArray(formats) || new Set(formats.map(f=>f?.fieldId)).size!==formats.length)return false;
  if(kind==='format.number' && (!formats.length || formats.length!==fieldIds.length))return false;
  return formats.every(f=>f && Object.keys(f).length===3 && fieldIds.includes(f.fieldId) &&
    (f.kind==='money'?f.scale===2:f.kind==='decimal' && Number.isInteger(f.scale) && f.scale>=1 && f.scale<=6));
}

export function projectPresentationEffects(specification,{space,operationIds}={}) {
  const {model,queryModule,presentationBindings=[]}=specification;
  const effects=model.presentation?.effects;
  if(space && !same(space.presentation?.effects,effects)) fail('MISSING','Working and released presentation effects differ.');
  const queries=queryModule?.queries??[];
  const collection=model.id?.startsWith('space.llm.collection.');
  if(effects!==undefined && (!validEffects(effects,{entities:model.entities,queries},model.sources) ||
    effects.some(e=>!Object.hasOwn(observations,e.kind) || !validFormats(e) ||
      (collection && (e.queryId!=='query.collection.list' || e.fieldIds.includes('rowId')))))) {
    fail('INVALID','Required effects need a source quote, typed business fields, scale 2 for money and scale 1–6 for decimals.');
  }
  // Use the same explicit request detector as single-table intake. Never
  // manufacture a binding or infer a new permission from the source text.
  // A correction in core/rate-change replaces the active declaration. The
  // original pricing and export decision remains part of its source history.
  const rateSources=collection?(model.sources??[]).filter(s=>s.kind==='feedback' && s.id.startsWith('source.evolution.rate-column-')):[];
  if(collection) {
    if(rateSources.length && !effects?.some(e=>e.kind==='derive.rate' && rateSources.some(s=>s.id===e.sourceId)))
      fail('MISSING','Missing derive.rate for the reviewed price change on query.collection.list.');
    const original=model.sources?.find(s=>s.id==='source.user.1' && s.kind==='user_stated');
    for(const request of requestedEffects(original?.text??'')) {
      if(!effects?.some(e=>e.kind===request.kind)) fail('MISSING',`Missing ${request.kind} on query.collection.list (${request.quote}).`);
    }
  }
  effectFormats(effects??[]);
  // Rich controls can share an export, but two different editors may not own
  // the same field. Keep conflicting contracts visible for further review.
  const rich=['preview.color','preview.markdown','plot.location','reveal.card','download.srt'];
  const canRender=effect=>collection && (['download.csv','navigate.url','derive.rate','format.number'].includes(effect.kind) ||
    rich.includes(effect.kind) && !effects.some(other=>other!==effect && other.kind!=='download.csv' &&
      (other.kind===effect.kind || other.fieldIds.some(id=>effect.fieldIds.includes(id)))) &&
    (effect.kind!=='download.srt' || model.actions.some(a=>a.id==='action.collection.edit')));
  return (effects??[]).map(effect=>{
    const {id,kind,queryId,fieldIds}=effect;
    if(operationIds && !operationIds.has(queryId)) fail('SCOPE',`${id} requires ${queryId} in the reviewed operation scope.`);
    const query=queries.find(q=>q.id===queryId);
    const binding=presentationBindings.find(b=>b.kind==='query-list' && b.targetObjectId===queryId && b.queryId===queryId &&
      fieldIds.every(key=>b.columnFieldIds?.includes(key) && b.resultFields?.some(f=>f.fieldId===key)));
    if(!binding || query.projection?.op!=='record' || !fieldIds.every(key=>Object.hasOwn(query.projection.fields,key)))
      fail('BINDING',`${id} needs visible projected fields on ${queryId}: ${fieldIds.join(', ')}.`);
    const columns=fieldIds.map(key=>({fieldId:key,label:model.presentation.queryLabels?.[queryId]?.[key]??key,
      type:query.resultType.elementType.fields.find(f=>f.id===key).valueType.kind}));
    let [trigger,output,rule,acceptance]=observations[kind];
    if(effect.formats?.length){
      const descriptions=effect.formats.map(f=>{
        const label=columns.find(c=>c.fieldId===f.fieldId).label;
        return `${label}（${f.kind==='money'?'整数分，':''}${f.scale} 位小数）`;
      });
      rule+=` 以整数最小单位存储，按列保留尾零。${descriptions.join('、')}。`;
    }
    if(effect.rate){
      const {label,percent,rounding,exported}=effect.rate;
      rule+=` ${label} = ${columns[0].label}（整数分）× ${percent}%，${roundingRules[rounding]}。${exported?'追加到 CSV 末列':'仅在页面显示'}。`;
    }
    const priorSources=kind==='derive.rate'?rateSources.filter(s=>s.id!==effect.sourceId && query.sourceRefs?.includes(s.id))
      .map(s=>({sourceId:s.id,quote:s.text})):[];
    const derived=kind==='download.csv'?effects.filter(e=>e.queryId===queryId && e.rate?.exported):[];
    if(derived.length)acceptance+=` 核对末尾追加的派生列及其值（${derived.map(e=>e.rate.label).join('、')}）。`;
    return {...structuredClone(effect),bindingId:binding.id,queryHash:canonicalHash(query),columns,
      ...(priorSources.length?{priorSources}:{}),
      ...(derived.length?{derivedEffectIds:derived.map(e=>e.id)}:{}),
      allowedRoles:[...query.allowedRoles],trigger,output,rule,acceptance,
      environment:'desktop-browser.foreground',checkId:`presentation:${id}`,status:'pending',
      templateSupported:Boolean(canRender(effect))};
  });
}

export function requireEffectProjection(actual,expected) {
  if(!same(actual,expected.length?expected:undefined)) fail('MISSING','Development input differs from the required presentation effects.');
}

export function effectInstructions(effects){
  if(!effects?.length)return [];
  return ['Required desktop interactions follow as data. Keep every source quote, query authorization, ordered field, integer unit, trigger, output and observable check. A list, a local self-check or a passing service replay cannot verify a browser outcome. Report missing implementations and observations by ID. Foreground browser actions cannot guarantee execution after the page closes.',
    ...effects.map(effect=>JSON.stringify(effect))];
}
