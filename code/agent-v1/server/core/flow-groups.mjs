import {at,pathOf} from './interaction-kit.mjs';
import {col,compare,when,input,insert,read,str} from './process-kit.mjs';
import {groupSlots} from '../requirements/space/flow.mjs';

// The participants of a group are fixed in this prototype. The stored
// audience of a post is copied by the command, never by the caller or DOM.
export function declareGroups(plan,{tr,id,list,command}){
  const {label,create,post}=plan.groups;
  const slots=groupSlots(plan),names=slots.map((key,i)=>col(key,tr(`成员 ${i+1}`,`Member ${i+1}`)));
  const owner=col('owner',tr('发起人','Created by'));
  const actor={actorId:true},eq=(a,b)=>compare('eq',a,b),not=v=>({not:v});
  const values=map=>Object.fromEntries(slots.map(key=>[key,map(key)]));
  const audience=['owner',...slots];
  list('groups',label,[col('name',tr('名称','Name')),owner,...names]);
  list('posts',post,[col('group',label),col('author',tr('作者','Author')),col('f1',plan.fields[0].label),owner,...names]);
  const g=k=>input('openGroup',k),guards=[{nonBlank:g('id')},{nonBlank:g('name')},not({hasKey:at('groups',g('id'))})];
  for(const [i,slot] of slots.entries()){
    const value=g(slot);
    const constraints=[not(eq(value,actor)),...slots.slice(0,i).map(prev=>not(eq(value,g(prev))))];
    if(i<2)guards.push({nonBlank:value},...constraints);
    else guards.push({or:[eq(value,str('')),{and:constraints}]});
  }
  command('openGroup',create,[id,col('name',tr('名称','Name')),...names],guards,
    [insert(pathOf('groups'),{id:g('id'),name:g('name'),owner:actor,...values(g)})]);
  const p=k=>input('post',k),group=at('groups',p('group')),get=key=>read(group,key);
  command('post',post,[id,col('group',label),col('f1',plan.fields[0].label)],
    [{nonBlank:p('id')},{nonBlank:p('f1')},not({hasKey:at('posts',p('id'))}),when({hasKey:group},{or:audience.map(key=>eq(get(key),actor))})],
    [insert(pathOf('posts'),{id:p('id'),group:p('group'),f1:p('f1'),author:actor,owner:get('owner'),...values(get)})]);
  return {actorFields:audience};
}
