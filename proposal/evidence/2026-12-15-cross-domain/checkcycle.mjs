import {cycleDraft} from '../../../code/agent-v1/server/core/cycle-draft.mjs';import {compileDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs';import {validateDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-schema.mjs';import {validateCompiledSpace} from '../../../code/agent-v1/server/requirements/space/drafting/draft-gate.mjs';import {pick} from './kit.mjs';import {read}from'./shared.mjs';
for(const k of process.argv.slice(2)){
 const key=k.split('/')[1],c=pick(key),text=c.firstMessage+'\n'+c.customerAnswer;try{const spec=read(k+'-answer-1.txt').tool;
 const {draft}=cycleDraft(text,spec);const v=validateDraft(draft,{inputText:text});console.log(k,v.valid,v.diagnostics?.slice(0,3));if(v.valid){const r=compileDraft(draft);console.log(r.diagnostics?.slice(0,3));if(r.space){let g=validateCompiledSpace(r.space,{trajectoryId:r.space.trajectories[0].id});console.log(g.ok,g.diagnostics?.slice(0,3))}}}catch(e){console.log(e.stack.slice(0,300))}
}

