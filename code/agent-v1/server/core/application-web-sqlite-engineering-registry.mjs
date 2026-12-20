// Legacy profiles require fixed trusted server configuration. The separate
// default entry admits only explicit adopted v2 engineering observations.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

export const APPLICATION_ENGINEERING_SUITE_ID='application.web-sqlite-engineering';
export const APPLICATION_ENGINEERING_SUITE_ID_V3='application.web-sqlite-engineering-v3';
export const APPLICATION_ENGINEERING_CONFIG_SCHEMA='aisep-application-web-sqlite-engineering-config/1';
export const APPLICATION_ENGINEERING_CONFIG_PATH='core/application-web-sqlite-engineering.config.json';
const ENTRY='core/application-web-sqlite-engineering.mjs';
const DEFAULT_ENTRY='core/application-web-sqlite-engineering-v2.mjs';
const V3_ENTRY='core/application-web-sqlite-engineering-v3.mjs';
const defaultRoot=fileURLToPath(new URL('../',import.meta.url));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const closed=(value,keys)=>plain(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const fault=(code,message)=>Object.assign(new Error(message),{code});
const requireThat=(value,code,message)=>{if(!value)throw fault(code,message);};
const inside=(root,file)=>{const rel=path.relative(root,file);return rel===''||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel));};
const relative=value=>typeof value==='string'&&value.length<=200&&/^[A-Za-z0-9_.-][A-Za-z0-9_./-]*$/u.test(value)
  &&value.split('/').every(part=>part&&part!=='.'&&part!=='..'&&!part.endsWith('.')&&!/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/iu.test(part));
function regular(file,code,limit=4*1024*1024) {
  let current=path.parse(file).root;for(const part of file.slice(current.length).split(path.sep).filter(Boolean)){
    current=path.join(current,part);let info;try{info=fs.lstatSync(current);}catch{throw fault(code,'A maintained engineering checker/configuration file is missing.');}
    requireThat(!info.isSymbolicLink(),code,'Maintained engineering files cannot traverse links.');
  }
  const stat=fs.lstatSync(file);requireThat(stat.isFile()&&stat.nlink===1&&stat.size>0&&stat.size<=limit,code,'A bounded independent maintained file is required.');return fs.readFileSync(file);
}
export function readApplicationEngineeringConfiguration({root=defaultRoot,configurationPath,profileHash=null}={}) {
  requireThat(typeof root==='string'&&path.isAbsolute(root)&&typeof configurationPath==='string'&&path.isAbsolute(configurationPath)
    &&path.resolve(configurationPath)===path.join(path.resolve(root),...APPLICATION_ENGINEERING_CONFIG_PATH.split('/')),
  'APPLICATION_ENGINEERING_CONFIG_REQUIRED','An explicit fixed maintained engineering configuration is required.');
  const bytes=regular(path.resolve(configurationPath),'APPLICATION_ENGINEERING_CONFIG_REQUIRED',512*1024);let value;
  try{value=JSON.parse(bytes);}catch{throw fault('APPLICATION_ENGINEERING_CONFIG_REQUIRED','Engineering configuration must be strict JSON.');}
  requireThat(closed(value,['schema','profiles'])&&value.schema===APPLICATION_ENGINEERING_CONFIG_SCHEMA&&Array.isArray(value.profiles)
    &&value.profiles.length>0&&value.profiles.length<=128,'APPLICATION_ENGINEERING_CONFIG_REQUIRED','Complete versioned engineering configuration is required.');
  const hashes=new Set();
  for(const item of value.profiles){
    requireThat(closed(item,['profileHash','database','web'])&&/^[a-f0-9]{64}$/u.test(item.profileHash??'')&&!hashes.has(item.profileHash)
      &&closed(item.database,['file','probes'])&&relative(item.database.file)&&/\.(?:sqlite|sqlite3|db)$/u.test(item.database.file)
      &&Array.isArray(item.database.probes)&&item.database.probes.length>0&&item.database.probes.length<=32,
    'APPLICATION_ENGINEERING_CONFIG_REQUIRED','Each exact profile needs an explicit database file and bounded read-only probes.');hashes.add(item.profileHash);
    const ids=new Set();for(const probe of item.database.probes){
      requireThat(closed(probe,['id','sql','parameters','expectedRows'])&&typeof probe.id==='string'&&/^[A-Za-z0-9_.-]{1,100}$/u.test(probe.id)&&!ids.has(probe.id)
        &&typeof probe.sql==='string'&&probe.sql.length<=4096&&/^SELECT\s/iu.test(probe.sql)&&!/[;]|--|\/\*/u.test(probe.sql)
        &&Array.isArray(probe.parameters)&&probe.parameters.length<=64&&probe.parameters.every(value=>value===null||typeof value==='string'||typeof value==='number')
        &&Array.isArray(probe.expectedRows)&&probe.expectedRows.length<=512&&probe.expectedRows.every(plain)&&Buffer.byteLength(JSON.stringify(probe.expectedRows))<=65536,
      'APPLICATION_ENGINEERING_CONFIG_REQUIRED','Probes need explicit read-only SELECT SQL, parameters and independently expected rows.');ids.add(probe.id);
    }
    requireThat(closed(item.web,['path','statusCode','contentType','bodyIncludes'])&&typeof item.web.path==='string'&&/^\/[A-Za-z0-9/_.-]*$/u.test(item.web.path)
      &&!item.web.path.includes('..')&&Number.isInteger(item.web.statusCode)&&item.web.statusCode>=200&&item.web.statusCode<300
      &&typeof item.web.contentType==='string'&&item.web.contentType.length<=128&&item.web.contentType.startsWith('text/html')
      &&typeof item.web.bodyIncludes==='string'&&item.web.bodyIncludes.length>0&&item.web.bodyIncludes.length<=4096,
    'APPLICATION_ENGINEERING_CONFIG_REQUIRED','An explicit static Web response expectation is required.');
  }
  const selected=profileHash===null?null:value.profiles.find(item=>item.profileHash===profileHash);
  requireThat(profileHash===null||selected,'APPLICATION_ENGINEERING_CONFIG_REQUIRED','No maintained engineering configuration matches the exact adopted profile.');
  return {configuration:structuredClone(value),selected:structuredClone(selected),sha256:sha(bytes),bytes:bytes.length};
}

/** Pins actual relative static imports plus the separately read fixed JSON.
 * B independently checks this declared closure before any execution. */
export function createApplicationEngineeringVerifierRegistry({root=defaultRoot,configurationPath}={}) {
  root=path.resolve(root);readApplicationEngineeringConfiguration({root,configurationPath});
  return maintainedRegistry({root,entryPoint:ENTRY,configurationPath});
}

/** No per-profile configuration: only the versioned adopted v2 entry runs. */
export function createDefaultApplicationEngineeringVerifierRegistry({root=defaultRoot}={}) {
  return maintainedRegistry({root:path.resolve(root),entryPoint:DEFAULT_ENTRY});
}

/** Additive v3 registration leaves the v2 default entry and identity intact. */
export function createApplicationEngineeringVerifierRegistryV3({root=defaultRoot}={}) {
  return maintainedRegistry({root:path.resolve(root),entryPoint:V3_ENTRY,suiteId:APPLICATION_ENGINEERING_SUITE_ID_V3});
}

function maintainedRegistry({root,entryPoint,configurationPath=null,suiteId=APPLICATION_ENGINEERING_SUITE_ID}) {
  const files=[],seen=new Set(),pending=[entryPoint];
  while(pending.length){const name=pending.pop();if(seen.has(name))continue;seen.add(name);
    requireThat(relative(name)&&seen.size<=256,'APPLICATION_ENGINEERING_REGISTRY_INVALID','Invalid maintained engineering module closure.');
    const file=path.resolve(root,...name.split('/'));requireThat(inside(root,file),'APPLICATION_ENGINEERING_REGISTRY_INVALID','A maintained import escaped the registry root.');
    const bytes=regular(file,'APPLICATION_ENGINEERING_REGISTRY_INVALID');files.push({path:name,sha256:sha(bytes),bytes:bytes.length});
    if(!/\.(?:mjs|js)$/u.test(name))continue;const source=bytes.toString('utf8');
    for(const match of source.matchAll(/\b(?:import|export)\s+(?:[^;'"`]*?\s+from\s*)?['"]([^'"\r\n]+)['"]/gu)){
      if(match[1].startsWith('node:'))continue;requireThat(match[1].startsWith('.'),'APPLICATION_ENGINEERING_REGISTRY_INVALID','Only exact maintained relative imports and Node builtins are supported.');
      pending.push(path.relative(root,path.resolve(path.dirname(file),match[1])).split(path.sep).join('/'));
    }
  }
  if(configurationPath){const configBytes=regular(configurationPath,'APPLICATION_ENGINEERING_CONFIG_REQUIRED');files.push({path:APPLICATION_ENGINEERING_CONFIG_PATH,sha256:sha(configBytes),bytes:configBytes.length});}
  // Import-time data used by application-profile's existing release dependency.
  // Runtime suite execution does not resolve knowledge/template publications.
  const catalogIndex='requirements/space/knowledge-bridge/releases/index.json';
  const indexBytes=regular(path.join(root,...catalogIndex.split('/')),'APPLICATION_ENGINEERING_REGISTRY_INVALID');
  files.push({path:catalogIndex,sha256:sha(indexBytes),bytes:indexBytes.length});
  files.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);const entry=files.find(file=>file.path===entryPoint);
  return {schema:'aisep-application-verifier-registry/1',suites:[{id:suiteId,sha256:entry.sha256,root,entryPoint,files}]};
}
