import {isolatedReadback} from './isolated-readback.mjs';
import {flowPeople,groupSlots} from '../flow.mjs';

// Exercise the public operations from a fresh world. No scenario state, generated
// expected rows, project history or chat content is used to decide the result.
export function checkFlowReadback(resolved,execute,identity){
  const {space}=resolved,plan=space.presentation.surface;
  const thread=plan.layout==='thread',direct=plan.address==='person';
  const zh=/\p{Script=Han}/u.test(space.title),tr=(cn,en)=>zh?cn:en;
  const report={id:'trial.flow.readback',independent:true,name:thread?tr('双方收发与其他人的可见范围','Exchange and participant visibility'):
    tr('交接、回查与重复操作','Handoff, readback and repeated decisions'),steps:[],status:'failed'};
  const people=flowPeople(plan,identity);
  const author=people[0],recipient=thread?people[1]:people.find(p=>p.roleId!==author.roleId);
  const other=thread?people[2]:direct?people.find(p=>p.roleId===recipient?.roleId&&p.number!==recipient.number):people[1];
  const {run,read}=isolatedReadback(resolved,execute,report);
  const values=(id,person)=>({id,...(direct?{target:person.id}:{}),...Object.fromEntries(plan.fields.map((f,i)=>[
    'f'+(i+1),f.kind==='integer'?46:f.kind==='date'?'2031-05-18':f.kind==='time'?'14:25':f.kind==='choice'?f.options.at(-1):'Sample '+id+' / '+(i+1),
  ]))});
  try{
    const data=values('probe.one',recipient);
    const first={...data,author:author.id,...(thread?{}:{state:plan.start})};
    if(!run(author,'create','create',data,'allowed')||!read(recipient,'receive',[first])||!read(other,'isolated',[]))return report;
    if(thread){
      const reply=values('probe.two',author),second={...reply,author:recipient.id};
      if(!run(recipient,'reply','create',reply,'allowed')||!read(author,'returned',[first,second]))return report;
      const parallel=values('probe.other',other);
      if(!run(author,'other','create',parallel,'allowed')||!read(other,'separate',[{...parallel,author:author.id}])||
         !read(recipient,'retained',[first,second]))return report;
      if(plan.groups){
        const group='probe.group',outsider=people[3],members=[recipient,other];
        const definition={id:group,name:'Team',...Object.fromEntries(groupSlots(plan).map((slot,i)=>[slot,members[i]?.id??'']))};
        const note={id:'note.one',group,f1:'shared'},reply={id:'note.two',group,f1:'second'};
        const observed={...note,author:author.id};
        if(!run(author,'group','openGroup',definition,'allowed')||!read(other,'invited',[{...definition,owner:author.id}],'groups')||
          !read(outsider,'closed',[],'groups')||!run(author,'share','post',note,'allowed')||
          !read(other,'groupRead',[observed],'posts')||!run(other,'groupReply','post',reply,'allowed')||
          !read(recipient,'groupReturned',[observed,{...reply,author:other.id}],'posts')||!read(outsider,'private',[],'posts')||
          !run(outsider,'notInvited','post',{...reply,id:'outside'},'denied')||!read(recipient,'directOnly',[first,second]))return report;
      }
    }else{
      if(direct&&!run(other,'unassigned','move1',{id:first.id},'denied'))return report;
      for(const [index,move] of plan.steps.entries()){
        const op='move'+(index+1),person=move.by==='sender'?author:recipient;
        if(!run(person,'advance',op,{id:first.id},'allowed')||!run(person,'repeat',op,{id:first.id},'denied'))return report;
        first.state=move.state;
        if(!read(person===author?recipient:author,'returned',[first]))return report;
        if(direct&&!read(other,'otherAfter',[]))return report;
      }
      if(plan.uniqueOn.length){
        const second=people[1],conflict={...data,id:'probe.duplicate'};
        const pending={...conflict,state:plan.start,author:second.id};
        if(!run(second,'duplicate','create',conflict,'allowed')||!read(recipient,'pending',[first,pending])||
          !run(recipient,'conflict','move1',{id:conflict.id},'denied')||!read(second,'unchanged',[pending])||
          !read(author,'original',[first]))return report;
        // A blanket one-per-person or one-per-resource check would also deny
        // the duplicate. Change exactly one key at a time to distinguish them.
        const applicantRows=[pending];
        for(const key of plan.uniqueOn){
          const index=plan.fields.findIndex(f=>f.label===key),field=plan.fields[index];
          const otherValue=field.kind==='integer'?47:field.kind==='date'?'2031-05-19':field.kind==='time'?'15:25':
            field.kind==='choice'?field.options[0]:'Different '+(index+1);
          const next={...conflict,id:'probe.distinct.'+index,['f'+(index+1)]:otherValue};
          if(!run(second,'resubmit','create',next,'allowed'))return report;
          const accepted=run(recipient,'distinct','move1',{id:next.id},'allowed');
          report.steps.at(-1).distinctField=key;
          applicantRows.push({...next,state:plan.steps[0].state,author:second.id});
          if(!accepted||!read(second,'decision',applicantRows))return report;
        }
      }
    }
    report.status='passed';
  }catch{report.reason='execution';}
  return report;
}
