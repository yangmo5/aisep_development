// Transport observations for a caller-authorized exact generated application.
// Adoption, independent verification and delivery certificates remain caller-owned.
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {StringDecoder} from 'node:string_decoder';
import {canonicalHash} from '../requirements/identity.mjs';
import {validateApplicationProfile, isApplicationRelativePath, applicationMigrationManifest} from '../engine2/application-profile.mjs';
import {validateModelRuntimeDescriptor} from '../application-runtime/model-connector.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const failure = (code, message) => Object.assign(new Error(message), {code});
const requireThat = (value, code, message) => {if (!value) throw failure(code, message);};
const equal = (a, b) => canonicalHash(a) === canonicalHash(b);
const absolute = value => typeof value === 'string' && path.isAbsolute(value) && !value.includes('\0');
const contains = (root, target) => {const rel = path.relative(root, target);return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));};
const AUTHORIZATION_KEYS = ['schema','mode','profileHash','packageManifestHash','releaseHash','baselineId','specHash','workingHash','bindingHash','certificateHash'];
const DEFAULT_LIMITS = {readinessMs:10000,healthMs:2000,managementMs:30000,stopMs:30000,maxOutputBytes:65536,maxLineBytes:8192};
/** The bounded process limits in force (exported for its unit contract). */
export function generatedApplicationProcessLimits() {
  return {...DEFAULT_LIMITS};
}

function limitsFor(input = {}) {
  requireThat(plain(input) && Object.keys(input).every(key => Object.hasOwn(DEFAULT_LIMITS, key)), 'APPLICATION_LIMIT_INVALID', 'Only bounded process limits are supported.');
  const limits = {...DEFAULT_LIMITS, ...input};
  for (const [key, value] of Object.entries(limits)) requireThat(Number.isSafeInteger(value) && value >= (key.endsWith('Bytes') ? 128 : 50)
    && value <= (key.endsWith('Bytes') ? 1024 * 1024 : 60000), 'APPLICATION_LIMIT_INVALID', 'Process limits must be bounded positive integers.');
  return limits;
}

async function noLinks(target, {missing = false} = {}) {
  const resolved = path.resolve(target), root = path.parse(resolved).root;
  let current = root;
  for (const part of resolved.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    let stat;
    try {stat = await fs.lstat(current);} catch (error) {if (missing && error.code === 'ENOENT') return resolved;throw error;}
    requireThat(!stat.isSymbolicLink(), 'APPLICATION_PATH_INVALID', 'Application paths cannot traverse links or junctions.');
  }
  return resolved;
}

async function fileBytes(file, limit = 16 * 1024 * 1024) {
  await noLinks(file);
  const stat = await fs.lstat(file);
  requireThat(stat.isFile() && stat.nlink === 1 && stat.size <= limit, 'APPLICATION_PATH_INVALID', 'Application files must be bounded independent regular files.');
  const bytes = await fs.readFile(file);
  requireThat(bytes.length === stat.size, 'APPLICATION_PACKAGE_CHANGED', 'An application file changed while being read.');
  return bytes;
}

async function enumerate(directory, prefix = '') {
  await noLinks(directory);
  const files = [];
  for (const entry of await fs.readdir(directory, {withFileTypes:true})) {
    requireThat(!entry.isSymbolicLink(), 'APPLICATION_PATH_INVALID', 'Application packages cannot contain links.');
    if (entry.isDirectory()) files.push(...await enumerate(path.join(directory, entry.name), prefix + entry.name + '/'));
    else if (entry.isFile()) files.push(prefix + entry.name);
    else throw failure('APPLICATION_PATH_INVALID', 'Application packages require regular files and directories.');
    requireThat(files.length <= 1024, 'APPLICATION_PACKAGE_CHANGED', 'Application package closure exceeds its bound.');
  }
  return files.sort();
}

async function verifyPackage(context) {
  const {profile, packageDirectory, packageFiles, expectedPackageManifestHash} = context;
  requireThat(validateApplicationProfile(profile).valid, 'APPLICATION_PROFILE_INVALID', 'The exact current application profile is required.');
  requireThat(canonicalHash(packageFiles) === expectedPackageManifestHash, 'APPLICATION_PACKAGE_CHANGED', 'Application file pins differ from the caller-verified package identity.');
  requireThat(Array.isArray(packageFiles) && packageFiles.length > 0 && packageFiles.length <= 1024
    && new Set(packageFiles.map(file => file.path?.toLowerCase())).size === packageFiles.length
    && packageFiles.every(file => plain(file) && Object.keys(file).length === 3 && isApplicationRelativePath(file.path)
      && hash(file.sha256) && Number.isSafeInteger(file.bytes) && file.bytes >= 0 && file.bytes <= 16 * 1024 * 1024)
    && packageFiles.reduce((sum, file) => sum + file.bytes, 0) <= 64 * 1024 * 1024,
  'APPLICATION_PACKAGE_CHANGED', 'Application file pins must be a bounded exact file set.');
  const paths = packageFiles.map(file => file.path).sort();
  requireThat(equal(paths, [...profile.contract.package.files].sort()) && equal(await enumerate(packageDirectory), paths),
    'APPLICATION_PACKAGE_CHANGED', 'The immutable application contains missing or undeclared files.');
  for (const file of packageFiles) {
    const bytes = await fileBytes(path.join(packageDirectory, file.path));
    requireThat(bytes.length === file.bytes && sha256(bytes) === file.sha256, 'APPLICATION_PACKAGE_CHANGED', 'An immutable application file changed.');
  }
  for (const migration of applicationMigrationManifest(profile)) {
    const actual = packageFiles.find(file => file.path === migration.path);
    requireThat(actual?.sha256 === migration.sha256 && actual?.bytes === migration.bytes,
      'APPLICATION_PACKAGE_CHANGED', 'Application migration bytes differ from the adopted SQL contract.');
  }
}

async function mutablePath(target, roots, {file = false} = {}) {
  requireThat(absolute(target), 'APPLICATION_MUTABLE_PATH_INVALID', 'Mutable application paths must be explicit absolute paths.');
  const resolved = path.resolve(target);
  requireThat(roots.every(root => !contains(root, resolved) && !contains(resolved, root)),
    'APPLICATION_MUTABLE_PATH_INVALID', 'Mutable application paths must stay outside immutable and other mutable roots.');
  await noLinks(resolved, {missing:true});
  try {
    const stat = await fs.lstat(resolved);
    requireThat(!file && stat.isDirectory(), 'APPLICATION_MUTABLE_PATH_INVALID', file ? 'Backup output must not already exist.' : 'Application data requires a directory.');
  } catch (error) {if (error.code !== 'ENOENT') throw error;}
  return resolved;
}

async function authorize(context, phase) {
  const result = await context.verifyAuthorization({phase,authorization:structuredClone(context.authorization),profile:structuredClone(context.profile),
    packageDirectory:context.packageDirectory,packageManifestHash:context.expectedPackageManifestHash,dataDirectory:context.dataDirectory});
  requireThat(plain(result) && equal(result, context.authorization), 'APPLICATION_AUTHORIZATION_INVALID', 'The trusted caller must freshly verify and return the exact adopted execution authorization.');
}

async function recheck(context, phase) {
  await verifyPackage(context);
  await mutablePath(context.dataDirectory, [context.packageDirectory]);
  await authorize(context, phase);
  // A current-authority lookup may yield while another owner updates files.
  await verifyPackage(context);
  await mutablePath(context.dataDirectory, [context.packageDirectory]);
  assertModelRuntimeCurrent(context);
}

function assertModelRuntimeCurrent(context) {
  if (!context.modelRuntime) return;
  let current = false;
  try {current = context.isModelRuntimeCurrent(context.modelRuntime) === true;} catch { /* Static failure below. */ }
  requireThat(current, 'APPLICATION_MODEL_RUNTIME_CHANGED', 'The private application model provision changed; start a new application.');
}

function attachModelRuntime(context, options) {
  if (options.modelRuntime === undefined) {
    requireThat(options.isModelRuntimeCurrent === undefined, 'APPLICATION_MODEL_RUNTIME_INVALID', 'A private model snapshot is required with its currentness reader.');
    return;
  }
  const snapshot = options.modelRuntime;
  requireThat(plain(snapshot) && typeof snapshot.revision === 'string' && snapshot.revision.length > 0
    && typeof options.isModelRuntimeCurrent === 'function', 'APPLICATION_MODEL_RUNTIME_INVALID', 'A trusted private model snapshot and currentness reader are required.');
  const ready = Object.hasOwn(snapshot, 'descriptor') || Object.hasOwn(snapshot, 'apiKey');
  if (ready) {
    const checked = validateModelRuntimeDescriptor(snapshot.descriptor);
    requireThat(checked.ok === true && checked.value.profileHash === context.profile.profileHash
      && checked.value.revision === snapshot.revision && typeof snapshot.apiKey === 'string'
      && snapshot.apiKey.trim().length > 0 && Buffer.byteLength(snapshot.apiKey) <= 4096 && !/[\r\n\0]/u.test(snapshot.apiKey)
      && !JSON.stringify(checked.value).includes(snapshot.apiKey),
    'APPLICATION_MODEL_RUNTIME_INVALID', 'The private model provision must bind the exact application and a bounded dedicated credential.');
  }
  context.modelRuntime = snapshot;
  context.isModelRuntimeCurrent = options.isModelRuntimeCurrent;
  assertModelRuntimeCurrent(context);
}

async function prepare(options) {
  requireThat(plain(options) && absolute(options.packageDirectory) && absolute(options.dataDirectory),
    'APPLICATION_PATH_INVALID', 'Explicit absolute package and external data directories are required.');
  const context = {profile:structuredClone(options.profile),packageDirectory:path.resolve(options.packageDirectory),
    dataDirectory:path.resolve(options.dataDirectory),packageFiles:structuredClone(options.packageFiles),
    expectedPackageManifestHash:options.expectedPackageManifestHash,authorization:structuredClone(options.authorization),
    verifyAuthorization:options.verifyAuthorization,limits:limitsFor(options.limits)};
  const auth = context.authorization, source = context.profile?.source;
  requireThat(plain(auth) && Object.keys(auth).length === AUTHORIZATION_KEYS.length && AUTHORIZATION_KEYS.every(key => Object.hasOwn(auth,key))
    && auth.schema === 'aisep-generated-application-authorization/1' && ['verification','deployment'].includes(auth.mode)
    && ['profileHash','packageManifestHash','releaseHash','specHash','workingHash','bindingHash'].every(key => hash(auth[key]))
    && auth.profileHash === context.profile?.profileHash && auth.packageManifestHash === context.expectedPackageManifestHash
    && ['releaseHash','baselineId','specHash','workingHash'].every(key => auth[key] === source?.[key])
    && (auth.mode === 'verification' ? auth.certificateHash === null : hash(auth.certificateHash))
    && typeof context.verifyAuthorization === 'function', 'APPLICATION_AUTHORIZATION_INVALID', 'The trusted caller must supply an exact adopted verification or certificate authorization.');
  context.identity = {profileHash:auth.profileHash,packageManifestHash:auth.packageManifestHash,releaseHash:auth.releaseHash,baselineId:auth.baselineId,
    specHash:auth.specHash,workingHash:auth.workingHash,bindingHash:auth.bindingHash,certificateHash:auth.certificateHash,authorizationHash:canonicalHash(auth)};
  await recheck(context, 'before-create-data');
  await fs.mkdir(context.dataDirectory, {recursive:true});
  await recheck(context, 'before-spawn');
  return context;
}

function childEnvironment() {
  const env = {};
  for (const key of ['SystemRoot','WINDIR','SystemDrive','TEMP','TMP','LANG','TZ']) if (typeof process.env[key] === 'string') env[key] = process.env[key];
  return env;
}

function createChild(context, args, onLine = null, webLaunch = false) {
  const environment = childEnvironment();
  if (webLaunch) {
    // Deliberately synchronous, after every awaited preparation check. No
    // resolved Promise may authorize a launch with an obsolete key/config.
    assertModelRuntimeCurrent(context);
    if (context.modelRuntime?.descriptor) {
      environment.AISEP_APP_MODEL_DESCRIPTOR = JSON.stringify(context.modelRuntime.descriptor);
      environment.AISEP_APP_MODEL_API_KEY = context.modelRuntime.apiKey;
    }
  }
  const child = spawn(process.execPath, args, {cwd:process.platform === 'win32' ? path.toNamespacedPath(context.packageDirectory) : context.packageDirectory,
    env:environment,stdio:['ignore','pipe','pipe'],shell:false,windowsHide:true,detached:process.platform !== 'win32'});
  let resolveExit, resolveFailure, resolveClose;
  const state = {child,pid:child.pid,spawnedAt:new Date().toISOString(),exited:false,exitCode:null,signal:null,error:null,stopping:false,
    exitPromise:new Promise(resolve => {resolveExit = resolve;}),failurePromise:new Promise(resolve => {resolveFailure = resolve;}),
    closePromise:new Promise(resolve => {resolveClose = resolve;}),
    stdoutBytes:0,stderrBytes:0,stdoutHash:createHash('sha256'),stderrHash:createHash('sha256'),stopPromise:null};
  state.fail = error => {if (!state.error) {state.error = error;resolveFailure(error);state.onFailure?.(error);}};
  const decoder = new StringDecoder('utf8');let pending = '';
  child.once('error', error => {state.fail(failure('APPLICATION_SPAWN_FAILED', error.message));if (!child.pid) {state.exited=true;resolveExit();}});
  child.once('exit', (code, signal) => {state.exited=true;state.exitAt=new Date().toISOString();state.exitCode=code;state.signal=signal;resolveExit();});
  child.once('close',()=>resolveClose());
  for (const [name, stream] of [['stdout',child.stdout],['stderr',child.stderr]]) {
    stream.on('error', error => state.fail(failure('APPLICATION_PROCESS_IO_FAILED', error.message)));
    stream.on('data', bytes => {
      state[name+'Bytes'] += bytes.length;state[name+'Hash'].update(bytes);
      if (state[name+'Bytes'] > context.limits.maxOutputBytes) {state.fail(failure('APPLICATION_OUTPUT_LIMIT', 'Generated process output exceeded its bound.'));return;}
      if (name !== 'stdout' || !onLine) return;
      pending += decoder.write(bytes);
      let at;
      while ((at = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0,at).replace(/\r$/u,'');pending=pending.slice(at+1);
        if (Buffer.byteLength(line) > context.limits.maxLineBytes) {state.fail(failure('APPLICATION_READY_INVALID', 'Readiness line exceeded its bound.'));return;}
        try {onLine(line);} catch (error) {state.fail(error);return;}
      }
      if (Buffer.byteLength(pending) > context.limits.maxLineBytes) state.fail(failure('APPLICATION_READY_INVALID', 'Readiness line exceeded its bound.'));
    });
  }
  return state;
}

async function deadline(promise, ms, code, message) {
  let timer;
  try {return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(failure(code,message)),ms);})]);}
  finally {clearTimeout(timer);}
}

// Read only identity and ancestry, never command lines or environments. This
// extends cleanup to a worker whose direct parent completed before taskkill.
async function windowsSnapshot(context) {
  const command=path.join(process.env.SystemRoot||'C:/Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const script="$ErrorActionPreference='Stop'; $records=New-Object System.Collections.ArrayList; foreach ($p in Get-CimInstance -ClassName Win32_Process -Property ProcessId,ParentProcessId,CreationDate) { [void]$records.Add([pscustomobject]@{pid=[int]$p.ProcessId; parentPid=[int]$p.ParentProcessId; createdAt=$p.CreationDate.ToUniversalTime().ToString('o')}) }; ConvertTo-Json -InputObject $records.ToArray() -Compress";
  return new Promise((resolve,reject)=>{
    const observer=spawn(command,['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,stdio:['ignore','pipe','ignore'],env:childEnvironment(),shell:false});
    let output='',settled=false;
    const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);if(error){try{observer.kill('SIGKILL');}catch{}reject(error);}else resolve(value);};
    const unavailable=()=>failure('APPLICATION_TERMINATION_FAILED','Owned process cleanup inspection could not be completed.');
    const timer=setTimeout(()=>finish(unavailable()),context.limits.stopMs);
    observer.once('error',()=>finish(unavailable()));
    observer.stdout.on('error',()=>finish(unavailable()));
    observer.stdout.on('data',bytes=>{output+=bytes.toString('utf8');if(Buffer.byteLength(output)>4*1024*1024)finish(unavailable());});
    observer.once('close',code=>{
      if(settled)return;
      try{
        const records=JSON.parse(output.replace(/^\uFEFF/u,''));
        requireThat(code===0&&Array.isArray(records)&&records.length<=20000&&records.every(item=>plain(item)
          &&Number.isSafeInteger(item.pid)&&item.pid>=0&&Number.isSafeInteger(item.parentPid)&&item.parentPid>=0
          &&Number.isFinite(Date.parse(item.createdAt)))&&new Set(records.map(item=>item.pid)).size===records.length,
        'APPLICATION_TERMINATION_FAILED','Owned process cleanup inspection was invalid.');
        finish(null,records);
      }catch(error){finish(error);}
    });
  });
}

function windowsDescendants(records,state) {
  const root={pid:state.pid,createdAt:new Date(Date.parse(state.spawnedAt)-1000).toISOString(),endedAt:state.exitAt??null};
  const owned=[],pending=[root],seen=new Set([state.pid]);
  while(pending.length){
    const parent=pending.pop();
    for(const entry of records.filter(item=>item.parentPid===parent.pid)){
      const created=Date.parse(entry.createdAt);
      if(seen.has(entry.pid)||created<Date.parse(parent.createdAt)||(parent.endedAt&&created>Date.parse(parent.endedAt)))continue;
      seen.add(entry.pid);owned.push(entry);pending.push(entry);
    }
  }
  return owned;
}

async function windowsKill(pid,context) {
  return new Promise(resolve=>{
    const killer=spawn(path.join(process.env.SystemRoot||'C:/Windows','System32','taskkill.exe'),['/PID',String(pid),'/T','/F'],
      {windowsHide:true,stdio:'ignore',shell:false,env:childEnvironment()});
    let settled=false;
    const finish=code=>{if(settled)return;settled=true;clearTimeout(timer);resolve(code);};
    const timer=setTimeout(()=>{try{killer.kill('SIGKILL');}catch{}finish(-1);},context.limits.stopMs);
    killer.once('error',()=>finish(-1));killer.once('exit',code=>finish(code));
  });
}

async function terminate(state, context) {
  if (state.stopPromise) return state.stopPromise;
  state.stopping = true;
  state.stopPromise = (async () => {
    const requestedAt = new Date().toISOString();let treeExitCode = null;
    const observedDescendants=state.observedWindowsDescendants??=[];
    const retain=records=>{for(const record of records)if(!observedDescendants.some(prior=>prior.pid===record.pid&&prior.createdAt===record.createdAt))observedDescendants.push(record);};
    // Inspect while the owned root is still alive. A failed observation must
    // preserve that root and its owner so cleanup can be retried with ancestry.
    if(process.platform==='win32'&&state.pid)retain(windowsDescendants(await windowsSnapshot(context),state));
    if (state.pid && !state.exited) {
      if (process.platform === 'win32') {
        treeExitCode = await windowsKill(state.pid,context);
        if (!state.exited) {try {state.child.kill('SIGKILL');} catch {}}
      } else {
        try {process.kill(-state.pid,'SIGTERM');} catch {try {state.child.kill('SIGTERM');} catch {}}
        try {await deadline(state.exitPromise, Math.min(500,context.limits.stopMs), 'APPLICATION_TERMINATION_GRACE', 'Escalate termination.');}
        catch { /* The owned process group is force-stopped below. */ }
      }
    }
    if(process.platform==='win32'&&state.pid){
      const alreadyExited=state.exited===true;
      if(alreadyExited&&observedDescendants.length===0){
        // A short-lived management command exited cleanly and owns no observed worker: a
        // second machine-wide scan cannot add a guarantee.
      }else{
        let records=await windowsSnapshot(context);
        const remaining=records.filter(item=>observedDescendants.some(prior=>prior.pid===item.pid&&prior.createdAt===item.createdAt)
          ||windowsDescendants(records,state).some(descendant=>descendant.pid===item.pid));
        for(const descendant of remaining)await windowsKill(descendant.pid,context);
        if(remaining.length){retain(remaining);records=await windowsSnapshot(context);}
        requireThat(!records.some(item=>observedDescendants.some(prior=>item.pid===prior.pid&&item.createdAt===prior.createdAt)),
          'APPLICATION_TERMINATION_FAILED','An observed owned worker remained alive after cleanup.');
      }
    }
    if(process.platform!=='win32' && state.pid) {
      // A worker may outlive the direct parent or ignore its graceful signal.
      try{process.kill(-state.pid,'SIGKILL');}catch{if(!state.exited){try{state.child.kill('SIGKILL');}catch{}}}
    }
    await deadline(state.exitPromise, context.limits.stopMs, 'APPLICATION_TERMINATION_FAILED', 'Owned generated process did not terminate.');
    return {schema:'aisep-generated-application-stop/1',mode:context.authorization.mode,identity:structuredClone(context.identity),pid:state.pid ?? null,
      requestedAt,observedAt:new Date().toISOString(),exitCode:state.exitCode,signal:state.signal,terminationConfirmed:state.exited,
      treeTerminationExitCode:treeExitCode,treeTerminationConfirmed:true,observedDescendants};
  })().catch(error=>{state.stopPromise=null;throw error;});
  return state.stopPromise;
}

async function healthObservation(context, baseUrl) {
  const pathname = context.profile.contract.http.healthPath;
  return new Promise((resolve,reject) => {
    let settled=false;
    const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);if(error){request.destroy();reject(error);}else resolve(value);};
    const request = http.get(baseUrl+pathname, {headers:{accept:'application/json'},agent:false}, response => {
      const chunks = [];let count = 0;
      response.on('data', bytes => {count+=bytes.length;if(count>16384){response.destroy();finish(failure('APPLICATION_HEALTH_FAILED','Health response exceeded its bound.'));}else chunks.push(bytes);});
      response.on('error', error => finish(failure('APPLICATION_HEALTH_FAILED',error.message)));
      response.on('aborted',()=>finish(failure('APPLICATION_HEALTH_FAILED','Health response was interrupted.')));
      response.on('end', () => {
        const body=Buffer.concat(chunks);let value;
        try {value=JSON.parse(body.toString('utf8'));} catch {finish(failure('APPLICATION_HEALTH_FAILED','Health response must be JSON.'));return;}
        if (response.statusCode!==200 || !plain(value) || value.ok!==true) {finish(failure('APPLICATION_HEALTH_FAILED','Declared application health check failed.'));return;}
        finish(null,{path:pathname,statusCode:200,bodySha256:sha256(body),observedAt:new Date().toISOString()});
      });
    });
    const timer=setTimeout(()=>finish(failure('APPLICATION_HEALTH_FAILED','Health request timed out.')),context.limits.healthMs);
    request.on('error', error => finish(failure('APPLICATION_HEALTH_FAILED',error.message)));
  });
}

/** Trusted server callers supply current source/certificate or suite authorization. */
export async function launchGeneratedApplication(options) {
  const context = await prepare(options);
  attachModelRuntime(context, options);
  let readiness = null, resolveReady;
  const readyPromise = new Promise(resolve => {resolveReady=resolve;});
  const entry = path.join(context.packageDirectory,context.profile.contract.launch.entryPoint);
  const state = createChild(context,[entry,'--host','127.0.0.1','--port','0','--data-dir',context.dataDirectory], line => {
    let value;
    try {value=JSON.parse(line);} catch {throw failure('APPLICATION_READY_INVALID','Readiness must be one valid JSON line.');}
    requireThat(!readiness && plain(value) && Object.keys(value).length===2 && value.schema==='aisep-generated-application-ready/1'
      && Number.isSafeInteger(value.port) && value.port>0 && value.port<=65535, 'APPLICATION_READY_INVALID', 'Readiness must report exactly one bound application port.');
    readiness={...value,observedAt:new Date().toISOString()};resolveReady(readiness);
  }, true);
  let stopReceipt = null, receipt = null, publicFailure = null, closePromise = null;
  const stop = async () => {
    const observed = await terminate(state,context);
    let packageUnchanged=true,authorizationCurrent=true;
    try {await verifyPackage(context);} catch {packageUnchanged=false;}
    try {await authorize(context,'after-stop');} catch {authorizationCurrent=false;}
    stopReceipt={...observed,launchReceiptHash:receipt ? canonicalHash(receipt) : null,packageUnchanged,authorizationCurrent};
    return structuredClone(stopReceipt);
  };
  state.onFailure = error => {publicFailure??=error;void stop().catch(()=>{});};
  const failAndStop = async error => {publicFailure??=error;try {error.stopReceipt=await stop();} catch (stopError) {error.terminationError=stopError.code;}throw error;};
  try {
    await deadline(Promise.race([readyPromise,state.failurePromise.then(error=>{throw error;}),state.exitPromise.then(()=>{throw failure('APPLICATION_PROCESS_EXITED','Application exited before readiness.');})]),
      context.limits.readinessMs,'APPLICATION_READY_TIMEOUT','Application did not report readiness within its deadline.');
    if (state.error) throw state.error;
    await recheck(context,'after-ready');
    requireThat(!state.exited,'APPLICATION_PROCESS_EXITED','Application exited before health verification.');
    const baseUrl='http://127.0.0.1:'+readiness.port;
    const health=await healthObservation(context,baseUrl);
    await recheck(context,'after-health');
    if (state.error) throw state.error;
    requireThat(!state.exited,'APPLICATION_PROCESS_EXITED','Application exited during health verification.');
    receipt={schema:'aisep-generated-application-launch/1',mode:context.authorization.mode,protocol:context.profile.contract.launch.protocol,
      identity:structuredClone(context.identity),packageDirectory:context.packageDirectory,dataDirectory:context.dataDirectory,
      entry:context.packageFiles.find(file=>file.path===context.profile.contract.launch.entryPoint),pid:state.pid,
      spawnedAt:state.spawnedAt,readiness,health,baseUrl,businessAcceptance:false};
    const observeHealth = async () => {
      try {
        if (publicFailure) throw publicFailure;
        requireThat(!state.exited && !state.stopping,'APPLICATION_PROCESS_EXITED','The owned application is stopped.');
        await recheck(context,'before-health');
        const health=await healthObservation(context,baseUrl);
        await recheck(context,'after-health');
        if (state.error) throw state.error;
        requireThat(!state.exited,'APPLICATION_PROCESS_EXITED','Application exited during health verification.');
        return health;
      } catch(error) {return failAndStop(error);}
    };
    return {get baseUrl(){return state.exited || state.stopping || publicFailure ? null : baseUrl;},get receipt(){return structuredClone(receipt);},get stopReceipt(){return structuredClone(stopReceipt);},health:observeHealth,
      async status(){try {
        if(state.stopping && !publicFailure){await recheck(context,'before-stopped-status');return {status:'stopped',baseUrl:null,pid:state.pid,stopReceipt:structuredClone(stopReceipt)};}
        await observeHealth();return {status:'running',baseUrl,pid:state.pid,identity:structuredClone(context.identity)};}
        catch(error){return {status:state.stopping && !publicFailure?'stopped':'failed',baseUrl:null,pid:state.pid,reasons:[{code:error.code??'APPLICATION_FAILED'}],stopReceipt:structuredClone(stopReceipt)};}},
      close(){closePromise??=stop().catch(error=>{closePromise=null;throw error;});return closePromise;}};
  } catch(error) {return failAndStop(error);}
}

/** Finite process protocol; it never interprets source-authored command strings. */
export async function runGeneratedApplicationManagement(options) {
  requireThat(['migrate','backup'].includes(options?.operation)
    && (options.operation==='backup' ? absolute(options.outputPath) : options.outputPath===undefined),
  'APPLICATION_MANAGEMENT_INVALID', 'Use migrate or backup with an explicit external backup destination.');
  const context=await prepare(options),operation=options.operation;
  let outputPath=null;
  if(operation==='backup') {
    outputPath=await mutablePath(options.outputPath,[context.packageDirectory,context.dataDirectory],{file:true});
    await fs.mkdir(path.dirname(outputPath),{recursive:true});
    await mutablePath(outputPath,[context.packageDirectory,context.dataDirectory],{file:true});
  }
  await recheck(context,'before-management');
  const entry=context.profile.contract.launch.managementEntryPoint;
  const args=[path.join(context.packageDirectory,entry),operation,'--data-dir',context.dataDirectory,
    ...(outputPath?['--output',outputPath]:[])];
  const state=createChild(context,args);
  state.onFailure=()=>{void terminate(state,context).catch(()=>{});};
  let stopReceipt;
  try {
    await deadline(Promise.race([state.closePromise,state.failurePromise.then(error=>{throw error;})]),context.limits.managementMs,
      'APPLICATION_MANAGEMENT_TIMEOUT','Generated management process exceeded its finite deadline.');
    if(state.error)throw state.error;
    requireThat(state.exited && state.exitCode===0 && state.signal===null,'APPLICATION_MANAGEMENT_FAILED','Generated management process did not complete successfully.');
    const cleanup=await terminate(state,context);
    await recheck(context,'after-management');
    let backup=null;
    if(outputPath) {
      const bytes=await fileBytes(outputPath,512*1024*1024);
      requireThat(bytes.length>0,'APPLICATION_MANAGEMENT_FAILED','Generated backup output is empty.');
      backup={path:outputPath,sha256:sha256(bytes),bytes:bytes.length};
    }
    return {receipt:{schema:'aisep-generated-application-management/1',mode:context.authorization.mode,identity:structuredClone(context.identity),
      packageDirectory:context.packageDirectory,dataDirectory:context.dataDirectory,entry:context.packageFiles.find(file=>file.path===entry),operation,
      pid:state.pid,spawnedAt:state.spawnedAt,observedAt:new Date().toISOString(),exitCode:state.exitCode,signal:state.signal,
      terminationConfirmed:true,cleanup,stdout:{sha256:state.stdoutHash.digest('hex'),bytes:state.stdoutBytes},
      stderr:{sha256:state.stderrHash.digest('hex'),bytes:state.stderrBytes},backup,businessAcceptance:false}};
  } catch(error) {
    try {
      stopReceipt=await terminate(state,context);
      let packageUnchanged=true,authorizationCurrent=true;
      try{await verifyPackage(context);}catch{packageUnchanged=false;}
      try{await authorize(context,'after-management-stop');}catch{authorizationCurrent=false;}
      error.stopReceipt={...stopReceipt,packageUnchanged,authorizationCurrent};
    } catch(stopError) {error.terminationError=stopError.code;}
    throw error;
  }
}
