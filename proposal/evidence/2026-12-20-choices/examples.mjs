import {save,load} from './common.mjs';
const op=(name,args)=>['action.rules.'+name,args];
const item=(project,title,...commands)=>({project,title,commands});
const pot=(id,name)=>op('createPot',{id,name,flowers:2});
const pollen=(id,motherId,fatherId)=>op('pollinate',{id,motherId,fatherId});
const clue=(id,name,volume)=>op('record',{id,name,volume});
const decide=(foreshadow_id,final_kind)=>op('finalize',{foreshadow_id,final_kind});
const add=(id,itemName)=>op('registerItem',{id,itemName});
const tryOnce=(id,itemId,claimant,result)=>op('recordVerification',{id,itemId,claimant,result});
const song=(id,songName,singer,tempo)=>op('appendSong',{id,setlistId:'show',songName,singer,tempo});
const fee=(id,recording,dialect)=>op('calculate',{id,person:'小乔',recording,minutes:45,dialect});
const person=(id,salesperson)=>op('createCommission',{id,salesperson,month:'2026-12'});
const order=(id,commissionId,amount)=>op('recordOrder',{id,commissionId,amount});
const group=(id,name)=>op('createGroup',{id,name});
const score=(id,fromId,toId,score)=>op('submitScore',{id,fromId,toId,score});
const vote=(id,choice)=>op('vote',{id,proposalId:'p',choice});
const items=[
 item('answerscope-K1','伏笔与番外',clue('f1','旧灯塔',1),decide('f1','主线揭秘'),clue('f2','纸鹤',2),decide('f2','正文留白'),clue('f3','没有寄出的信',3)),
 item('retry-M2','听写费核对',fee('d1','方言片段',true),fee('d2','普通旁白',false)),
 item('answerwords-N4','月度销售提成',person('a','方圆'),person('b','远山'),order('o1','a',8000),order('o2','a',7000),order('o3','b',10000)),
 item('edge-N3','课堂小组互评',group('red','红组'),group('blue','蓝组'),group('green','绿组'),group('orange','橙组'),score('e1','red','blue',9),score('e2','red','green',8),score('e3','green','blue',9)),
 item('answerwords-N1','社团表决',op('createProposal',{id:'p',title:'周末读书会改到周六下午',deadline:load('answerwords-N1-trial').businessDate}),vote('v1','赞成'),['as','role.r1',2],vote('v2','反对'),['as','role.r1',3],vote('v3','弃权'),['as','role.r1',4]),
 item('fresh-N2','乐队演出歌单',op('createSetlist',{id:'show',title:'周五晚场'}),song('A','晨雾','阿森','慢歌'),song('B','夏日快车','小禾','快歌'),song('C','薄暮','林小满','慢歌')),
 item('answerscope-L2','花盆授粉记录',pot('a','红狮'),pot('b','白肋'),pot('c','苹果花'),pollen('p1','a','b'),pollen('p2','c','a')),
 item('answerwords-S2','展馆失物招领',add('a','蓝框眼镜盒'),add('b','棕色卡包'),add('c','灰色双肩包'),tryOnce('v1','a','林悦','通过'),tryOnce('v2','b','陈楠','未通过'),tryOnce('v3','c','陈楠','未通过'),tryOnce('v4','c','陈楠','未通过'))
];
save('examples',{items});
