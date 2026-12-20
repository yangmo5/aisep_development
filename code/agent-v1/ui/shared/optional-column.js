// The only shorthand is a free-text name plus an explicit instruction to leave
// that column blank on existing records. A second named field must match.
const freeText=/^(?:(?:补充|其他|简短|简要|详细|附加|额外|文字)?(?:备注|说明|短评|简评|评语|批注|注释|附注|附言|描述|简介|摘要|笔记|留言)|(?:(?:short|brief|extra|additional) )?(?:notes?|remarks?|descriptions?|explanations?|comments?|reviews?|annotations?|memos?|summary|feedback))$/iu;
const unquote=raw=>{
  const value=raw.trim();
  const quoted=/^(?:“(.+)”|「(.+)」|"(.+)"|‘(.+)’|'(.+)')$/u.exec(value);
  return quoted?quoted.slice(1).find(Boolean):value;
};
const normalized=s=>s.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ');
const sameLabel=(a,b)=>normalized(unquote(a))===normalized(b);

const optional='(?:可选|选填|非必填|可留空|可以留空)';
const textType='(?:纯文本|文本|文字|字符串)';
const kind=`(?:${optional}(?:的|[,，、])?${textType}|${textType}(?:[,，、]|为)?${optional})`;
const beforeName=new RegExp(`^${kind}(?:列|字段)?(?:[,，:：])?(?:(?:列名|字段名|名字)(?:为|是|叫)?|命名为|名为|叫做|叫)?(.+)$`,'u');
const afterName=new RegExp(`^(.+?)(?:列|字段)?(?:[,，:：]|是|为|的)?${kind}(?:列|字段)?$`,'u');
const inParentheses=new RegExp(`^(.+?)(?:列|字段)?(?:（${kind}）|\\(${kind}\\))$`,'u');
const oldRows=/(?:[，,。；;]\s*)?(?:所有|全部)?(?:旧|老|原有|原来|原|已有|现有|历史)(?:的)?(?:行|记录|数据)(?:里|中)?(?:的)?(.*?)(?:都|均)?(?:保持为空白|保持空白|保持为空|保持空|默认为空|设为空|留空|为空白|为空|空白|空着)$/u;
function chineseLabel(line){
  const prefix=/^(?:请)?(?:给(?:这张表|这个表|表格|表)|在(?:这张表|表格|表)中)?(?:再)?(?:增加|新增|添加|追加|加上|加)(一列|一个|个)?/u.exec(line);
  if(!prefix)return null;
  let rest=line.slice(prefix[0].length).replace(/\s*([，,。；;：:（）()])\s*/gu,'$1').trim();
  const blank=oldRows.exec(rest);
  if(blank)rest=rest.slice(0,blank.index).trim();
  const typed=beforeName.exec(rest)??inParentheses.exec(rest)??afterName.exec(rest);
  if(!typed&&(!blank||prefix[1]!=='一列'&&!/(?:列|字段)$/u.test(rest)))return null;
  const label=unquote(typed?typed[1]:rest.replace(/^(?:可选|选填|非必填)(?:的)?/u,'').replace(/[,，](?:选填|可选|非必填)$/u,'').replace(/(?:列|字段)$/u,''));
  if(!typed&&!freeText.test(label))return null;
  const target=blank?.[1].trim();
  if(target&&!/^(?:这一列|这列|该列|此列|新列|该字段)$/u.test(target)&&!sameLabel(target.replace(/(?:列|字段)$/u,''),label))return null;
  return label;
}

const enRows='(?:all )?(?:the )?(?:old|existing|previous|prior) (?:rows|records|entries)';
const blankForRows=new RegExp(`^(?:leave|keep) (?:(.+?) )?(?:blank|empty) (?:for|on|in) ${enRows}$`,'iu');
const blankRows=new RegExp(`^(?:leave|keep) ${enRows} (?:blank|empty)$`,'iu');
const forRowsBlank=new RegExp(`^(?:for|on|in) ${enRows},? (?:leave|keep) (.+?) (?:blank|empty)$`,'iu');
const rowsHaveBlank=new RegExp(`^${enRows} (?:should |will )?have (?:an? )?(?:blank|empty) (.+)$`,'iu');
const rowsStayBlank=new RegExp(`^${enRows} (?:should |will )?(?:stay|remain|be) (?:blank|empty)$`,'iu');
const possessive=new RegExp(`^(?:leave|keep) ${enRows}['’] (.+?) (?:blank|empty)$`,'iu');
function englishLabel(line){
  const split=/(?:[.,;]\s*(?:and )?| and )/iu.exec(line);
  const request=split?line.slice(0,split.index).trim():line;
  const blank=split&&line.slice(split.index+split[0].length);
  const add=/^(?:please )?(?:add|append) (?:an? )?(?:new )?(?:optional (?:((?:plain )?text) )?)?(?:(?:column|field) (?:(?:named|called|for) )?(.+)|(.+?) (?:column|field))$/iu.exec(request);
  if(!add)return null;
  const label=unquote(add[2]??add[3]);
  if(!add[1]&&!(blank&&freeText.test(label)))return null;
  if(split){
    const clause=blankForRows.exec(blank)??blankRows.exec(blank)??forRowsBlank.exec(blank)??
      rowsHaveBlank.exec(blank)??rowsStayBlank.exec(blank)??possessive.exec(blank);
    if(!clause)return null;
    const target=clause[1];
    if(target&&!/^(?:it|this (?:column|field)|the new (?:column|field))$/iu.test(target)&&
      !sameLabel(target.replace(/^the /iu,'').replace(/ (?:column|field)$/iu,''),label))return null;
  }
  return label;
}

const compact=s=>normalized(s).replace(/\s+/gu,'');
// A bare noun can look like a label followed by an unpunctuated instruction.
// Reject possible conditions, multiple columns, and personal or financial data.
const sensitive=/敏感|隐私|证件|身份证|护照|姓名|电话|手机|住址|地址|联系|邮箱|邮件|微信|生日|出生|病历|健康|薪资|工资|银行|卡号|信用卡|账号|帐号|密码|口令|密钥|凭证|验证码|令牌|password|secret|token|phone|email|address|passport|ssn|creditcard|bankaccount|salary|birth|medical|personalid|fullname|contact|mobile|nationalid|taxid|socialsecurity|e-mail/iu;
const rules=/必填|必选|可选|选填|不得|不[为能可许要]|禁止|上限|下限|至少|最多|超过|必须|须|需要|要求|限定|限制|唯一|重复|默认|校验|格式|只[读能可有]|权限|角色|用户|可见|隐藏|审批|审核|管理员|附件|上传|下载|导[入出]|计算|自动|关联|如果|同时|填写|填充|为空|留空|\d+字/u;
const extra=/文本|字段|列名|[两二三四五六七八九多\d][列个]|金额|[售单总原底]价|价格|整数|小数|日期|并|以及|和|或|跟|删除|清空|修改|改[为成]|新增|添加|旧(?:值|行|记录)|别动|不动|用于|用来|作为/u;
const extraEn=/\b(?:and|or|with|if|only|must|for|when|after|before|no|not|optional|requires?|required|mandatory|unique|default|limit(?:ed)?|maximum|minimum|characters?|words?|column|field|text|blank|empty|fill(?:ed)?|delete|remove|edit|change|add|users?|managers?|admin|private|permission|attachment|upload|export|formula|date|number|price|amount|discount)\b/iu;

export function parseOptionalColumn(text,plan){
  const fields=plan?.fields,effects=plan?.effects??[];
  if(typeof text!=='string'||text.length>180||/[\u0000-\u001f]/u.test(text)||!Array.isArray(fields)||!fields.length||fields.length>=8||
    plan.calculation||plan.unsupported||!Array.isArray(effects))return null;
  if(fields.some((f,i)=>typeof f?.label!=='string'||f.id!==`f${i+1}`||
    !['text','integer','decimal','money','date','choice'].includes(f.kind)))return null;
  if(effects.some(e=>!['format.number','download.csv','derive.rate'].includes(e?.kind)||
    e.kind==='derive.rate'&&typeof e.rate?.label!=='string'))return null;
  const label=optionalTextLabel(text,[...fields.map(f=>f.label),...effects.filter(e=>e.kind==='derive.rate').map(e=>e.rate.label)]);
  return label?{id:`f${fields.length+1}`,label,kind:'text',required:false}:null;
}

export function optionalTextLabel(text,existing){
  if(typeof text!=='string'||text.length>180||/[\u0000-\u001f]/u.test(text))return null;
  const line=text.trim().replace(/[。.!！]$/u,'').trim();
  const label=chineseLabel(line)??englishLabel(line);
  if(!label)return null;
  if(label.length>32||!/^\p{L}[\p{L}\p{N}_ -]*$/u.test(label)||label!==label.trim())return null;
  const name=compact(label);
  if(sensitive.test(name)||rules.test(name)||extra.test(name)||extraEn.test(normalized(label))||/^(?:列|字段|的|叫|名为|rowid|id|status|状态|result|f\d+)$/u.test(name))return null;
  return existing.some(field=>compact(field)===name)?null:label;
}
