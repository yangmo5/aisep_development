import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash} from '../hash.mjs';
const queues=new Map();
function persist(file,value){const fd=fs.openSync(file,'wx');try{fs.writeFileSync(fd,JSON.stringify(value,null,2)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
function error(code){throw new Error(code);}
/** Durable local state. Shared serialization is limited to this Node process. */
export function createCommerceStore({directory,seed,namespaceHash}){
 if(!Number.isSafeInteger(seed?.revision)||seed.revision!==0||typeof namespaceHash!=='string')error('INPUT_INVALID');
 return createStore({directory,seed,namespaceHash});
}
// Only an existing trusted store can pass a live nonzero snapshot here. A fork
// always starts in memory and never inherits the source directory or queue.
function createStore({directory,seed,namespaceHash}){
 directory=directory?path.resolve(directory):null;const key=directory??'memory.'+randomUUID();let current=structuredClone(seed),locked=false;
 const headFile=directory?path.join(directory,'head.json'):null;
 function load(){
  if(!directory)return structuredClone(current);
  try{
   const head=JSON.parse(fs.readFileSync(headFile,'utf8'));
   if(!/^revisions\/[a-f0-9-]{36}\.json$/.test(head.file)||!Number.isSafeInteger(head.revision))error('STATE_CORRUPT');
   let record=JSON.parse(fs.readFileSync(path.join(directory,head.file),'utf8'));let expected=head.contentHash,revision=head.revision;
   const state=structuredClone(record.state);let seen=0;
   while(record){const copy={...record};delete copy.contentHash;
    if(record.schema!=='aisep-commerce-state/1'||hash(copy)!==record.contentHash||record.contentHash!==expected||record.revision!==revision||record.state.revision!==revision||++seen>100000)error('STATE_CORRUPT');
    if(record.namespaceHash!==namespaceHash)error('CONTRACT_STALE');
    if(revision===0){if(record.previous!==null)error('STATE_CORRUPT');break;}
    if(!record.previous||!/^revisions\/[a-f0-9-]{36}\.json$/.test(record.previous.file))error('STATE_CORRUPT');
    expected=record.previous.contentHash;revision--;record=JSON.parse(fs.readFileSync(path.join(directory,record.previous.file),'utf8'));
   }
   return state;
  }catch(e){if(e.message==='CONTRACT_STALE')throw e;error('STATE_CORRUPT');}
 }
 function write(state,previous){
  const record={schema:'aisep-commerce-state/1',revision:state.revision,namespaceHash,previous,state:structuredClone(state)};record.contentHash=hash(record);
  const file='revisions/'+randomUUID()+'.json';persist(path.join(directory,file),record);
  const temp=path.join(directory,'head.'+randomUUID()+'.tmp');persist(temp,{revision:state.revision,file,contentHash:record.contentHash});fs.renameSync(temp,headFile);
 }
 if(directory){fs.mkdirSync(path.join(directory,'revisions'),{recursive:true});if(!fs.existsSync(headFile)){if(fs.readdirSync(path.join(directory,'revisions')).length||fs.existsSync(path.join(directory,'identity.json')))error('STATE_CORRUPT');persist(path.join(directory,'identity.json'),{schema:'aisep-commerce-identity/1',namespaceHash});write(current,null);}else{if(!fs.existsSync(path.join(directory,'identity.json')))error('STATE_CORRUPT');const identity=JSON.parse(fs.readFileSync(path.join(directory,'identity.json'),'utf8'));if(identity.schema!=='aisep-commerce-identity/1')error('STATE_CORRUPT');if(identity.namespaceHash!==namespaceHash)error('CONTRACT_STALE');}load();}
 return {
  snapshot:()=>load(),
  fork:()=>createStore({seed:load(),namespaceHash}),
  enqueue(callback){const prior=queues.get(key)??Promise.resolve();const next=prior.catch(()=>{}).then(async()=>{locked=true;try{return await callback();}finally{locked=false;}});queues.set(key,next);return next;},
  commit(next,expectedRevision){if(!locked)error('TRANSACTION_REQUIRED');const before=load();if(before.revision!==expectedRevision)return false;if(next.revision!==expectedRevision+1)error('INPUT_INVALID');hash(next);
   if(directory){const head=JSON.parse(fs.readFileSync(headFile,'utf8'));write(next,{file:head.file,contentHash:head.contentHash});}else current=structuredClone(next);return true;
  },
  durability:directory?'local-filesystem-single-process':'private-memory-single-process'
 };
}
