import {test} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {inflateRawSync} from 'node:zlib';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {desktopArchive,desktopInstall} from '../server/core/desktop-application-package.mjs';

function fixture(t){
 const root=createTempDir('desktop-packaging-');t.after(()=>removeTempDir(root));
 const files=[],revision='rev_002',directory=path.join(root,'revisions',revision);
 function add(relative,value){
  const bytes=Buffer.from(value),file=path.join(directory,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);
  files.push({path:relative,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
 }
 add('application/server.mjs','console.log("local")');add('application/manage.mjs','async function setupAccount(options) {}');
 add('application/public/app.js','const title="某印刷厂"');
 add('application/package.json',JSON.stringify({scripts:{start:'node server.mjs --desktop',setup:'node manage.mjs setup'}}));
 add('application/migrations/000-auth.sql','-- approved schema');add('rdl/generated/business-service.mjs','export const current = true;');
 add('rdl/generated/generated-contract.json','{}');add('design.md','internal note');add('tests/run-checks.mjs','test only');
 const data=path.join(root,'data');fs.mkdirSync(data);fs.writeFileSync(path.join(data,'application.sqlite'),'private');
 const profile={contract:{launch:{managementEntryPoint:'manage.mjs',entryPoint:'server.mjs'},database:{engine:'sqlite',file:'application.sqlite'}}};
 return {revision,buildHash:'a'.repeat(64),project:{id:'demo'},directory:root,packageDirectory:path.join(directory,'application'),data,
  publication:{files,revisionDirectory:directory},profile,packageFiles:files.filter(f=>f.path.startsWith('application/')).map(f=>({...f,path:f.path.slice(12)}))};
}
function unzip(zip){
 const items=new Map();let at=0;
 while(zip.readUInt32LE(at)===0x04034b50){
  const method=zip.readUInt16LE(at+8),len=zip.readUInt32LE(at+18),nameBytes=zip.readUInt16LE(at+26),extra=zip.readUInt16LE(at+28);
  const name=zip.toString('utf8',at+30,at+30+nameBytes),start=at+30+nameBytes+extra;const bytes=zip.subarray(start,start+len);
  items.set(name,(method===8?inflateRawSync(bytes):bytes).toString('utf8'));at=start+len;
 }
 assert.equal(zip.readUInt32LE(at),0x02014b50);assert.equal(zip.readUInt32LE(zip.length-22),0x06054b50);assert.equal(zip.readUInt16LE(zip.length-12),items.size);
 return items;
}
test('desktop delivery includes the verified app and generated semantics, never Studio state or a user database',t=>{
 const s=fixture(t),dir=s.publication.revisionDirectory;
 const info=desktopInstall(s,s.data);assert.equal(info.program,path.join(s.packageDirectory,'manage.mjs'));assert.equal(info.database,path.join(s.data,'application.sqlite'));
 const zip=desktopArchive(s),files=unzip(zip);assert.deepEqual(zip,desktopArchive(s));
 assert.match(files.get('application/public/app.js'),/某印刷厂/);assert.equal(files.get('rdl/generated/business-service.mjs'),'export const current = true;');
 assert.match(files.get('01-setup.cmd'),/manage\.mjs.*setup/);assert.match(files.get('02-start.cmd'),/server\.mjs.*--desktop/);
 assert.ok(![...files.keys()].some(p=>/sqlite|^.env|^tests\/|design|^data\//i.test(p)));
 assert.equal([...files.values()].join('').includes(s.directory),false);
 fs.writeFileSync(path.join(dir,'application/public/app.js'),'changed');assert.throws(()=>desktopArchive(s),{code:'APPLICATION_PACKAGE_CHANGED'});
});
test('the app package cannot silently omit a file, mix revisions or include local data',t=>{
 const s=fixture(t);assert.equal(desktopInstall({...s,packageDirectory:s.data},s.data),null);
 assert.throws(()=>desktopArchive({...s,packageFiles:s.packageFiles.slice(1)}));
 for(const name of ['application/data/application.sqlite','application/.env','application/../../x','application/public/app.js']){
  const files=[...s.publication.files,{path:name,bytes:1,sha256:'a'.repeat(64)}];
  assert.throws(()=>desktopArchive({...s,publication:{...s.publication,files}}));
 }
});

import {createGeneratedApplicationProjectDeploymentService} from '../server/core/project-generated-application-deployment.mjs';
import * as desktop from '../ui/studio/desktop.js';

test('a download checks only this project for in-flight work and still verifies the actual publication',async t=>{
 const dir=createTempDir('archive-sibling-');t.after(()=>removeTempDir(dir));
 const store={projectDir:()=>dir,readProject:id=>({id})},runService={busy:true,activeFor:id=>id==='building'?{}:null};
 const service=createGeneratedApplicationProjectDeploymentService({store,runService,isVerifying:id=>id==='checking',
   applicationDelivery:{readFreshness:async()=>({required:true,ok:false,reasons:[{code:'PUBLICATION_NOT_CURRENT'}]})}});
 const pinned={expectedRevision:'rev_001',expectedBuildHash:'b'.repeat(64),expectedInputHash:'a'.repeat(64)};
 await assert.rejects(service.download('building',pinned),{code:'DEPLOYMENT_BUSY'});
 await assert.rejects(service.download('checking',pinned),{code:'DEPLOYMENT_BUSY'});
 await assert.rejects(service.download('other',pinned),{code:'PUBLICATION_NOT_CURRENT'});
 await service.close();await assert.rejects(service.download('other',pinned),{code:'DEPLOYMENT_SERVICE_CLOSED'});
});
test('Studio only offers a ZIP after receiving the actual archive, never an error page',async()=>{
 const reply=(body,status=200,type='application/zip')=>new Response(body,{status,headers:{'Content-Type':type}});
 await assert.rejects(desktop.checkedArchive(reply('{}',409,'application/json')));
 await assert.rejects(desktop.checkedArchive(reply('{}',200,'application/json')));
 await assert.rejects(desktop.checkedArchive(reply('not a zip')));
 const zip=await desktop.checkedArchive(reply('PK\x03\x04valid'));assert.equal(zip.size,9);
});
