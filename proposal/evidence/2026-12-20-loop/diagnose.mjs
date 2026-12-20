import {compileComposableRules,sameRepairContract} from '../../../code/agent-v1/server/core/composable-draft.mjs';
import {compileDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {validateCompiledSpace} from '../../../code/agent-v1/server/requirements/space/drafting/draft-gate.mjs';
import {load,save} from './common.mjs';
const [tag,...sources]=process.argv.slice(2);let all=[];
for(const src of sources){const p=load(src),text=load(p.dataset??'blind12').items.find(x=>x.key===p.key).first;let prior;
 for(const [n,x] of p.calls.entries()){if(!x.content)continue;let entry={src,n:n+1};all.push(entry);try{const plan=JSON.parse(x.content).rules;if(!plan){entry.other=Object.keys(JSON.parse(x.content));continue}if(prior)entry.same=sameRepairContract(prior,plan);prior=plan;const {draft}=compileComposableRules(text,plan);const {space,diagnostics}=compileDraft(draft);entry.diagnostics=diagnostics;if(space){const gate=validateCompiledSpace(space);entry.gate=gate.ok;entry.errs=gate.diagnostics}}catch(e){entry.error=e.message?.slice(0,260)}console.log(src,n+1,entry.same,entry.error,entry.gate,JSON.stringify(entry.errs??entry.diagnostics)?.slice(0,340));}}
save(tag,all);
