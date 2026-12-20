import {createServer} from 'node:http';
import {once} from 'node:events';
import fs from 'node:fs';
const results=[];
for(const buffer of [1000,30000]){
 const server=createServer((req,res)=>res.end('ok'));server.keepAliveTimeoutBuffer=buffer;
 server.listen(0,'127.0.0.1');await once(server,'listening');const url=`http://127.0.0.1:${server.address().port}`;
 const record={buffer,blockedMs:7300};
 try{
  record.first=await(await fetch(url)).text();await new Promise(r=>setImmediate(r));
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,record.blockedMs);
  record.second=await(await fetch(url)).text();
 }catch(e){record.error=e.cause?.code??e.name;}finally{server.close();results.push(record);console.log(record);}
}
fs.writeFileSync(new URL('./keep-alive-comparison.json',import.meta.url),JSON.stringify(results,null,2)+'\n');
