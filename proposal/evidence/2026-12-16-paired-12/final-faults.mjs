import {read,put,has,now,file} from './base.mjs';import fs from 'node:fs';
for(const side of ['D','A']){const f='faults/E1'+side+'.json';if(!has('start/E1r'+side+'.json')){put('faults/unused-E1'+side+'.json',read(f));fs.writeFileSync(file(f),JSON.stringify({at:now(),from:'E1c'+side,feedback:'刚才的修改没有生效，请修改接种单确认时的诊查费和批次有效时间。新单按25元诊查费和开封后4小时规则，已确认的旧单金额不要改。'},null,2)+'\n')}}
put('faults/C1D.json',{at:now(),from:'C1mD',feedback:read('runs/C1mD.json').prompt+'\n刚才的目录里没有可以打开的网页，请修复，完成最初要求的操作，让我能实际试用。'});
