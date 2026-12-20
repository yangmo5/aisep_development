// Exact integer arithmetic. Only the final display value is rounded, never a
// quantity carried into the next calculation or an intermediate money amount.
const factor=1000000n;
export function parseQuantity(raw){
  const s=String(raw).trim();if(!/^\d{1,10}(?:\.\d{1,6})?$/.test(s))return null;
  const [units,dec='']=s.split('.');const n=Number(units)*Number(factor)+Number(dec.padEnd(6,'0'));
  return n>0&&Number.isSafeInteger(n)?n:null;
}
function positive(n){if(!Number.isSafeInteger(n)||n<1)throw Error('Positive integer required');return BigInt(n);}
export function scaled(quantity,base=1,target=1){
  const fraction=positive(quantity)*positive(target),divisor=positive(base);
  const n=(fraction+divisor/2n)/divisor;
  const decimals=String(n%factor).padStart(6,'0').replace(/0+$/,'');
  return (fraction%divisor?'≈':'')+String(n/factor)+(decimals?'.'+decimals:'');
}
export function allocate(rows,lastFirst=false){
  if(!rows.length)return [];
  const ordered=[...rows].sort((a,b)=>a.ordinal-b.ordinal);
  const due=positive(ordered[0].target),total=ordered.reduce((n,r)=>n+positive(r.quantity),0n);
  let remaining=Number(due);
  const ranked=ordered.map((r,index)=>{
    if(r.target!==ordered[0].target)throw Error('Inconsistent total');
    const numerator=BigInt(r.quantity)*due,amount=Number(numerator/total);remaining-=amount;
    return {index,amount,remainder:numerator%total};
  });
  const priority=[...ranked].sort((a,b)=>a.remainder===b.remainder?(lastFirst?b.index-a.index:a.index-b.index):a.remainder>b.remainder?-1:1);
  for(let i=0;i<remaining;i++)priority[i].amount++;
  return ordered.map((r,i)=>({...r,amount:ranked[i].amount}));
}
export function allocationImpact({rows,locks=[],plan},lastFirst){
  const groups=Map.groupBy(rows,r=>r.batchId),closed=new Set(locks.map(l=>l.id));const changes=[];
  let index=0;
  for(const [id,list] of groups){
    index++;if(closed.has(id))continue;
    const before=allocate(list,plan.lastFirst),after=allocate(list,lastFirst);
    for(const [i,item] of before.entries())if(item.amount!==after[i].amount)
      changes.push({batch:index,id:item.id,label:item.label,before:item.amount,after:after[i].amount});
  }
  return changes;
}

// Round each display column independently from the exact ratio. This is a
// physical measurement. A cash split uses allocate() to conserve minor units.
export function weightedResults(rows,target,digits,perUnit){
  if(!rows.length||!Number.isInteger(digits)||digits<0||digits>6)throw Error('Invalid weights or precision');
  const total=rows.reduce((n,r)=>n+positive(r.quantity),0n),amount=positive(target);
  const unit=perUnit&&positive(parseQuantity(perUnit.size));
  const format=(n,d,places)=>{
    const scale=10n**BigInt(places),rounded=(n*scale+d/2n)/d;
    return String(rounded/scale)+(places?'.'+String(rounded%scale).padStart(places,'0'):'');
  };
  const secondary=(portion,divisor)=>{
    let places=Math.max(1,digits);
    while(places<6&&portion*10n**BigInt(places)<10n*divisor)places++;
    const rendered=format(portion,divisor,places).replace(/\.?0+$/u,'');
    return rendered==='0'?'<0.000001':rendered;
  };
  return rows.map(r=>{
    const weight=positive(r.quantity),portion=weight*amount;
    return {...r,amount:format(portion,total*factor,digits),percent:format(100n*weight,total,1),
      ...(unit?{extra:secondary(portion,total*unit)}:{} )};
  });
}
