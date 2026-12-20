import {load} from './common.mjs';
import {compileComposableRules,sameRepairContract} from '../../../code/agent-v1/server/core/composable-draft.mjs';
import {compileDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
for(const s of ['fresh-N3','answerfresh-N4','answerfresh-N1']){const x=load(s); const item=load('holdout').items.find(i=>i.key===x.key); const p=x.calls.slice(0,2).map(c=>JSON.parse(c.content).rules);console.log(s,'contract',sameRepairContract(...p));for(const [j,r] of p.entries())try{const {draft}=compileComposableRules(item.first,r);const {space,diagnostics}=compileDraft(draft);console.log(j,!!space,JSON.stringify(diagnostics).slice(0,250));}catch(e){console.log(j,e.stack.slice(0,410))}}
