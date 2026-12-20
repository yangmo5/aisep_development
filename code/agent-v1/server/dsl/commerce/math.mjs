export function fail(code,message=code,details){const error=new Error(code+': '+message);error.code=code;if(details!==undefined)error.details=details;throw error;}
export function exact(value,keys,optionalKeys=[]){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k)&&!optionalKeys.includes(k))||keys.some(k=>!Object.hasOwn(value,k)))fail('INPUT_INVALID','Unexpected or missing input field');
 return value;
}
export function safeInteger(value,{minimum=0,maximum=Number.MAX_SAFE_INTEGER}={}){if(!Number.isSafeInteger(value)||Object.is(value,-0)||value<minimum||value>maximum)fail('INPUT_INVALID','Safe integer outside permitted range');return value;}
const checked=n=>{if(n<0n||n>BigInt(Number.MAX_SAFE_INTEGER))fail('INTEGER_OVERFLOW','Calculated value cannot be represented safely');return Number(n);};
const round=(n,d)=>(n+d/2n)/d;
export function calculateLines(lines,{quantityScale=1000}={}){
 safeInteger(quantityScale,{minimum:1});if(!Array.isArray(lines)||!lines.length)fail('INPUT_INVALID','At least one line is required');
 const totals={grossMinor:0,discountMinor:0,subtotalMinor:0,taxMinor:0,totalMinor:0};
 const calculated=lines.map(line=>{
  for(const field of ['quantityTicks','unitPriceMinor','discountBps','taxBps'])safeInteger(line[field],{minimum:field==='quantityTicks'?1:0,maximum:['discountBps','taxBps'].includes(field)?10000:Number.MAX_SAFE_INTEGER});
  const gross=round(BigInt(line.unitPriceMinor)*BigInt(line.quantityTicks),BigInt(quantityScale));
  const discount=round(gross*BigInt(line.discountBps),10000n),subtotal=gross-discount,tax=round(subtotal*BigInt(line.taxBps),10000n);
  const amounts={grossMinor:checked(gross),discountMinor:checked(discount),subtotalMinor:checked(subtotal),taxMinor:checked(tax),totalMinor:checked(subtotal+tax)};
  for(const key of Object.keys(totals))totals[key]=checked(BigInt(totals[key])+BigInt(amounts[key]));
  return {...structuredClone(line),...amounts};
 });return {lines:calculated,totals};
}
