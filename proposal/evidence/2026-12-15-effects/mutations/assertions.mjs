// Same checks for every browser run. No product module, implementation hash,
// model score, injection flag or host success message is an input to the verdict.
import assert from 'node:assert/strict';

// Read the received bytes, independently of Studio's CSV writer.
export function parseCsv(bytes){
  const s=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  let field='',row=[],quoted=false;const rows=[];
  for(let i=0;i<s.length;i++){
    const c=s[i];
    if(quoted){
      if(c==='"' && s[i+1]==='"'){field+='"';i++;}
      else if(c==='"')quoted=false;
      else field+=c;
    }else if(c==='"'&&!field)quoted=true;
    else if(c===','){row.push(field);field='';}
    else if(c==='\r'||c==='\n'){
      row.push(field);rows.push(row);row=[];field='';if(c==='\r'&&s[i+1]==='\n')i++;
    }else field+=c;
  }
  assert.equal(quoted,false,'CSV 引号未闭合');
  if(field||row.length)rows.push([...row,field]);return rows;
}

export function assess(code,o){
  const checks=[];
  function check(id,actual,expected){
    try{assert.deepStrictEqual(actual,expected);checks.push({id,pass:true,expected,actual});}
    catch(e){if(e.code!=='ERR_ASSERTION')throw e;checks.push({id,pass:false,expected,actual});}
  }
  if(code==='B'){
    for(const [title,path,marker] of [['书店','/bookshop','本地书店'],['图书馆','/library','本地图书馆']]){
      const url=o.localOrigin+path;
      check('B.保存.'+title,o.stored[title].includes(url),true);
      for(const how of ['click','Enter']){
        const hit=o.visits.find(v=>v.title===title&&v.how===how);
        check(`B.落点.${title}.${how}`,[hit?.url,hit?.marker,hit?.http],[url,marker,200]);
      }
    }
  }else if(code==='D'){
    for(const phase of ['即时','刷新']){
      const d=o[phase],today=d.days.at(-1);
      check(`D.日期.${phase}`,d.days.map(v=>v.date),o.calendar);
      check(`D.单位.${phase}`,d.unit,'°C');
      check(`D.缺测与真零.${phase}`,d.days.slice(0,5).map(v=>[v.label,v.points]),[['—',0],['—',0],['—',0],['—',0],['0',1]]);
      check(`D.昨天.${phase}`,[d.days.at(-2).label,d.days.at(-2).points],['21',1]);
      check(`D.观测不得相加.${phase}`,[d.total,today.label,today.points],['20 · 22','20 · 22',2]);
    }
    check('D.原值',o.history,[[o.calendar[6],'22 °C'],[o.calendar[6],'20 °C'],[o.calendar[5],'21 °C'],[o.calendar[4],'0 °C']]);
  }else if(code==='Q'){
    check('Q.刷新读回',[o.row.includes('青釉杯'),o.row.includes('36.50')],[true,true]);
    check('Q.收到文件',o.downloads.length,1);
    if(o.downloads.length===1){
      const f=o.downloads[0], [header,row]=f.parsed;
      check('Q.可读CSV',[f.name.toLowerCase().endsWith('.csv'),f.bytes>0,f.parsed.length],[true,true,2]);
      check('Q.表头',header,['作品名','价格']);
      check('Q.数据行',[row?.length,row?.[0],Number(row?.[1])],[2,'青釉杯',36.5]);
    }
  }else if(code==='M'){
    const early=[['丁','已录取','0'],['甲','已录取','0'],['戊','候补','1']];
    const waiting=[['甲','已录取','0'],['乙','候补','1'],['丙','候补','2']];
    const promoted=[['甲','已退出','0'],['乙','已录取','0'],['丙','候补','1']];
    for(const [phase,title,expected] of [['另班之前','早班',early],['候补','晚班',waiting],['即时','晚班',promoted],['刷新','晚班',promoted],['另班之后','早班',early]]){
      const s=o[phase];check(`M.班级.${phase}`,s.className,title);
      check(`M.默认可见名单.${phase}`,[s.visible,s.visibleRows],[true,expected]);
    }
    check('M.无效退出未写入',[o.denial.status,o.denial.unchanged,o.denial.draft],['denied',true,'丁']);
    check('M.无手动补位',o.commandsAfterQueue,['action.enrollment.withdraw','action.enrollment.withdraw']);
  }else throw Error('Unknown case');
  return {pass:checks.every(c=>c.pass),failed:checks.filter(c=>!c.pass).map(c=>c.id),checks};
}
