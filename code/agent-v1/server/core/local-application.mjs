// Read-only attachment of an explicitly configured local working application.
// This projection never grants publication, deployment or business acceptance.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

const DEFAULT_CONFIGURATION=fileURLToPath(new URL('../../config/local-workspace.json',import.meta.url));
const HASH=/^[a-f0-9]{64}$/u;
const PROJECT=/^p_\d{8}_[a-f0-9]{6}$/u;
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const readJson=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const real=file=>fs.realpathSync(file);
const normalized=file=>{const value=real(file).replace(/\\/gu,'/');return process.platform==='win32'?value.toLowerCase():value;};
const matchesPath=(a,b)=>typeof a==='string'&&normalized(a)===normalized(b);
const reason=(code,message)=>({code,message});
const requireThat=(condition,code,message)=>{if(!condition)throw Object.assign(new Error(message),{code});};

export const localWorkspaceId=dataRoot=>sha256(normalized(dataRoot));

function safeUrl(value){
  if(typeof value!=='string'||!/^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}\/?$/u.test(value))return null;
  const parsed=new URL(value),port=Number(parsed.port);
  return port>=1024&&port<=65535?parsed:null;
}

function readConfiguration(dataRoot,configurationPath){
  if(configurationPath===false||configurationPath===null)return null;
  const file=path.resolve(configurationPath??DEFAULT_CONFIGURATION),base=path.dirname(file);
  let value;
  try{value=readJson(file);}catch{return null;}
  if(value?.schema!=='aisep-local-workspace/1'||typeof value.dataRoot!=='string'||!PROJECT.test(value.projectId??''))return null;
  try{if(!matchesPath(path.resolve(base,value.dataRoot),dataRoot))return null;}catch{return null;}
  return {value,base};
}

function probe(url,pathname,signal,maxBytes=2*1024*1024){
  return new Promise((resolve,reject)=>{
    const request=http.get(new URL(pathname,url),{signal,headers:{accept:pathname==='/health'?'application/json':'text/javascript'}},response=>{
      const chunks=[];let size=0;
      response.on('data',chunk=>{size+=chunk.length;if(size>maxBytes){response.destroy(new Error('Local runtime response exceeded its limit.'));return;}chunks.push(chunk);});
      response.on('error',reject);
      response.on('end',()=>resolve({status:response.statusCode,bytes:Buffer.concat(chunks)}));
    });
    request.on('error',reject);
  });
}

export function createLocalApplicationService({dataRoot,configurationPath}={}){
  const root=path.resolve(dataRoot);
  function workspace(){
    const config=readConfiguration(root,configurationPath);
    return {schema:'aisep-local-workspace-status/1',configured:Boolean(config),...(config?{
      workspaceId:localWorkspaceId(root),projectId:config.value.projectId,port:config.value.port}:{} )};
  }
  async function read(projectId){
    const base={schema:'aisep-local-application/1',projectId,configured:false,status:'missing',name:'Application',revision:null,reasons:[],certifiedDeployment:false};
    const config=readConfiguration(root,configurationPath),value=config?.value,app=value?.application;
    if(!config||value.projectId!==projectId||app?.projectId!==projectId)return base;
    const projection={...base,configured:true,name:typeof app.name==='string'?app.name:'Application',revision:app.revision??null};
    let url,packageDirectory,dataDirectory,receiptFile;
    try{
      requireThat(PROJECT.test(projectId),'LOCAL_APPLICATION_CONFIGURATION_INVALID','The configured project identity is invalid.');
      url=safeUrl(app.url);
      requireThat(url&&/^rev_\d+$/u.test(app.revision??'')&&[app.inputHash,app.buildHash,app.profileHash].every(hash=>HASH.test(hash??'')),
        'LOCAL_APPLICATION_CONFIGURATION_INVALID','The local application URL or source identity is invalid.');
      requireThat(['packageDirectory','dataDirectory','receiptFile'].every(key=>typeof app[key]==='string'&&app[key]),
        'LOCAL_APPLICATION_CONFIGURATION_INVALID','The local application paths are not configured.');
      packageDirectory=real(path.resolve(config.base,app.packageDirectory));dataDirectory=real(path.resolve(config.base,app.dataDirectory));
      receiptFile=path.resolve(config.base,app.receiptFile);
    }catch{return {...projection,status:'unavailable',reasons:[reason('LOCAL_APPLICATION_CONFIGURATION_INVALID','The configured local application is unavailable.')]};}
    try{
      const projectDirectory=path.join(root,'projects',projectId),project=readJson(path.join(projectDirectory,'project.json'));
      const metadata=readJson(path.join(projectDirectory,'revisions',app.revision,'meta.json'));
      const inputBytes=fs.readFileSync(path.join(projectDirectory,'development/development-input.json')),input=JSON.parse(inputBytes);
      requireThat(project.id===projectId&&project.previewRevision===app.revision&&project.previewBuildHash===app.buildHash&&metadata.revision===app.revision&&metadata.buildHash===app.buildHash,
        'LOCAL_APPLICATION_SOURCE_STALE','The local application belongs to an earlier publication.');
      requireThat(project.rdlMode?.developmentInputHash===sha256(inputBytes)&&input.inputHash===app.inputHash&&input.applicationProfile?.profileHash===app.profileHash
        &&same(project.rdlMode?.packageIdentity,input.packageIdentity),'LOCAL_APPLICATION_SOURCE_STALE','The adopted application input changed.');
      const sourceContract=readJson(path.join(projectDirectory,'revisions',app.revision,'application/native-contract.json'));
      const localContract=readJson(path.join(packageDirectory,'application/native-contract.json'));
      requireThat(sourceContract.schema==='aisep-generated-application-native-contract/1'&&same(localContract,sourceContract)
        &&sourceContract.specHash===input.packageIdentity?.specHash&&same(sourceContract.packageIdentity,input.packageIdentity),
        'LOCAL_APPLICATION_SOURCE_STALE','The local application native contract no longer matches its source publication.');
      if(typeof app.name!=='string')projection.name=project.title||'Application';
    }catch{return {...projection,status:'stale',reasons:[reason('LOCAL_APPLICATION_SOURCE_STALE','The local application does not match the current saved publication and adopted input.')]};}
    try{
      const receipt=readJson(receiptFile);
      requireThat(receipt.schema==='aisep-local-configured-mutable-runtime/1'&&safeUrl(receipt.url)?.href===url.href&&receipt.modelConfigured===true
        &&matchesPath(receipt.packageDirectory,packageDirectory)&&matchesPath(receipt.dataDirectory,dataDirectory)&&receipt.identity?.profileHash===app.profileHash,
        'LOCAL_APPLICATION_RECEIPT_INVALID','The local runtime receipt does not match the configured application.');
      requireThat(Number.isSafeInteger(receipt.pid)&&receipt.pid>0,'LOCAL_APPLICATION_RECEIPT_INVALID','The local runtime process is unavailable.');
      process.kill(receipt.pid,0);
      const sourceHash=sha256(fs.readFileSync(path.join(packageDirectory,'application/web/app.mjs')));
      // Static UI assets are read from disk on each request in this mutable
      // working runtime. Verify the served bytes below rather than freezing UI
      // edits to the launch-time snapshot. Imported assessment code stays pinned.
      requireThat(HASH.test(receipt.servedAppSourceSha256??'')
        &&HASH.test(receipt.assessmentSha256??'')&&receipt.assessmentSha256===sha256(fs.readFileSync(path.join(packageDirectory,'application/assessment.mjs'))),
        'LOCAL_APPLICATION_SOURCE_CHANGED','The local runtime source changed after it was started.');
      if(receipt.servedServerSourceSha256!==undefined)requireThat(receipt.servedServerSourceSha256===sha256(fs.readFileSync(path.join(packageDirectory,'application/server.mjs'))),
        'LOCAL_APPLICATION_SOURCE_CHANGED','The local runtime server changed after it was started.');
      requireThat(fs.statSync(path.join(dataDirectory,'application.sqlite')).isFile(),'LOCAL_APPLICATION_DATA_MISSING','The local application database is unavailable.');
      const signal=AbortSignal.timeout(1500);
      const [health,served]=await Promise.all([probe(url,'/health',signal,16384),probe(url,'/app.mjs',signal)]);
      requireThat(health.status===200&&JSON.parse(health.bytes).ok===true&&served.status===200&&sha256(served.bytes)===sourceHash,
        'LOCAL_APPLICATION_HEALTH_FAILED','The configured local runtime is not serving the expected application.');
      return {...projection,status:'running',url:url.href,inputHash:app.inputHash,buildHash:app.buildHash,profileHash:app.profileHash};
    }catch{return {...projection,status:'unavailable',reasons:[reason('LOCAL_APPLICATION_UNAVAILABLE','The local application is not running with the expected source and data. Start AISEP again to restore the configured local application.')]};}
  }
  return Object.freeze({read,workspace});
}
