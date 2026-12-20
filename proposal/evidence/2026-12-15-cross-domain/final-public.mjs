import {spawnSync} from 'node:child_process';
import {file,read,hash,put,now} from './shared.mjs';
import assert from 'node:assert/strict';import fs from 'node:fs';
const release=process.env.AISEP_TRIAL_RELEASE??'final01', tag=process.argv[2]??'afterfinal', source=tag+'seed';assert.match(tag,/^[a-z0-9]+$/);const zip=read(release+'.json');const validate=()=>{for(const [f,h]of Object.entries(zip.files))assert.equal(hash('../../../tmp/cross-'+release+'/'+f),h)};
const list=[['locked','H01,H10','h-sheet','sheetafter'],['fixedreg','H05,H09','h-register','reglive'],['fixedsched','H08,H11,H12','h-schedule','schedlive'],['fixedgeo2','H02,Y02','geo-ui','geolive2'],['fixedstrip','H06','strip-ui','stripb'],['fixedshare','Y01','share-ui','shareb2'],['fixedduty','Y03','duty-ui','dutyb2'],['fixedgrade','Y04','grade-ui','gradeb']];
const report={started:now(),release,zip:zip.baseline,source,tag,scope:'Public after unsealing. Offline replay from first messages, observed questions, answers and change proposals. No live model. No human approval.',rows:[]};
const child=(args,env={})=>spawnSync(process.execPath,args,{cwd:import.meta.dirname,stdio:'inherit',windowsHide:true,env:{...process.env,AISEP_TRIAL_RELEASE:release,AISEP_TRIAL_ARCHIVE:'',AISEP_TRIAL_ARM:'',...env}}).status;
assert.ok(!fs.existsSync(file(tag+'-report.json'))&&!fs.existsSync(file(source))&&!fs.existsSync(file(tag)));validate();
for(const [original,ids,script,archive]of list){
 const selected=ids.split(',').filter(k=>!process.argv[3]||process.argv[3].split(',').includes(k));if(!selected.length)continue;
 const seedExit=child(['post-public.mjs',source,original,selected.join(','),'1']);
 for(const key of selected){const intake=`${source}/${key}-answer.json`,step=`${tag}/${key}.json`;const a=fs.existsSync(file(intake))?read(intake):{};
 const row={key,original,archive,seedExit,intake,first:a.firstStatus,questions:a.questionIds,ready:a.pass,excludes:a.excludedLaterFallbacks};report.rows.push(row);
 if(a.pass&&a.root==='tmp/cross-'+release+'/code'&&a.builds===0&&a.modelCalls===0){const args=script==='h-sheet'?[source,key,'current','--live']:script.startsWith('h-')||script==='geo-ui'?[key,'--live']:['--live'];
 row.exit=child([script+'.mjs',tag,...args],{AISEP_TRIAL_ARM:source,AISEP_TRIAL_ARCHIVE:archive});
 const b=fs.existsSync(file(step))?read(step):{};Object.assign(row,{step,sha:b.end?hash(step):null,pass:!!(row.exit===0&&b.pass&&b.arm===source&&b.replays?.length&&b.calls===0&&b.builds===0),feedback:b.replays?.length,ms:b.readyMs,calls:b.calls,builds:b.builds,steps:b.steps?.map(s=>s.name),error:b.failure?.slice(0,180)});
 }else{row.pass=false;row.error=a.failure?.slice(0,220)??'No initial receipt';}if(!row.pass)process.exitCode=1;
 }}
validate();report.end=now();report.byGroup=Object.fromEntries(['H','Y'].map(k=>{const r=report.rows.filter(o=>o.key.startsWith(k));return[k,[r.filter(v=>v.pass).length,r.length]]}));put(tag+'-report.json',report);console.log(report.byGroup);

