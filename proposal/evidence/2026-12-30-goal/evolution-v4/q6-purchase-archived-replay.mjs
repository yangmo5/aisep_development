// Replay one previously recorded independent response only if its entire blind
// input and instruction match. No model call, candidate edit or user approval.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {version} from '../../../../code/kernel/gen/change.mjs';
import {healPreservationRegression} from '../../../../code/kernel/gen/plan-and-revise.mjs';
import {preserveBusiness} from '../../../../code/server/core/kernel-preservation.mjs';

const root='E:/AISEP_New/tmp/goal-20261230/evolution-v4';
const evidence='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v4';
const name=process.argv[2] ?? 'q6-purchase-archived-replay';
if (!/^q6-purchase-[a-z0-9-]+$/u.test(name)) throw Error('Invalid isolated replay name');
const dir=`${root}/${name}`;
if (fs.existsSync(dir)) throw Error('Replay already exists');
fs.mkdirSync(dir,{recursive:true});
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const hash=value=>createHash('sha256').update(value).digest('hex');
const files=[`${root}/archive/working.sqlite`,`${root}/archive/candidate.json`];
const before=files.map(file=>hash(fs.readFileSync(file)));
const previous=version(files[0]),checked=read(files[1]),sources=read(`${root}/archive/sources.json`).sources;
const originals=[sources.at(-1).text];
const trialReaders=new Set(previous.contract.roles.flatMap(role=>[`${role}-1`,`${role}-2`]));
const preserve=value=>preserveBusiness(previous,value,{originals,trialReaders});
let first; try {preserve(checked);} catch (error) {first=error;}
const initial=first?.diagnostic;
if (initial?.reason!=='OUTCOME_EVIDENCE_MISSING') throw Error('Archived first gap changed');
const preservation={status:'rejected',reason:first};
const recordedInput=read(`${root}/live-anchor-01/preservation-outcome-input.json`);
const recordedAnswer=read(`${root}/live-anchor-01/preservation-outcome-response.json`);
const request=read(`${evidence}/live-anchor-01-calls.jsonl`);
const ledger={record:()=>({seq:1}),begin:()=>({finish(){}}),formatRefs:()=>''};
let matched=false,calls=0;
const result=await healPreservationRegression({preservation,ledger,lane:'lane-4-structural',
  totalPeerFixes:0,maxFixRounds:1,checked,initial:checked,previous,sources,dir,
  execution:{ask:()=>async(stage,instruction,input)=>{
    calls++;
    matched=stage==='expectation' && hash(instruction)===request.instructionHash && isDeepStrictEqual(input,recordedInput);
    if (!matched || calls!==1) throw Object.assign(new Error('ARCHIVED_REQUEST_MISMATCH'),{code:'ARCHIVED_REQUEST_MISMATCH'});
    return JSON.stringify(recordedAnswer);
  }},orchestration:{preserve}});
const receipt={kind:'archived independent model reply replayed on current code; no model call or user approval',
  matched,calls,healed:result.healed,first:initial,next:preservation.reason?.diagnostic,
  hashesUnchanged:files.every((file,i)=>before[i]===hash(fs.readFileSync(file)))};
fs.writeFileSync(`${evidence}/${name}.json`,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(receipt));
