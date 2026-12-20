// Keep automatic review, file ingestion and approval workflows on the full path.
export const captionQuestion={id:'caption-review',required:true,text:'How should subtitle proofreading work?',options:[
  {id:'manual',label:'Edit manually',text:'I will edit the text and timing myself, with no automatic proofreading.'},
  {id:'checks',label:'Flag issues',text:'Check for possible mistakes and let me make corrections.'},
  {id:'suggest',label:'Suggest corrections',text:'Suggest corrections and apply only those I approve.'},
]};
export function captionMode(text){
  if(!/(字幕|subtitles?|captions?)/iu.test(text)||!/(?:导出|下载|export|download).{0,14}\bsrt\b|\bsrt\b.{0,12}(?:导出|下载|export|download)/iu.test(text)||text.length>200||
    /(?:多人|导入|翻译|上传|音频|视频|识别|纠错|自动|检测|检查|核准|审核|角色|同步|附件|转写|合并|分割|批注|文件|import|automatic|upload|check|approve|transcri|audio|video|translat|file|merge|split)/iu.test(text))return null;
  if(/手动|人工|手工|manual/iu.test(text))return 'manual';
  return /校对|校正|校核|校稿|proofread|review/iu.test(text)?'ask':null;
}
export function manualReview(bundle){
  const messages=bundle?.userMessages??[];
  if(messages.length!==2||messages[0].id!=='source.user.1'||messages[1].id!=='source.user.intakeAnswers'||
     bundle.userMaterials?.length||bundle.imageEvidence?.length||bundle.profile||captionMode(messages[0].text)!=='ask')return null;
  const paired=bundle.knowledge?.find(s=>s.id==='knowledge.intake.questions'&&s.text===captionQuestion.text)?.applicability;
  if(paired?.answerSourceId!==messages[1].id||paired.entries?.length!==1||paired.entries[0].questionId!==captionQuestion.id||messages[1].text!==captionQuestion.options[0].text)return null;
  return {original:messages[0].text,answer:messages[1].text};
}
