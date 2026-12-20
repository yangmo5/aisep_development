import {visit} from './harness.mjs';
const label=process.argv[2];
await visit('next-J',label,async({page,bp,s,trial,reload,shot,send,record,controls,ready})=>{
 const app=page.getByTestId('linked-records'),form=app.locator('form');await app.waitFor();
 const capture=async name=>{const t=await trial();record(name,{controls:await controls(),text:await bp.innerText(),history:t.history.slice(-2).map(h=>[h.kind,h.operationId,h.status]),rows:t.linkedRecords?.tables?.[0]?.rows,media:await bp.locator('audio,video,input[type=file]').count(),played:await page.evaluate(()=>window.mediaEvents)})};
 // A generated 0.25s mono WAV is decoded locally, then delivered through Chrome's drag data store.
 const data=await page.evaluateHandle(async()=>{
  window.mediaEvents=[];document.addEventListener('play',e=>window.mediaEvents.push(e.target.tagName),true);
  const b=new ArrayBuffer(44+4000),dv=new DataView(b);const write=(p,t)=>{for(let i=0;i<t.length;i++)dv.setUint8(p+i,t.charCodeAt(i))};
  write(0,'RIFF');dv.setUint32(4,4036,true);write(8,'WAVEfmt ');dv.setUint32(16,16,true);dv.setUint16(20,1,true);dv.setUint16(22,1,true);dv.setUint32(24,8000,true);dv.setUint32(28,16000,true);dv.setUint16(32,2,true);dv.setUint16(34,16,true);write(36,'data');dv.setUint32(40,4000,true);for(let i=0;i<2000;i++)dv.setInt16(44+2*i,Math.round(1500*Math.sin(2*Math.PI*440*i/8000)),true);
  const c=new OfflineAudioContext(1,2000,8000);window.testDuration=(await c.decodeAudioData(b.slice(0))).duration;
  const dt=new DataTransfer();dt.items.add(new File([b],'tone.wav',{type:'audio/wav'}));window.sampleUrl=URL.createObjectURL(dt.files[0]);return dt;
 });
 const drag=async node=>{const result=await node.evaluate((el,dt)=>['dragenter','dragover','drop'].map(type=>{const ev=new DragEvent(type,{dataTransfer:dt,bubbles:true,cancelable:true});el.dispatchEvent(ev);return {type,prevented:ev.defaultPrevented,files:dt.files.length}}),data);await page.waitForTimeout(300);record('drop',{duration:await page.evaluate(()=>window.testDuration),result})};
 await drag(app.locator('.lr-empty'));await capture('drop-result');
 await app.locator('button[data-op-id="action.asset.dragIn"]').click();await form.waitFor();await drag(form);await capture('drag-form');await shot('inputs');
 await form.locator('input').nth(0).fill('提示音');await form.locator('input').nth(1).fill(await page.evaluate(()=>window.sampleUrl));await send(()=>form.locator('[type=submit]').click());await capture('added-manually');
 await app.locator('.lr-row').first().click();await capture('detail');await app.locator('button[data-op-id="action.asset.audition"]').click();await form.waitFor();await capture('audition-form');
 await send(()=>form.locator('[type=submit]').click());await page.waitForTimeout(650);await capture('after');await shot('after');s.finding=s.steps.at(-1).rows;await page.evaluate(()=>URL.revokeObjectURL(window.sampleUrl));await reload();await capture('reload');
},{width:1440});
