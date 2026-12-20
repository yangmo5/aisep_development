import fs from 'node:fs';import path from 'node:path';import {pathToFileURL} from 'node:url';
const [suffix,tag]=process.argv.slice(2),id='p_20261216_9c0f43';
const core=path.resolve('tmp/eng-frozen-'+suffix+'/code/agent-v1/server/core');const mod=f=>import(pathToFileURL(path.join(core,f+'.mjs')));
const {createGeneratedApplicationDeliveryService}=await mod('generated-application-delivery'),{acceptedPredecessor}=await mod('project-generated-application-deployment');
const folder=path.resolve('code/data/studio-engineering-1217'+suffix,'projects',id),json=file=>JSON.parse(fs.readFileSync(file));const store={projectDir:()=>folder,readProject:()=>json(path.join(folder,'project.json'))};
const app=createGeneratedApplicationDeliveryService({store}),state=json(path.join(folder,'deployment-application-state.json')),out={suffix,tag,utc:new Date().toISOString(),revision:state.revision,current:store.readProject().previewRevision,stoppedAt:state.stoppedAt,status:state.status,errors:[],history:[]};
const history=path.join(folder,'.aisep','generated-application-delivery');let cursor=json(path.join(history,'current.json'));
while(cursor){const r=json(cursor.publicationRecordIdentity.path);try{const checked=app.verifyRunningPublication(id,{publicationId:cursor.publicationId,publicationIdentity:cursor.publicationRecordIdentity});out.history.push({revision:checked.publication.revision,matched:!!acceptedPredecessor([checked],state)});}catch(e){out.errors.push({code:e.code,message:e.message})}cursor=r.previousPublication;}
try{const rev=json(path.join(import.meta.dirname,'reopen-'+suffix,'walk.json'));out.previousHealth=await fetch(rev.url+'health').then(r=>r.status).catch(()=>null);}catch{}
console.log(out);fs.writeFileSync(path.join(import.meta.dirname,tag+'.json'),JSON.stringify(out,null,2)+'\n',{flag:'wx'});
