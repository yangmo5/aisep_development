// Explicit engineering contract projected from the same externally pinned,
// human-adopted release. This profile is neither execution evidence nor delivery.
import {createHash} from 'node:crypto';
import {canonicalHash} from '../requirements/identity.mjs';
import {verifyRequirementsRelease} from '../requirements/space/requirements-release.mjs';
import {validateApplicationDependencyPins} from './application-dependency-registry.mjs';

export const APPLICATION_PROFILE_SCHEMA = 'aisep-generated-web-sqlite/1';
export const APPLICATION_PROFILE_SOURCE_SCHEMA = 'aisep-application-profile-source/1';
export const APPLICATION_PROFILE_SCHEMA_V2 = 'aisep-generated-web-sqlite/2';
export const APPLICATION_PROFILE_SOURCE_SCHEMA_V2 = 'aisep-application-profile-source/2';
export const APPLICATION_PROFILE_SCHEMA_V3 = 'aisep-generated-web-sqlite/3';
export const APPLICATION_PROFILE_SOURCE_SCHEMA_V3 = 'aisep-application-profile-source/3';
export const APPLICATION_PROCESS_PROTOCOL = 'aisep-generated-application-process/1';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype,null].includes(Object.getPrototypeOf(value));
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const text = value => typeof value === 'string' && value.trim().length > 0 && !value.includes('\0');
const id = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(value);
const closed = (value, keys) => plain(value) && Object.keys(value).length === keys.length && keys.every(key=>Object.hasOwn(value,key));
const array = (value, max = 256) => Array.isArray(value) && value.length > 0 && value.length <= max;
const sameSet = (left,right) => left.length === right.length && new Set(left).size === left.length
  && left.every(value=>right.includes(value));
const fail = message => {throw Object.assign(new Error(message),{code:'APPLICATION_PROFILE_INVALID'});};
const requireThat = (condition,message) => {if(!condition) fail(message);};

export function isApplicationRelativePath(value) {
  return typeof value === 'string' && value.length <= 200 && /^[A-Za-z0-9][A-Za-z0-9._/-]*$/u.test(value)
    && value.split('/').every(part=>part && part!=='.' && part!=='..' && !part.endsWith('.')
      && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/iu.test(part)
      && !['node_modules','.git','data','evidence','checks','.invocations'].includes(part.toLowerCase()));
}

/** Only maintained publications may be staged; a source cannot grant repo reads. */
export function isMaintainedApplicationLibraryPath(value) {
  if(!isApplicationRelativePath(value)) return false;
  return /^software_engineering_templates\/(?:releases\/[0-9]+(?:\.[0-9]+)*\/)?[a-z][a-z0-9_]*_template\.md$/u.test(value)
    || /^project_knowledge\/[a-z][a-z0-9-]*\/(?:knowledge\.json|domain-context\.md)$/u.test(value);
}

const endpoint = value => typeof value === 'string' && value.length <= 200 && /^\/[A-Za-z0-9/_:.-]*$/u.test(value)
  && !value.includes('//') && !value.split('/').includes('..');
function validateContract(contract,semantics) {
  const v2=contract?.schema===APPLICATION_PROFILE_SOURCE_SCHEMA_V2 && contract?.profile===APPLICATION_PROFILE_SCHEMA_V2;
  const v3=contract?.schema===APPLICATION_PROFILE_SOURCE_SCHEMA_V3 && contract?.profile===APPLICATION_PROFILE_SCHEMA_V3,observed=v2||v3;
  const keys=['schema','profile','package','http','screens','database','launch','libraries','verification'];
  requireThat(closed(contract,v3?[...keys,'native','ioBindings','dependencies']:keys)
    && (observed || contract.schema===APPLICATION_PROFILE_SOURCE_SCHEMA && contract.profile===APPLICATION_PROFILE_SCHEMA),
  'The selected application source needs the complete supported closed contract.');
  requireThat(Buffer.byteLength(JSON.stringify(contract)) <= 512*1024,'The application contract exceeds its bounded source size.');
  const pkg=contract.package;
  requireThat(closed(pkg,['root','files']) && pkg.root==='application' && array(pkg.files,1024)
    && pkg.files.every(file=>isApplicationRelativePath(file) && (v3?/\.(?:mjs|js|json|html|css|svg|png|jpe?g|webp|woff2?|sql|md|txt)$/u:/\.(?:mjs|js|json|html|css|svg|png|jpe?g|webp|woff2?|sql)$/u).test(file))
    && new Set(pkg.files.map(file=>file.toLowerCase())).size===pkg.files.length,
  'Declare an exact portable immutable application file set.');
  const filePaths=pkg.files.map(file=>file.toLowerCase());
  requireThat(!filePaths.some(file=>filePaths.some(other=>other!==file && other.startsWith(file+'/'))),
    'An immutable package file cannot also be another file\'s parent directory.');
  if(v3){
    try{validateApplicationDependencyPins(contract.dependencies,{packageFiles:pkg.files});}catch(error){fail(error.message);}
    requireThat(pkg.files.every(file=>!file.toLowerCase().startsWith('vendor/')||contract.dependencies.some(pin=>file.startsWith(pin.mount+'/')))
      &&contract.dependencies.every(pin=>pkg.files.some(file=>file.startsWith(pin.mount+'/'))),
    'Every vendor file must belong to an explicitly selected dependency mount, and each selected mount must have declared members.');
  }
  requireThat(closed(contract.http,v3?['healthPath','operations','publicWeb','transportRoutes']:v2?['healthPath','operations','publicWeb']:['healthPath','operations']) && endpoint(contract.http.healthPath)
    && array(contract.http.operations),'Declare the HTTP health path and complete operation contracts.');
  const operations=semantics.operations;
  let internalOperations=[],internalBindingIds=[];
  if(v3){
    const native=contract.native;
    requireThat(closed(native,['internalOperations','internalPresentationBindingIds'])&&Array.isArray(native.internalOperations)&&native.internalOperations.length<=256
      &&native.internalOperations.every(entry=>closed(entry,['operationId','purpose'])&&id(entry.operationId)&&text(entry.purpose)&&entry.purpose.length<=2000)
      &&Array.isArray(native.internalPresentationBindingIds)&&native.internalPresentationBindingIds.length<=256&&native.internalPresentationBindingIds.every(id),
    'Declare the complete explicit internal native operation and presentation scope.');
    internalOperations=native.internalOperations.map(entry=>entry.operationId);internalBindingIds=native.internalPresentationBindingIds;
    requireThat(new Set(internalOperations).size===internalOperations.length&&new Set(internalBindingIds).size===internalBindingIds.length,
      'Internal operation and presentation identities must be unique.');
  }
  requireThat(sameSet([...contract.http.operations.map(operation=>operation?.operationId),...internalOperations],operations.map(operation=>operation.id)),
    'HTTP operations must cover exactly the adopted command and query scope.');
  const routes=new Set();
  for(const operation of contract.http.operations) {
    const kind=operations.find(entry=>entry.id===operation.operationId)?.kind;
    requireThat(closed(operation,['operationId','method','path','requestSchema','responseSchema'])
      && (kind==='command' ? ['POST','PUT','PATCH','DELETE'].includes(operation.method) : operation.method==='GET')
      && endpoint(operation.path) && plain(operation.requestSchema) && Object.keys(operation.requestSchema).length>0
      && plain(operation.responseSchema) && Object.keys(operation.responseSchema).length>0,
    'Each adopted operation needs explicit method, path and request/response schemas.');
    const route=operation.method+' '+operation.path;
    requireThat(!routes.has(route) && operation.path!==contract.http.healthPath,'HTTP operation routes and health must be distinct.');
    routes.add(route);
  }
  if(observed) {
    const web=contract.http.publicWeb;
    requireThat(closed(web,['path','statusCode','contentType','bodyIncludes']) && endpoint(web.path) && !web.path.includes(':')
      && web.path!==contract.http.healthPath && !contract.http.operations.some(operation=>operation.path===web.path)
      && Number.isInteger(web.statusCode) && web.statusCode>=200 && web.statusCode<300
      && typeof web.contentType==='string' && /^text\/html(?:;[ A-Za-z0-9=._-]+)?$/u.test(web.contentType) && web.contentType.length<=128
      && text(web.bodyIncludes) && web.bodyIncludes.length<=4096,
    'Declare a bounded public static HTML response distinct from health and operation routes.');
  }
  if(v3) validateIoMetadata(contract,operations);
  const allBindings=semantics.presentationBindings.map(binding=>binding.id);
  if(v3)requireThat(semantics.presentationBindings.every(binding=>id(binding.targetObjectId)&&operations.some(operation=>operation.id===binding.targetObjectId))
    &&sameSet(internalBindingIds,semantics.presentationBindings.filter(binding=>internalOperations.includes(binding.targetObjectId)).map(binding=>binding.id)),
  'Internal presentation bindings must target exactly the declared internal native operations.');
  const declaredBindings=allBindings.filter(bindingId=>!internalBindingIds.includes(bindingId)),seenBindings=new Set(),screenIds=new Set();
  requireThat(array(contract.screens,128),'Declare the application screen responsibilities.');
  for(const screen of contract.screens) {
    requireThat(closed(screen,['id','title','responsibility','presentationBindingIds']) && id(screen.id) && !screenIds.has(screen.id)
      && text(screen.title) && text(screen.responsibility) && array(screen.presentationBindingIds)
      && new Set(screen.presentationBindingIds).size===screen.presentationBindingIds.length
      && screen.presentationBindingIds.every(bindingId=>declaredBindings.includes(bindingId)),
    'Each screen must reference adopted presentation bindings with explicit responsibility.');
    screenIds.add(screen.id);screen.presentationBindingIds.forEach(bindingId=>seenBindings.add(bindingId));
  }
  requireThat(sameSet([...seenBindings],declaredBindings),'Screens must cover the adopted presentation bindings.');
  const database=contract.database,migrationIds=new Set(),migrationPaths=new Set();
  requireThat(closed(database,observed?['engine','file','schemaSql','migrations']:['engine','schemaSql','migrations']) && database.engine==='sqlite' && text(database.schemaSql)
    && array(database.migrations,128),'Declare the SQLite schema and ordered SQL migrations.');
  if(observed) requireThat(isApplicationRelativePath(database.file) && /\.(?:sqlite|sqlite3|db)$/u.test(database.file),
    'Declare the bounded portable SQLite file relative to external application data.');
  for(const migration of database.migrations) {
    requireThat(closed(migration,['id','path','sql']) && id(migration.id) && !migrationIds.has(migration.id)
      && isApplicationRelativePath(migration.path) && (v3||migration.path.startsWith('migrations/')) && migration.path.endsWith('.sql')
      && pkg.files.includes(migration.path) && !migrationPaths.has(migration.path.toLowerCase()) && text(migration.sql),
    'Each SQLite migration needs unique identity, exact SQL and a declared package file.');
    migrationIds.add(migration.id);migrationPaths.add(migration.path.toLowerCase());
  }
  const launch=contract.launch;
  requireThat(closed(launch,['runtime','entryPoint','managementEntryPoint','protocol']) && launch.runtime==='node'
    && launch.protocol===APPLICATION_PROCESS_PROTOCOL && launch.entryPoint!==launch.managementEntryPoint
    && [launch.entryPoint,launch.managementEntryPoint].every(file=>isApplicationRelativePath(file) && file.endsWith('.mjs') && pkg.files.includes(file)),
  'Declare the Node start and management entries using the supported process protocol.');
  requireThat(Array.isArray(contract.libraries) && contract.libraries.length<=32,'Declare the maintained supporting library pins.');
  const libraryIds=new Set(),paths=new Set();let totalBytes=0;
  for(const library of contract.libraries) {
    requireThat(closed(library,['id','version','role','files']) && id(library.id) && !libraryIds.has(library.id.toLowerCase())
      && text(library.version) && ['engineering-guidance','project-background'].includes(library.role) && array(library.files,64),
    'Libraries need stable identities, versions, reference roles and immutable file pins.');
    libraryIds.add(library.id.toLowerCase());
    for(const file of library.files) {
      requireThat(closed(file,['path','sha256','bytes']) && isMaintainedApplicationLibraryPath(file.path)
        && (library.role==='project-background' ? file.path.startsWith('project_knowledge/') : file.path.startsWith('software_engineering_templates/'))
        && hash(file.sha256) && Number.isSafeInteger(file.bytes) && file.bytes>0 && file.bytes<=2*1024*1024
        && !paths.has(file.path.toLowerCase()),'Library pins may reference only bounded maintained publications, never arbitrary repository paths.');
      paths.add(file.path.toLowerCase());totalBytes+=file.bytes;
    }
  }
  requireThat(totalBytes<=8*1024*1024,'Supporting library bytes exceed the bounded context size.');
  requireThat(closed(contract.verification,['suites']) && array(contract.verification.suites,32)
    && contract.verification.suites.every(suite=>closed(suite,['id','sha256']) && id(suite.id) && hash(suite.sha256))
    && new Set(contract.verification.suites.map(suite=>suite.id)).size===contract.verification.suites.length,
  'Independent application verification suite identities are required; source pins are not passing evidence.');
}

// These declarations describe external obligations. They grant no executable
// callback, secret, filesystem root, implementation path or verification result.
function validateIoMetadata(contract,operations){
  const io=contract.ioBindings,routes=contract.http.transportRoutes,ids=new Set(),used=new Set();
  requireThat(Array.isArray(io)&&io.length<=128&&Array.isArray(routes)&&routes.length<=32,'Declare bounded explicit IO bindings and operational transport routes.');
  for(const entry of io){
    requireThat(closed(entry,['id','kind','purpose','operationIds','requestSchema','responseSchema'])&&id(entry.id)&&!ids.has(entry.id)
      &&['identity-session','request-validation','blob-storage','classification','report-serialization','runtime-context','persistence'].includes(entry.kind)
      &&text(entry.purpose)&&entry.purpose.length<=2000&&Array.isArray(entry.operationIds)&&entry.operationIds.length<=256
      &&new Set(entry.operationIds).size===entry.operationIds.length&&entry.operationIds.every(operationId=>operations.some(operation=>operation.id===operationId))
      &&plain(entry.requestSchema)&&Object.keys(entry.requestSchema).length>0&&plain(entry.responseSchema)&&Object.keys(entry.responseSchema).length>0,
    'IO metadata needs exact native identities, explicit schemas and a supported obligation kind.');
    ids.add(entry.id);if(entry.operationIds.length)used.add(entry.id);
  }
  const routeIds=new Set(),routePaths=new Set();
  for(const route of routes){
    requireThat(closed(route,['id','method','path','purpose','requestSchema','responseSchema','ioBindingIds'])&&id(route.id)&&!routeIds.has(route.id)
      &&['GET','POST','PUT','PATCH','DELETE'].includes(route.method)&&endpoint(route.path)&&!route.path.includes(':')&&!routePaths.has(route.path)
      &&route.path!==contract.http.healthPath&&route.path!==contract.http.publicWeb.path&&!contract.http.operations.some(operation=>operation.path===route.path)
      &&text(route.purpose)&&route.purpose.length<=2000&&plain(route.requestSchema)&&Object.keys(route.requestSchema).length>0
      &&plain(route.responseSchema)&&Object.keys(route.responseSchema).length>0&&array(route.ioBindingIds,32)
      &&new Set(route.ioBindingIds).size===route.ioBindingIds.length&&route.ioBindingIds.every(bindingId=>ids.has(bindingId)),
    'Operational transport routes must be distinct, explicitly linked IO metadata outside native business effects.');
    routeIds.add(route.id);routePaths.add(route.path);route.ioBindingIds.forEach(bindingId=>used.add(bindingId));
  }
  requireThat(used.size===ids.size,'Every IO obligation must bind an adopted native operation or an operational transport route.');
}

/** Authoring validation only; release identity and human confirmation are checked by derivation. */
export function validateApplicationSourceContract(contract,semantics) {
  try {
    requireThat(plain(semantics)&&Array.isArray(semantics.operations)&&semantics.operations.length>0
      &&Array.isArray(semantics.presentationBindings)&&semantics.presentationBindings.length>0,
    'Current native operation and presentation identities are required.');
    validateContract(contract,semantics);
    return {valid:true,issues:[]};
  }catch(error){return {valid:false,issues:[{code:error.code??'APPLICATION_PROFILE_INVALID',message:error.message}]};}
}

export function applicationLibraryManifest(profile) {
  return profile.contract.libraries.flatMap(library=>library.files.map(file=>({libraryId:library.id,version:library.version,role:library.role,...file})));
}
export function applicationMigrationManifest(profile) {
  return profile.contract.database.migrations.map(({id,path,sql})=>({id,path,sha256:sha256(Buffer.from(sql,'utf8')),bytes:Buffer.byteLength(sql)}));
}
/** Pure adopted pin identity. Actual publication bytes are resolved by trusted
 * staging/delivery owners, never by source JSON or authoring validation. */
export function applicationDependencyManifest(profile) {
  return profile.schema===APPLICATION_PROFILE_SCHEMA_V3?structuredClone(profile.contract.dependencies):[];
}
export function applicationPackagePaths(profile) {
  return profile.contract.package.files.map(file=>profile.contract.package.root+'/'+file);
}
export function applicationProfileHash(profile) {
  const {profileHash,...content}=profile;
  return canonicalHash(content);
}

// Find the top-level selector before parsing a whole source document. A prose
// mention, nested example or unrelated upload is not an opt-in source.
export function selectsApplicationProfile(value) {
  const prefix='aisep-application-profile-source/';
  if(typeof value!=='string' || !value.trimStart().startsWith('{')) return false;
  const endOfString=start=>{
    let escaped=false;
    for(let index=start+1;index<value.length;index++) {
      if(!escaped && value[index]==='"') return index;
      if(!escaped && value[index]==='\\') escaped=true;else escaped=false;
    }
    return value.length;
  };
  let depth=0;
  for(let index=0;index<value.length;index++) {
    const character=value[index];
    if(character==='"') {
      const end=endOfString(index);let key;
      try{key=JSON.parse(value.slice(index,end+1));}catch{return false;}
      if(depth===1 && key==='schema') {
        let next=end+1;while(next<value.length && /\s/u.test(value[next]))next++;
        if(value[next]===':') {
          next++;while(next<value.length && /\s/u.test(value[next]))next++;
          if(value[next]==='"') {
            const valueEnd=endOfString(next);
            // An unterminated supported selector is still a malformed candidate.
            if(value.slice(next+1,valueEnd).startsWith(prefix))return true;
            try {if(JSON.parse(value.slice(next,valueEnd+1)).startsWith(prefix))return true;}catch{}
          }
        }
      }
      index=end;
    } else if(character==='{' || character==='[')depth++;
    else if(character==='}' || character===']')depth--;
  }
  return false;
}

export function validateApplicationProfile(profile,{packageIdentity=null,contractBindings=null}={}) {
  try {
    const v3=profile?.schema===APPLICATION_PROFILE_SCHEMA_V3;
    requireThat(closed(profile,['schema','source','contract','semantics','contractHash','libraryManifestHash','migrationManifestHash','profileHash',...(v3?['dependencyManifestHash']:[])])
      && [APPLICATION_PROFILE_SCHEMA,APPLICATION_PROFILE_SCHEMA_V2,APPLICATION_PROFILE_SCHEMA_V3].includes(profile.schema)
      && profile.schema===profile.contract?.profile,'Unsupported or incomplete derived application profile.');
    requireThat(closed(profile.source,['releaseHash','baselineId','specHash','workingHash','scopeHash','sourceId','sourceSha256'])
      && ['releaseHash','specHash','workingHash','scopeHash','sourceSha256'].every(key=>hash(profile.source[key]))
      && id(profile.source.sourceId) && id(profile.source.baselineId),'Invalid application source identity.');
    requireThat(closed(profile.semantics,['operations','entities','presentationBindings'])
      && array(profile.semantics.operations) && array(profile.semantics.presentationBindings)
      && Array.isArray(profile.semantics.entities),'The profile needs exact adopted semantic object identities.');
    for(const [kind,entries] of Object.entries(profile.semantics)) {
      requireThat(entries.every(entry=>closed(entry,kind==='operations'?['id','kind','objectHash']:kind==='presentationBindings'&&profile.schema===APPLICATION_PROFILE_SCHEMA_V3?['id','objectHash','targetObjectId']:['id','objectHash'])
        && id(entry.id) && hash(entry.objectHash) && (kind!=='operations'||['command','query'].includes(entry.kind)))
        && new Set(entries.map(entry=>entry.id)).size===entries.length,'Invalid adopted semantic identities.');
    }
    validateContract(profile.contract,profile.semantics);
    requireThat(profile.contractHash===canonicalHash(profile.contract)
      && profile.libraryManifestHash===canonicalHash(applicationLibraryManifest(profile))
      && profile.migrationManifestHash===canonicalHash(applicationMigrationManifest(profile))
      && (!v3||profile.dependencyManifestHash===canonicalHash(applicationDependencyManifest(profile)))
      && profile.profileHash===applicationProfileHash(profile),'Application profile contract or derived identities changed.');
    if(packageIdentity) requireThat(profile.source.releaseHash===packageIdentity.releaseHash
      && profile.source.specHash===packageIdentity.specHash && profile.source.baselineId===packageIdentity.baselineId
      && profile.source.workingHash===packageIdentity.verifiedPins?.workingHash,'Application profile belongs to another adopted input.');
    if(contractBindings) requireThat(sameSet(profile.semantics.operations.map(operation=>operation.id),contractBindings
      .filter(binding=>['action','query'].includes(binding.kind)).map(binding=>binding.requirementObjectId)),
    'Application profile operations differ from current semantic bindings.');
    return {valid:true,issues:[]};
  } catch(error) {return {valid:false,issues:[{code:'APPLICATION_PROFILE_INVALID',message:error.message}]};}
}

/** Externally supplied release pins are mandatory, including for standalone use. */
export function deriveApplicationProfile({bundle,expectedHash,expectedBaselineId}={}) {
  const verification=verifyRequirementsRelease(bundle,{expectedHash,expectedBaselineId});
  requireThat(verification.valid && bundle.confirmation.acceptedBy==='user','The application profile requires the exact human-adopted release.');
  const scoped=new Set(bundle.space.scope.sourceIds);
  // Inspect only explicitly selected sources containing this protocol marker.
  // Unrelated uploads, project-background prose and arbitrary JSON are not parsed.
  const candidates=bundle.space.sources.filter(source=>scoped.has(source.id) && selectsApplicationProfile(source.text));
  if(!candidates.length) return null;
  requireThat(candidates.length===1,'Adopt exactly one application profile source.');
  const source=candidates[0];let contract;
  try {contract=JSON.parse(source.text);} catch {fail('The selected application profile source is malformed JSON.');}
  const spec=bundle.packageV4.specification,operationIds=new Set(bundle.scope.operationIds);
  const objects=values=>values.map(value=>({id:value.id,objectHash:canonicalHash(value)}));
  const semantics={
    operations:[...spec.model.actions.filter(action=>operationIds.has(action.id)).map(action=>({...objects([action])[0],kind:'command'})),
      ...(spec.queryModule?.queries??[]).filter(query=>operationIds.has(query.id)).map(query=>({...objects([query])[0],kind:'query'}))],
    entities:objects(spec.model.entities.filter(entity=>bundle.scope.objectIds.includes(entity.id))),
    presentationBindings:spec.presentationBindings.filter(binding=>operationIds.has(binding.targetObjectId)).map(binding=>({
      ...objects([binding])[0],...(contract.profile===APPLICATION_PROFILE_SCHEMA_V3?{targetObjectId:binding.targetObjectId}:{})})),
  };
  validateContract(contract,semantics);
  const content={schema:contract.profile,
    source:{releaseHash:expectedHash,baselineId:expectedBaselineId,specHash:bundle.packageV4.pins.specHash,
      workingHash:bundle.confirmation.workingHash,scopeHash:canonicalHash(bundle.scope),sourceId:source.id,sourceSha256:sha256(Buffer.from(source.text,'utf8'))},
    contract:structuredClone(contract),semantics,contractHash:canonicalHash(contract)};
  content.libraryManifestHash=canonicalHash(applicationLibraryManifest(content));
  content.migrationManifestHash=canonicalHash(applicationMigrationManifest(content));
  if(content.schema===APPLICATION_PROFILE_SCHEMA_V3)content.dependencyManifestHash=canonicalHash(applicationDependencyManifest(content));
  const profile={...content,profileHash:canonicalHash(content)},checked=validateApplicationProfile(profile);
  requireThat(checked.valid,checked.issues[0]?.message);
  return profile;
}
