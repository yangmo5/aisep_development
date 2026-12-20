import {interaction,between,pathOf} from './interaction-kit.mjs';
import {col,input,requireShape} from './process-kit.mjs';
import {validPulse,pulseRate} from '../requirements/space/pulse.mjs';

// Guard against a textual interaction promising playback above an inert table.
// This is a mismatch check, never a selection of an editor by app name.
export function needsPlayback(text){
 return /(?:每[一\d]?拍|格子?|每秒|节奏|闪灯|定时).{0,40}(?:循环播放|敲响|循环闪|发声)|(?:循环播放|循环闪灯|逐格播放|循环敲响).{0,40}(?:格|每拍|每秒|速度|拍子)|\b(?:pattern|steps?|beats?|pads?)\b.{0,40}\b(?:loop|playback|play on repeat)\b/iu.test(text);
}
// Strip phrases with a time denominator before examining any total. A bare
// duration, an ordinal or the speed “每秒 2 格” is not a count of steps.
function checkDimensions(source,p){
 const value=lexeme=>Number(lexeme.replace('两','二'))||'零一二三四五六七八九十'.indexOf(lexeme.replace('两','二'));
 const numbers=source.normalize('NFKC')
   .replace(/每(秒|分钟)\s*(?:走|播放|跳)?\s*(\d+(?:\.\d+)?|[一二两三四五六七八九十])\s*(?:个?[格拍]|步)/gu,(_,unit,n)=>{
     requireShape(p.bpm===value(n)*(unit==='秒'?60:1));return ' ';
   }).replace(/(\d+(?:\.\d+)?)\s*(?:steps?|beats?)\s*(?:per|\/)\s*(second|minute)s?\b/giu,(_,n,unit)=>{
     requireShape(p.bpm===+n*(unit.toLowerCase()==='second'?60:1));return ' ';
   }).replace(/(\d+(?:\.\d+)?)\s*BPM\b/giu,(_,n)=>{requireShape(p.bpm===+n);return ' ';});
 const count=numbers.match(/(?:^|[^第每格拍\d一二两三四五六七八九十])(\d+|[二两三四五六七八九十])\s*(?:个?[格拍](?!\s*(?:\/|每))|盏|steps?\b|pads?\b|beats?\b)/iu);
 if(count)requireShape(value(count[1])===p.steps);
}
export function pulseDraft(text,{title,...design}){
 const p={layout:'grid',...design};requireShape(validPulse(p));
 const silent=/(?:不要|不用|无需|不需要|不|无)(?:发声|声音?|音效|响声|出声|敲响)|静音灯|\b(?:silent|no (?:sound|audio)|without sound)\b/iu.test(text);
 const intent=text.replace(/(?:无需|不用|不需要|不要|不)(?:自动)?保存|\b(?:do not|don't|never|no need to) (?:auto(?:matically)?[ -]?)?save\b|\bno (?:saved )?(?:patterns?|presets?)\b/giu,' ');
 const save=/保存|收藏|存下|存起来|存为|存档|下次.{0,8}(?:打开|加载)|\b(?:save|store|persist|presets?)\b/iu.test(intent);
 requireShape(!/(?:自动保存|不能重名|名.{0,3}(?:不能重复|唯一)|改名|重命名|删除|速度.{0,6}\d+\s*(?:到|[-~至])\s*\d+|\b(?:auto[- ]?save|unique names?|rename|delete)\b)/iu.test(intent));
 requireShape(save===p.save&&!(silent&&p.sound)&&!(!silent&&!p.sound&&/(?:敲响|响声|发声|播放.{0,12}(?:拍|声音)|\b(?:beeps?|clicks?|sounds?)\b)/iu.test(text)));
 checkDimensions(text,p);
 if(/(?:[一1](?:圈|次|遍).{0,3}(?:停|结束)|不循环|\b(?:one pass|play once|no loop)\b)/iu.test(text))requireShape(!p.loop);
 else if(/循环|\bloop\b/iu.test(text))requireShape(p.loop);
 if(/(?:排成|摆成|绕成|围成)(?:一圈|圆)|环形|圆形|\b(?:in a circle|circular)\b/iu.test(text))requireShape(p.layout==='circle');
 if(/速度.{0,5}调|调速|\badjustable (?:tempo|speed)/iu.test(text))requireShape(p.adjustable);
 requireShape(!/(?:逐拍加速|每拍.{0,3}(?:加快|快\d|变速)|按错|多轨|\b(?:accelerate|polyrhythm|multi-track)\b)/iu.test(text));
 const description=/\p{Script=Han}/u.test(text)?`点选 ${p.steps} 格中的亮格，${p.sound?'亮格发声':'只亮灯'}。${p.save?'手动命名保存。':'仅当页试用。'}`:
   `Choose active steps out of ${p.steps}. ${p.sound?'Active steps sound.':'Light only.'} ${p.save?'Save by name.':'Play locally.'}`;
 const {tr,id,list,add,command,test,finish}=interaction(text,{title,...p},description);
 const op=p.save?'save':'play';
 const fields=[...(p.save?[col('name',tr('名称','Name'))]:[]),col('mask',tr('选中的格子','Active steps'),'integer'),col('bpm',tr('每分钟格数','Steps per minute'),'integer')];
 list('rows',p.save?tr('已保存的组合','Saved patterns'):tr('本次试用','Local pattern'),fields);
 const checks=[between(input(op,'mask'),0,2**p.steps-1),between(input(op,'bpm'),p.adjustable?pulseRate.min:p.bpm,p.adjustable?pulseRate.max:p.bpm)];
 if(p.save)add(op,tr('另存为新组合','Save new pattern'),'rows',{checks});
 else{
   // Playback itself is local. Validating a pattern has the same unchanged
   // world in RDL, a trial and an installed application, even on repeat.
   const fieldId=pathOf('rows');
   command(op,tr('检查播放参数','Check playback settings'),[id,...fields],checks,[{fieldId,expr:{field:fieldId}}]);
 }
 const row={id:'s1',...(p.save?{name:tr('第一组','First pattern')}:{}),mask:1,bpm:p.bpm};
 test(op,row,p.save?s=>s.rows.push(row):()=>{});test(op,{...row,id:'s2',mask:2**p.steps});
 return finish(tr('可选的格子和速度范围','Step and tempo bounds'));
}
