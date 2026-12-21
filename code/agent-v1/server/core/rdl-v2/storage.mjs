// An opted-in project has one authoritative SQLite store even if the executor
// switches back to legacy. Old JSON sessions are read lazily until first write.
import {existsSync,mkdirSync,linkSync,unlinkSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {relative,resolve} from 'node:path';
import {createRequire} from 'node:module';
import {spaceDir} from '../../requirements/space/space-store.mjs';
import {writeJsonAtomic} from '../../store.mjs';

const require=createRequire(import.meta.url);
const database=dir=>resolve(spaceDir(dir),'trials.sqlite');
// Existing canonical session ids are hashes of working revision, comparison
// and side. Other storage namespaces must not shadow those ids.
const sessionKey=(dir,file)=>relative(resolve(spaceDir(dir),'prototype-trials'),file).replaceAll('\\','/');
const active=new Map();
function open(path,fn,write=false){
 if(active.has(path))return fn(active.get(path));
 const {DatabaseSync}=require('node:sqlite');
 const db=new DatabaseSync(path,{readOnly:!write,timeout:4000});
 try{
  db.exec(write?'BEGIN IMMEDIATE':'BEGIN');
  active.set(path,db);
  const result=fn(db);
  if(result?.then)throw TypeError('Trial transaction must be synchronous');
  db.exec('COMMIT');return result;
 }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e;}
 finally{active.delete(path);db.close();}
}
export function configureTrialBackend(dir,mode){
 if(!['rdl-v2','legacy','kernel'].includes(mode))throw TypeError('Unknown trial backend');
 const path=database(dir);
 if(mode==='legacy'&&!existsSync(path))return;
 mkdirSync(spaceDir(dir),{recursive:true});
 const initialize=file=>open(file,db=>{
  db.exec(`CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK(id=1), mode TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, body TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS core (session TEXT, field TEXT, value TEXT NOT NULL, PRIMARY KEY(session,field));`);
  db.prepare('INSERT OR REPLACE INTO settings VALUES(1,?)').run(mode);
 },true);
 if(existsSync(path))return initialize(path);
 // Publish a closed, committed database. A concurrent initializer cannot
 // overwrite the winner's sessions. A failed setup leaves JSON authoritative.
 const pending=path+'.'+randomUUID()+'.pending';
 try{
  initialize(pending);
  try{linkSync(pending,path);}catch(e){if(e.code!=='EEXIST')throw e;initialize(path);}
 }finally{if(existsSync(pending))unlinkSync(pending);}
}
export function trialBackend(dir){
 const path=database(dir);
 return existsSync(path)?open(path,db=>db.prepare('SELECT mode FROM settings WHERE id=1').get().mode):'legacy';
}
export function withTrialTransaction(dir,fn){
 const path=database(dir);
 if(!existsSync(path))return fn();
 if(active.has(path))throw Object.assign(Error('Nested trial update'),{code:'RDL_REENTRY',status:409});
 return open(path,()=>fn(),true);
}
function state(db,key){
 return Object.fromEntries(db.prepare('SELECT field,value FROM core WHERE session=?').all(key).map(r=>[r.field,JSON.parse(r.value)]));
}
function upsert(db,key,world){
 const write=db.prepare(`INSERT INTO core VALUES(?,?,?) ON CONFLICT(session,field) DO UPDATE SET value=excluded.value WHERE value<>excluded.value`);
 for(const [field,value] of Object.entries(world))write.run(key,field,JSON.stringify(value));
}
function replaceWorld(db,key,world){
 // A reset or a replacement snapshot can remove an entire state field.
 const remove=db.prepare('DELETE FROM core WHERE session=? AND field=?');
 for(const {field} of db.prepare('SELECT field FROM core WHERE session=?').all(key)){
  if(!Object.hasOwn(world,field))remove.run(key,field);
 }
 upsert(db,key,world);
}
export function loadTrialSession(dir,file){
 const path=database(dir),key=sessionKey(dir,file);
 if(!existsSync(path))return null;
 return open(path,db=>{
  const row=db.prepare('SELECT body FROM sessions WHERE id=?').get(key);
  return row?{...JSON.parse(row.body),world:state(db,key)}:null;
 });
}
export function saveTrialSession(dir,file,record){
 const path=database(dir),key=sessionKey(dir,file);
 if(!existsSync(path))return writeJsonAtomic(file,record);
 return open(path,db=>{
  const {world,...body}=record;
  replaceWorld(db,key,world);
  db.prepare('INSERT OR REPLACE INTO sessions VALUES(?,?)').run(key,JSON.stringify(body));
 },true);
}
// Rejections may keep their private receipt, but no tentative business value.
export function stageCommand(dir,file,prior,run){
 const db=active.get(database(dir)),key=sessionKey(dir,file);
 if(!db)throw Error('Command requires an active trial transaction');
 db.exec('SAVEPOINT command');
 try{
  replaceWorld(db,key,prior);
  const outcome=run(changes=>{upsert(db,key,changes);return state(db,key);});
  if(outcome.status!=='allowed')db.exec('ROLLBACK TO command');
  return outcome;
 }catch(e){db.exec('ROLLBACK TO command');throw e;}
 finally{db.exec('RELEASE command');}
}
