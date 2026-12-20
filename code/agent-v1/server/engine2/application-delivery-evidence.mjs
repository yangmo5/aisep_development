// Independent generated-application certificates. This is a separate gate from
// the generated command/query CLI checks and from trusted-platform history.
//
// Trust boundary: verifierRegistry is server configuration, never adopted source
// JSON or generated output. Its maintained entry modules implement BOTH actual
// verification runs and verification of retained evidence. The source can pin
// registered suite identities; it cannot choose executable paths or callbacks.
// The registry owner must declare each checker's complete maintained code closure.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {canonicalHash} from '../requirements/identity.mjs';
import {readAdoptedSpaceDevelopmentSource} from '../requirements/space/development-handoff.mjs';
import {validateDevelopmentInput} from './requirements-package-adapter.mjs';
import {APPLICATION_PROFILE_SCHEMA_V3,applicationLibraryManifest,applicationMigrationManifest,applicationDependencyManifest} from './application-profile.mjs';
import {createApplicationDependencyRegistry,resolveApplicationDependencies} from './application-dependency-registry.mjs';
import {applicationNativeInputPackage} from './application-native-inputs.mjs';

export const APPLICATION_CERTIFICATE_SCHEMA='aisep-generated-application-certificate/1';
export const APPLICATION_BINDING_SCHEMA='aisep-generated-application-binding/1';
export const APPLICATION_FRESHNESS_SCHEMA='aisep-generated-application-freshness/1';
export const APPLICATION_VERIFIER_REGISTRY_SCHEMA='aisep-application-verifier-registry/1';
export const APPLICATION_SUITE_RESULT_SCHEMA='aisep-application-suite-result/1';
export const APPLICATION_EVIDENCE_CHECKER_ID='aisep-generated-application-evidence-checker/1';
export const APPLICATION_CERTIFICATE_FILE='certificate.json';
const ownFile=fileURLToPath(import.meta.url);
const maintainedRoot=fileURLToPath(new URL('../../',import.meta.url));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/u.test(value);
const equal=(a,b)=>canonicalHash(a)===canonicalHash(b);
const clone=value=>structuredClone(value);
const requireThat=(condition,code,message,details={})=>{if(!condition)throw Object.assign(new Error(message),{code,...details});};
const inside=(root,file)=>{const relative=path.relative(root,file);return relative===''||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative));};
const portable=value=>typeof value==='string'&&value.length<=240&&/^[A-Za-z0-9_.-][A-Za-z0-9_./-]*$/u.test(value)
  &&value.split('/').every(part=>part&&part!=='.'&&part!=='..'&&!part.endsWith('.')&&!/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/iu.test(part));
const absolute=(value,code)=>{requireThat(typeof value==='string'&&path.isAbsolute(value),code,'An explicit absolute directory is required.');return path.resolve(value);};

function noSymlink(file,code,{allowMissingLeaf=false}={}) {
  const resolved=path.resolve(file),root=path.parse(resolved).root,parts=resolved.slice(root.length).split(path.sep).filter(Boolean);
  let current=root;
  for(let index=0;index<parts.length;index++) {
    current=path.join(current,parts[index]);let stat;
    try{stat=fs.lstatSync(current);}catch(error){if(allowMissingLeaf&&index===parts.length-1&&error.code==='ENOENT')return;throw Object.assign(error,{code});}
    requireThat(!stat.isSymbolicLink(),code,'Symbolic links and junctions are not immutable evidence.',{path:current});
  }
}
function filePin(file,code,read) {
  noSymlink(file,code);
  const info=fs.lstatSync(file);
  requireThat(info.isFile()&&info.nlink===1&&info.size<=64*1024*1024,code,'A bounded independent regular file is required.',{path:file});
  const bytes=fs.readFileSync(file);read?.(bytes);return {path:file,sha256:sha(bytes),bytes:bytes.length};
}
const localPin=(root,name,code)=>{requireThat(portable(name),code,'Unsafe relative file path.');const {path:ignored,...pin}=filePin(path.join(root,...name.split('/')),code);return {path:name,...pin};};
function scanDirectory(root,{code,symlinkCode=code,exclude=[]}={}) {
  noSymlink(root,symlinkCode);requireThat(fs.lstatSync(root).isDirectory(),code,'The immutable root must be a directory.');
  const files=[],directories=[],folded=new Set();let total=0;
  function visit(directory,relative='') {
    for(const entry of fs.readdirSync(directory,{withFileTypes:true})) {
      const name=relative?relative+'/'+entry.name:entry.name;
      requireThat(portable(name),code,'Immutable paths must be portable and relative.',{path:name});
      const key=name.toLowerCase();requireThat(!folded.has(key),code,'Case-colliding immutable paths are forbidden.',{path:name});folded.add(key);
      const full=path.join(directory,entry.name),info=fs.lstatSync(full);
      requireThat(!info.isSymbolicLink(),symlinkCode,'Symbolic links and junctions are forbidden.',{path:name});
      if(info.isDirectory()){directories.push(name);visit(full,name);}
      else {requireThat(info.isFile(),code,'Only regular immutable files are supported.',{path:name});if(exclude.includes(name))continue;
        const pin=localPin(root,name,code);files.push(pin);total+=pin.bytes;
        requireThat(files.length<=8192&&total<=256*1024*1024,code,'The immutable closure exceeds its size limit.');}
    }
  }
  visit(root);files.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);directories.sort();
  return {files,directories,manifestHash:canonicalHash(files)};
}
function expectedDirectories(files) {
  const dirs=new Set();for(const file of files){const parts=file.split('/');for(let n=1;n<parts.length;n++)dirs.add(parts.slice(0,n).join('/'));}return [...dirs].sort();
}

// Reviewed bounded import discovery for the maintained modules used by this
// gate. Static import/re-export declarations and dynamic literal imports are
// traversed. Computed imports fail closed except this module's separately pinned
// trusted-registry resolver. Bare non-node dependencies require an explicit
// maintained resolver, which this version intentionally does not provide.
function importReferences(source,file,code) {
  const references=[];
  const staticImports=/\b(?:import|export)\s+(?:[^;'"`]*?\s+from\s*)?(['"])([^'"\r\n]+)\1/gu;
  for(const match of source.matchAll(staticImports))references.push(match[2]);
  const dynamicImports=/(?<!['"`])\bimport\s*\(\s*([^\r\n]*)/gu;
  for(const match of source.matchAll(dynamicImports)) {
    const expression=match[1];
    const literal=/^(['"])([^'"\r\n]+)\1\s*\)/u.exec(expression);
    if(literal){references.push(literal[2]);continue;}
    requireThat(path.resolve(file)===path.resolve(ownFile)&&/^url\.href\)/u.test(expression),
      code,'Computed maintained imports need a separately declared trusted resolver.');
  }
  return references;
}
function maintainedModuleClosure({root,entryPoints,code,declaredFiles=null}) {
  const pending=[...entryPoints],seen=new Set(),files=[];
  while(pending.length) {
    const name=pending.pop();if(seen.has(name))continue;seen.add(name);
    requireThat(portable(name)&&seen.size<=1024,code,'The maintained module closure is invalid or exceeds its bound.');
    if(declaredFiles)requireThat(declaredFiles.includes(name),code,'A transitive checker dependency is not independently pinned.',{path:name});
    const file=path.join(root,...name.split('/'));requireThat(inside(root,file),code,'Maintained modules must remain in their declared root.');
    // Parse imports from the bytes we actually pinned, including during concurrent edits.
    let bytes;
    const identity=filePin(file,code,value=>{bytes=value;});
    files.push({...identity,path:name});
    if(!/\.(?:mjs|js)$/u.test(name))continue;
    const source=bytes.toString('utf8');
    let references;
    try{references=importReferences(source,file,code);}catch(error){throw Object.assign(error,{modulePath:name,message:`${name}: ${error.message}`});}
    for(const reference of references) {
      if(reference.startsWith('node:'))continue;
      requireThat(reference.startsWith('.'),code,'Third-party imports require an explicit bounded maintained resolver; none is registered.');
      const target=path.resolve(path.dirname(file),reference);
      requireThat(inside(root,target)&&/\.(?:mjs|js|json)$/u.test(target),code,'Relative maintained imports need an exact supported file within their declared root.');
      pending.push(path.relative(root,target).split(path.sep).join('/'));
    }
  }
  files.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  return {schema:'aisep-application-validation-closure/1',files,manifestHash:canonicalHash(files)};
}

function adoptedInput({projectDir,expectedAdoptedIdentity}) {
  projectDir=absolute(projectDir,'APPLICATION_ADOPTED_IDENTITY_CHANGED');
  requireThat(plain(expectedAdoptedIdentity)&&plain(expectedAdoptedIdentity.packageIdentity)
    &&['inputHash','developmentInputSha256','profileHash'].every(key=>hash(expectedAdoptedIdentity[key])),
  'APPLICATION_ADOPTED_IDENTITY_CHANGED','Exact externally expected adopted input and profile identities are required.');
  let project,input,inputPin,source;
  try {
    filePin(path.join(projectDir,'project.json'),'APPLICATION_ADOPTED_SOURCE_STALE');
    project=JSON.parse(fs.readFileSync(path.join(projectDir,'project.json'),'utf8'));
    requireThat(equal(project.rdlMode?.packageIdentity??null,expectedAdoptedIdentity.packageIdentity),
      'APPLICATION_ADOPTED_IDENTITY_CHANGED','The project adopted a different package identity.');
    source=readAdoptedSpaceDevelopmentSource(projectDir,project.rdlMode.packageIdentity);
    const file=path.join(projectDir,'development','development-input.json');inputPin=filePin(file,'APPLICATION_ADOPTED_SOURCE_STALE');
    input=JSON.parse(fs.readFileSync(file,'utf8'));
    requireThat(validateDevelopmentInput(input).valid&&equal(input,source.developmentInput),
      'APPLICATION_ADOPTED_SOURCE_STALE','Stored input differs from the independently revalidated adopted source.');
    requireThat(input.applicationProfile,'APPLICATION_PROFILE_REQUIRED','This gate requires an explicitly adopted generated-application profile.');
    requireThat(project.rdlMode.developmentInputHash===inputPin.sha256,'APPLICATION_ADOPTED_SOURCE_STALE','The persisted input bytes no longer match the adoption.');
  }catch(error){if(error.code?.startsWith('APPLICATION_'))throw error;throw Object.assign(new Error('The adopted requirements or access review is no longer current.'),{code:'APPLICATION_ADOPTED_SOURCE_STALE',cause:error.code??error.message});}
  requireThat(input.inputHash===expectedAdoptedIdentity.inputHash&&inputPin.sha256===expectedAdoptedIdentity.developmentInputSha256
    &&input.applicationProfile.profileHash===expectedAdoptedIdentity.profileHash&&equal(input.packageIdentity,expectedAdoptedIdentity.packageIdentity),
  'APPLICATION_ADOPTED_IDENTITY_CHANGED','The current adopted input/profile differs from the expected identity.');
  return {input,inputPin,source};
}

function registeredSuites(profile,registry,packageDirectory) {
  requireThat(registry?.schema===APPLICATION_VERIFIER_REGISTRY_SCHEMA&&Array.isArray(registry.suites),
    'APPLICATION_VERIFIER_UNREGISTERED','A trusted server verifier registry is required.');
  const ids=registry.suites.map(item=>item?.id);
  requireThat(new Set(ids).size===ids.length,'APPLICATION_VERIFIER_UNREGISTERED','Duplicate trusted suite registrations are forbidden.');
  return profile.contract.verification.suites.map(required=>{
    const registration=registry.suites.find(item=>item.id===required.id);
    requireThat(registration,'APPLICATION_VERIFIER_UNREGISTERED','Every adopted suite must have a maintained trusted registration.',{suiteId:required.id});
    const root=absolute(registration.root,'APPLICATION_CHECKER_LOCATION_INVALID');
    requireThat(!inside(packageDirectory,root)&&!inside(root,packageDirectory),'APPLICATION_CHECKER_LOCATION_INVALID','Checker code must be outside the generated immutable package.');
    requireThat(registration.sha256===required.sha256&&portable(registration.entryPoint)&&registration.entryPoint.endsWith('.mjs')
      &&Array.isArray(registration.files)&&registration.files.length>0&&registration.files.length<=256,
    'APPLICATION_CHECKER_CHANGED','The adopted suite pin does not match the registered checker.');
    const names=registration.files.map(item=>item?.path);
    requireThat(names.every(portable)&&new Set(names.map(name=>name.toLowerCase())).size===names.length&&names.includes(registration.entryPoint),
      'APPLICATION_CHECKER_CHANGED','Checker closure requires unique exact relative file paths including its entry.');
    const files=registration.files.map(file=>{
      requireThat(hash(file.sha256)&&Number.isSafeInteger(file.bytes)&&file.bytes>=0,'APPLICATION_CHECKER_CHANGED','Checker files need exact pins.');
      const current=localPin(root,file.path,'APPLICATION_CHECKER_CHANGED');
      requireThat(current.sha256===file.sha256&&current.bytes===file.bytes,'APPLICATION_CHECKER_CHANGED','Registered checker code changed.',{path:file.path});return current;
    }).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
    maintainedModuleClosure({root,entryPoints:[registration.entryPoint],code:'APPLICATION_CHECKER_CLOSURE_INVALID',declaredFiles:names});
    requireThat(files.find(item=>item.path===registration.entryPoint).sha256===required.sha256,'APPLICATION_CHECKER_CHANGED','The suite pin must identify its actual registered entry bytes.');
    return {id:required.id,sha256:required.sha256,entryPoint:registration.entryPoint,files,manifestHash:canonicalHash(files)};
  });
}

/** Pure read. packageDirectory is the actual immutable application root, equally
 * usable for a stopped Harness candidate or a published immutable package. */
export function collectApplicationDeliveryBinding(options={}) {
  const packageDirectory=absolute(options.packageDirectory,'APPLICATION_PACKAGE_CLOSURE_INVALID');
  const {input,inputPin,source}=adoptedInput(options),profile=input.applicationProfile;
  const suites=registeredSuites(profile,options.verifierRegistry,packageDirectory);
  const pkg=scanDirectory(packageDirectory,{code:'APPLICATION_PACKAGE_CLOSURE_INVALID',symlinkCode:'APPLICATION_PACKAGE_SYMLINK'});
  const declared=[...profile.contract.package.files].sort();
  requireThat(equal(pkg.files.map(item=>item.path),declared)&&equal(pkg.directories,expectedDirectories(declared)),
    'APPLICATION_PACKAGE_CLOSURE_INVALID','The immutable package must contain exactly the adopted file closure.',{declared,actual:pkg.files.map(item=>item.path)});
  const migrations=applicationMigrationManifest(profile);
  for(const migration of migrations)requireThat(equal(pkg.files.find(file=>file.path===migration.path),{path:migration.path,sha256:migration.sha256,bytes:migration.bytes}),
    'APPLICATION_MIGRATION_CHANGED','Migration file bytes differ from the exact adopted SQL.',{path:migration.path});
  const libraries=applicationLibraryManifest(profile),libraryRoot=absolute(options.libraryRoot,'APPLICATION_LIBRARY_CHANGED');
  for(const library of libraries){const current=localPin(libraryRoot,library.path,'APPLICATION_LIBRARY_CHANGED');requireThat(current.sha256===library.sha256&&current.bytes===library.bytes,
    'APPLICATION_LIBRARY_CHANGED','Protected maintained library bytes changed.',{path:library.path});}
  requireThat(canonicalHash(libraries)===profile.libraryManifestHash&&canonicalHash(migrations)===profile.migrationManifestHash,
    'APPLICATION_PROFILE_INVALID','Profile library/migration manifests are inconsistent.');
  const dependencies=profile.schema===APPLICATION_PROFILE_SCHEMA_V3?resolveApplicationDependencies(applicationDependencyManifest(profile),{
    registry:options.dependencyRegistry??createApplicationDependencyRegistry(),packageFiles:profile.contract.package.files}):null;
  if(dependencies)for(const file of dependencies.files){const copy=pkg.files.find(member=>member.path===file.path);
    requireThat(copy?.sha256===file.sha256&&copy?.bytes===file.bytes,'APPLICATION_DEPENDENCY_PACKAGE_CHANGED','A package dependency copy differs from its maintained publication.',{path:file.path});}
  const nativeInputs=applicationNativeInputPackage({bundle:source.bundle,profile,dependencies});
  if(nativeInputs)for(const file of nativeInputs.files){const copy=pkg.files.find(member=>member.path===file.path);
    requireThat(copy?.sha256===file.sha256&&copy?.bytes===file.bytes,'APPLICATION_NATIVE_PACKAGE_CHANGED','A native input copy differs from the exact release-derived specification, defaults or manifest.',{path:file.path});}
  const own=filePin(ownFile,'APPLICATION_CHECKER_CHANGED');
  const validationClosure=maintainedModuleClosure({root:maintainedRoot,entryPoints:['server/engine2/application-delivery-evidence.mjs'],code:'APPLICATION_CHECKER_CLOSURE_INVALID'});
  const content={schema:APPLICATION_BINDING_SCHEMA,adoptedIdentity:{packageIdentity:clone(input.packageIdentity),inputHash:input.inputHash,
    developmentInputSha256:inputPin.sha256,developmentInputBytes:inputPin.bytes,profileHash:profile.profileHash},
    profile:clone(profile),libraries:{manifestHash:profile.libraryManifestHash,files:libraries},migrations:{manifestHash:profile.migrationManifestHash,files:migrations},
    ...(dependencies?{dependencies:{manifestHash:profile.dependencyManifestHash,resolutionHash:dependencies.manifestHash,publications:dependencies.publications,files:dependencies.files.map(({content,...file})=>file)}}:{}),
    ...(nativeInputs?{nativeRuntime:{manifestHash:nativeInputs.manifestHash,manifest:nativeInputs.manifest,files:nativeInputs.files.map(({content,...file})=>file)}}:{}),
    package:{root:profile.contract.package.root,files:pkg.files,manifestHash:pkg.manifestHash,
      launch:{...clone(profile.contract.launch),entry:pkg.files.find(item=>item.path===profile.contract.launch.entryPoint),managementEntry:pkg.files.find(item=>item.path===profile.contract.launch.managementEntryPoint)}},
    checker:{id:APPLICATION_EVIDENCE_CHECKER_ID,sha256:own.sha256,bytes:own.bytes,validationClosure},suites};
  return {...content,bindingHash:canonicalHash(content)};
}

async function checkerModule(binding,suite,options) {
  // Recheck trusted source bytes immediately before loading/executing them.
  const current=registeredSuites(binding.profile,options.verifierRegistry,path.resolve(options.packageDirectory)).find(item=>item.id===suite.id);
  requireThat(equal(current,suite),'APPLICATION_CHECKER_CHANGED','The registered checker changed during verification.');
  const registration=options.verifierRegistry.suites.find(item=>item.id===suite.id);
  const url=pathToFileURL(path.join(registration.root,...suite.entryPoint.split('/')));url.searchParams.set('applicationChecker',suite.manifestHash);
  const module=await import(url.href);
  requireThat(typeof module.runApplicationVerification==='function'&&typeof module.verifyApplicationVerificationEvidence==='function',
    'APPLICATION_CHECKER_INVALID','The registered module must run checks and independently verify retained evidence.');
  return module;
}
function validateResult(result,suite,binding,evidenceDirectory) {
  requireThat(plain(result)&&result.schema===APPLICATION_SUITE_RESULT_SCHEMA&&result.suiteId===suite.id&&result.bindingHash===binding.bindingHash
    &&result.passed===true&&Array.isArray(result.checks)&&result.checks.length>0&&result.checks.length<=4096
    &&result.checks.every(check=>plain(check)&&typeof check.id==='string'&&check.id.length>0&&check.passed===true)
    &&new Set(result.checks.map(check=>check.id)).size===result.checks.length&&Array.isArray(result.evidence)&&result.evidence.length>0,
  'APPLICATION_SUITE_EVIDENCE_INVALID','An exact complete passed registered-suite result is required.');
  requireThat(Buffer.byteLength(JSON.stringify(result))<=4*1024*1024,'APPLICATION_SUITE_EVIDENCE_INVALID','Suite results exceed the bounded evidence size.');
  const actual=scanDirectory(evidenceDirectory,{code:'APPLICATION_EVIDENCE_CHANGED'});
  const declared=result.evidence.map(item=>{
    requireThat(plain(item)&&portable(item.path)&&hash(item.sha256)&&Number.isSafeInteger(item.bytes)&&item.bytes>=0
      &&['launch-receipt','check-receipt','observation'].includes(item.role),'APPLICATION_SUITE_EVIDENCE_INVALID','Each retained suite artifact needs an exact identity and evidence role.');
    return {path:item.path,sha256:item.sha256,bytes:item.bytes};
  }).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  requireThat(new Set(declared.map(item=>item.path.toLowerCase())).size===declared.length&&equal(actual.files,declared)
    &&equal(actual.directories,expectedDirectories(declared.map(item=>item.path))),
  'APPLICATION_SUITE_EVIDENCE_INVALID','A suite result must bind its complete actual retained evidence closure.');
  return actual;
}
function archiveScan(directory) {
  const scan=scanDirectory(directory,{code:'APPLICATION_EVIDENCE_CHANGED',exclude:[APPLICATION_CERTIFICATE_FILE]});
  requireThat(equal(scan.directories,expectedDirectories(scan.files.map(file=>file.path))),'APPLICATION_EVIDENCE_CHANGED','The retained evidence archive has unbound empty directories.');
  return {files:scan.files,manifestHash:scan.manifestHash};
}
async function verifySuite({module,result,suite,binding,evidenceDirectory,options}) {
  validateResult(result,suite,binding,evidenceDirectory);
  const resultBefore=canonicalHash(result);
  const verification=await module.verifyApplicationVerificationEvidence({profile:clone(binding.profile),packageDirectory:path.resolve(options.packageDirectory),
    evidenceDirectory,binding:clone(binding),bindingHash:binding.bindingHash,result:clone(result)});
  requireThat(verification?.ok===true,'APPLICATION_SUITE_EVIDENCE_INVALID','The registered checker rejected its retained execution evidence.',{suiteId:suite.id});
  requireThat(canonicalHash(result)===resultBefore,'APPLICATION_SUITE_EVIDENCE_INVALID','Suite verification mutated the retained result.');
  validateResult(result,suite,binding,evidenceDirectory);
}

/** Stat fingerprint of one exact monitored file; null when it is not a regular file. */
export function fileStatEntry(file) {
  try {
    const info = fs.lstatSync(file);
    if (info.isSymbolicLink() || !info.isFile()) return null;
    return [file, info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join('|');
  } catch { return null; }
}
/** Recursive metadata manifest of one bounded directory tree (the application package). */
function treeStatManifest(root) {
  const entries = [];
  const visit = (directory, relative) => {
    let info;
    try { info = fs.lstatSync(directory); } catch { return false; }
    if (info.isSymbolicLink() || !info.isDirectory()) return false;
    entries.push('d|' + relative);
    let names;
    try { names = fs.readdirSync(directory, {withFileTypes: true}).map(entry => entry.name).sort(); } catch { return false; }
    for (const name of names) {
      const target = path.join(directory, name);
      const child = relative ? relative + '/' + name : name;
      const childInfo = fs.lstatSync(target);
      if (childInfo.isSymbolicLink()) return false;
      if (childInfo.isDirectory()) { if (!visit(target, child)) return false; continue; }
      if (!childInfo.isFile()) return false;
      entries.push([child, childInfo.dev, childInfo.ino, childInfo.size, childInfo.mtimeMs, childInfo.ctimeMs].join('|'));
    }
    return true;
  };
  if (!visit(root, '')) return null;
  return canonicalHash({schema: 'aisep-execution-tree-manifest/1', entries});
}
/**
 * The exact files whose concurrent mutation must invalidate an execution authorization.
 * The library root is never walked: only its declared files participate, so a busy
 * workspace (node_modules, data) can neither slow down nor invalidate the fast path.
 */
export function monitoredFiles(options, binding) {
  const files = [];
  const add = (root, relative) => {
    if (typeof root !== 'string' || !path.isAbsolute(root) || typeof relative !== 'string' || !relative) return;
    files.push(path.join(root, ...relative.split('/')));
  };
  const projectDir = typeof options?.projectDir === 'string' && path.isAbsolute(options.projectDir) ? path.resolve(options.projectDir) : null;
  if (projectDir) files.push(path.join(projectDir, 'project.json'), path.join(projectDir, 'development', 'development-input.json'));
  const libraryRoot = typeof options?.libraryRoot === 'string' && path.isAbsolute(options.libraryRoot) ? path.resolve(options.libraryRoot) : null;
  for (const library of binding?.libraries?.files ?? []) add(libraryRoot, library?.path);
  for (const file of binding?.checker?.validationClosure?.files ?? []) add(maintainedRoot, file?.path);
  files.push(ownFile);
  const registry = options?.verifierRegistry;
  for (const suite of binding?.suites ?? []) {
    const registration = (registry?.suites ?? []).find(entry => entry?.id === suite?.id);
    const root = typeof registration?.root === 'string' && path.isAbsolute(registration.root) ? path.resolve(registration.root) : null;
    for (const file of suite?.files ?? []) add(root, file?.path);
  }
  return [...new Set(files)];
}

function executionBindingVerifier({binding,options,isOpen}) {
  const source=binding.profile.source,packageDirectory=path.resolve(options.packageDirectory);
  const expected={schema:'aisep-generated-application-authorization/1',mode:'verification',profileHash:binding.profile.profileHash,
    packageManifestHash:binding.package.manifestHash,releaseHash:source.releaseHash,baselineId:source.baselineId,specHash:source.specHash,
    workingHash:source.workingHash,bindingHash:binding.bindingHash,certificateHash:null};
  // This callback has no await: independent filesystem/source recollection and
  // the returned authorization occur in one synchronous turn. C rechecks the
  // package after awaiting authorization and at each process/management phase.
  // It is created here, never selected from options or adopted/generated JSON.
  const files=monitoredFiles(options,binding);
  const baselineFiles=files.map(fileStatEntry);
  const baselineTree=treeStatManifest(packageDirectory);
  return context=>{
    requireThat(isOpen(),'APPLICATION_EXECUTION_BINDING_CLOSED','Execution authorization is available only during its registered verification run.');
    const keys=['phase','authorization','profile','packageDirectory','packageManifestHash','dataDirectory'];
    requireThat(plain(context)&&Object.keys(context).length===keys.length&&keys.every(key=>Object.hasOwn(context,key))
      &&typeof context.phase==='string'&&/^[a-z-]{1,80}$/u.test(context.phase)&&equal(context.authorization,expected)&&equal(context.profile,binding.profile)
      &&typeof context.packageDirectory==='string'&&path.isAbsolute(context.packageDirectory)&&path.resolve(context.packageDirectory)===packageDirectory
      &&context.packageManifestHash===binding.package.manifestHash&&typeof context.dataDirectory==='string'&&path.isAbsolute(context.dataDirectory)
      &&!inside(packageDirectory,path.resolve(context.dataDirectory))&&!inside(path.resolve(context.dataDirectory),packageDirectory),
    'APPLICATION_EXECUTION_BINDING_INVALID','The process must request the exact source-bound verification authorization and external data directory.');
    // Fast path: identical candidate metadata means no byte can have changed underneath this
    // authorization. Any difference (or an unreadable snapshot) falls back to the full
    // recollection so a concurrent edit is always rejected, never silently accepted.
    const currentFiles=files.map(fileStatEntry);
    const currentTree=treeStatManifest(packageDirectory);
    const unchanged=baselineTree!==null&&currentTree!==null&&currentTree===baselineTree
      &&currentFiles.length===baselineFiles.length&&currentFiles.every((entry,index)=>entry!==null&&entry===baselineFiles[index]);
    if(!unchanged){
      requireThat(equal(collectApplicationDeliveryBinding(options),binding),'APPLICATION_BINDING_CHANGED','Adopted source, package, library or checker bytes changed before execution authorization.');
    }
    return clone(expected);
  };
}

/** Execute independent maintained suites against the exact candidate. No passing
 * certificate is written on failures. Runtime data belongs outside the package;
 * suite owners are responsible for process cleanup and domain-specific checks. */
export async function createApplicationDeliveryEvidence(options={}) {
  const binding=collectApplicationDeliveryBinding(options),directory=absolute(options.evidenceDirectory,'APPLICATION_EVIDENCE_LOCATION_INVALID');
  const packageDirectory=path.resolve(options.packageDirectory);
  requireThat(!inside(packageDirectory,directory)&&!inside(directory,packageDirectory),'APPLICATION_EVIDENCE_LOCATION_INVALID','Evidence must be outside the immutable application package.');
  noSymlink(directory,'APPLICATION_EVIDENCE_LOCATION_INVALID',{allowMissingLeaf:true});
  requireThat(!fs.existsSync(directory),'APPLICATION_EVIDENCE_LOCATION_INVALID','Use a fresh external evidence archive; existing certificates are never overwritten.');
  fs.mkdirSync(directory);const results=[];
  for(const suite of binding.suites) {
    requireThat(portable(suite.id)&&!suite.id.includes('/'),'APPLICATION_CHECKER_INVALID','Suite IDs must be safe archive directory names.');
    const evidenceDirectory=path.join(directory,suite.id);fs.mkdirSync(evidenceDirectory);
    let module,result;
    try {
      module=await checkerModule(binding,suite,options);
      let executionOpen=true;
      const verifyExecutionBinding=executionBindingVerifier({binding,options,isOpen:()=>executionOpen});
      try{result=await module.runApplicationVerification({profile:clone(binding.profile),packageDirectory,evidenceDirectory,binding:clone(binding),bindingHash:binding.bindingHash,verifyExecutionBinding});}
      finally{executionOpen=false;}
      await verifySuite({module,result,suite,binding,evidenceDirectory,options});
    }catch(error){throw Object.assign(new Error('Independent registered application verification did not pass.'),{code:'APPLICATION_SUITE_FAILED',suiteId:suite.id,cause:error.code??error.message});}
    results.push({id:suite.id,sha256:suite.sha256,checkerManifestHash:suite.manifestHash,evidenceDirectory:suite.id,result:clone(result),resultHash:canonicalHash(result)});
  }
  const roles=results.flatMap(item=>item.result.evidence.map(file=>file.role));
  requireThat(roles.includes('launch-receipt')&&roles.includes('check-receipt'),'APPLICATION_SUITE_EVIDENCE_INVALID','Actual launch and independent check receipts are required.');
  requireThat(equal(collectApplicationDeliveryBinding(options),binding),'APPLICATION_BINDING_CHANGED','Source, package, libraries or checkers changed while verification ran.');
  const retained=archiveScan(directory),certificate={schema:APPLICATION_CERTIFICATE_SCHEMA,createdAt:new Date().toISOString(),binding,bindingHash:binding.bindingHash,
    suites:results,evidence:retained,claims:{implementation:'generated_application',businessAcceptance:false,semanticCli:'separate-required-gate',trustedPlatformHistory:'separate'}};
  const file=path.join(directory,APPLICATION_CERTIFICATE_FILE);fs.writeFileSync(file,JSON.stringify(certificate,null,2)+'\n',{flag:'wx'});
  return {ok:true,certificate,certificateIdentity:filePin(file,'APPLICATION_CERTIFICATE_CHANGED'),binding};
}

/** Read-only freshness. A raw producer JSON object never certifies itself: the
 * caller must supply the independently persisted certificate byte pin, all
 * current bindings must match, and registered checkers must verify the archive. */
export async function verifyApplicationDeliveryFreshness(options={}) {
  const reasons=[],reject=error=>reasons.push({code:error.code??'APPLICATION_CERTIFICATE_INVALID',message:error.message});let binding=null,certificate=null;
  try {
    const expected=options.certificate;
    requireThat(plain(expected)&&typeof expected.path==='string'&&path.isAbsolute(expected.path)&&hash(expected.sha256)&&Number.isSafeInteger(expected.bytes)&&expected.bytes>0,
      'APPLICATION_CERTIFICATE_UNPINNED','An externally retained exact certificate file identity is required.');
    const file=path.resolve(expected.path),identity=filePin(file,'APPLICATION_CERTIFICATE_CHANGED');
    requireThat(identity.sha256===expected.sha256&&identity.bytes===expected.bytes,'APPLICATION_CERTIFICATE_CHANGED','Persisted certificate bytes no longer match the retained identity.');
    requireThat(path.basename(file)===APPLICATION_CERTIFICATE_FILE,'APPLICATION_CERTIFICATE_INVALID','The versioned certificate uses its fixed archive filename.');
    certificate=JSON.parse(fs.readFileSync(file,'utf8'));
    requireThat(certificate?.schema===APPLICATION_CERTIFICATE_SCHEMA&&certificate.claims?.implementation==='generated_application'&&certificate.claims?.businessAcceptance===false
      &&certificate.claims?.semanticCli==='separate-required-gate'&&certificate.claims?.trustedPlatformHistory==='separate'&&Array.isArray(certificate.suites),
    'APPLICATION_CERTIFICATE_INVALID','A complete generated-application certificate with bounded claims is required.');
    binding=collectApplicationDeliveryBinding(options);
    requireThat(equal(certificate.binding,binding)&&certificate.bindingHash===binding.bindingHash,'APPLICATION_BINDING_CHANGED','The certificate describes different source, input, package, library or checker bytes.');
    const directory=path.dirname(file),packageDirectory=path.resolve(options.packageDirectory);
    requireThat(!inside(packageDirectory,directory)&&!inside(directory,packageDirectory),'APPLICATION_EVIDENCE_LOCATION_INVALID','The archive must remain outside the immutable package.');
    requireThat(equal(archiveScan(directory),certificate.evidence),'APPLICATION_EVIDENCE_CHANGED','The complete retained launch/check evidence archive changed.');
    requireThat(equal(certificate.suites.map(item=>item.id),binding.suites.map(item=>item.id)),'APPLICATION_SUITE_EVIDENCE_INVALID','Every adopted registered suite must appear exactly once in declaration order.');
    const roles=[];
    for(let index=0;index<binding.suites.length;index++) {
      const suite=binding.suites[index],record=certificate.suites[index];
      requireThat(record.sha256===suite.sha256&&record.checkerManifestHash===suite.manifestHash&&record.evidenceDirectory===suite.id&&record.resultHash===canonicalHash(record.result),
        'APPLICATION_SUITE_EVIDENCE_INVALID','A retained suite identity or result digest changed.');
      const module=await checkerModule(binding,suite,options);
      await verifySuite({module,result:record.result,suite,binding,evidenceDirectory:path.join(directory,suite.id),options});
      roles.push(...record.result.evidence.map(item=>item.role));
    }
    requireThat(roles.includes('launch-receipt')&&roles.includes('check-receipt'),'APPLICATION_SUITE_EVIDENCE_INVALID','The certificate needs actual launch and independent check evidence.');
    requireThat(equal(archiveScan(directory),certificate.evidence),'APPLICATION_EVIDENCE_CHANGED','The retained archive changed during verification.');
    requireThat(equal(collectApplicationDeliveryBinding(options),binding),'APPLICATION_BINDING_CHANGED','Current bytes changed during freshness verification.');
    requireThat(filePin(file,'APPLICATION_CERTIFICATE_CHANGED').sha256===expected.sha256,'APPLICATION_CERTIFICATE_CHANGED','Certificate bytes changed during verification.');
  }catch(error){reject(error);}
  return {schema:APPLICATION_FRESHNESS_SCHEMA,ok:reasons.length===0,reasons,binding,bindingHash:binding?.bindingHash??null,recorded:certificate!==null};
}
