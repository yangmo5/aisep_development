// Controlled replay. The case table is independent of both the RDL below and
// the model-owned application validator. Never touch a historical revision.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {canonicalHash} from '../../agent-v1/server/requirements/identity.mjs';

const source = fs.readFileSync(new URL('./forum-length.expected.json',import.meta.url));
const caseHash = createHash('sha256').update(source).digest('hex');
assert.equal(caseHash,'f96973cfd34e395789229610198f6405942cdf030e523f82f24c668c309daf1e');
const expected = JSON.parse(source);

export function addLengthGuards(space) {
  // Hand-built test specification. No model authorship or human confirmation is implied.
  const bounded = (id,max) => [{op:'nonBlank',arg:{op:'field',id}},
    {op:'compare',operator:'lte',left:{op:'textLength',arg:{op:'field',id}},
      right:{op:'literal',valueType:{kind:'integer',unit:'1'},value:max}}];
  const actions = space.base.model.actions;
  const topic = actions.find(action=>action.id==='action.topic.create');
  const reply = actions.find(action=>action.id==='action.reply.post');
  for (const {clause,rule,field,max} of expected.fields) {
    assert.ok(space.sourceLedger.clauses.find(item=>item.id===clause).text.includes(`1–${max} chars`),field);
    assert.match(space.sourceLedger.clauses.find(item=>item.id===rule).text,/reject/iu);
  }
  topic.guard.args.push(...bounded('create.title',100),...bounded('create.body',1000));
  reply.guard.args.push(...bounded('reply.post.body',500));
}

export function adaptCopiedValidator(target) {
  // The experiment's only model-file change. The old validator counts raw
  // UTF-16 units and therefore rejects valid, padded or astral boundary values.
  const current = fs.readFileSync(target,'utf8');
  const expression = 'if (value.length < min || value.length > max)';
  assert.equal(current.split(expression).length,2);
  fs.writeFileSync(target,current.replace(expression,
    'const size = Array.from(value.trim()).length;\n  if (size < min || size > max)'));
}

function sample(id,max) {
  const data = {empty:'',whitespace:'\t \u3000',min:'文',max:'A'.repeat(max),over:'A'.repeat(max+1),
    'trimmed-max':` ${'A'.repeat(max)} `,'astral-max':`🚲${'A'.repeat(max-1)}`,'combining-over':`e\u0301${'A'.repeat(max-1)}`};
  assert.ok(Object.hasOwn(data,id));
  return data[id];
}

function snapshot(adapter) {
  const {topics,replies,users} = adapter.db();
  assert.ok(users.length && topics.length && replies.length);
  return {topics:topics.map(row=>({...row})),replies:replies.map(row=>({...row,hidden:Boolean(row.hidden)})),
    users:users.map(({username,role_ids_json})=>({username,roles:JSON.parse(role_ids_json)}))};
}

export async function checkLengthBoundaries({mode,adapter,app,getTrial,postTrial,binding}) {
  const file = relative=>path.join(app.packageDirectory,relative);
  const servicePath = file('rdl/generated/business-service.mjs');
  const {runCommand} = await import(pathToFileURL(servicePath));
  const digest = filename=>createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
  const rows = [];
  let trial = await getTrial();
  assert.equal(trial.mode,'role');
  const submit = (requestId,fields) => postTrial({requestId,expectedRevision:trial.revision,version:trial.version,...fields});
  trial = await submit('length.member',{kind:'role',roleId:'role.member'});
  assert.equal(trial.roleId,expected.actor);
  assert.deepEqual((await adapter.login('member')).detail,[expected.actor]);
  let world = {'field.topic.rows':[],'field.reply.rows':[]};
  assert.equal(trial.worldHash,canonicalHash(world));
  for (const {operation,field,max,clause,rule} of expected.fields) {
    const hint = trial.commands.find(c=>c.id===operation)?.inputs.find(f=>f.id===field)?.textLimits;
    assert.deepEqual(hint,{min:1,max});
    for (const {id,allow,http} of expected.cases) {
      const number = rows.length+1, value = sample(id,max);
      const key = field.split('.').at(-1), isReply = operation==='action.reply.post';
      const data = isReply ? {replyId:`length-r-${number}`,topicId:'length-t-3',authorName:'Bob',body:'Body'}
        : {topicId:`length-t-${number}`,title:'Title',body:'Body',authorName:'Alice'};
      data[key] = value;
      const input = Object.fromEntries(Object.entries(data).map(([name,v])=>[(isReply?'reply.post.':'create.')+name,v]));
      const expectedWorld = structuredClone(world);
      const collection = isReply?'field.reply.rows':'field.topic.rows';
      const record = isReply ? {...data,hidden:false} : data;
      if (allow) expectedWorld[collection].push(record);
      const before = canonicalHash(world), after = canonicalHash(expectedWorld);
      const generated = runCommand(operation,{world,actorRoles:[expected.actor],input});
      trial = await submit(`length.sample.${number}`,{kind:'command',actionId:operation,roleId:expected.actor,input});
      const beforeDb = snapshot(adapter), expectedDb = structuredClone(beforeDb);
      if (allow) expectedDb[isReply?'replies':'topics'].push(record);
      const response = await (isReply?adapter.createReply:adapter.createTopic)({...data,role:'member'});
      const afterDb = snapshot(adapter);
      const status = allow?'allowed':'denied';
      const prototypeOk = trial.last.roleId===expected.actor && trial.last.status===status && trial.last.before===before
        && trial.last.after===after && trial.worldHash===after;
      const generatedOk = generated.status===status && canonicalHash(generated.state)===after && canonicalHash(world)===before;
      const applicationOk = response.status===http && canonicalHash(afterDb)===canonicalHash(expectedDb);
      rows.push({clause,rule,field,id,number,inputHash:canonicalHash(input),expected:{status,http,before,after},
        prototype:{status:trial.last.status,after:trial.worldHash,ok:prototypeOk},
        generated:{status:generated.status,after:canonicalHash(generated.state),ok:generatedOk},
        application:{http:response.status,before:canonicalHash(beforeDb),after:canonicalHash(afterDb),expected:canonicalHash(expectedDb),ok:applicationOk}});
      world = expectedWorld;
    }
  }
  const passed = Object.fromEntries(['prototype','generated','application'].map(key=>[key,rows.filter(r=>r[key].ok).length]));
  return {mode,binding,caseHash,working:trial.working,actor:expected.actor,serviceHash:digest(servicePath),
    validatorHash:digest(file('application/lib/validation.mjs')),passed,total:rows.length,rows};
}
