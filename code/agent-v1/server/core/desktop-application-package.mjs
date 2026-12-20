// Export only the already published desktop runtime. The caller owns the
// delivery check. No worktree, mutable database or Studio project is copied.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {crc32,deflateRawSync} from 'node:zlib';

const fail=()=>{throw Object.assign(new Error('Refresh this installation before downloading the desktop application.'),{code:'APPLICATION_PACKAGE_CHANGED',status:409});};
function member(root, file) {
  if(!file || !file.path || file.path.split('/').some(part=>!part || part.startsWith('.') || /[\\:\0]/u.test(part)) ||
     /\.(?:sqlite\d*|db|wal|shm|log|env)$/iu.test(file.path) || file.path.startsWith('application/data/'))fail();
  const target=path.join(root,...file.path.split('/'));
  if(fs.realpathSync(target)!==target)fail();
  const stat=fs.lstatSync(target);
  if(!stat.isFile()||stat.size!==file.bytes || stat.size>64*1024*1024)fail();
  const bytes=fs.readFileSync(target);
  if(createHash('sha256').update(bytes).digest('hex')!==file.sha256)fail();
  return bytes;
}
function location(snapshot) {
  const {profile,packageDirectory,directory,revision,publication}=snapshot;
  const {launch,database}=profile.contract, root=path.join(directory,'revisions',revision);
  if(!/^rev_\d+$/u.test(revision)||publication.revisionDirectory!==root||path.join(root,'application')!==packageDirectory ||
      launch.entryPoint!=='server.mjs'||launch.managementEntryPoint!=='manage.mjs'||database.engine!=='sqlite')fail();
  const pkg=JSON.parse(member(root,publication.files.find(f=>f.path==='application/package.json')));
  if(pkg.scripts?.setup!=='node manage.mjs setup'||pkg.scripts?.start!=='node server.mjs --desktop')fail();
  return root;
}
export function desktopInstall(snapshot,data) {
  try {
    location(snapshot);
    const name=snapshot.profile.contract.database.file;
    if(!name||path.basename(name)!==name||!path.isAbsolute(data)||!data.startsWith(snapshot.directory+path.sep))return null;
    return {program:path.join(snapshot.packageDirectory,'manage.mjs'),database:path.join(data,name),dataDirectory:data,
      revision:snapshot.revision,buildHash:snapshot.buildHash};
  }catch{return null;}
}

// ZIP 2.0 with fixed timestamps and UTF-8 entry names. Published desktop
// packages are bounded, so neither split archives nor ZIP64 are needed.
function zip(files) {
  const payload=[],directory=[];let offset=0,centralSize=0;
  for(const [key,content] of files){
    const name=Buffer.from(key),input=Buffer.from(content),compressed=deflateRawSync(input);
    const local=Buffer.alloc(30),central=Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(0x0800,6);
    local.writeUInt16LE(8,8);local.writeUInt16LE(33,12);local.writeUInt32LE(crc32(input),14);
    local.writeUInt32LE(compressed.length,18);local.writeUInt32LE(input.length,22);local.writeUInt16LE(name.length,26);
    central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);local.copy(central,6,4,30);central.writeUInt32LE(offset,42);
    payload.push(local,name,compressed);directory.push(central,name);
    offset+=local.length+name.length+compressed.length;centralSize+=central.length+name.length;
  }
  const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(files.size,8);end.writeUInt16LE(files.size,10);
  end.writeUInt32LE(centralSize,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...payload,...directory,end]);
}

export function desktopArchive(snapshot){
  const root=location(snapshot),entries=new Map(),claimed=new Map(snapshot.packageFiles.map(file=>['application/'+file.path,file]));
  let size=0;
  for(const file of snapshot.publication.files){
    if(file.path.startsWith('application/')){
      const pin=claimed.get(file.path);
      if(!pin||pin.sha256!==file.sha256||pin.bytes!==file.bytes)fail();
      claimed.delete(file.path);
    }else if(!file.path.startsWith('rdl/generated/'))continue;
    size+=file.bytes;
    if(size>128*1024*1024||entries.size>=4096||entries.has(file.path))fail();
    entries.set(file.path,member(root,file));
  }
  if(claimed.size||!['application/server.mjs','application/manage.mjs','rdl/generated/business-service.mjs',
      'rdl/generated/generated-contract.json'].every(name=>entries.has(name)))fail();
  const command=args=>['@echo off','setlocal','chcp 65001 >nul','cd /d "%~dp0application" || exit /b 1',
    'where node >nul 2>nul || (echo Install Node.js 24 first. & pause & exit /b 1)','node '+args,'pause',''].join('\r\n');
  entries.set('01-setup.cmd',command('manage.mjs setup'));
  entries.set('02-start.cmd',command('server.mjs --desktop'));
  entries.set('README.txt',`\uFEFF本机 Web 应用  ${snapshot.revision}

请先解压整个文件夹，在电脑上安装 Node.js 24。无需另外安装项目依赖。
1. 双击 01-setup.cmd，输入用户名，选择业务角色并设置密码。可以再次运行来添加其他账号。
2. 双击 02-start.cmd，在浏览器打开窗口中的本地地址。保持该窗口开启，按 Ctrl+C 停止服务。
3. 再次使用只需重复第二步。账号和记录保存在 data 文件夹中，备份时请先关闭应用。

这是独立的空库副本，不含原型样例、Studio 已部署版本的业务记录或用户账号。
如需升级已有数据库，请返回对应的 Studio 项目部署新版。请勿用新文件直接覆盖旧目录。

Local desktop application  ${snapshot.revision}

Extract the entire folder and install Node.js 24. No additional dependency installation is required.
Open a terminal in application, run node manage.mjs setup for each user and choose a role.
Run node server.mjs --desktop and open the printed address in a desktop browser. Press Ctrl+C to stop.
This copy starts empty. Keep the adjacent data folder when restarting. Stop the server before backing up.
Use Studio to upgrade the managed installation. Do not overwrite an existing installation.

SHA-256  ${snapshot.buildHash}
`);
  return zip(entries);
}
