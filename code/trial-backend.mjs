// A local project-level switch. Never infer the project from the last browser
// session, and never send the linked IR or example inputs through a public route.
import {parseArgs} from 'node:util';
import {existsSync} from 'node:fs';
import {readStudioConfig} from './studio-config.mjs';
import {Store} from './agent-v1/server/store.mjs';
import {configureTrialBackend,trialBackend} from './agent-v1/server/core/rdl-v2/storage.mjs';
import {readTrialContract} from './agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {readSpaceRecord} from './agent-v1/server/requirements/space/space-store.mjs';
const {values}=parseArgs({options:{project:{type:'string'},'data-dir':{type:'string'},set:{type:'string'},contract:{type:'boolean'}}});
const {dataRoot}=readStudioConfig({overrides:{dataDir:values['data-dir']}}).options;
if(!values.project||!existsSync(dataRoot))throw Error('Specify --project and an existing Studio --data-dir.');
const store=new Store({dataRoot}),project=store.readProject(values.project);
if(!project)throw Error('No matching project in the specified Studio store.');
const dir=store.projectDir(project.id);
if(values.set!==undefined)configureTrialBackend(dir,values.set);
const space=readSpaceRecord(dir)?.space,backend=trialBackend(dir);
const ir=space&&backend==='rdl-v2'?readTrialContract(dir):null;
const summary={project:project.id,backend,executor:!space?'pending':ir?.version??'legacy',spec:ir?.spec??null};
console.log(JSON.stringify(values.contract&&ir?ir:summary,null,2));
