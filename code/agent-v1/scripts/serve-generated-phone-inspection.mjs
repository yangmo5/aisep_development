import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdir,writeFile} from 'node:fs/promises';
import {createGeneratedMechanicalAdapter,validateMutableDeploymentTarget} from '../server/cases/phone-inspection/generated-runtime.mjs';
import {createPhoneInspectionService} from '../server/cases/phone-inspection/application-service.mjs';
import {createPhoneInspectionHttpServer} from '../server/cases/phone-inspection/http.mjs';

/** Launch a checked generated revision through the separately pinned platform. */
export async function launchGeneratedPhoneInspection({revisionDirectory,expectedManifestSha256,archiveDirectory,dataRoot,launchReceiptPath,port=0,observeImage}={}){
 if(port===5185)throw new Error('Use an isolated generated application port.');
 for(const value of [revisionDirectory,archiveDirectory,dataRoot,launchReceiptPath])if(typeof value!=='string'||!path.isAbsolute(value))throw new Error('Revision, data, archive and launch receipt paths must be explicit absolute paths.');
 const mutable={
  dataRoot:await validateMutableDeploymentTarget({target:dataRoot,revisionDirectory}),
  archiveDirectory:await validateMutableDeploymentTarget({target:archiveDirectory,revisionDirectory}),
  launchReceiptPath:await validateMutableDeploymentTarget({target:launchReceiptPath,revisionDirectory,kind:'file'}),
 };
 const adapter=await createGeneratedMechanicalAdapter({revisionDirectory,expectedManifestSha256,archiveDirectory:mutable.archiveDirectory});
 const service=await createPhoneInspectionService({dataRoot:mutable.dataRoot,observeImage,assessCandidate:adapter.assessCandidate});
 const app=createPhoneInspectionHttpServer({service,reviewer:{id:'local.operator',label:'Local operator',role:'human'}});
 const [handler]=app.server.listeners('request');app.server.removeAllListeners('request');
 app.server.on('request',(req,res)=>{Promise.all([
  adapter.verify(),validateMutableDeploymentTarget({target:mutable.dataRoot,revisionDirectory}),
 ]).then(()=>handler(req,res),failure=>{
  const body=JSON.stringify({error:{code:failure.code??'DEPLOYMENT_RUNTIME_INVALID',message:'The pinned generated application changed. Relaunch a verified deployment.'}});
  res.writeHead(503,{'Content-Type':'application/json; charset=utf-8','Content-Length':Buffer.byteLength(body),'Cache-Control':'no-store'});res.end(body);
 });});
 try{
  await app.listen({host:'127.0.0.1',port});await adapter.verify();
  const receipt={schema:'galaxy-generated-local-launch/1',status:'launched',implementation:'model_generated_cli_with_trusted_platform',identity:adapter.identity,
   revisionDirectory:path.resolve(revisionDirectory),dataRoot:mutable.dataRoot,archiveDirectory:mutable.archiveDirectory,baseUrl:app.baseUrl,url:app.baseUrl+'/phone-inspection?lang=en',pid:process.pid,startedAt:new Date().toISOString(),
   mandatoryHumanReview:true,scope:'ecoatm.mechanical',authentication:'local_operator',businessAcceptance:false};
  await validateMutableDeploymentTarget({target:mutable.launchReceiptPath,revisionDirectory,kind:'file'});
  await mkdir(path.dirname(mutable.launchReceiptPath),{recursive:true});
  await validateMutableDeploymentTarget({target:mutable.launchReceiptPath,revisionDirectory,kind:'file'});
  await writeFile(mutable.launchReceiptPath,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
  return {...app,service,adapter,receipt};
 }catch(failure){await app.close();throw failure;}
}

function argument(name){const inline=process.argv.find(value=>value.startsWith('--'+name+'='));if(inline)return inline.slice(name.length+3);const index=process.argv.indexOf('--'+name);return index>=0?process.argv[index+1]:undefined;}
async function main(){
 const app=await launchGeneratedPhoneInspection({revisionDirectory:argument('revision-dir'),expectedManifestSha256:argument('manifest-sha256'),archiveDirectory:argument('archive-dir'),dataRoot:argument('data-root'),launchReceiptPath:argument('launch-receipt'),port:Number(argument('port')??'0')});
 console.log('[galaxy-generated] '+app.receipt.url);console.log('[galaxy-generated] revision='+app.receipt.identity.revision+' manifest='+app.receipt.identity.deploymentManifestSha256);
 let closing=false;for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{if(closing)return;closing=true;app.close().then(()=>{process.exitCode=0;},()=>{process.exitCode=1;});});
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(failure=>{console.error('[galaxy-generated] '+failure.message);process.exitCode=1;});
