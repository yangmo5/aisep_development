import fs from 'node:fs';
import path from 'node:path';
import {compileProcess} from '../../../code/agent-v1/server/core/process-draft.mjs';
import {validateDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-schema.mjs';
import {compileDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {validateCompiledSpace} from '../../../code/agent-v1/server/requirements/space/drafting/draft-gate.mjs';
for(const run of process.argv.slice(2)){
 const read=f=>fs.readFileSync(path.join(import.meta.dirname,run+f),'utf8');
 const {request:text}=JSON.parse(read('.json'));
 try{
  const source=JSON.parse(read('-answers.jsonl').trim().split('\n')[0]).text;
  const draft=compileProcess(text,JSON.parse(source));
  const v=validateDraft(draft,{inputText:text});if(!v.valid)throw Error(JSON.stringify(v.diagnostics.slice(0,4)));
  const {space}=compileDraft(draft);const gate=validateCompiledSpace(space,{trajectoryId:space.trajectories[0].id});
  console.log(run,gate.ok,gate.diagnostics.slice(0,3));
 }catch(e){console.log(run,e.stack.split('\n').slice(0,6));process.exitCode=1;}
}
