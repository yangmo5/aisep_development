// Independent offline execution of the exact generated working version. No project writes.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {computeImplementationHash} from '../../../code/agent-v1/server/requirements/identity.mjs';
import {executeRequirementAction} from '../../../code/agent-v1/server/requirements/simulator.mjs';
import {buildCandidates} from '../../../code/agent-v1/server/requirements/space/materialize.mjs';
import {candidateSpecification,buildInitialState} from '../../../code/agent-v1/server/requirements/space/projectors.mjs';
import {workingIdentity} from '../../../code/agent-v1/server/requirements/space/hci/governance.mjs';
import {chooseWorkingCandidate} from '../../../code/agent-v1/server/requirements/space/hci/projection.mjs';
import {executeQueryWithRecordRules,recordRulesFromCandidate} from '../../../code/agent-v1/server/requirements/space/hci/record-rules.mjs';
const f=n=>path.join(import.meta.dirname,n),read=n=>JSON.parse(fs.readFileSync(f(n),'utf8'));
const {id}=read('short.json');const space=read(`../../../code/data/studio-forum-v01-short/projects/${id}/dsl/requirement-space/space.json`);
const candidate=chooseWorkingCandidate(buildCandidates(space,{implementationHash:computeImplementationHash()}),space);
const {specification,specIdentity}=candidateSpecification(candidate),rules=recordRulesFromCandidate(candidate);assert.ok(rules.ok);
const initial=()=>buildInitialState(space,candidate,space.trajectories[0]??null);
const report={id,working:workingIdentity(space),mode:'offline simulation, two independent synthetic members and one administrator, original model',modelCalls:0,steps:[],probes:[]};
assert.equal(report.working.hash,read('trial.json').working.hash);
const a='member-a',b='member-b',mod='administrator';let world=initial();
function doAction(name,actorId,actionId,values,log=true){
 const op=candidate.model.actions.find(o=>o.id===actionId);assert.ok(op,actionId);
 const input=Object.fromEntries(op.inputFields.map(field=>[field.id,values[field.id.split('.').at(-1)]]));
 const r=executeRequirementAction(candidate.model,{entityId:op.entityId,state:world,actionId,input,actorRoles:[actorId===mod?'role.admin':'role.member'],actor:{id:actorId},recordRules:rules.rules});
 const step={name,actorId,actionId,status:r.status,changed:JSON.stringify(world)!==JSON.stringify(r.state)};
 if(log)report.steps.push(step);world=r.state;return step;
}
function visible(){const {result}=executeQueryWithRecordRules({candidate,specification,specIdentity,world,queryId:'query.messages.browse',input:{},actorRoles:[]});assert.equal(result.status,'allowed');return result.rows.map(r=>[r.messageId,r.parentMessageId,r.authorId]);}
for(const actor of [a,b]){
 const values={username:'sample-'+actor,credential:randomUUID()};
 doAction('register '+actor,actor,'action.account.register',values);
 doAction('login '+actor,actor,'action.account.login',values);
}
const topic='action.messages.publishTopic',reply='action.messages.reply';
const seed=structuredClone(world);
doAction('A publishes',a,topic,{messageId:'T01',title:'周五读书会',body:'大家想读哪本书？'});
const single=structuredClone(world);
doAction('B replies to A',b,reply,{messageId:'R01',parentMessageId:'T01',body:'我想读小说。'});
report.beforeDelete=visible();const pair=structuredClone(world);
doAction('admin removes topic',mod,'action.admin.setMessageRemoved',{messageId:'T01',removed:true});
report.afterDelete=visible();
function probe(name,base,who,action,values,expected){world=structuredClone(base);const actual=doAction(name,who,action,values,false);report.probes.push({...actual,expected,meetsFullRequirement:actual.status===expected});}
probe('nested reply',pair,a,reply,{messageId:'R02',parentMessageId:'R01',body:'同意。'},'denied');
for(const n of [100,101])probe('title '+n,seed,a,topic,{messageId:'T02',title:'书'.repeat(n),body:'读书会'},n>100?'denied':'allowed');
for(const n of [2000,2001])probe('body '+n,seed,a,topic,{messageId:'T03',title:'读书会',body:'书'.repeat(n)},n>2000?'denied':'allowed');
for(const n of [1000,1001])probe('reply '+n,single,b,reply,{messageId:'R03',parentMessageId:'T01',body:'书'.repeat(n)},n>1000?'denied':'allowed');
console.log(report);fs.writeFileSync(f('members.json'),JSON.stringify(report,null,2)+'\n');
