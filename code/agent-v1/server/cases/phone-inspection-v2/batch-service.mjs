import {mkdir,readFile,readdir,realpath,lstat,writeFile,link,unlink,rename} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {canonicalHash} from '../../requirements/identity.mjs';
import {plain,text,safeId,fail,jsonData} from './evidence-contract.mjs';

const BATCH_SCHEMA='galaxy-inspection-batch/1';
const PROJECTION_SCHEMA='galaxy-inspection-batch-projection/1';
const batchId=()=>`GALB-${randomUUID()}`;
const validName=value=>text(value,180);
const closed=(value,keys)=>plain(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const validBatchId=value=>typeof value==='string'&&/^GALB-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u.test(value);

export async function createInspectionBatchService({dataRoot,getInspection}={}){
 if(typeof dataRoot!=='string'||!dataRoot.trim())throw fail('DATA_ROOT_REQUIRED','An explicit inspection data directory is required.');
 if(typeof getInspection!=='function')throw fail('BATCH_INSPECTION_READER_REQUIRED','The batch service needs the trusted inspection projection reader.');
 const root=path.resolve(dataRoot),directory=path.join(root,'batches');await mkdir(directory,{recursive:true});
 const realRoot=await realpath(root),realDirectory=await realpath(directory);
 if(realDirectory!==path.join(realRoot,'batches')||(await lstat(directory)).isSymbolicLink())throw fail('BATCH_STORE_INVALID','The batch store must be a regular directory beneath the inspection data root.');

 async function save(file,value){
  const temporary=path.join(path.dirname(file),'.pending-'+randomUUID());
  try{await writeFile(temporary,JSON.stringify(jsonData(value),null,2)+'\n',{flag:'wx'});await link(temporary,file);}finally{await unlink(temporary).catch(error=>{if(error.code!=='ENOENT')throw error;});}
 }
 async function read(batchIdValue){
  if(!validBatchId(batchIdValue))throw fail('BATCH_NOT_FOUND','The inspection batch does not exist.');
  const location=path.join(directory,batchIdValue);
  try{const info=await lstat(location),actual=await realpath(location);if(info.isSymbolicLink()||!info.isDirectory()||!actual.startsWith(realDirectory+path.sep))throw fail('BATCH_CORRUPT','The saved batch directory is invalid.');}
  catch(error){if(error.code==='ENOENT')throw fail('BATCH_NOT_FOUND','The inspection batch does not exist.');throw error;}
  let record;try{const file=path.join(location,'batch.json'),info=await lstat(file);if(info.isSymbolicLink()||!info.isFile()||info.size>1024*1024)throw fail('BATCH_CORRUPT','The saved batch record must be a bounded regular JSON file.');record=jsonData(JSON.parse(await readFile(file,'utf8')));}catch(error){if(error.code==='ENOENT'||error.code==='JSON_DATA_INVALID'||error instanceof SyntaxError)throw fail('BATCH_CORRUPT','The saved batch record is missing or unreadable.');throw error;}
  if(!closed(record,['schema','batchId','name','createdAt','members','recordHash']))throw fail('BATCH_CORRUPT','The saved batch record has an invalid shape.');
  const {recordHash,...core}=record;
  if(record.schema!==BATCH_SCHEMA||record.batchId!==batchIdValue||recordHash!==canonicalHash(core)||!validName(record.name)||typeof record.createdAt!=='string'||!Number.isFinite(Date.parse(record.createdAt))||new Date(record.createdAt).toISOString()!==record.createdAt||!Array.isArray(record.members)||record.members.length<2||record.members.length>100||record.members.some((member,index)=>!closed(member,['memberId','inspectionId','deviceId'])||member.memberId!==`member-${String(index+1).padStart(3,'0')}`||!safeId(member.inspectionId)||!validName(member.deviceId))||new Set(record.members.map(member=>member.inspectionId)).size!==record.members.length)throw fail('BATCH_CORRUPT','The saved batch membership failed integrity validation.');
  return record;
 }
 async function summarize(record){
  const members=[];
  for(const saved of record.members){
   const inspection=await getInspection({inspectionId:saved.inspectionId});
   if(inspection.deviceId!==saved.deviceId)throw fail('BATCH_MEMBERSHIP_CHANGED','A member no longer matches its recorded device identity.');
   const reports=inspection.reports.filter(report=>report.revision===inspection.revision).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
   const eligible=inspection.report.ok===true&&inspection.report.status==='ready'&&!inspection.busy;
   const report=eligible?(reports[0]??null):null,status=report?'delivered':eligible?'ready':'pending';
   members.push({memberId:saved.memberId,inspectionId:saved.inspectionId,deviceId:saved.deviceId,revision:inspection.revision,status,alpha:inspection.grade.status==='available'?inspection.grade.alpha:null,blockers:status==='pending'?[...new Set([...(inspection.busy?['inspection_busy']:[]),...(inspection.report.blockers??[])])]:[],report});
  }
  const counts={total:members.length,delivered:members.filter(member=>member.status==='delivered').length,ready:members.filter(member=>member.status==='ready').length,pending:members.filter(member=>member.status==='pending').length};
  const status=counts.delivered===counts.total?'completed':counts.delivered>0?'partially_delivered':'pending';
  const core={schema:PROJECTION_SCHEMA,batchId:record.batchId,name:record.name,createdAt:record.createdAt,membershipHash:record.recordHash,status,counts,members};
  return {...core,summaryHash:canonicalHash(core)};
 }
 async function createBatch({name,inspectionIds}={}){
  if(!validName(name)||!Array.isArray(inspectionIds)||inspectionIds.length<2||inspectionIds.length>100||inspectionIds.some(id=>!safeId(id))||new Set(inspectionIds).size!==inspectionIds.length)throw fail('BATCH_MEMBERS_INVALID','A batch requires a name and 2 to 100 distinct existing inspections.');
  const members=[];
  for(const [index,id] of inspectionIds.entries()){
   const inspection=await getInspection({inspectionId:id});
   members.push({memberId:`member-${String(index+1).padStart(3,'0')}`,inspectionId:id,deviceId:inspection.deviceId});
  }
  const id=batchId(),createdAt=new Date().toISOString(),core={schema:BATCH_SCHEMA,batchId:id,name,createdAt,members},record={...core,recordHash:canonicalHash(core)},location=path.join(directory,id),pending=path.join(directory,'.pending-'+id);
  await mkdir(pending);await save(path.join(pending,'batch.json'),record);await rename(pending,location);
  return summarize(record);
 }
 async function getBatch({batchId:id}={}){return summarize(await read(id));}
 async function listBatches(){
  const entries=await readdir(directory,{withFileTypes:true}),batches=[];
  for(const entry of entries){if(entry.name.startsWith('GALB-')){if(!entry.isDirectory())throw fail('BATCH_CORRUPT','A batch entry is not a regular directory.');batches.push(await getBatch({batchId:entry.name}));}}
  return batches.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||a.batchId.localeCompare(b.batchId));
 }
 return Object.freeze({createBatch,getBatch,listBatches});
}
