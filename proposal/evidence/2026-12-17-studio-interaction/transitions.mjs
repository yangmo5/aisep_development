import {readPrototypeTrial,updatePrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {linkedActions} from '../../../code/agent-v1/ui/studio/linked-records.js';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {randomUUID} from 'node:crypto';import assert from 'node:assert/strict';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-state-check-'));
const output=[];
for(const [k,tests] of [['p_20261216_9c0f43',[['action.order.confirm','X0'],['action.order.cancel','X0'],['action.order.confirm','X2'],['action.order.cancel','X2']]],['p_20261216_08b8b7',[['action.printTask.start','J13']]]]){
 const d=path.join(dir,k);fs.cpSync(path.join('code/data/studio-roles-1216/projects',k),d,{recursive:true});
 let t=readPrototypeTrial(d);const rows=t.linkedRecords.tables;
 for(const [a,key] of tests){const tr=t.linkedRecords.tables;const tab=tr.find(q=>q.links.some(l=>l.actionId===a)),link=tab.links.find(l=>l.actionId===a),rule=linkedActions(tr),row=tab.rows.find(r=>r[tab.key]===key),blocked=rule.blocker(link,row);
 const allowed=a==='action.order.cancel'&&key==='X2';const can=rule.available(link,row)&&!blocked;assert.equal(can,allowed,JSON.stringify({a,key,link}));
 const next=updatePrototypeTrial(d,{}, {kind:'command',actionId:a,input:{[link.inputId]:key},roleId:t.roleId,expectedRevision:t.revision,version:t.version,requestId:randomUUID()});
 const record={id:a,key,uiAvailable:can,dependency:blocked?.row[blocked.table.key],result:next.last.status,changed:t.worldHash!==next.worldHash};output.push(record);
 assert.equal(next.last.status,allowed?'allowed':'denied');assert.equal(record.changed,allowed);
 if(allowed){for(const index of [0,2])assert.deepEqual(next.linkedRecords.tables[index].rows,rows[index].rows)}
 t=next;
 }
}
fs.writeFileSync(new URL('transitions.json',import.meta.url),JSON.stringify(output,null,2));console.table(output);
