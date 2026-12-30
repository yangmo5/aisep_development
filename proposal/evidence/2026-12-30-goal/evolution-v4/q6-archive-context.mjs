// Offline inspection of archived synthetic cases; no model call or user approval.
import {readFileSync} from 'node:fs';
import {version} from '../../../../code/kernel/gen/change.mjs';

const root='E:/AISEP_New/tmp/goal-20261230/evolution-v3';
const previous=version(`${root}/archive/baseline/kernel/working.sqlite`);
const checked=JSON.parse(readFileSync(`${root}/live-independent-01/result.json`,'utf8'));
const old=previous.contract.scenarios.find(scene=>scene.id==='mainFlow');
const witness=checked.verification.scenarios.find(scene=>scene.id==='mainFlowPartialReceipt');
if (!old || !witness || !checked.verification.passedIds.includes(witness.id)) throw new Error('Missing archived control');
console.log(JSON.stringify({old,witness},null,2));
