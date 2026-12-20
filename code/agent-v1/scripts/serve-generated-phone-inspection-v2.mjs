import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdir,writeFile} from 'node:fs/promises';
import {validateMutableDeploymentTarget} from '../server/cases/phone-inspection/generated-runtime.mjs';
import {createGeneratedFullcaseAdapter} from '../server/cases/phone-inspection-v2/generated-runtime.mjs';
import {createPhoneInspectionV2Service} from '../server/cases/phone-inspection-v2/application-service.mjs';
import {createPhoneInspectionV2HttpServer} from '../server/cases/phone-inspection-v2/http.mjs';

/** Import-safe launcher for a checked generated ecoATM fullcase revision. */
export async function launchGeneratedPhoneInspectionV2({revisionDirectory,expectedManifestSha256,archiveDirectory,dataRoot,port=0,reviewer={id:'local.operator',label:'Local operator',role:'human'},observeImage,launchReceiptPath}={}){
 if(port===5185)throw new Error('Use an isolated generated application port.');
 if([revisionDirectory,archiveDirectory,dataRoot].some(value=>typeof value!=='string'||!path.isAbsolute(value))||launchReceiptPath!==undefined&&(typeof launchReceiptPath!=='string'||!path.isAbsolute(launchReceiptPath)))throw new Error('Revision, data, archive and optional launch receipt paths must be explicit absolute paths.');
 const mutable={dataRoot:await validateMutableDeploymentTarget({target:dataRoot,revisionDirectory}),archiveDirectory:await validateMutableDeploymentTarget({target:archiveDirectory,revisionDirectory}),...(launchReceiptPath===undefined?{}:{launchReceiptPath:await validateMutableDeploymentTarget({target:launchReceiptPath,revisionDirectory,kind:'file'})})};
 const adapter=await createGeneratedFullcaseAdapter({revisionDirectory,expectedManifestSha256,archiveDirectory:mutable.archiveDirectory});
 const service=await createPhoneInspectionV2Service({dataRoot:mutable.dataRoot,adapter,observeImage});
 const app=createPhoneInspectionV2HttpServer({service,reviewer});
 const [handler]=app.server.listeners('request');app.server.removeAllListeners('request');
 app.server.on('request',(req,res)=>{Promise.all([adapter.verify(),validateMutableDeploymentTarget({target:mutable.dataRoot,revisionDirectory}),validateMutableDeploymentTarget({target:mutable.archiveDirectory,revisionDirectory})]).then(()=>handler(req,res),failure=>{
  const bytes=Buffer.from(JSON.stringify({error:{code:failure.code??'DEPLOYMENT_RUNTIME_INVALID',message:'The pinned generated application changed. Relaunch a verified deployment.'}}));res.writeHead(503,{'Content-Type':'application/json; charset=utf-8','Content-Length':bytes.length,'Cache-Control':'no-store'});res.end(bytes);
 });});
 try{
  await app.listen({host:'127.0.0.1',port});await adapter.verify();
  const receipt={schema:'galaxy-generated-fullcase-local-launch/1',status:'launched',identity:adapter.identity,url:app.baseUrl+'/phone-inspection?lang=en',baseUrl:app.baseUrl,dataRoot:mutable.dataRoot,revisionDirectory:path.resolve(revisionDirectory),archiveDirectory:mutable.archiveDirectory,mandatoryHumanReview:true,businessAcceptance:false,scope:'ecoatm.fullcase',authentication:'local_operator',pid:process.pid,startedAt:new Date().toISOString()};
  if(mutable.launchReceiptPath){await mkdir(path.dirname(mutable.launchReceiptPath),{recursive:true});await validateMutableDeploymentTarget({target:mutable.launchReceiptPath,revisionDirectory,kind:'file'});await writeFile(mutable.launchReceiptPath,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});}
  return {...app,service,adapter,receipt};
 }catch(failure){await app.close();throw failure;}
}

function argument(name){const inline=process.argv.find(value=>value.startsWith('--'+name+'='));if(inline)return inline.slice(name.length+3);const index=process.argv.indexOf('--'+name);return index>=0?process.argv[index+1]:undefined;}
async function main(){
 const app=await launchGeneratedPhoneInspectionV2({revisionDirectory:argument('revision-dir'),expectedManifestSha256:argument('manifest-sha256'),archiveDirectory:argument('archive-dir'),dataRoot:argument('data-root'),launchReceiptPath:argument('launch-receipt'),port:Number(argument('port')??'0')});
 process.stdout.write(JSON.stringify(app.receipt)+'\n');let closing=false;for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{if(closing)return;closing=true;app.close().then(()=>{process.exitCode=0;},()=>{process.exitCode=1;});});
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(failure=>{process.stderr.write('[galaxy-generated-fullcase] '+failure.message+'\n');process.exitCode=1;});
