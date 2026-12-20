// Test-only trace. Observe only the synthetic desktop fixture's CSV or SRT,
// never the user's files. The normal observation is returned unchanged.
import fs from 'node:fs';
import {basename,dirname,join} from 'node:path';
const read=fs.readFileSync,write=fs.appendFileSync;
fs.readFileSync=function(path,...args){
 const value=Reflect.apply(read,this,[path,...args]);
 if(typeof path==='string'&&basename(dirname(path))==='downloads'&&/^aisep-effect-host-/.test(basename(dirname(dirname(path))))&&/\.(csv|srt)$/i.test(path)){
  const record={worker:process.pid,at:new Date().toISOString(),ext:path.slice(-3),bytes:Buffer.byteLength(value),lines:String(value).split('\n').length,hasBom:String(value).startsWith('\uFEFF')};
  write(join(import.meta.dirname,'desktop-export-observations.jsonl'),JSON.stringify(record)+'\n');
 }
 return value;
};
