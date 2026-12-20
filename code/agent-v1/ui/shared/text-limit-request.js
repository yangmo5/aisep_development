// The entire message must describe one change to an existing named field.
// The server repeats the same interpretation on the current working version.
export function parseTextLimit(request,fields) {
  if(typeof request!=='string'||request.length>180||!Array.isArray(fields))return null;
  const text=request.trim().normalize('NFKC').replace(/[。.]$/u,'').trim();
  const matches=[];
  for(const f of fields) {
    if(f.kind!=='text')continue;
    const label=f.label.normalize('NFKC').replace(/[.*+?^${}()|[\]\\]/gu,'\\$&');
    const target=`(?:${label}|「${label}」|“${label}”|"${label}")`;
    const zh=new RegExp(`^(?:请)?(?:把|将)?\\s*${target}\\s*(?:(?:的)?(?:字数|长度)?上限(?:改成|改为|设为|设置为|为)?|最多|限制在|限制为|不超过)\\s*([1-9]\\d{0,3})\\s*(?:个)?(?:字符|字)(?:以内)?$`,'iu');
    const en=new RegExp(`^(?:please )?(?:limit (?:the )?${target}|(?:set|change) (?:the )?${target} (?:character )?limit) to ([1-9]\\d{0,3}) (?:characters?|chars?)$`,'iu');
    const match=zh.exec(text)??en.exec(text);
    if(match&&Number(match[1])<=4000)matches.push({field:f.id,max:Number(match[1]),request});
  }
  return matches.length===1?matches[0]:null;
}
