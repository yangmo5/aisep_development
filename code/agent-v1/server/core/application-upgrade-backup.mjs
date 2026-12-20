// Capture the last stopped revision's real SQLite data, including committed WAL
// pages. Verification of an empty engineering database cannot replace this copy.
import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync,backup} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {recordExtensions} from './record-extensions.mjs';
import {expectedApplicationSchema,observeApplicationSchemaDatabase} from './application-web-sqlite-schema.mjs';

async function digest(file){
  const hash=createHash('sha256');
  for await(const chunk of fs.createReadStream(file))hash.update(chunk);
  return hash.digest('hex');
}
function unused(file){
  for(const suffix of ['','-wal','-shm','-journal']){
    if(fs.lstatSync(file+suffix,{throwIfNoEntry:false}))throw Error('Use an unused destination without SQLite sidecars.');
  }
}
async function copyCommitted(database,filename,expected){
  unused(filename);
  const db=new DatabaseSync(database,{readOnly:true,allowExtension:false});
  try{await backup(db,filename);}finally{db.close();}
  observeApplicationSchemaDatabase(filename,expected);
}

// This observation applies only to the native one-level workspace. Do not infer
// application semantics from unrelated tables or use displayed names as keys.
export function decideUpgrade({hasOldData,sourceChanged,ambiguousOwner,brokenLinks,rehearsed,restored}={}){
  if(typeof hasOldData!=='boolean'||typeof sourceChanged!=='boolean')return 'inspect-originals';
  if(sourceChanged)return 'refresh-copy';
  if(!hasOldData)return 'fresh-install-check';
  if(ambiguousOwner!==false||brokenLinks!==false)return 'inspect-originals';
  if(rehearsed!==true||restored!==true)return 'rehearse-and-restore';
  return 'ready-for-existing-review';
}
const failures={
  DEPLOYMENT_ROLE_UNRESOLVED:'An installed account uses a role not included in this revision.',
  DEPLOYMENT_OWNER_UNRESOLVED:'An existing record has no matching author account.',
  DEPLOYMENT_LINK_UNRESOLVED:'Existing records have missing or duplicate keys or invalid links.',
  DEPLOYMENT_SOURCE_UPDATED:'The installed data changed. Retry with a new copy.',
  DEPLOYMENT_REHEARSAL_CHANGED_DATA:'The candidate changed existing accounts or records on the rehearsal copy.'
};
export function upgradeIssue(code){return Object.hasOwn(failures,code)?{code,message:failures[code]}:null;}
function reject(code){throw Object.assign(new Error(failures[code]),{code});}
const key=value=>typeof value==='string'&&value.trim().length>0;
// The adopted HTTP operation schema also covers a table where every old
// record lacks the field. Do not require authors for untracked lists.
export function observeWorkspace(database,queries=[]){return observeRows(database,queries,[]);}
function observeRows(database,queries,extensions,roles){
  const attributed=new Set(queries.flatMap(q=>{
    const n=/^query\.work\.q(\d+)$/u.exec(q.operationId)?.[1];
    return n&&q.responseSchema?.properties?.rows?.items?.required?.includes('author')?[n]:[];
  }));
  const db=new DatabaseSync(database,{readOnly:true,allowExtension:false});
  try{
    db.exec('BEGIN');
    const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all().map(t=>t.name);
    if(!tables.includes('entity_work_r0'))return null;
    const accounts=new Set(),parents=new Set(),hash=createHash('sha256');let records=0,links=0;
    const add=value=>hash.update(JSON.stringify(value)+'\n');
    if(tables.includes('aisep_auth_users')){
      for(const row of db.prepare('SELECT user_id, username, role_ids_json, disabled FROM aisep_auth_users ORDER BY user_id').iterate()){
        if(!key(row.user_id)||accounts.has(row.user_id))reject('DEPLOYMENT_OWNER_UNRESOLVED');
        if(roles){
          let ids;try{ids=JSON.parse(row.role_ids_json);}catch{reject('DEPLOYMENT_ROLE_UNRESOLVED');}
          if(!Array.isArray(ids)||ids.some(id=>!roles.has(id)))reject('DEPLOYMENT_ROLE_UNRESOLVED');
        }
        accounts.add(row.user_id);add(['account',row]);
      }
    }
    for(const table of tables){
      const n=/^entity_work_r(0|[1-9]\d*)$/u.exec(table)?.[1];if(n===undefined)continue;
      const root=n==='0',ids=root?parents:new Set();let authors=0;
      for(const row of db.prepare(`SELECT row_id,field_work_rows${n} AS items FROM ${table} ORDER BY row_id`).iterate()){
        let items;try{items=JSON.parse(row.items);}catch{reject('DEPLOYMENT_LINK_UNRESOLVED');}
        if(!Array.isArray(items))reject('DEPLOYMENT_LINK_UNRESOLVED');
        // Construct the expected post-upgrade state from the OLD snapshot.
        // Never drop fields from the candidate or use it to choose defaults.
        const change=extensions.find(e=>e.store==='field.work.rows'+n);
        const expected=change?items.map(item=>{
          if(!item||Object.keys(item).length!==change.previousKeys.length||!change.previousKeys.every(k=>Object.hasOwn(item,k))||
              Object.keys(change.defaults).some(k=>Object.hasOwn(item,k)))reject('DEPLOYMENT_REHEARSAL_CHANGED_DATA');
          return {...item,...change.defaults};
        }):items;
        add([table,row.row_id,expected]);
        for(const item of items){
          if(!key(item?.id)||ids.has(item.id))reject('DEPLOYMENT_LINK_UNRESOLVED');
          if(Object.hasOwn(item,'author')){if(!accounts.has(item.author))reject('DEPLOYMENT_OWNER_UNRESOLVED');authors++;}
          if(!root){if(!parents.has(item.parentId))reject('DEPLOYMENT_LINK_UNRESOLVED');links++;}
          ids.add(item.id);records++;
        }
      }
      if((authors||attributed.has(n))&&authors!==ids.size)reject('DEPLOYMENT_OWNER_UNRESOLVED');
    }
    return {accounts:accounts.size,records,links,hasOldData:Boolean(accounts.size||records),digest:hash.digest('hex')};
  }finally{db.close();}
}

// Compare full account records inside SQLite. Only one bit is returned. No
// private fields or session data are fetched by the application or logged.
function sameAccounts(original,candidate){
  const db=new DatabaseSync(original,{readOnly:true,allowExtension:false});
  try{
    if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='aisep_auth_users'").get())return true;
    db.exec('PRAGMA query_only=ON');db.prepare('ATTACH DATABASE ? AS other').run(candidate);
    return db.prepare(`SELECT NOT EXISTS(SELECT * FROM main.aisep_auth_users EXCEPT SELECT * FROM other.aisep_auth_users)
      AND NOT EXISTS(SELECT * FROM other.aisep_auth_users EXCEPT SELECT * FROM main.aisep_auth_users) AS match`).get().match===1;
  }finally{db.close();}
}
function cleanup(parent,work){
  if(fs.realpathSync(work)!==work||path.dirname(work)!==parent)throw Error('The upgrade trial directory changed.');
  fs.rmSync(work,{recursive:true,maxRetries:3});
}
// The rehearsal never becomes the deployed database. The running app can still
// commit changes, so take a fresh final backup after the actual writer stops.
export async function rehearseUpgrade({database,liveDatabase=database,schemaSql,directory,filename=path.basename(database),queries=[],models},start){
  if(!filename||filename==='.'||filename==='..'||path.basename(filename)!==filename)throw Error('Invalid rehearsal database name.');
  const expected=expectedApplicationSchema(schemaSql);
  fs.mkdirSync(directory,{recursive:true});
  const parent=fs.realpathSync(directory),work=fs.mkdtempSync(path.join(parent,'preview-'));
  const copy=path.join(work,filename);let original;
  try{
    original=fs.mkdtempSync(path.join(parent,'baseline-'));
    const snapshot=path.join(original,path.basename(database));
    await copyCommitted(database,snapshot,expected);
    const roles=models?.next?.roles;
    const workspace=observeRows(snapshot,queries,[],roles&&new Set(roles.map(role=>role.id)));
    const extensions=workspace?recordExtensions(models?.previous,models?.next).filter(e=>/^field\.work\.rows\d+$/u.test(e.store)&&
      Object.values(e.defaults).every(value=>typeof value==='boolean')):[];
    const projected=extensions.length?observeRows(snapshot,queries,extensions):workspace;
    // Exercise the actual recovery path before the new binary opens this copy.
    await restoreUpgradeCopy({schema:'aisep-upgrade-backup/1',path:snapshot,bytes:fs.statSync(snapshot).size,sha256:await digest(snapshot)},copy);
    await start(work);
    observeApplicationSchemaDatabase(copy,expected);
    const db=new DatabaseSync(copy,{readOnly:true,allowExtension:false});
    try{if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('Upgrade trial failed SQLite integrity checks.');}
    finally{db.close();}
    if(!workspace)return {workspace:null};
    if(observeWorkspace(copy,queries)?.digest!==projected.digest||!sameAccounts(snapshot,copy))reject('DEPLOYMENT_REHEARSAL_CHANGED_DATA');
    const sourceChanged=observeWorkspace(liveDatabase,queries)?.digest!==workspace.digest||!sameAccounts(snapshot,liveDatabase);
    const action=decideUpgrade({hasOldData:workspace.hasOldData,sourceChanged,ambiguousOwner:false,brokenLinks:false,rehearsed:true,restored:true});
    if(action==='refresh-copy')reject('DEPLOYMENT_SOURCE_UPDATED');
    return {workspace,action,restoredCopy:true,...(extensions.length?{
      appended:extensions.map(e=>({store:e.store,columns:Object.keys(e.defaults)}))}:{})};
  }finally{
    try{if(original)cleanup(parent,original);}finally{cleanup(parent,work);}
  }
}
export async function createUpgradeBackup({database,schemaSql,directory,operationId,from,to}){
  if(!/^[0-9a-f-]{36}$/u.test(operationId))throw Error('Invalid upgrade ID.');
  const expected=expectedApplicationSchema(schemaSql);
  observeApplicationSchemaDatabase(database,expected);
  fs.mkdirSync(directory,{recursive:true});
  const filename=path.join(directory,operationId+'.sqlite');
  await copyCommitted(database,filename,expected);
  const receipt={schema:'aisep-upgrade-backup/1',from,to,path:filename,createdAt:new Date().toISOString(),
    bytes:fs.statSync(filename).size,sha256:await digest(filename)};
  const parent=fs.realpathSync(directory),probe=fs.mkdtempSync(path.join(parent,'restore-'));
  try{
    const recovered=await restoreUpgradeCopy(receipt,path.join(probe,'restored.sqlite'));
    observeApplicationSchemaDatabase(recovered.path,expected);
    receipt.restoredCopy=true;
  }finally{cleanup(parent,probe);}
  fs.writeFileSync(path.join(directory,operationId+'.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
  return receipt;
}
// Recovery is intentionally a separate copy. Existing data is never overwritten.
export async function restoreUpgradeCopy(receipt,destination){
  unused(destination);
  if(receipt?.schema!=='aisep-upgrade-backup/1'||fs.statSync(receipt.path).size!==receipt.bytes||
    await digest(receipt.path)!==receipt.sha256)throw Error('The backup does not match the saved receipt.');
  fs.copyFileSync(receipt.path,destination,fs.constants.COPYFILE_EXCL);
  if(await digest(destination)!==receipt.sha256)throw Error('The recovered copy changed during restoration.');
  const db=new DatabaseSync(destination,{readOnly:true,allowExtension:false});
  try{if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('The recovered database failed SQLite integrity checks.');}
  finally{db.close();}
  return {path:destination,sha256:receipt.sha256,bytes:receipt.bytes};
}
