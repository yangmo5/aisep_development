// Copyable SQLite persistence dependency. Business decisions and authenticated
// reviewer identity belong to the application; this module never classifies.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {mkdir,readFile,readdir,lstat,realpath} from 'node:fs/promises';
import path from 'node:path';

const SCHEMA='galaxy-sqlite-storage/1';
const KINDS=new Set(['evidence','evidence_outcome','image','image_outcome','assessment_attempt','note','grade','grade_failure','report','observation_archive']);
const immutableTables=['inspections','review_snapshots','artifacts','originals','batches','batch_members','request_receipts','http_receipts','legacy_imports','legacy_files','schema_migrations'];
const fail=(code,message)=>Object.assign(new Error(message),{code});
const sha=value=>createHash('sha256').update(value).digest('hex');
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/u.test(value);
const safeId=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,179}$/u.test(value)&&!value.split(/[.:-]/u).some(part=>['__proto__','prototype','constructor'].includes(part));
const text=(value,max=4000)=>typeof value==='string'&&value.trim().length>0&&value.length<=max&&!value.includes('\0');
function json(value){
 const active=new Set();
 function visit(item){
  if(item===null||typeof item==='string'||typeof item==='boolean'||typeof item==='number'&&Number.isFinite(item))return;
  if(!item||typeof item!=='object'||active.has(item)||(!Array.isArray(item)&&![Object.prototype,null].includes(Object.getPrototypeOf(item)))||Object.getOwnPropertySymbols(item).length)throw fail('STORAGE_INPUT_INVALID','Storage accepts finite acyclic plain JSON only.');
  active.add(item);const descriptors=Object.getOwnPropertyDescriptors(item),keys=Object.keys(descriptors).filter(key=>!Array.isArray(item)||key!=='length');
  if(Array.isArray(item)&&(keys.length!==item.length||keys.some((key,index)=>key!==String(index))))throw fail('STORAGE_INPUT_INVALID','JSON arrays must be dense.');
  for(const key of keys){const descriptor=descriptors[key];if(['__proto__','prototype','constructor'].includes(key)||!descriptor.enumerable||!Object.hasOwn(descriptor,'value'))throw fail('STORAGE_INPUT_INVALID','Unsupported JSON property.');visit(descriptor.value);}active.delete(item);
 }
 visit(value);const serialized=JSON.stringify(value);if(Buffer.byteLength(serialized)>12*1024*1024)throw fail('STORAGE_INPUT_INVALID','A JSON record exceeds the storage limit.');return JSON.parse(serialized);
}
function canonical(value){if(value===null||typeof value!=='object')return JSON.stringify(value);if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}';}
const digest=value=>sha(canonical(value));
function verified(serialized,expectedHash){let value;try{value=json(JSON.parse(serialized));}catch{throw fail('STORAGE_CORRUPT','A saved JSON record is invalid.');}if(digest(value)!==expectedHash)throw fail('STORAGE_CORRUPT','A saved record does not match its content hash.');return value;}
function requireReview(state,metadata,{revision}={}){
 const value=json(state);if(!value||value.inspectionId!==metadata.inspectionId||value.deviceId!==metadata.deviceId||!Number.isSafeInteger(value.revision)||value.revision<0||revision!==undefined&&value.revision!==revision)throw fail('STORAGE_REVIEW_INVALID','Review identity and revision must match the inspection.');return value;
}
function requireMetadata(input){const value=json(input);if(!value||!safeId(value.inspectionId)||!text(value.deviceId,180)||!text(value.createdAt,40)||!Number.isFinite(Date.parse(value.createdAt)))throw fail('STORAGE_INSPECTION_INVALID','Inspection metadata requires a safe identifier, original device identifier and timestamp.');return value;}
function requireArtifact(input,inspectionId){
 const value=json(input?.value);if(!KINDS.has(input.kind)||!text(input.artifactId,512)||value?.inspectionId!==undefined&&value.inspectionId!==inspectionId)throw fail('STORAGE_ARTIFACT_INVALID','Artifact kind, identity or inspection binding is invalid.');return {kind:input.kind,artifactId:input.artifactId,value};
}
function requireOriginal(input){
 if(!input||!safeId(input.imageId)||!text(input.name,512)||!['image/png','image/jpeg','image/webp','image/gif'].includes(input.type)||!(input.bytes instanceof Uint8Array))throw fail('STORAGE_ORIGINAL_INVALID','An original needs a safe image identifier, name, image MIME type and bytes.');
 const bytes=Buffer.from(input.bytes);if(bytes.length<1||bytes.length>20*1024*1024||!hash(input.sha256)||sha(bytes)!==input.sha256)throw fail('STORAGE_ORIGINAL_INVALID','Original bytes must match their declared SHA-256 and size limit.');return {imageId:input.imageId,name:input.name,type:input.type,bytes,sha256:input.sha256};
}
function requireHttpContext(input,{withResponse=false}={}){
 const scopeText=(value,max)=>text(value,max)&&!/[\u0000-\u001f\u007f]/u.test(value);
 if(!input||!scopeText(input.actorId,180)||!['POST','PUT','PATCH','DELETE'].includes(input.method)||!scopeText(input.route,2000)||!input.route.startsWith('/')||!scopeText(input.key,200)||!hash(input.requestFingerprint))throw fail('STORAGE_HTTP_RECEIPT_INVALID','An HTTP receipt requires authenticated actor, method, route, key and exact request fingerprint.');
 const context={actorId:input.actorId,method:input.method,route:input.route,key:input.key,requestFingerprint:input.requestFingerprint};
 if(withResponse){const response=json(input.response);if(!response||!Number.isSafeInteger(response.status)||response.status<200||response.status>599||!Object.hasOwn(response,'body')||Object.keys(response).some(key=>!['status','body'].includes(key)))throw fail('STORAGE_HTTP_RECEIPT_INVALID','An HTTP response requires a status from 200 to 599 and a finite JSON body.');context.response=response;}
 return context;
}

export async function openGalaxyDatabase({databasePath}={}){
 if(typeof databasePath!=='string'||!databasePath.trim())throw fail('STORAGE_PATH_REQUIRED','An explicit persistent SQLite filename is required.');
 const filename=path.resolve(databasePath);await mkdir(path.dirname(filename),{recursive:true});
 try{const info=await lstat(filename);if(info.isSymbolicLink()||!info.isFile())throw fail('STORAGE_PATH_INVALID','The database must be a regular file.');}catch(error){if(error.code!=='ENOENT')throw error;}
 const migrations=await Promise.all(['001-initial.sql','002-legacy-file-archive.sql','003-http-receipts.sql'].map(async(name,index)=>({version:index+1,name,sql:await readFile(new URL('./migrations/'+name,import.meta.url),'utf8')})));
 const pins=migrations.map(({version,name,sql})=>({version,name,sha256:sha(sql)}));const contract=Object.freeze({schema:SCHEMA,schemaVersion:3,migrations:Object.freeze(pins.map(Object.freeze)),contractHash:digest({schema:SCHEMA,schemaVersion:3,migrations:pins})});
 const db=new DatabaseSync(filename,{timeout:5000});let closed=false;
 function transaction(action){
  try{db.exec('BEGIN IMMEDIATE');try{const result=action();db.exec('COMMIT');return result;}catch(error){db.exec('ROLLBACK');throw error;}}
  catch(error){if(error.errcode===5||error.errcode===6||/database is (?:locked|busy)/iu.test(error.message))throw fail('STORAGE_BUSY','Another database writer is in progress.');throw error;}
 }
 try{
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
  transaction(()=>{
   db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY CHECK(version>0), name TEXT NOT NULL UNIQUE, sha256 TEXT NOT NULL CHECK(length(sha256)=64)) STRICT;');
   const applied=db.prepare('SELECT version,name,sha256 FROM schema_migrations ORDER BY version').all();
   const userVersion=db.prepare('PRAGMA user_version').get().user_version;if(userVersion>contract.schemaVersion||userVersion!==0&&userVersion!==(applied.at(-1)?.version??0)||applied.some((row,index)=>row.version!==index+1))throw fail('STORAGE_MIGRATION_MISMATCH','The database schema version is unsupported or inconsistent.');
   for(const row of applied){const pin=pins.find(item=>item.version===row.version);if(!pin||pin.name!==row.name||pin.sha256!==row.sha256)throw fail('STORAGE_MIGRATION_MISMATCH','The database migration history differs from the pinned SQL sources.');}
   for(const migration of migrations){if(applied.some(row=>row.version===migration.version))continue;db.exec(migration.sql);db.prepare('INSERT INTO schema_migrations(version,name,sha256) VALUES (?,?,?)').run(migration.version,migration.name,sha(migration.sql));}
   for(const table of immutableTables)for(const operation of ['UPDATE','DELETE'])db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_${operation.toLowerCase()}_immutable BEFORE ${operation} ON ${table} BEGIN SELECT RAISE(ABORT,'immutable storage record'); END;`);
   db.exec('PRAGMA user_version=3');
  });
 }catch(error){db.close();throw error;}
 const stored=(table,keyColumns,keyValues,jsonColumn,hashColumn)=>{const row=db.prepare(`SELECT ${jsonColumn},${hashColumn} FROM ${table} WHERE ${keyColumns.map(key=>key+'=?').join(' AND ')}`).get(...keyValues);return row?verified(row[jsonColumn],row[hashColumn]):null;};
 function insertJson(table,keyColumns,keyValues,jsonColumn,hashColumn,value){
  const existing=stored(table,keyColumns,keyValues,jsonColumn,hashColumn);if(existing!==null){if(digest(existing)!==digest(value))throw fail('STORAGE_RECORD_CONFLICT','An immutable record identity already holds different content.');return false;}
  const columns=[...keyColumns,jsonColumn,hashColumn];db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`).run(...keyValues,JSON.stringify(value),digest(value));return true;
 }
 function loadHttpReceipt(context){
  const row=db.prepare('SELECT request_fingerprint,response_json,response_hash,result_json,result_hash FROM http_receipts WHERE actor_id=? AND method=? AND route=? AND idempotency_key=?').get(context.actorId,context.method,context.route,context.key);
  if(row&&row.request_fingerprint!==context.requestFingerprint)throw fail('STORAGE_HTTP_RECEIPT_CONFLICT','The idempotency key already belongs to a different request.');return row??null;
 }
 function getHttpReceipt(input={}){const row=loadHttpReceipt(requireHttpContext(input));return row?verified(row.response_json,row.response_hash):null;}
 function withHttpReceipt(input,action){
  if(input===undefined)return transaction(action);const context=requireHttpContext(input,{withResponse:true});
  return transaction(()=>{
   const saved=loadHttpReceipt(context);if(saved){verified(saved.response_json,saved.response_hash);return verified(saved.result_json,saved.result_hash);}
   const result=action();db.prepare('INSERT INTO http_receipts(actor_id,method,route,idempotency_key,request_fingerprint,response_json,response_hash,result_json,result_hash) VALUES (?,?,?,?,?,?,?,?,?)').run(context.actorId,context.method,context.route,context.key,context.requestFingerprint,JSON.stringify(context.response),digest(context.response),JSON.stringify(result),digest(result));return result;
  });
 }
 function getInspectionMetadata(inspectionId){if(!safeId(inspectionId))throw fail('INSPECTION_NOT_FOUND','The inspection does not exist.');const value=stored('inspections',['inspection_id'],[inspectionId],'metadata_json','metadata_hash');if(!value)throw fail('INSPECTION_NOT_FOUND','The inspection does not exist.');return value;}
 function insertInspection(metadata){
  const existing=stored('inspections',['inspection_id'],[metadata.inspectionId],'metadata_json','metadata_hash');if(existing){if(digest(existing)!==digest(metadata))throw fail('STORAGE_RECORD_CONFLICT','Inspection metadata cannot be replaced.');return false;}
  db.prepare('INSERT INTO inspections(inspection_id,device_id,created_at,metadata_json,metadata_hash) VALUES (?,?,?,?,?)').run(metadata.inspectionId,metadata.deviceId,metadata.createdAt,JSON.stringify(metadata),digest(metadata));return true;
 }
 function insertReview(state){return insertJson('review_snapshots',['inspection_id','revision'],[state.inspectionId,state.revision],'state_json','state_hash',state);}
 function readReview({inspectionId,revision}={}){
  getInspectionMetadata(inspectionId);const actual=revision??db.prepare('SELECT revision FROM review_heads WHERE inspection_id=?').get(inspectionId)?.revision;
  if(!Number.isSafeInteger(actual)||actual<0)throw fail('REVIEW_SESSION_NOT_FOUND','The review snapshot does not exist.');
  const state=stored('review_snapshots',['inspection_id','revision'],[inspectionId,actual],'state_json','state_hash');if(!state)throw fail('REVIEW_SESSION_NOT_FOUND','The review snapshot does not exist.');return state;
 }
 function createInspection({metadata:input,initialReview,httpReceipt}={}){
  return withHttpReceipt(httpReceipt,()=>{const metadata=requireMetadata(input),state=requireReview(initialReview,metadata,{revision:0});insertInspection(metadata);insertReview(state);db.prepare('INSERT INTO review_heads(inspection_id,revision) VALUES (?,0) ON CONFLICT(inspection_id) DO NOTHING').run(metadata.inspectionId);return state;});
 }
 function insertArtifact(inspectionId,item){return insertJson('artifacts',['inspection_id','kind','artifact_id'],[inspectionId,item.kind,item.artifactId],'value_json','value_hash',item.value);}
 function insertOriginal(inspectionId,item){
  const existing=db.prepare('SELECT name,mime_type,bytes,sha256 FROM originals WHERE inspection_id=? AND image_id=?').get(inspectionId,item.imageId);
  if(existing){if(existing.name!==item.name||existing.mime_type!==item.type||existing.sha256!==item.sha256||sha(existing.bytes)!==item.sha256)throw fail('STORAGE_RECORD_CONFLICT','An immutable image identity already holds different bytes or metadata.');return false;}
  db.prepare('INSERT INTO originals(inspection_id,image_id,name,mime_type,bytes,sha256) VALUES (?,?,?,?,?,?)').run(inspectionId,item.imageId,item.name,item.type,item.bytes,item.sha256);return true;
 }
 function commitInspection(input={}){
  return withHttpReceipt(input.httpReceipt,()=>{
  const metadata=getInspectionMetadata(input.inspectionId);if(!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0||!safeId(input.operationId))throw fail('STORAGE_OPERATION_INVALID','A commit requires an expected revision and stable operation identifier.');
  const state=requireReview(input.reviewState,metadata,{revision:input.expectedRevision+1});
  if(!Array.isArray(input.artifacts??[])||!Array.isArray(input.originals??[]))throw fail('STORAGE_INPUT_INVALID','Artifacts and originals must be arrays.');
  const artifacts=(input.artifacts??[]).map(item=>requireArtifact(item,input.inspectionId)),originals=(input.originals??[]).map(requireOriginal),result=json(input.receipt??state);
  const requestHash=digest({inspectionId:input.inspectionId,expectedRevision:input.expectedRevision,reviewState:state,artifacts,originals:originals.map(({bytes,...item})=>item),result});
   const receipt=db.prepare('SELECT request_hash,result_json,result_hash FROM request_receipts WHERE inspection_id=? AND operation_id=?').get(input.inspectionId,input.operationId);
   if(receipt){if(receipt.request_hash!==requestHash)throw fail('STORAGE_OPERATION_CONFLICT','The operation identifier was already used for different input.');return verified(receipt.result_json,receipt.result_hash);}
   const current=readReview({inspectionId:input.inspectionId});if(current.revision!==input.expectedRevision)throw fail('STALE_REVIEW_REVISION','Reload the inspection before committing this operation.');
   for(const artifact of artifacts)insertArtifact(input.inspectionId,artifact);for(const original of originals)insertOriginal(input.inspectionId,original);insertReview(state);
   const changed=db.prepare('UPDATE review_heads SET revision=? WHERE inspection_id=? AND revision=?').run(state.revision,input.inspectionId,input.expectedRevision);if(changed.changes!==1)throw fail('STALE_REVIEW_REVISION','The inspection changed before commit.');
   db.prepare('INSERT INTO request_receipts(inspection_id,operation_id,request_hash,result_revision,result_json,result_hash) VALUES (?,?,?,?,?,?)').run(input.inspectionId,input.operationId,requestHash,state.revision,JSON.stringify(result),digest(result));return result;
  });
 }
 function getArtifact({inspectionId,kind,artifactId}={}){getInspectionMetadata(inspectionId);if(!KINDS.has(kind)||!text(artifactId,512))throw fail('STORAGE_ARTIFACT_INVALID','A supported artifact identity is required.');return stored('artifacts',['inspection_id','kind','artifact_id'],[inspectionId,kind,artifactId],'value_json','value_hash');}
 function listArtifacts({inspectionId,kind}={}){getInspectionMetadata(inspectionId);if(kind!==undefined&&!KINDS.has(kind))throw fail('STORAGE_ARTIFACT_INVALID','The artifact kind is invalid.');return db.prepare(`SELECT kind,artifact_id,value_json,value_hash FROM artifacts WHERE inspection_id=?${kind===undefined?'':' AND kind=?'} ORDER BY kind,artifact_id`).all(...(kind===undefined?[inspectionId]:[inspectionId,kind])).map(row=>({kind:row.kind,artifactId:row.artifact_id,value:verified(row.value_json,row.value_hash)}));}
 function readOriginal({inspectionId,imageId}={}){getInspectionMetadata(inspectionId);const row=db.prepare('SELECT name,mime_type,bytes,sha256 FROM originals WHERE inspection_id=? AND image_id=?').get(inspectionId,imageId);if(!row)throw fail('IMAGE_NOT_FOUND','The original image does not exist.');if(sha(row.bytes)!==row.sha256)throw fail('STORAGE_CORRUPT','Original image bytes differ from their hash.');return {name:row.name,type:row.mime_type,sha256:row.sha256,bytes:Buffer.from(row.bytes)};}
 function listInspections(){return db.prepare('SELECT metadata_json,metadata_hash FROM inspections ORDER BY created_at DESC,inspection_id').all().map(row=>verified(row.metadata_json,row.metadata_hash));}
 function insertBatch(record){
  if(!safeId(record.batchId)||!text(record.name,180)||!text(record.createdAt,40)||!Array.isArray(record.members)||record.members.length<2||record.members.length>100)throw fail('STORAGE_BATCH_INVALID','A batch needs an identity, name, timestamp and 2 to 100 members.');
  if(new Set(record.members.map(item=>item.inspectionId)).size!==record.members.length||new Set(record.members.map(item=>item.memberId)).size!==record.members.length)throw fail('STORAGE_BATCH_INVALID','Batch members must be distinct.');
  for(const member of record.members){if(!safeId(member.memberId)||getInspectionMetadata(member.inspectionId).deviceId!==member.deviceId)throw fail('STORAGE_BATCH_INVALID','A batch member must retain its inspection and device identity.');}
  const existing=stored('batches',['batch_id'],[record.batchId],'record_json','record_hash');if(existing){if(digest(existing)!==digest(record))throw fail('STORAGE_RECORD_CONFLICT','A batch identity already holds different immutable membership.');return record;}
  db.prepare('INSERT INTO batches(batch_id,created_at,record_json,record_hash) VALUES (?,?,?,?)').run(record.batchId,record.createdAt,JSON.stringify(record),digest(record));
  record.members.forEach((member,index)=>db.prepare('INSERT INTO batch_members(batch_id,member_id,inspection_id,device_id,ordinal) VALUES (?,?,?,?,?)').run(record.batchId,member.memberId,member.inspectionId,member.deviceId,index));return record;
 }
 function createBatch({record,httpReceipt}={}){return withHttpReceipt(httpReceipt,()=>insertBatch(json(record)));}
 function getBatch({batchId}={}){const value=stored('batches',['batch_id'],[batchId],'record_json','record_hash');if(!value)throw fail('BATCH_NOT_FOUND','The batch does not exist.');return value;}
 function listBatches(){return db.prepare('SELECT record_json,record_hash FROM batches ORDER BY created_at DESC,batch_id').all().map(row=>verified(row.record_json,row.record_hash));}
 function getOperation({inspectionId,operationId}={}){getInspectionMetadata(inspectionId);return stored('request_receipts',['inspection_id','operation_id'],[inspectionId,operationId],'result_json','result_hash');}
 async function importLegacyJson({dataRoot}={}){
  if(typeof dataRoot!=='string'||!dataRoot.trim())throw fail('STORAGE_PATH_REQUIRED','A legacy data directory is required.');
  const requested=path.resolve(dataRoot),rootInfo=await lstat(requested);if(rootInfo.isSymbolicLink()||!rootInfo.isDirectory())throw fail('STORAGE_LEGACY_CORRUPT','The legacy root must be a regular directory.');
  const sourceRoot=await realpath(requested),files=new Map(),inspections=[],batches=[];
  const corrupt=message=>{throw fail('STORAGE_LEGACY_CORRUPT',message);};
  async function collect(relative){
   const full=path.join(sourceRoot,...relative.split('/')),info=await lstat(full);if(info.isSymbolicLink())corrupt('Legacy records cannot use symbolic links.');
   if(info.isDirectory()){for(const entry of await readdir(full,{withFileTypes:true})){if(entry.name.startsWith('.pending-'))continue;if(entry.name.endsWith('.lock'))throw fail('STORAGE_LEGACY_BUSY','Stop legacy writers before importing their records.');await collect(relative+'/'+entry.name);}return;}
   if(!info.isFile()||info.size>20*1024*1024||files.size>=100000)corrupt('A legacy record is not a bounded regular file.');const bytes=await readFile(full);if(bytes.length!==info.size)corrupt('A legacy record changed during import.');files.set(relative,{bytes,sha256:sha(bytes)});
  }
  const entries=await readdir(sourceRoot,{withFileTypes:true});
  for(const entry of entries){
   if(entry.name.startsWith('GAL2-')){if(!safeId(entry.name)||!entry.isDirectory())corrupt('A legacy inspection entry is invalid.');await collect(entry.name);inspections.push(entry.name);}
   if(entry.name==='batches'){if(!entry.isDirectory()||(await lstat(path.join(sourceRoot,'batches'))).isSymbolicLink())corrupt('The legacy batch directory is invalid.');for(const batch of await readdir(path.join(sourceRoot,'batches'),{withFileTypes:true})){if(batch.name.startsWith('.pending-'))continue;if(!batch.name.startsWith('GALB-')||!safeId(batch.name)||!batch.isDirectory())corrupt('A legacy batch entry is invalid.');await collect('batches/'+batch.name);batches.push(batch.name);}}
  }
  function parse(relative,{optional=false}={}){const entry=files.get(relative);if(!entry){if(optional)return null;corrupt('A required legacy record is missing.');}if(entry.bytes.length>12*1024*1024)corrupt('A legacy JSON record exceeds the size limit.');try{return json(JSON.parse(entry.bytes.toString('utf8')));}catch{corrupt('A legacy JSON record is invalid.');}}
  function contentHash(value,{evidence=false}={}){if(!hash(value?.recordHash))corrupt('A legacy immutable record has no valid content hash.');const {recordHash,evidenceRef,...core}=value;const expected=evidence?digest(core):digest(evidenceRef===undefined?core:{...core,evidenceRef});if(recordHash!==expected||evidence&&evidenceRef!=='sha256:'+recordHash)corrupt('A legacy immutable record differs from its content hash.');}
  const prepared=[];
  try{
   for(const inspectionId of inspections){
    const metadata=requireMetadata(parse(inspectionId+'/inspection.json'));if(metadata.schema!=='galaxy-runtime-inspection/2'||metadata.inspectionId!==inspectionId)corrupt('Legacy inspection identity is invalid.');
    const head=parse(inspectionId+'/review/head.json');if(head?.schema!=='phone-inspection-review-session/1'||!Number.isSafeInteger(head.revision)||head.revision<0||!/^snapshots\/revision-\d+-[a-f0-9-]+\.json$/u.test(head.snapshotFile??'')||!hash(head.snapshotSha256))corrupt('Legacy review head is invalid.');
    const headPath=inspectionId+'/review/'+head.snapshotFile;if(files.get(headPath)?.sha256!==head.snapshotSha256)corrupt('Legacy review head does not match its snapshot bytes.');
    const current=requireReview(parse(headPath),metadata,{revision:head.revision}),snapshots=[],artifacts=[],originals=[];
    for(const [relative] of files){
     if(!relative.startsWith(inspectionId+'/'))continue;const local=relative.slice(inspectionId.length+1),parts=local.split('/');
     if(parts[0]==='review'&&parts[1]==='snapshots'&&/^revision-\d+-[a-f0-9-]+\.json$/u.test(parts[2]??'')&&parts.length===3){const state=requireReview(parse(relative),metadata);if(state.revision<=head.revision)snapshots.push(state);continue;}
     if(parts[0]==='evidence'&&parts.length===3&&safeId(parts[1])&&['record.json','outcome.json'].includes(parts[2])){
      const value=parse(relative);if(parts[2]==='record.json'){contentHash(value,{evidence:true});if(value.recordId!==parts[1]||value.inspectionId!==inspectionId||value.deviceId!==metadata.deviceId||!['power','lcd','mechanical'].includes(value.component))corrupt('Legacy evidence lost its inspection or component binding.');}
      artifacts.push({kind:parts[2]==='record.json'?'evidence':'evidence_outcome',artifactId:parts[1],value});continue;
     }
     if(parts[0]==='images'&&parts.length===3&&safeId(parts[1])&&['metadata.json','outcome.json'].includes(parts[2])){
      const value=parse(relative);if(parts[2]==='metadata.json'){
       contentHash(value);if(value.id!==parts[1]||value.inspectionId!==inspectionId||!/^original\.(?:png|jpg|webp|gif)$/u.test(value.filename??''))corrupt('Legacy image metadata lost its original identity.');
       const source=files.get(inspectionId+'/images/'+parts[1]+'/'+value.filename);if(!source||source.sha256!==value.sha256||source.bytes.length!==value.byteLength)corrupt('Legacy image original bytes changed.');originals.push(requireOriginal({imageId:value.id,name:value.name,type:value.type,bytes:source.bytes,sha256:value.sha256}));
      }
      artifacts.push({kind:parts[2]==='metadata.json'?'image':'image_outcome',artifactId:parts[1],value});continue;
     }
     const flatKinds={attempts:'assessment_attempt',notes:'note',reports:'report',grades:parts[1]?.startsWith('failure-')?'grade_failure':'grade'};
     if(parts.length===2&&flatKinds[parts[0]]&&parts[1].endsWith('.json')){const value=parse(relative);if(value.recordHash!==undefined)contentHash(value);else if(parts[0]!=='grades'||!parts[1].startsWith('failure-'))corrupt('A legacy immutable artifact has no content hash.');if(value.inspectionId!==undefined&&value.inspectionId!==inspectionId)corrupt('A legacy artifact belongs to another inspection.');artifacts.push({kind:flatKinds[parts[0]],artifactId:parts[1],value});continue;}
     if(parts[0]==='observations'&&local.endsWith('.json'))artifacts.push({kind:'observation_archive',artifactId:parts.slice(1).join('/'),value:parse(relative)});
    }
    if(!snapshots.some(state=>state.revision===current.revision&&digest(state)===digest(current)))corrupt('The legacy current review snapshot is missing.');
    prepared.push({metadata,current,snapshots,artifacts,originals});
   }
   for(const batchId of batches){const record=parse('batches/'+batchId+'/batch.json');contentHash(record);if(record.schema!=='galaxy-inspection-batch/1'||record.batchId!==batchId)corrupt('Legacy batch identity is invalid.');}
  }catch(error){if(error.code==='STORAGE_LEGACY_CORRUPT')throw error;corrupt('Legacy metadata, review state or immutable artifacts failed validation.');}
  // Import is a snapshot of a stopped legacy store. Detect ordinary concurrent
  // edits before beginning the SQL transaction, rather than importing mixed data.
  for(const [relative,entry] of files){const full=path.join(sourceRoot,...relative.split('/')),info=await lstat(full);if(info.isSymbolicLink()||!info.isFile()||sha(await readFile(full))!==entry.sha256)corrupt('Legacy files changed while being imported.');}
  const manifestHash=digest([...files].map(([relative,entry])=>({relative,sha256:entry.sha256})).sort((a,b)=>a.relative<b.relative?-1:a.relative>b.relative?1:0));
  const summary={schema:'galaxy-legacy-import/1',sourceRoot,manifestHash,inspections:prepared.length,reviewSnapshots:prepared.reduce((sum,item)=>sum+new Set(item.snapshots.map(state=>state.revision)).size,0),artifacts:prepared.reduce((sum,item)=>sum+item.artifacts.length,0),originals:prepared.reduce((sum,item)=>sum+item.originals.length,0),batches:batches.length,files:files.size};
  return transaction(()=>{
   const imported=db.prepare('SELECT manifest_hash,summary_json FROM legacy_imports WHERE source_root=?').get(sourceRoot);if(imported){if(imported.manifest_hash!==manifestHash)throw fail('STORAGE_LEGACY_CHANGED','This legacy source was already imported with different content.');return json(JSON.parse(imported.summary_json));}
   for(const item of prepared)insertInspection(item.metadata);
   for(const item of prepared){
    for(const state of item.snapshots)insertReview(state);for(const artifact of item.artifacts)insertArtifact(item.metadata.inspectionId,artifact);for(const original of item.originals)insertOriginal(item.metadata.inspectionId,original);
    const existing=db.prepare('SELECT revision FROM review_heads WHERE inspection_id=?').get(item.metadata.inspectionId);if(existing&&existing.revision!==item.current.revision)throw fail('STORAGE_RECORD_CONFLICT','An existing database review head differs from the imported source.');if(!existing)db.prepare('INSERT INTO review_heads(inspection_id,revision) VALUES (?,?)').run(item.metadata.inspectionId,item.current.revision);
   }
   for(const batchId of batches)insertBatch(parse('batches/'+batchId+'/batch.json'));
   db.prepare('INSERT INTO legacy_imports(source_root,manifest_hash,summary_json) VALUES (?,?,?)').run(sourceRoot,manifestHash,JSON.stringify(summary));
   const insertFile=db.prepare('INSERT INTO legacy_files(source_root,relative_path,bytes,sha256) VALUES (?,?,?,?)');for(const [relative,entry] of files)insertFile.run(sourceRoot,relative,entry.bytes,entry.sha256);return summary;
  });
 }
 async function readLegacyFile({dataRoot,relativePath}={}){
  if(typeof dataRoot!=='string'||typeof relativePath!=='string')throw fail('STORAGE_PATH_REQUIRED','A legacy source and relative file path are required.');const sourceRoot=await realpath(path.resolve(dataRoot)),row=db.prepare('SELECT bytes,sha256 FROM legacy_files WHERE source_root=? AND relative_path=?').get(sourceRoot,relativePath);if(!row)throw fail('STORAGE_FILE_NOT_FOUND','The legacy file archive does not contain this path.');if(sha(row.bytes)!==row.sha256)throw fail('STORAGE_CORRUPT','Archived legacy bytes do not match their hash.');return {bytes:Buffer.from(row.bytes),sha256:row.sha256};
 }
 function close(){if(!closed){db.close();closed=true;}}
 return Object.freeze({contract,createInspection,getInspectionMetadata,listInspections,readReview,commitInspection,getArtifact,listArtifacts,readOriginal,createBatch,getBatch,listBatches,getOperation,getHttpReceipt,importLegacyJson,readLegacyFile,close});
}
