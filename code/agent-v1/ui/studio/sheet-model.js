// Import only the original two columns, preserving string identifiers. Preview
// is a pure calculation. Accepted rows go through the trial's atomic batch path.
function invalid(code,row){throw Object.assign(Error(code),{code,row});}
export function cents(raw){
  const amount=String(raw).trim();
  const parts=/^([+-]?)(\d+)(?:\.(\d{1,2}))?$/.exec(amount);
  if(!parts||parts[2].length>14)return null;
  const value=Number(parts[2])*100+Number((parts[3]??'').padEnd(2,'0'));
  return Number.isSafeInteger(value*2)?(parts[1]==='-'?-value:value):null;
}
export function splitCells(text){
  const source=text.replace(/^\ufeff/,'').replace(/\r\n?/g,'\n');
  const separator=source.split('\n',1)[0].includes('\t')?'\t':',';
  const data=[];let row=[],value='',quoted=false,ended=false,line=1,from=1;
  for(let i=0;i<=source.length;i++){
    const c=source[i]??'\n';
    if(quoted){
      if(c==='"'){if(source[i+1]==='"'){value+='"';i++;}else{quoted=false;ended=true;}}
      else{value+=c;if(c==='\n')line++;}
    }else if(c==='\n'||c===separator){
      row.push(value);value='';ended=false;
      if(c==='\n'){
        if(row.length>1||row[0].trim())data.push({cells:row,row:from});
        row=[];line++;from=line;
      }
    }else if(c==='"'&&!value&&!ended)quoted=true;
    else if(c==='"'||ended)invalid('format',from);
    else value+=c;
  }
  if(quoted)invalid('format',from);
  return data;
}
export function parseSheet(text,{kind='merge',header=false}={}){
  const data=splitCells(text).slice(header?1:0);
  if(!data.length)invalid('empty',1);
  const seen=new Set();
  return data.map(({cells,row})=>{
    const [token,value='']=cells.map(s=>s.trim());
    if(cells.length!==2)invalid('columns',row);
    if(!token)invalid('key',row);
    if(kind!=='cards'&&!value)invalid('value',row);
    if(kind!=='cards'&&seen.has(token))invalid('duplicate',row);
    seen.add(token);
    const amount=kind==='reconcile'?cents(value):0;
    if(amount===null)invalid('amount',row);
    return {ordinal:row,token,value,amount};
  });
}
export function reconcileRows(lines){
  const pairs=new Map();
  for(const line of lines){
    const row=pairs.get(line.token)??{token:line.token};
    row[line.side]=line;pairs.set(row.token,row);
  }
  return [...pairs.values()].sort((a,b)=>a.token<b.token?-1:a.token>b.token?1:0).map(({token,left,right})=>{
    const difference=left&&right?right.amount-left.amount:null;
    const status=!left?'right':!right?'left':difference===0?'same':'different';
    return {token,left,right,difference,status};
  });
}
export function combineRows(earlier,later,{choices=new Map(),addOnly=false}={}){
  const result=new Map(earlier.map(row=>[row.token,row])),conflicts=[];let newCount=0;
  for(const right of later){
    const {token}=right,left=result.get(token);
    if(!left){newCount++;result.set(token,right);}
    else if(!addOnly&&left.value!==right.value){
      conflicts.push({token,left,right});
      if(choices.get(token)==='right')result.set(token,right);
    }
  }
  return {rows:[...result.values()],conflicts,newCount};
}
export function printSheets(lines,perPage,id=null){
  const selected=id===null?lines:lines.filter(row=>row.id===id);
  if(!Number.isInteger(perPage)||perPage<1)throw Error('Invalid paper layout');
  return Array.from({length:Math.ceil(selected.length/perPage)},(_,n)=>selected.slice(n*perPage,(n+1)*perPage));
}
