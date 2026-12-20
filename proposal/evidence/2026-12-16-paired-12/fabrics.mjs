import {audit} from './audit.mjs';import {has} from './base.mjs';
const tag='fabric';if(!has('checks/U3nA/'+tag+'.json'))await audit('U3nA',async({p,root,fill,snap,reload,idle,log})=>{
 async function view(label){await p.waitForTimeout(750);await snap(label);const v=log.views.at(-1);v.frames=[];for(const f of p.frames().slice(1)){try{v.frames.push(await f.locator('body').innerText({timeout:1200}))}catch{}}console.log('BOARD',label,v.frames.map(s=>s.slice(-310)))}
 for(const [name,limit,program,bucket] of [['白真丝','不可和红色同洗，限手洗','手洗','桶1'],['红棉','不可和白色同洗，限标准洗','标准洗','桶1'],['白毛巾','只可标准洗，禁止和红色同洗','标准洗','桶2'],['红外套','只可标准洗，禁止和白色同洗','标准洗','桶2'],['白衬衣','只可标准洗，可和白色同洗','标准洗','桶3'],['白布巾','只可标准洗，可和白色同洗','标准洗','桶3']]){await fill({f1:name,f2:limit,f3:program,f4:bucket});await root.getByRole('button',{name:'添加衣物',exact:true}).click();log.actions.push('添加衣物');await p.waitForTimeout(550);await idle()}
 await view('compare');await reload();await view('reopen');
},tag);
