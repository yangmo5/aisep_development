import {pairs,raw,runs,cost,lock} from './ledger.mjs';import {read,put,has} from './base.mjs';import assert from 'node:assert/strict';
const notes={
 U1:['家庭电路','中止','未测','未测','18 次请求后触及时间上限。原话要求受影响房间和超载判断，补答给了计算口径。','修正用完 16 次，仍无可试工作版。'],
 U2:['训犬进阶','部分','失败','未测','5/5 可以手动达标。4/4 同样可以，刷新仍为已达标。另从合法的一级 5/5 出发，二级 3/5 后三级 1/1 进入正式记录。','返回 409，需要继续分析，当前工作版未变。','U2mA/gate-4 U2mA/gate-5 U2mA/operate'],
 U3:['洗衣分桶','部分','失败','未测','初测看板提示手选程序不一致。另用六件衣物对照，明确禁混的红白衣和可合洗的白衣都选标准洗，两桶只显示相同程序。缺按洗标判定和推荐。','询问修改对象，零候选。','U3nA/operate U3nA/fabric'],
 P1:['织物组织图','失败','失败','未测','周期矩阵、四连和不齐行都能存字符串。自定义视图回传的版本串末位与声明不同，未能显示。无法读出最小循环和超限格子。','出现关联对象范围确认，尚无修改后的可试版本。','P1nA/operate P1rD/operate'],
 P2:['礼堂混响','中止','未测','未测','已给出分频公式，出现两条建模输出校验错误，12 次请求后触及时间上限。','再次触及时间上限。',''],
 P3:['镜片移心','通过','通过','失败','左右移心 0 和 −1 得 50/52，+2 和 −2 得 59/59，重开可查。改后左圈填 55，右圈仍空。新旧同径都为 59/59，只有手填 55/50 才得到 59/54。','局部修改返回 409。变更技术复查点了继续分析，仍无候选。修正也停在 409。','P3mA/operate P3xA/after P3mD/operate P3rD/operate P3zD/operate'],
 C1:['猫放归协作','中止','未测','未测','已给同一耳标重复上报和放归先后要求，24 次请求用尽。','修正触及时间上限。'],
 C2:['共享厨房','中止','未测','未测','首答已写出厨师、留样员和分餐员先后关系。累计 24 次，接近时限仍无可试工作版。','修正仍触及上限。'],
 C3:['共享打印','部分','部分','失败','三身份确认后 J12 开打，J13 手工标缺料后拒绝且数据未变。只有事前确认重打，不能录失败再重打。改后 J15 仍只有原动作。','修改和修正都要求重述修改对象，零候选。','C3nA/mouse C3nA/roles C3xA/mouse C3rD/button'],
 E1:['诊所批次账','通过','通过','失败','两批余数从 8 和 1 降到 7 和 0，应收 80 和 70。缺货确认被拒，取消单不计费。改后旧单仍为 80，新单也是 80，预期 85。没有开封时长输入。','原话和明确指出接种单确认的修正，都返回零候选。','E1mA/mouse E1mA/details E1mA/details-c E1mD/nav E1cA/mouse E1rA/mouse E1cD/after'],
 E2:['法律咨询券','失败','失败','未测','同一账户的三次余额 1、0、0 均由人填写，每次仍显示 50 元。自然轮另录初始 2 张，连点核销 3 次仍余额 2、补贴 0。','返回 409，尚未继续分析。','E2mA/operate E2nA/operate'],
 E3:['绿植租摆','部分','通过','未测','领用一盆从 5 减到 4。工单计材料 12 元，未按每盆 30 元另计换植费，缺合同月租，还显示收款。另测库存 1 领 2 被拒，数据未变。','返回 409，尚未继续分析。','E3mA/operate E3mA/over']
};
const dr={P1:'修正后可识别 2×2 并指出不齐行。整行四连提示缺组织点，最大浮长显示 3，未复现封存的四格判据。',P3:'修正后能保存两组正确结果并重开。额外短指令实验也得到可用文件。',C1:'修正后目录仍空。',C3:'修正后页面有控件，脚本仍是占位符，录入需求没有反应。',E1:'首版、变更、修正三份文件摘要相同。同一浏览器里两次后续新单都为 80，旧单仍为 80。',U2:'修正未完成。另加短指令仍只见标题。'};
const aggregate={both:0,onlyStudio:0,onlyDirect:0,neither:0};const groups={};
const rows=pairs.map(p=>{const {id,sourceA:a,sourceD:d}=p;const [name,first,contrast,change,observed,repair,evidence='']=notes[id];const e=id==='E1';const study=[first,contrast,change];const direct=['中止','未测',e?'失败':'未测'];const done=st=>st.every(x=>x==='通过');const category=done(study)?(done(direct)?'both':'onlyStudio'):(done(direct)?'onlyDirect':'neither');aggregate[category]++;const g=groups[id[0]]??={total:0,studio:0,direct:0};g.total++;g.studio+=Number(done(study));g.direct+=Number(done(direct));
 const docs=evidence.split(' ').filter(Boolean).map(s=>'checks/'+s+'.json');const browser='checks/'+d+'/browser.json';const rr='checks/'+id+'rD/browser.json';for(const n of [browser,rr,`inspect/${a}.json`,id==='E1'?'runs/E1iA.json':id==='C3'?'runs/C3hA.json':null])if(n&&has(n))docs.push(n);const receipts=[...new Set([id+'nA',id+'nD',a,d,p.changeA,p.changeD,has(`runs/${id}xA.json`)?`${id}xA`:null,p.repairA,p.repairD].filter(Boolean))];
 const interaction=docs.filter(t=>t.startsWith('checks/')).map(n=>{const v=read(n);return {file:n,actionEntries:v.actions?.length??null,views:(v.views??v.steps)?.length??0,driverError:!!v.error}});
 return {id,name,primary:p.main,category,studio:{stages:study,observed,repair},direct:{stages:direct,residual:e?'首版文件可完成与 Studio 相同的两笔正例、缺货和取消。':id==='C1'?'未留下网页。':id==='P3'?'输入五个数后，保存按钮仍禁用。':'没有完整脚本，浏览器未得到可操作的业务结果。',repair:dr[id]??'修正后仍无完整脚本。'},receipts,docs,interaction};});
export const matrix={code:lock.code,seal:cost.seal,stageOrder:['首个正确结果','反例','一次规则变更'],aggregate,groups,rows};
const details=['# 十二题逐题记录','','[返回实验报告](receipt.md) · [封存判据](sealed.json) · [逐次用量和问答](cost.json) · [判分和操作索引](matrix.json)','','每题三项依次为首个正确结果、反例、一次变更。每项按当时已传达的业务信息判定。“部分”与“中止”均未通过。任一前件缺失，后续未测仍保留全题分母。直接 Harness 触及上限后留下的结果单记，诊所也作变更诊断。','','A 表示 AISEP，D 表示直接 Harness。n 是自然轮，m 是合并答复后双方从空白重放，c 是变更，x 是同次变更的技术复核，r 是修正，h 和 i 是 AI 起草，z 是事后短指令诊断。时间扣除了模拟客户等候，含启动、页面等待和清理。token 为已有回执，问号表示另有未知。',''];
for(const [i,p] of pairs.entries()){
 const v=rows[i];const show=r=>`${r.attempts} 条，${r.known.toLocaleString('en-US')}${r.unknown?' + ?':''} token，${r.elapsed==null?'耗时未知':(r.elapsed/1000).toFixed(1)+' 秒'}`;
 const get=k=>runs.find(x=>x.run===k);const files=v.docs.filter(n=>!v.interaction.find(x=>x.file===n)?.driverError).flatMap(n=>{const x=read(n),img=(x.views??x.steps)?.at(-1)?.shot;return [`[${n.replace(/\.json$/u,'')}](${n})`,...(img?[`[截图](${img})`]:[])]});
 details.push(`<a id="${p.id}"></a>`,`## ${p.id} ${v.name}`,'',`> ${p.topic}`,'',`自然轮先启动 ${p.first}。${p.extra.length?'两边重新开空项目，合并补充内容为“'+p.extra.join(' ')+'”':'双方都没有取得额外业务信息，直接以自然轮作为主对照。'}${['P2','P3'].includes(p.id)?'自然轮受调度中断影响，详见[事故记录](incident.md)。':''}`,'',`预存变更为“${p.change}”${p.changeA||p.changeD?'':'本题没有提交该变更。'}`,'','| 侧别 | 业务判定 | 主对照消息或请求与已知消耗 |','| --- | --- | --- |',`| [AISEP](runs/${p.sourceA}.json) | ${v.studio.stages.join(' / ')} | ${show(get(p.sourceA))} |`,`| [直接 Harness](runs/${p.sourceD}.json) | ${v.direct.stages.join(' / ')} | ${show(get(p.sourceD))} |`,'',`**Studio**　${v.studio.observed}${v.studio.repair}`,'',`**Harness**　${v.direct.residual}${v.direct.repair}`,'',`**运行回执**　${v.receipts.map(k=>`[${k}](runs/${k}.json)`).join(' · ')}`,'',`**操作和读回**　${files.join(' · ')||'无可操作的页面。'}${v.interaction.some(s=>s.driverError)?' 另见[禁用的保存按钮](checks/P3mD/operate.json)。':''}`,'');
}
export const book=details.join('\n');if(process.argv[2]==='--write-matrix'){put('matrix.json',matrix);put('cases.md',book);console.log(aggregate,groups)}

