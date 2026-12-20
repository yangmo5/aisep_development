import {locate} from './application.mjs';import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {createUpgradeBackup,restoreUpgradeCopy} from '../../../code/agent-v1/server/core/application-upgrade-backup.mjs';
import {revisionBuildHash} from '../../../code/agent-v1/server/engine2/workspace.mjs';
import {pathToFileURL} from 'node:url';import {DatabaseSync} from 'node:sqlite';
const [suffix,tag,start='4368',studio='4367',...selected]=process.argv.slice(2),result=[];assert.match(tag,/^[a-z0-9-]+$/);
assert.ok([start,studio].every(p=>/^\d+$/.test(p)&&Number(p)>1024&&Number(p)<65534));
const ends=selected.length?selected:['9c0f43','08b8b7'];assert.equal(new Set(ends).size,ends.length);
for(const end of ends){
 assert.match(end,/^[a-f0-9]{6}$/);
 const id=(end==='4ac0e2'?'p_20261215_':'p_20261216_')+end,{data,project,root,state,revision}=locate(suffix,id);
 const file=p=>JSON.parse(fs.readFileSync(path.join(project,p)));
 const input=file('development/development-input.json'),db=input.applicationProfile.contract.database;
 const rev=path.join(project,'revisions',revision);assert.equal(revisionBuildHash(project,revision),state.buildHash);
 const {loadWorld}=await import(pathToFileURL(path.join(rev,'application/lib/repository.mjs')).href);
 const read=full=>{const db=new DatabaseSync(full,{readOnly:true});try{return loadWorld(db)}finally{db.close()}};
 const dest=path.join(root,'standalone',id,tag);fs.mkdirSync(dest,{recursive:true});
 const database=path.join(data,db.file);const before=read(database);
 const backup=await createUpgradeBackup({database,schemaSql:db.schemaSql,directory:path.join(dest,'backups'),operationId:randomUUID(),from:revision,to:'restore-exercise'});
 const recovered=path.join(dest,'data');fs.mkdirSync(recovered);
 const receipt=await restoreUpgradeCopy(backup,path.join(recovered,db.file));assert.deepEqual(read(receipt.path),before);
 for(const dir of ['application','rdl/generated']){fs.cpSync(path.join(rev,dir),path.join(dest,dir),{recursive:true,filter:f=>!fs.lstatSync(f).isSymbolicLink()});}
 const relative=p=>path.relative(root,p);const record={id,revision,port:Number(start)+result.length,studioPort:Number(studio),buildHash:state.buildHash,status:state.status,database:relative(database),backup:relative(backup.path),recovered:relative(receipt.path),bytes:backup.bytes,sha:backup.sha256,identical:true,rows:Object.fromEntries(Object.entries(before).map(([k,v])=>[k,Array.isArray(v)?v.length:v]))};result.push(record);console.log(id,revision,record.rows);
}
fs.writeFileSync(path.join(import.meta.dirname,'backup-'+tag+'.json'),JSON.stringify(result,null,2),{flag:'wx'});
