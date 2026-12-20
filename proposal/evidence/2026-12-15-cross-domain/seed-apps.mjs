import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import {file,put,read,hash,now} from './shared.mjs';
import {revisionBuildHash} from '../../../code/agent-v1/server/engine2/workspace.mjs';
const folder=file('../../../code/data/cross-showcase-apps');
assert.equal(fs.existsSync(folder),false);fs.mkdirSync(folder);
const items=[['price4','价目表',['经营者']],['expense5','报销',['申请人','审批人','财务']],['grid1','剧场选座',['剧场前台']],['chain2','宠物善后交接',['前台','接运','操作员','店长']]];
const results=[];const local=['AISEP   本机试用账号  ·  2026 年 12 月 16 日','每个应用在本机单独运行，切换岗位时点退出再登录。','下列账号只供这份隔离的合成数据使用。请勿转发或用于真实业务。'];
for(const [i,[run,title,names]] of items.entries()){
 const source=read('build-'+run+'.json'),checkpoint=read('recovery1-'+run+'.json');assert.ok(source.receipt.published);
 const root=file('../../../code/data/'+source.dataDir+'/projects/'+source.project),rev=source.receipt.revision;assert.equal(checkpoint.verified,rev);
 assert.equal(revisionBuildHash(root,rev),checkpoint.build);assert.equal(read(root+'/release.json').buildHash,checkpoint.build);
 const project=path.join(folder,run),from=path.join(root,'revisions',rev),dest=path.join(project,'revisions',rev),dbDir=path.join(project,'state');
 fs.cpSync(from,dest,{recursive:true,errorOnExist:true,force:false,filter:p=>{assert.ok(!fs.lstatSync(p).isSymbolicLink()&&!path.basename(p).startsWith('.env'));return true;}});
 assert.equal(revisionBuildHash(project,rev),checkpoint.build);fs.mkdirSync(dbDir);
 const original=file('../../../code/data/cross-recovery-recovery1/'+checkpoint.copy),dbFile=path.join(dbDir,'application.sqlite');assert.equal(hash(original),checkpoint.sha256);
 fs.copyFileSync(original,dbFile,fs.constants.COPYFILE_EXCL);assert.equal(hash(dbFile),checkpoint.sha256);
 const app=path.join(dest,'application');const dep=name=>import(pathToFileURL(path.join(app,'lib',name+'.mjs')).href);
 const {openDatabase}=await dep('db'),{createUserAccount,DECLARED_ROLES}=await dep('auth');assert.equal(DECLARED_ROLES.length,names.length);
 const host='127.0.0.'+(11+i),port=4351+i,url=`http://${host}:${port}/`;
 const db=openDatabase(dbDir);local.push('',title+'  '+url);
 try{for(const [j,role]of DECLARED_ROLES.entries()){
  const username='desk'+(i+1)+'-'+(j+1),password=randomBytes(12).toString('base64url')+'Aa2';
  await createUserAccount(db,{username,password,roles:[role]});local.push([names[j],'账号 '+username,'密码 '+password].join('    '));
 }}finally{db.close();}
 const meta={run,title,host,port,url,rev,roles:DECLARED_ROLES,build:checkpoint.build,base:checkpoint.sha256,client:hash(path.join(app,'public/app.js'))};results.push(meta);console.log(title,rev,url);
}
fs.writeFileSync(path.join(folder,'本机试用账号.txt'),'\uFEFF'+local.join('\r\n')+'\r\n',{flag:'wx',mode:0o600});
put('showcase-apps.json',{created:now(),scope:'Verified copies of local published packages with SQLite exercise copies. New synthetic local users, no human sign-off.',apps:results});
