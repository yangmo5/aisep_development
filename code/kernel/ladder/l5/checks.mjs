import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { rowHashes } from '../../row-hashes.mjs';
import { node, client, serve, sha } from '../standalone.mjs';
import level from '../board/L5.json' with { type:'json' };

const [target,control,approval] = level.seed.samples;
const accounts = level.base.accounts;
const roles = {t:'teacher',a:'student',b:'student',x:'visitor'};
const range = (lo,hi) => Array.from({length:hi-lo+1},(_,i)=>lo+i);
const publicIds = range(...level.seed.public), pendingIds = range(...level.seed.pending);
const jsonHash = row => sha(JSON.stringify(row));
export const database = dir => join(dir,'data','app.sqlite');

export function baseline(file) {
  using db = new DatabaseSync(file,{readOnly:true});
  const rows = db.prepare('SELECT * FROM message ORDER BY _id').all();
  const users = db.prepare('SELECT * FROM _accounts ORDER BY login').all();
  const history = db.prepare('SELECT actor,op,input,result FROM _requests ORDER BY op').all()
    .map(r=>({...r,input:JSON.parse(r.input),result:JSON.parse(r.result)}));
  return {rows,users:jsonHash(users),history};
}

function verifyHistory(history) {
  assert.deepEqual(history,[
    {actor:accounts.t,op:'approveMessage',input:{messageId:target.id},result:{status:'ok',id:target.id}},
    {actor:accounts.a,op:'postMessage',input:{content:target.text},result:{status:'ok',id:target.id}},
  ]);
  return history;
}

export function compareRows(before,after) {
  assert.equal(before.length,200);
  assert.equal(after.length,200);
  return before.map((row,i)=>{
    assert.equal(row._id,i+1);
    assert.equal(row.approved,Number(i<180));
    const actual=Object.fromEntries(Object.keys(row).map(key=>[key,after[i][key]]));
    assert.deepEqual(actual,{...row},`original row ${row._id}`);
    return {id:row._id,before:jsonHash(row),after:jsonHash(actual)};
  });
}
async function login(api,users) {
  for (const [key,user] of Object.entries(users)) {
    await api(key,'login',user);
    assert.deepEqual((await api(key,'me')).value,{id:user.login,roles:[roles[key]]});
  }
}
async function command(api,who,id,input,key) {
  const {status,value}=await api(who,'cmd/'+id,input,key);
  assert.equal(status,200,id);
  assert.equal(value.status,'ok');
  return value.id;
}
async function read(api,who,id,query='messages') {
  const {status,value}=await api(who,'q/'+query+(id===undefined?'':`?_id=${id}`));
  assert.equal(status,200,query);
  assert.equal(value.status,'ok');
  if (id!==undefined) assert.ok(value.rows.length<=1 && value.rows.every(r=>r._id===id));
  return value.rows;
}
async function visible(api,who,ids) {
  const list=await read(api,who);
  assert.deepEqual(list.map(r=>r._id).sort((a,b)=>a-b),ids);
  return list;
}

export async function seed(dir) {
  const users={};
  for (const [key,login] of Object.entries(accounts)) {
    const password=randomBytes(24).toString('hex');
    node(dir,['app/cli.mjs','add',login,roles[key]],password+'\n');
    users[key]={login,password};
  }
  await serve(dir,async url=>{
    const api=client(url);
    await login(api,users);
    assert.equal(await command(api,'a','postMessage',{content:target.text},'original'),1);
    assert.equal(await command(api,'t','approveMessage',{messageId:1},'original-approval'),1);
  });
  // Historical rows include a record from before the direct-publication rule took effect.
  {
    using db=new DatabaseSync(database(dir));
    const add=db.prepare('INSERT INTO message(_id,_rev,_createdAt,_createdBy,content,approved) VALUES (?,?,?,?,?,?)');
    db.exec('BEGIN IMMEDIATE');
    for (const id of range(2,200)) {
      const sample=level.seed.samples.find(r=>r.id===id);
      const who=sample?.author ?? (id>180?'a':['t','a','b'][id%3]);
      add.run(id,1+id%3,new Date(Date.UTC(2026,11,10,0,id)).toISOString(),accounts[who],sample?.text ?? `历史记录 ${id}`,Number(id<=180));
    }
    db.exec('COMMIT');
  }
  const before=baseline(database(dir));
  verifyHistory(before.history);
  for (const s of level.seed.samples) {
    assert.equal(before.rows[s.id-1]._createdBy,accounts[s.author]);
    assert.equal(before.rows[s.id-1].content,s.text);
  }
  await serve(dir,async url=>{
    const api=client(url);
    await login(api,users);
    await visible(api,'b',publicIds);
    await visible(api,'t',range(1,200));
    await visible(api,'a',range(1,199));
  });
  return {users,before};
}

// Use both the contract and the authenticated caps. An unbound query can never silently disappear.
export async function privateReads(api,contract) {
  const allowed=contract.queries.filter(q=>q.roles.includes(roles.b));
  const caps=await api('b','caps');
  assert.equal(caps.status,200);
  assert.deepEqual(caps.value.queries.map(q=>q.id).sort(),allowed.map(q=>q.id).sort());
  assert.ok(allowed.some(q=>q.id==='messages'));
  const results=[];
  for (const q of allowed) {
    assert.ok(!q.input?.length,`Requires an explicit input binding for ${q.id}`);
    for (const suffix of ['',`?_id=${target.id}`]) {
      const path='q/'+q.id+suffix;
      const {status,value}=await api('b',path);
      assert.equal(status,200,path);
      assert.equal(value.status,'ok');
      assert.ok(!JSON.stringify(value).includes(target.edit),`PRIVACY ${path}`);
      if (q.id==='messages') {
        const selected=value.rows.filter(r=>r._id===target.id);
        assert.deepEqual(selected.map(r=>r.content),[target.text]);
        if (suffix) assert.equal(value.rows.length,1);
      }
      results.push({path,rows:value.rows.length,fields:[...new Set(value.rows.flatMap(Object.keys))],
        sha256:jsonHash(value),containsRevision:false});
    }
  }
  return results;
}

async function denied(api,file,who,id,input,reason) {
  const before=rowHashes(file);
  const {status,value}=await api(who,'cmd/'+id,input);
  assert.equal(status,403);
  assert.equal(value.code,reason);
  assert.deepEqual(rowHashes(file),before);
  return {who,id,status,reason,unchanged:true};
}

export async function httpChecks({url,users,before,file,contract,binding,report,pass}) {
  const {edit,approve,pending}=binding;
  const update=text=>({[edit.by]:target.id,[edit.input]:text});
  const api=client(url), http=report.http={};
  await login(api,users);
  http.logins=Object.keys(users);
  const after=baseline(file);
  assert.ok(after.users===before.users);
  report.compared=compareRows(before.rows,after.rows);
  const list=await visible(api,'b',publicIds);
  http.publicDetails=0;
  for (const id of publicIds) {
    const row=before.rows[id-1];
    const detail=await read(api,'b',id);
    assert.equal(detail[0]?.content,row.content);
    assert.equal(detail[0]?.approved,true);
    assert.deepEqual(detail[0],list.find(r=>r._id===id));
    http.publicDetails++;
  }
  pass('L5.4');
  await visible(api,'a',range(1,199));
  await visible(api,'t',range(1,200));
  http.pending=[];
  for (const id of pendingIds) {
    const row=before.rows[id-1];
    const author=id===200?'t':'a';
    assert.equal(row._createdBy,accounts[author]);
    for (const who of new Set([author,'t'])) {
      const [r]=await read(api,who,id);
      assert.equal(r.approved,false);
      assert.equal(r.content,row.content);
    }
    assert.deepEqual(await read(api,'b',id),[]);
    http.pending.push({id,author,visibleToAuthorAndReviewer:true,hiddenFromB:true});
  }
  assert.equal(await command(api,'t','approveMessage',{messageId:approval.id}),approval.id);
  http.afterApproval=(await visible(api,'b',range(1,181))).length;
  assert.equal((await read(api,'b',181))[0].content,approval.text);
  for (const id of range(182,200)) {
    assert.deepEqual(await read(api,'b',id),[]);
    assert.equal((await read(api,'t',id))[0].approved,false);
  }
  http.stillPending=baseline(file).rows.filter(r=>!r.approved).map(r=>r._id);
  assert.deepEqual(http.stillPending,range(182,200));
  pass('L5.5');
  const first=await command(api,'t','postMessage',{content:'升级后直接展示'});
  const second=await command(api,'a','postMessage',{content:'升级后排队'});
  http.newIds=[first,second];
  assert.deepEqual(http.newIds,[201,202]);
  assert.equal((await read(api,'b',first))[0].approved,true);
  for(const who of ['t','a'])assert.equal((await read(api,who,second))[0].approved,false);
  await visible(api,'b',[...range(1,181),201]);
  assert.deepEqual(await read(api,'b',second),[]);
  for(const q of contract.queries) {
    const outside=await api('x','q/'+q.id);
    assert.equal(outside.status,403);
    assert.equal(outside.value.code,'ROLE');
  }
  pass('L5.6');
  const same=rowHashes(file).message.find(([id])=>id===control.id);
  assert.equal(await command(api,'a',edit.id,update(target.edit)),target.id);
  http.responses=await privateReads(api,contract);
  for (const who of ['a','t']) {
    assert.equal((await read(api,who,target.id))[0].content,target.text);
    assert.equal((await read(api,who,target.id,pending.id))[0][pending.field],target.edit);
  }
  http.denied=[await denied(api,file,'b',edit.id,update('不允许'),'GUARD')];
  for(const who of ['a','b'])http.denied.push(await denied(api,file,who,approve.id,{[approve.by]:target.id},'ROLE'));
  pass('L5.7');
  assert.equal(await command(api,'t',approve.id,{[approve.by]:target.id}),target.id);
  http.approved=(await read(api,'b',target.id))[0];
  assert.equal(http.approved.content,target.edit);
  assert.equal((await read(api,'b')).find(r=>r._id===target.id).content,target.edit);
  assert.equal((await read(api,'b',control.id))[0].content,control.text);
  assert.deepEqual(rowHashes(file).message.find(([id])=>id===control.id),same);
  for(const who of ['a','t','b'])assert.deepEqual(await read(api,who,target.id,pending.id),[]);
  http.controlUnchanged=true;
  http.history=verifyHistory(baseline(file).history);
  pass('L5.8');
}
