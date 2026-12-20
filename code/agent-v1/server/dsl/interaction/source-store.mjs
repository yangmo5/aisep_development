// Original main-IR bytes are immutable source evidence, distinct from compiled IR.
// The raw 8 MiB limit bounds disk reads; the interaction model separately limits
// authored JSON and text. Whitespace and UTF-8 byte offsets are never rewritten.
import fs from 'node:fs';
import path from 'node:path';
import {TextDecoder} from 'node:util';
import {hashBytes} from '../hash.mjs';
import {ProjectError} from '../project/revision-store.mjs';

const MAX_BYTES=8*1024*1024;
const SHA256=/^[a-f0-9]{64}$/;
const ARTIFACT=/^dsl\/interaction\/sources\/([a-f0-9]{64})\.json$/;
const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
const corrupt=message=>{throw new ProjectError('INTERACTION_SOURCE_SNAPSHOT_CORRUPT',message);};

function projectPath(projectDir) {
  if(typeof projectDir!=='string'||!projectDir.trim())corrupt('A project directory is required');
  return path.resolve(projectDir);
}
function parse(bytes) {
  if(bytes.length<1||bytes.length>MAX_BYTES)corrupt('Original requirement snapshots must contain between 1 byte and 8 MiB');
  try {return JSON.parse(decoder.decode(bytes));}
  catch {corrupt('Original requirement snapshot must contain valid UTF-8 JSON');}
}
function metadata(reference,expectedHash) {
  if(!reference||typeof reference!=='object'||Array.isArray(reference)||![Object.prototype,null].includes(Object.getPrototypeOf(reference)))corrupt('Snapshot reference must be a plain object');
  const descriptors=Object.getOwnPropertyDescriptors(reference),keys=Object.keys(descriptors);
  if(Object.getOwnPropertySymbols(reference).length||keys.length!==3||keys.some(key=>!['artifactRef','contentHash','byteLength'].includes(key)||!descriptors[key].enumerable||!Object.hasOwn(descriptors[key],'value')))corrupt('Snapshot reference requires exactly artifactRef, contentHash and byteLength');
  const {artifactRef,contentHash,byteLength}=reference,match=typeof artifactRef==='string'?ARTIFACT.exec(artifactRef):null;
  if(!match||typeof contentHash!=='string'||!SHA256.test(contentHash)||match[1]!==contentHash||!Number.isSafeInteger(byteLength)||byteLength<1||byteLength>MAX_BYTES)corrupt('Snapshot reference must use its canonical raw-byte hash path and bounded byte length');
  expectedHash=expectedHash===undefined?contentHash:expectedHash;
  if(typeof expectedHash!=='string'||!SHA256.test(expectedHash)||expectedHash!==contentHash)corrupt('Snapshot reference differs from the expected original-source hash');
  return {artifactRef,contentHash,byteLength};
}
function flushDirectory(directory) {
  if(process.platform==='win32')return;
  const descriptor=fs.openSync(directory,'r');
  try {fs.fsyncSync(descriptor);}finally{fs.closeSync(descriptor);}
}

export function readInteractionSource(projectDir,reference,expectedHash) {
  const root=projectPath(projectDir),checked=metadata(reference,expectedHash),file=path.join(root,...checked.artifactRef.split('/'));
  let bytes;
  try {
    const stat=fs.statSync(file);
    if(!stat.isFile()||stat.size!==checked.byteLength)corrupt('Original requirement snapshot byte length differs');
    bytes=fs.readFileSync(file);
  } catch(error) {
    if(error instanceof ProjectError)throw error;
    if(error.code==='ENOENT')throw new ProjectError('INTERACTION_SOURCE_SNAPSHOT_MISSING','The exact original requirement snapshot is unavailable');
    corrupt('Cannot read the original requirement snapshot');
  }
  if(bytes.length!==checked.byteLength||hashBytes(bytes)!==checked.contentHash)corrupt('Original requirement snapshot bytes differ from their reference');
  return {bytes,hash:checked.contentHash,ir:parse(bytes)};
}

export function saveInteractionSource(projectDir,raw) {
  const root=projectPath(projectDir);
  if(typeof raw!=='string'&&!Buffer.isBuffer(raw))corrupt('Original requirement bytes must be a Buffer or UTF-8 string');
  if(Buffer.byteLength(raw)<1||Buffer.byteLength(raw)>MAX_BYTES)corrupt('Original requirement snapshots must contain between 1 byte and 8 MiB');
  const bytes=Buffer.from(raw);parse(bytes);
  const contentHash=hashBytes(bytes),reference={artifactRef:`dsl/interaction/sources/${contentHash}.json`,contentHash,byteLength:bytes.length};
  const file=path.join(root,...reference.artifactRef.split('/')),directory=path.dirname(file);
  fs.mkdirSync(directory,{recursive:true});
  let descriptor;
  try {descriptor=fs.openSync(file,'wx');}
  catch(error) {
    if(error.code!=='EEXIST')throw error;
    if(!readInteractionSource(root,reference).bytes.equals(bytes))corrupt('Existing original requirement snapshot differs from the exact supplied bytes');
    flushDirectory(directory);
    return reference;
  }
  let failure;
  try {fs.writeFileSync(descriptor,bytes);fs.fsyncSync(descriptor);}catch(error){failure=error;}
  try {fs.closeSync(descriptor);}catch(error){failure??=error;}
  if(failure) {
    // Only this call's newly-created file is eligible for cleanup. An existing
    // corrupt content-addressed snapshot is retained and is never overwritten.
    try {fs.unlinkSync(file);}catch{}
    throw failure;
  }
  if(!readInteractionSource(root,reference).bytes.equals(bytes))corrupt('Saved original requirement snapshot differs from the supplied bytes');
  flushDirectory(directory);
  return reference;
}
