// Preview manual practice edits against installed working versions. No writes or server needed.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {currentPractices,resolvePractice} from '../server/knowledge/practices.mjs';
import {readSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readSourceBundle} from '../server/requirements/space/hci/conversation-sources.mjs';

const library=new URL('../../software_engineering_templates/practices/',import.meta.url);
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/u,''));
const {current,editions}=read(new URL('manifest.json',library));
const fields=['title','scope','guidance','exceptions','check','basis','sources'];
function compare(practice,proposed) {
  if(!practice)return ['unresolved'];
  const next=proposed.get(practice.id);
  return next?fields.filter(key=>!isDeepStrictEqual(practice[key],next[key])):['removed'];
}

export function practiceImpact(dataRoot,rows=read(new URL(`${current}.json`,library))) {
  const version=rows[0]?.version;
  const proposed=new Map(rows.map(row=>[row.id,row]));
  if(!version||proposed.size!==rows.length||rows.some(row=>!row.id||row.version!==version))
    throw Error('Provide one edition with distinct practice IDs and a single version.');
  const digest=createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  if(editions[version] && editions[version]!==digest)throw Error(`Edition ${version} already exists with different content.`);
  const changes=currentPractices.map(p=>({id:p.id,fields:compare(p,proposed)})).filter(p=>p.fields.length);
  for(const id of proposed.keys())if(!currentPractices.some(p=>p.id===id))changes.push({id,fields:['added']});
  const projects=[];
  const root=path.join(dataRoot,'projects');
  for(const entry of fs.readdirSync(root,{withFileTypes:true})) {
    if(!entry.isDirectory())continue;
    const id=entry.name,dir=path.join(root,id);
    try {
      const record=readSpaceRecord(dir);
      if(!record){projects.push({id,status:'no-working-version'});continue;}
      const {revision,space}=record;
      const bundle=space.events.findLast(e=>e.kind==='space_draft_installed')?.sourceBundleHash;
      if(!bundle){projects.push({id,revision,status:'no-source-bundle'});continue;}
      const {knowledge}=readSourceBundle(dir,bundle,{expectedProjectId:id});
      const pins=knowledge.filter(ref=>ref.id.startsWith('knowledge.practice.')).map(ref=>({
        id:ref.id.slice('knowledge.practice.'.length),version:ref.version,hash:ref.hash,
        fields:compare(resolvePractice(ref),proposed),
      }));
      projects.push({id,revision,bundle,pins,status:pins.some(p=>p.fields.length)?'review':pins.length?'unchanged':'no-practices'});
    }catch(error){projects.push({id,status:'unverified',reason:error.code||'READ_ERROR'});}
  }
  return {current,proposed:version,digest,changes,projects};
}
if(import.meta.main){
  const [dataRoot,candidate]=process.argv.slice(2);
  if(!dataRoot)throw Error('Usage: node agent-v1/scripts/practice-impact.mjs <data-dir> [candidate.json]');
  console.log(JSON.stringify(practiceImpact(dataRoot,candidate?read(candidate):undefined),null,2));
}
