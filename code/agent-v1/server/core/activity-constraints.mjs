// Only delivery constraints with an explicit, measurable meaning are lowered
// here. These checks remain pending for the real desktop application. Neither
// an interactive rehearsal nor a successful draft gate proves them.
const startup=/(?:启动(?:时间|耗时)?|startup(?: time)?)\s*(小于|低于|不超过|少于|<|≤|under|less than|at most)\s*(\d+)\s*(毫秒|秒|ms|seconds?|s\b)/iu;
const clicks=/(?:不超过|最多|at most|no more than)\s*(\d+)\s*(?:次点击|clicks?)/iu;
const offline=/(?:支持|可|需要)离线(?:使用|运行)|\b(?:work|works|use|run|runs) offline\b/iu;
const numericClause=/^\s*(?:[-*]+\s*)?\d{1,2}\s*(?:[.)、．])\s*(?=[^\d\s])/gmu;
export function activityBusinessText(text){
  // Strip only presentation numbering and recognised measurement expressions
  // from the *numeric cross-check*, never from the prompt or source ledger.
  return text.replace(numericClause,'').replace(new RegExp(startup.source,'giu'),'').replace(new RegExp(clicks.source,'giu'),'');
}
export function activityQualities(clauses){
  const requirements=[];
  for(const clause of clauses){
    const {text}=clause;
    const add=(metric,operator,value,unit,procedure)=>{
      if(!Number.isSafeInteger(value)||value<1)throw Error('Unresolved performance target');
      clause.kind='quality';
      requirements.push({id:`quality.trial.${requirements.length+1}`,text,target:{metric,operator,value,unit},
        condition:`Desktop application, independent of Studio. ${text}`,
        verification:{method:metric==='offline'?'test':'measurement',procedure},
        validationStage:'stage.system-validation',sourceIds:['source.user.1']});
    };
    const time=text.match(startup),limit=text.match(clicks);
    if(time)add('startup',/不超过|≤|at most/iu.test(time[1])?'lte':'lt',Number(time[2]),/^(ms|毫秒)$/iu.test(time[3])?'ms':'s',
      'Measure elapsed time from launching the installed application to the first usable primary control. Retain the environment and timing trace.');
    if(limit)add('primary-interaction','lte',Number(limit[1]),'clicks',
      'Open the home screen, perform one primary action and count clicks through the first visible committed result. Save the interaction trace.');
    if(offline.test(text))add('offline','eq',1,'pass',
      'Disconnect the network, launch the installed application, perform its main task, close and reopen it offline and verify saved data.');
  }
  return requirements;
}

// Cross-check the original request, including activity/1 and /2 receipts which
// only classified the sign. A positive sample does not imply additivity.
const temperature=/气温|体温|室温|水温|温度|温度计|摄氏|华氏|°[CF]|[℃℉]|\btemperatures?\b/iu;
const otherLevel=/湿度|水位|体重|气压|血压|心率|血糖|浓度|电压|液位|海拔|噪声|\b(?:humidity|weight|water level|pressure|heart rate|voltage)\b/iu;
const level=/观测值?|测量值|原始点|逐点|原值|\b(?:observations?|samples?)\b/iu;
const meter=/累计(?:表计?|仪表)?读数|(?:电|水|燃气|煤气|里程|能耗)表(?:的)?(?:累计)?(?:读数|示数|数值|表底)|表底|抄(?:[电水气])?表|里程表|\b(?:odometer|meter readings?|cumulative readings?)\b/iu;
const usage=/用(?:了)?多少|用量|消耗|耗(?:电|水|气)|差值|相邻.{0,6}差|\b(?:usage|consumption|difference)\b/iu;
const sum=/按(?:天|日)(?:合计|累加|汇总|求和)|日合计|增量|新增量|饮水量|喝了几次|织了几行|每次.{0,8}距离|\b(?:daily totals?|increments?|sum by day|water intake)\b/iu;
export function measureIntent(text){
  if(meter.test(text)||/(?:[水电气]表|仪表|读数|\bmeter\b)/iu.test(text)&&usage.test(text))return 'meter-delta';
  if(temperature.test(text)||otherLevel.test(text)||level.test(text))return 'observations';
  if(sum.test(text))return 'daily-sum';
  if(/读数|示数|\breadings?\b/iu.test(text))return 'observations';
  return null;
}

const digits={'零':0,'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};
function integerWord(word){
  if(/^\d+$/u.test(word))return Number(word);
  if(!word.includes('十'))return digits[word];
  const [tens,ones]=word.split('十');
  return (tens?digits[tens]:1)*10+(ones?digits[ones]:0);
}
const unresolved=()=>{throw Error('Unresolved measurement rule');};
export function measureConstraints(text,m,basis){
  const intent=measureIntent(text),aggregate=m.aggregate??intent??'daily-sum';
  if(intent&&aggregate!==intent)unresolved();
  if(!['daily-sum','observations','meter-delta'].includes(aggregate))unresolved();
  const units=[m.unit?.zh,m.unit?.en];
  const checkUnit=rule=>{if(!units.every(u=>typeof u==='string'&&rule.test(u.trim())))unresolved();};
  if(temperature.test(text)){
    if(otherLevel.test(text)||meter.test(text))unresolved();
    const fahrenheit=/华氏|°F|℉|fahrenheit/iu,celsius=/摄氏|°C|℃|celsius/iu;
    if(fahrenheit.test(text)&&celsius.test(text))unresolved();
    checkUnit(fahrenheit.test(text)?/^(?:华氏度?|°F|℉|Fahrenheit)$/iu:celsius.test(text)?/^(?:摄氏度?|°C|℃|Celsius)$/iu:/^(?:摄氏度?|°C|℃|Celsius|华氏度?|°F|℉|Fahrenheit|度)$/iu);
    if(fahrenheit.test(units[0])!==fahrenheit.test(units[1]))unresolved();
  }
  if(/公里|千米|\b(?:km|kilomet(?:er|re)s?)\b/iu.test(text))checkUnit(/^(?:公里|千米|km|kilomet(?:er|re)s?)$/iu);
  if(/电表|electric(?:ity)? meter/iu.test(text))checkUnit(/^(?:度(?:电)?|千瓦时|kW[·⋅ ]?h|kilowatt.hours?)$/iu);
  if(/(?<!不)(?<!不要)按[天日](?:合计|相加|累加|求和)|\bdaily sum\b/iu.test(text)&&aggregate!=='daily-sum')unresolved();
  text=text.replace(/([一二两三四五六七八九十]{1,3})\s*天/gu,(match,n,offset)=>{
    if(!/(?:最近|近|过去|前|保留|显示|查看)\s*$/u.test(text.slice(0,offset)))return match;
    if(integerWord(n)!==m.days)unresolved();
    basis.days=n;return '天';
  });
  let precision=m.precision;
  text=text.replace(/([\d零一二两三四五六七八九]+)\s*(?:位小数|decimal places?)|小数点后\s*([\d零一二两三四五六七八九]+)\s*位/giu,(match,a,b)=>{
    const n=integerWord(a??b);
    if(precision!==undefined&&precision!==n)unresolved();
    precision=n;basis.precision=match;return '';
  });
  const decimals=Math.max(0,...Array.from(text.matchAll(/\d+\.(\d+)/gu),match=>match[1].length));
  precision??=decimals||(aggregate==='daily-sum'&&!/小数|decimal/iu.test(text)?0:2);
  if(!Number.isInteger(precision)||precision<decimals||precision<0||precision>6||m.kind==='count'&&precision)unresolved();
  if(aggregate==='daily-sum')return {text,measure:{...m,aggregate,precision}};
  if(m.goal!=null||m.kind==='count'||!['positive','nonnegative','signed'].includes(m.kind))unresolved();
  if(aggregate==='meter-delta'&&m.kind==='signed')unresolved();
  const kind=aggregate==='meter-delta'||/非负|不能为负|不允许负|nonnegative/iu.test(text)?'nonnegative':
    temperature.test(text)||m.kind==='signed'?'signed':'nonnegative';
  return {text,measure:{...m,kind,aggregate,precision,quick:null,goal:null}};
}
