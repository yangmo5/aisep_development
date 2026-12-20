// Neutral, cross-domain shapes used only to reduce avoidable DSL retries.
// They are syntax demonstrations, not business requirements, answers or expectations.
const refs=['source.initial'];
export const neutralRecordType={kind:'record',fields:[{id:'entry.label',valueType:{kind:'text'},nullable:false,nonEmpty:true}]};
export const neutralEntityExample={
 id:'entity.records',name:'记录集合',sourceRefs:refs,
 fields:[{id:'records.entries',name:'条目列表',valueType:{kind:'list',elementType:neutralRecordType},nullable:false,nonEmpty:false,sourceRefs:refs}],
};
export const neutralActionExample={
 id:'action.append-record',name:'追加记录',entityId:'entity.records',sourceRefs:refs,
 inputFields:[],allowedRoles:[],guard:null,
 effects:[{fieldId:'records.entries',value:{op:'concat',left:{op:'field',id:'records.entries'},right:{op:'list',elementType:neutralRecordType,items:[{op:'record',valueType:neutralRecordType,fields:{'entry.label':{op:'literal',valueType:{kind:'text'},value:'示例'}}}]}}}],
 notices:[{status:'allowed',condition:null,message:{op:'literal',valueType:{kind:'text'},value:'已追加'}}],
};
export const neutralScenarioExample={
 id:'scenario.append-record',name:'追加记录示例',entityId:'entity.records',sourceRefs:refs,acceptanceIds:[],
 initialState:{'records.entries':[]},
 steps:[{id:'step.append-record',actionId:'action.append-record',actorRoles:[],input:{},expect:{status:'allowed',state:{'records.entries':[{'entry.label':'示例'}]},notices:['已追加']}}],
};
export const proposalExamples={
 'entities.upsert':neutralEntityExample,
 'actions.upsert':neutralActionExample,
 'scenarios.upsert':neutralScenarioExample,
};
export const proposalStrategyText=[
 '问题必要性：首阶段的 upsert 数量上限不是配额，普通批次每批 1–4 项也是上限；没有真实新信息时不要为了填满目标/角色/验收/问题而制造对象或问题。',
 '发布 blocking 问题前核对：它会改变哪一条当前来源已明确条款或哪一类可观察行为；若来源已能解释，先用 propose-resolution 交人工审查，不重复问客户；若来源没有答案但该问题只涉及实现方式、外部调度触发方式、界面细节或编译器能力，不得阻塞全部建模。若外部调度本身是当前目标要求且来源缺失，仍保留具体待决项并澄清。',
 '复杂动作一笔先提交一个；需要类型关联时按最小原子依赖批次提交，不要一次塞入多条巨型动作和场景。',
 '规则方向：if A then B 是前向转移/效果，only A then B 是前置条件候选，always C 才是全局不变量；不能从前向转移直接逆推全局约束。新增 constraint 或关键 guard 加强必须给出 ruleEvidence（transition/precondition/invariant/derived/assumption + 精确来源 basis）；额外 assumption 只能待人工审查，不能自报已证。',
].join('\n');




