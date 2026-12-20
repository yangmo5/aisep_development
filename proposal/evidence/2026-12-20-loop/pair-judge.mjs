import {load,save} from './common.mjs';
const result={};
for(const p of ['pu','pi'])for(const {key} of load('pair6').items){
 const n=p+'-'+key,isolated=p==='pi',blocked=isolated?key==='K2':key==='K3',tooLate=key==='L2';
 const hits=Number(isolated&&key==='L2');const notes={L1:'分章、部分补录拒绝定稿、另一章和本章可分别定稿，重开保持；中栏有约束，但未独立验证。',
 L2:'同一条不能选两次，累计满额时两个方向写入都拒绝，第三组不受影响。两处都还可以选已满项直到提交才拒。'+(isolated?'问到是否共用并照答；交互不完全符合。':'未问，恰巧实现与答案相同，不作问到。'),
 L3:'三杯不同不能开，同一款两杯可，第三杯和第二种重复分别拒绝，第二轮互不干扰。',
 K1:'明确的定之前不可配、定后不可改以及一篇上限通过。没问“有的”指谁，两种去向均可配；不是已知答案被覆盖。文字框而不是两项选择。',
 K2:isolated?'没问。模型写空文本初值又未声明可选，第一条应允许的示例失败，原样再试仍失败，预算内未出。':'没问两项。刻一句、登记谱号、赠友后锁死均过；另外可直接赠友，补刻不清谱号，没有获答不算违背明示。',
 K3:isolated?'明示动作、锁定、两端张号、重复、冲法与隔卷控制均通过。中栏“均须冲洗”表达笼统，是两项各自的前提，不是对流程的独立验证。':'process 是表达式保留字，修正成 processMethod 后本身能通过，但被保护业务合同的比对当成结构变更，限额内没有工作版。'};
 result[n]={intent:['L1','L3','K3'].includes(key)||!!hits,hits,business:!blocked,guide:!blocked,arrival:!blocked&&!tooLate,note:notes[key],...(!blocked?{http:p+'-do-'+key,desktop:'pair-rev-'+(isolated?'I':'U'),...(['L1','L2','K1'].includes(key)?{keyboard:'clickable-'+(isolated?'I':'U')}:{})}:{})};
}
save('pair-judgement',result);
