// Recognise a narrowly stated publication decision. The server re-parses the
// original utterance and resolves every role against the working definition.
export function publicationDecision(text,prior){
  if(typeof text!=='string'||/[?？]|除了|除外|仅限|仅当|每天|周末|如果|除非|批量|删除|导出|附件|不需(?:要)?审核|无需审核|不必审核/u.test(text))return null;
  const line=text.trim().replace(/[。.!！]$/u,'');
  // A selected option is a second, verbatim source. A custom answer is
  // accepted here only if its complete effect is known.
  const parts=line.split('\n');
  if(parts.length===2){
    const question=publicationQuestion(parts[0],prior);
    if(question){
      const index=question.options.indexOf(parts[1]);
      if(index<0)return null;
      const {author,reviewer,item}=question;
      const first=publicationDecision(parts[0],prior);
      if(first?.alsoPost)return {...first,alsoPost:false,direct:index===0,reviewedPost:index===1,postAnswer:parts[1]};
      if(question.id==='reviewer-posts')return {type:index===0?'direct':'reviewedPost',author,reviewer,item,answer:parts[1]};
      return {type:index===0?'immediate':'review',author,reviewer,item,audience:author,answer:parts[1]};
    }
  }
  // Separate independent presentation instructions. Never strip a condition
  // attached to the role or the audience, or infer approval from a flag name.
  const sentences=line.split(/[。！；;\n]+/u).map(s=>s.trim()).filter(Boolean);
  const layout=/^(?:请)?(?:把|将)?[\p{L}]{0,10}(?:做成|改成|改为|用|采用)(?:列表|卡片|表格)(?:展示|显示|布局)?$/u;
  const business=sentences.filter(s=>!layout.test(s)||/不|禁止|仅|只|必须|除|限制|不可|审核|登录|权限|才能|看不到|可见/u.test(s));
  const sentence=business.join('。').replace(/^(?:我们班用的?|给班级用|班级内部用|我们班使用)[，,。]\s*/u,'');
  const request=sentence.match(/^([\p{L}]{1,10}?)(?:发布|提交|发出|上传|发|交)(?:的|了)?([\p{L}]{1,12}?)(?:之后|后)?(?:[，,。]\s*|(?:需要|必须|要|须|需)(?:先)?(?:由|经)?|先由|由|经)([\p{L}]{1,9}?)(?:审核|审批|审查|批准|通过)(?:通过)?(之后|以前|后|前)?[，,\s]*(?:(?:其他|别的|其余|别)的?([\p{L}]{1,8}?)|(全班))(才(?:能|可)?(?:看到|看见|查看|浏览|见)|可见|能看到|看不到(?:[，,]通过后其他[\p{L}]{1,8}?能看到)?)(?:。(.+))?$/u);
  if(request){
    const [,author,item,reviewer,when,audience,group,outcome,extra]=request;
    if(/不能|不可|暂时|全部|仅|只在|限定|禁止|不要|还得|至少|必须先/u.test(author+item+reviewer))return null;
    if(group&&!['学生','同学'].includes(author))return null;
    const before=['前','以前'].includes(when);
    if(before&&outcome.startsWith('才')||!before&&outcome.startsWith('看不到'))return null;
    const immediate=before&&!outcome.startsWith('看不到');
    const result={type:immediate?'immediate':'review',author,item,reviewer,audience:audience??author,
      ...(immediate?{reviewAction:true}:{})};
    if(extra){
      const other=publicationDecision(extra,result);
      if(immediate||other?.reviewer!==reviewer||other.item&&other.item!==item)return null;
      if(other.type==='reviewerOpen')return {...result,alsoPost:true,postQuote:extra};
      if(other.type==='direct')return {...result,direct:true,postQuote:extra};
      return null;
    }
    return result;
  }
  if(parts.length!==1)return null;
  const short=line.match(/^(?:请)?([\p{L}]{1,9}?)(?:审核|审批)?通过后[，,\s]*其他([\p{L}]{1,8}?)才(?:能|可)?(?:看到|看见|查看|浏览)$/u);
  if(short)return {type:'review',author:short[2],reviewer:short[1],audience:short[2]};
  if(/不能|不允许|不可|禁止|暂时|不要|仅|必须先|不再|只在/u.test(line))return null;
  // Resolve a two-sentence follow-up only in the confirmed group. Names of
  // both actors and the unchanged object must match the policy in force.
  const group=line.match(/^(?:([\p{L}]{1,9}?)(?:自己)?也(?:能|可以)发[。！,，])?([\p{L}]{1,9}?)(?:自己)?(?:发布|发)的([\p{L}]{0,10}?)直接给(全班|全组|组内成员)看(?:[，,]之前(?:排队|待审)的([\p{L}]{1,16})照旧)?$/u);
  if(group&&prior?.reviewer===group[2]&&(!group[1]||group[1]===prior.reviewer)&&(!group[3]||group[3]===prior.item)&&
    (!group[5]||group[5]===prior.author+prior.item)&&(group[4]==='全班'?['学生','同学'].includes(prior.author):prior.author==='组员'))
    return {type:'direct',reviewer:prior.reviewer,item:prior.item,author:prior.author};
  const mayPost=line.match(/^([\p{L}]{1,9}?)(?:自己|本人)?也(?:可以|能)(?:发布|发|提交)([\p{L}]{0,12})$/u);
  if(mayPost&&prior?.reviewer===mayPost[1]&&!prior.immediate&&!prior.direct&&!prior.reviewedPost&&
      (!mayPost[2]||mayPost[2]===prior.item))return {type:'reviewerOpen',author:prior.author,reviewer:prior.reviewer,item:prior.item};
  const direct=line.match(/^([\p{L}]{1,9}?)(?:自己|本人)?(?:也)?(?:新?(?:发|发布|提交)的([\p{L}]{0,12}?)|的([\p{L}]{1,12}?)|新帖)?(?:可以|允许|能)?(?:直发|直接发(?:布|出)?|直接可见|免审)(?:[，,]([\p{L}]{1,9}?)发的(?:仍然|仍|还是|依旧)(?:要|须|需要)?(?:审核|待审|审批))?$/u);
  if(direct&&!/^(?:可以|允许|能|也|直接|请|我想|希望|支持|可|要)$/u.test(direct[1]))return {type:'direct',reviewer:direct[1],item:direct[2]||direct[3]||'',...(direct[4]?{author:direct[4]}:{})};
  const open=sentence.match(/^([\p{L}]{1,8}?)(?:可以|能够|能|负责)管理([\p{L}]{1,12})$/u);
  if(open&&/班级|同学|学生|老师|教师/u.test(line)&&!/审核|审批|可见|立即|发布后|能看|不能看/u.test(line))return {type:'open',author:'学生',reviewer:open[1],item:open[2]};
  return null;
}

export function publicationQuestion(text,prior){
  const p=publicationDecision(text,prior);
  if(p?.type==='reviewerOpen'||p?.alsoPost){
    const {author,reviewer,item}=p;
    return {author,reviewer,item,id:'reviewer-posts',text:`${reviewer}自己发的${item||'内容'}什么时候对其他人可见？`,
      options:['发出后立即可见',`同样要${reviewer}审核，允许本人审核`]};
  }
  if(p?.type!=='open')return null;
  const {author,reviewer,item}=p;
  return {author,reviewer,item,id:'publish-time',text:`${author}发出${item}后，其他人什么时候能看到？`,
    options:['发出后立即可见',`${reviewer}审核通过后可见`]};
}
