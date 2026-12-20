// Values here are fictional trial examples only. No extra fields, actors or
// policies are added, and action guards still check every example.
export function sampleValue(field,example,index,maximum){
  if(!index || !example || typeof example!=='string')return example;
  const zh=/\p{Script=Han}/u.test(field);
  const names=[[/用途|事由|purpose|expense|justification/iu,['办公耗材','客户拜访','培训资料','市内交通'],['Office supplies','Client visit','Workshop materials','Local transit']],
    [/姓名|借用人|申请人|联系人|borrower|name$/iu,['陈晨','周岚','唐宁','王佳'],['Taylor','Jordan','Avery','Casey']],
    [/文件名|标题|headline|file name/iu,['入职手册','培训材料','活动日程','工作简报'],['Team handbook','Workshop notes','Event schedule','Weekly digest']],
    [/房号|房间|room/iu,['3-202','1-306','5-107','2-101'],['3-202','1-306','5-107','2-101']],
    [/问题描述|故障|issue|problem/iu,['门锁卡住','灯具不亮','空调漏水','水龙头松动'],['Stuck lock','Light not working','Leaking AC unit','Loose tap']]];
  const match=names.find(([pattern])=>pattern.test(field));
  const choice=match?.[zh?1:2][(index-1)%4];
  const value=choice&&choice!==example?choice:example+' '+String(index+1);
  return Array.from(value).slice(0,maximum??180).join('');
}
