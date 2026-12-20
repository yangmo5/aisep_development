import {check} from './base.mjs';import {open} from './studio.mjs';
console.log(check(true));const r={run:'warmup',limit:{tokens:0,calls:0,ms:20000},requests:[],wait:0};const {page,app,close}=await open(r,true);
try{await page.goto(app.baseUrl+'/?lang=zh-CN');await page.getByTestId('studio-start-input').waitFor();console.log('Studio ready',r.model,r.effort,r.requests.length);}finally{await close()}
