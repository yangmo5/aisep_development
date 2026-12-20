// Maintained byte publications for generated application packages. The registry
// is trusted server configuration; adopted JSON supplies only closed pins. This
// module never imports/executes published code and grants no runtime IO rights.
// The bounded lexer admits a deliberately small loading syntax. Its closure
// checks are not a JavaScript sandbox or proof of arbitrary program behavior.
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {isBuiltin} from 'node:module';
import {canonicalHash} from '../requirements/identity.mjs';

export const APPLICATION_DEPENDENCY_REGISTRY_SCHEMA='aisep-application-dependency-registry/1';
export const APPLICATION_DEPENDENCY_CATALOG_SCHEMA='aisep-application-dependency-catalog/1';
export const APPLICATION_DEPENDENCY_PUBLICATION_SCHEMA='aisep-application-dependency-publication/1';
export const APPLICATION_DEPENDENCY_RESOLUTION_SCHEMA='aisep-application-dependency-resolution/1';
export const APPLICATION_DEPENDENCY_ROOT=fileURLToPath(new URL('../../runtime-dependencies/',import.meta.url));
export const APPLICATION_DEPENDENCY_LIMITS=Object.freeze({publications:128,selected:32,files:256,entries:512,
  fileBytes:4*1024*1024,assetBytes:16*1024*1024,totalBytes:32*1024*1024,manifestBytes:512*1024,catalogBytes:64*1024,tokens:500000});
const L=APPLICATION_DEPENDENCY_LIMITS;
const PUBLICATION_INVALID='APPLICATION_DEPENDENCY_PUBLICATION_INVALID';
const CHANGED='APPLICATION_DEPENDENCY_CHANGED';
const CATALOG_INVALID='APPLICATION_DEPENDENCY_CATALOG_INVALID';
const PIN_INVALID='APPLICATION_DEPENDENCY_PIN_INVALID';
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
const closed=(value,keys)=>plain(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const fault=(code,message,details={})=>Object.assign(new Error(message),{code,...details});
const need=(value,code,message,details)=>{if(!value)throw fault(code,message,details);};
const sha=value=>createHash('sha256').update(value).digest('hex');
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/u.test(value);
const id=value=>typeof value==='string'&&value.length<=64&&/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(value)
  &&!/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/u.test(value);
const version=value=>typeof value==='string'&&value.length<=39&&/^(?:0|[1-9][0-9]{0,8})(?:\.(?:0|[1-9][0-9]{0,8})){0,3}$/u.test(value);
const relative=value=>typeof value==='string'&&value.length<=200&&/^[A-Za-z0-9][A-Za-z0-9._/-]*$/u.test(value)
  &&value.split('/').length<=16&&value.split('/').every(part=>part&&part!=='.'&&part!=='..'&&!part.endsWith('.')
    &&!/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/iu.test(part)
    &&!['node_modules','.git','data','evidence','checks','.invocations'].includes(part.toLowerCase()));
const order=(a,b)=>a<b?-1:a>b?1:0;
const sorted=values=>[...values].sort(order);
const equal=(left,right)=>canonicalHash(left)===canonicalHash(right);
const inside=(root,file)=>{const name=path.relative(root,file);return name===''||name!=='..'&&!name.startsWith('..'+path.sep)&&!path.isAbsolute(name);};
const unique=values=>new Set(values).size===values.length;
const roles={module:/\.(?:mjs|js)$/u,data:/\.(?:json|sql)$/u,asset:/\.(?:css|svg|png|jpe?g|webp|woff2?)$/u,license:/\.(?:txt|md)$/u};
const limit=role=>role==='asset'?L.assetBytes:L.fileBytes;
function paths(names,code) {
  need(names.every(relative)&&unique(names.map(name=>name.toLowerCase())),code,'Dependency paths must be bounded, portable and unique without case collisions.');
  const prefixes=new Map();for(const name of names){const parts=name.split('/');for(let count=1;count<=parts.length;count++){const prefix=parts.slice(0,count).join('/'),key=prefix.toLowerCase();
    need(!prefixes.has(key)||prefixes.get(key)===prefix,code,'Dependency directory spelling must not collide by case.');prefixes.set(key,prefix);}}
  const lower=names.map(name=>name.toLowerCase());
  need(!lower.some(name=>lower.some(other=>other!==name&&other.startsWith(name+'/'))),code,'A dependency file cannot also be a parent directory.');
}
function noLinks(file,code,{allowMissing=false}={}) {
  const resolved=path.resolve(file),base=path.parse(resolved).root;let current=base;
  for(const part of resolved.slice(base.length).split(path.sep).filter(Boolean)) {
    current=path.join(current,part);let info;
    try{info=fs.lstatSync(current);}catch(error){if(allowMissing&&error.code==='ENOENT')return;throw fault(code,'A maintained dependency path is missing or unreadable.');}
    need(!info.isSymbolicLink(),code,'Dependency paths cannot traverse symbolic links or junctions.');
  }
}
function regular(file,code,maxBytes) {
  noLinks(file,code);const before=fs.lstatSync(file);
  need(before.isFile()&&before.nlink===1&&before.size<=maxBytes,code,'Dependency members must be bounded independent regular files.');
  const bytes=fs.readFileSync(file),after=fs.lstatSync(file);
  need(after.isFile()&&!after.isSymbolicLink()&&after.nlink===1&&before.dev===after.dev&&before.ino===after.ino
    &&before.size===after.size&&before.mtimeMs===after.mtimeMs&&bytes.length===before.size,code,'Dependency bytes changed while being read.');
  return bytes;
}
function strictJson(bytes,code) {try{return JSON.parse(bytes.toString('utf8'));}catch{throw fault(code,'Maintained dependency metadata must be strict JSON.');}}
function exactDirectory(root,expected,code) {
  noLinks(root,code);need(fs.lstatSync(root).isDirectory(),code,'A dependency publication directory is required.');
  const files=[],directories=[],folded=new Set();let count=0,total=0;
  function visit(folder,prefix='') {
    for(const entry of fs.readdirSync(folder,{withFileTypes:true}).sort((a,b)=>order(a.name,b.name))) {
      const name=prefix?prefix+'/'+entry.name:entry.name,key=name.toLowerCase(),full=path.join(folder,entry.name);
      need(relative(name)&&!folded.has(key)&&++count<=L.entries,code,'A dependency publication has unsafe, colliding or excessive directory entries.');folded.add(key);
      const info=fs.lstatSync(full);need(!info.isSymbolicLink(),code,'Dependency directories cannot contain links.');
      if(info.isDirectory()){directories.push(name);visit(full,name);}
      else {need(info.isFile()&&info.nlink===1&&info.size<=L.assetBytes,code,'Dependency directories admit only bounded independent regular files.');
        files.push(name);total+=info.size;need(total<=L.totalBytes+L.manifestBytes,code,'A dependency directory exceeds its byte bound.');}
    }
  }
  visit(root);const expectedDirs=new Set();for(const name of expected){const parts=name.split('/');for(let index=1;index<parts.length;index++)expectedDirs.add(parts.slice(0,index).join('/'));}
  need(equal(sorted(files),sorted(expected))&&equal(sorted(directories),sorted(expectedDirs)),code,'The publication must contain exactly its declared immutable closure.');
}

/** Pure lexical inspection of a bounded supported subset; no code evaluation. */
function moduleTokens(source) {
  const result=[];let offset=0,templateDepth=0;
  const add=(type,value,simple=true)=>{need(result.length<L.tokens,PUBLICATION_INVALID,'Dependency source exceeds the token bound.');result.push({type,value,simple});};
  // A member name remains an operand when its spelling is a keyword.
  const propertyWord=()=>result.at(-1)?.type==='word'&&result.at(-2)?.value==='.';
  const reserved=new Set(['await','break','case','catch','class','const','continue','debugger','default','delete','do','else','enum','export','extends','finally','for','function','if','implements','import','in','instanceof','interface','let','new','of','package','private','protected','public','return','static','super','switch','throw','try','typeof','var','void','while','with','yield']);
  const divisionPosition=()=>{const previous=result.at(-1);return propertyWord()
    ||previous?.type==='word'&&!reserved.has(previous.value)
    ||['string','template','regexp'].includes(previous?.type)
    ||previous?.type==='punct'&&/^[0-9\]]$/u.test(previous.value);};
  // Contextual `of`, postfix +/- and control/block-close slash need grammar
  // context that this bounded lexer does not claim to provide.
  const ambiguousSlash=()=>!propertyWord()&&(result.at(-1)?.value==='of'
    ||['+','-'].includes(result.at(-1)?.value)&&result.at(-2)?.value===result.at(-1)?.value);
  const regexpPosition=()=>{const previous=result.at(-1);return !previous||previous.type==='punct'&&'([{=;,:!?&|+-*%^~>'.includes(previous.value)
    ||previous.type==='word'&&['return','throw','yield','case','delete','typeof','void','in','instanceof'].includes(previous.value);};
  function scan(expression=false) {
    let braces=0;
    while(offset<source.length) {
      const char=source[offset],next=source[offset+1];
      if(/\s/u.test(char)){offset++;continue;}
      if(char==='/'&&next==='/'){offset+=2;while(offset<source.length&&!/[\r\n]/u.test(source[offset]))offset++;continue;}
      if(char==='/'&&next==='*'){const end=source.indexOf('*/',offset+2);need(end>=0,PUBLICATION_INVALID,'Unclosed dependency comment.');offset=end+2;continue;}
      if(char==='"'||char==="'") {
        const quote=char;let value='',simple=true,ended=false;offset++;
        while(offset<source.length){const item=source[offset++];if(item===quote){ended=true;break;}if(item==='\\'){simple=false;value+=item;need(offset<source.length,PUBLICATION_INVALID,'Unclosed dependency string.');value+=source[offset++];}else{need(item!=='\n'&&item!=='\r',PUBLICATION_INVALID,'Unclosed dependency string.');value+=item;}}
        need(ended,PUBLICATION_INVALID,'Unclosed dependency string.');add('string',value,simple);continue;
      }
      if(char==='`') {
        need(++templateDepth<=64,PUBLICATION_INVALID,'Dependency template nesting exceeds its bound.');
        offset++;let ended=false;
        while(offset<source.length){const item=source[offset++];if(item==='\\'){offset++;continue;}if(item==='`'){ended=true;break;}if(item==='$'&&source[offset]==='{'){offset++;add('punct','(');scan(true);add('punct',')');}}
        need(ended,PUBLICATION_INVALID,'Unclosed dependency template.');templateDepth--;add('template','template');continue;
      }
      if(char==='/') {
        need(!ambiguousSlash(),PUBLICATION_INVALID,'Ambiguous slash context is outside the maintained publication subset.');
        if(divisionPosition()){add('punct','/');offset++;continue;}
        need(regexpPosition(),PUBLICATION_INVALID,'Ambiguous slash/division syntax is outside the maintained publication subset.');offset++;let bracket=false,ended=false;
        while(offset<source.length){const item=source[offset++];if(item==='\\'){offset++;continue;}need(item!=='\r'&&item!=='\n',PUBLICATION_INVALID,'Unclosed dependency regular expression.');if(item==='[')bracket=true;else if(item===']')bracket=false;else if(item==='/'&&!bracket){ended=true;break;}}
        need(ended,PUBLICATION_INVALID,'Unclosed dependency regular expression.');while(/[a-z]/iu.test(source[offset]??''))offset++;add('regexp','regexp');continue;
      }
      need(char!=='\\',PUBLICATION_INVALID,'Escaped dependency identifiers are outside the maintained publication subset.');
      if(/[A-Za-z_$]/u.test(char)){const start=offset++;while(/[A-Za-z0-9_$]/u.test(source[offset]??''))offset++;add('word',source.slice(start,offset));continue;}
      if(char==='{')need(++braces<=256,PUBLICATION_INVALID,'Dependency expression nesting exceeds its bound.');if(char==='}'){if(expression&&braces===0){offset++;return;}braces--;}
      add('punct',char);offset++;
    }
    need(!expression,PUBLICATION_INVALID,'Unclosed dependency template expression.');
  }
  scan();return result;
}
function target(from,reference,names) {
  need(typeof reference==='string'&&(reference.startsWith('./')||reference.startsWith('../'))&&!/[\\?#%\0]/u.test(reference),PUBLICATION_INVALID,'Dependencies need exact relative file references.');
  const resolved=path.posix.normalize(path.posix.join(path.posix.dirname(from),reference));
  need(relative(resolved)&&names.has(resolved),PUBLICATION_INVALID,'A dependency reference escapes or is missing from its publication.',{from,path:reference});return resolved;
}
function moduleReferences(file,source,names) {
  const tokens=moduleTokens(source),imports=[],data=[],permittedMeta=new Set();
  const literal=token=>{need(token?.type==='string'&&token.simple,PUBLICATION_INVALID,'A dependency loader needs one exact unescaped string literal.');return token.value;};
  for(let index=0;index<tokens.length;index++) {
    const token=tokens[index];if(token.type!=='word')continue;
    need(!['require','createRequire','eval','Function'].includes(token.value),PUBLICATION_INVALID,'CommonJS and executable/computed loader forms are outside the publication subset.');
    if(token.value==='URL') {
      need(tokens[index-1]?.value==='new'&&tokens[index+1]?.value==='(',PUBLICATION_INVALID,'Only direct literal module-relative URL construction is supported.');
      const reference=literal(tokens[index+2]);
      const sequence=tokens.slice(index+3,index+10);
      need(sequence.map(item=>item.value).join(' ')===', import . meta . url )'&&[1,3,5].every(position=>sequence[position].type==='word'),PUBLICATION_INVALID,'Dependency URLs must use an exact literal and import.meta.url.');
      permittedMeta.add(index+4);data.push(target(file,reference,names));
    }
    if(token.value==='import') {
      if(tokens[index+1]?.value==='.')continue;
      if(tokens[index+1]?.value==='('){const reference=literal(tokens[index+2]);need(tokens[index+3]?.value===')',PUBLICATION_INVALID,'Computed imports and dynamic import options are unsupported.');imports.push(reference);continue;}
      if(tokens[index+1]?.type==='string'){imports.push(literal(tokens[index+1]));continue;}
      let cursor=index+1;while(cursor<tokens.length&&tokens[cursor].value!=='from'&&tokens[cursor].value!==';')cursor++;
      need(tokens[cursor]?.value==='from',PUBLICATION_INVALID,'Unsupported maintained import declaration.');imports.push(literal(tokens[cursor+1]));
    }
    if(token.value==='export'&&['{','*'].includes(tokens[index+1]?.value)) {
      let cursor=index+2,depth=tokens[index+1].value==='{'?1:0;
      while(cursor<tokens.length){const value=tokens[cursor].value;if(depth){if(value==='{')depth++;if(value==='}')depth--;}else{if(value==='from'){imports.push(literal(tokens[cursor+1]));break;}if(value===';'||value==='export'||value==='import')break;}cursor++;}
    }
  }
  for(let index=0;index<tokens.length;index++)if(tokens[index].type==='word'&&tokens[index].value==='import'&&tokens[index+1]?.value==='.')
    need(permittedMeta.has(index),PUBLICATION_INVALID,'import.meta is supported only inside a declared literal module-relative URL.');
  return {imports,data};
}
function cssReferences(file,source,names) {
  const text=source.replace(/\/\*[\s\S]*?\*\//gu,'');need(!/@import\b/iu.test(text),PUBLICATION_INVALID,'CSS imports need a separately maintained publication format.');
  const starts=[...text.matchAll(/\burl\s*\(/giu)],matches=[...text.matchAll(/\burl\s*\(\s*(?:(['"])([^'"\r\n\\]+)\1|([^\s()'"\\]+))\s*\)/giu)];
  need(starts.length===matches.length,PUBLICATION_INVALID,'CSS URLs need exact unescaped local literals.');return matches.map(match=>target(file,match[2]??match[3],names));
}
function validateManifest(manifest,contents) {
  need(closed(manifest,['schema','id','version','entryPoints','builtins','files','licenses','dataReferences'])&&manifest.schema===APPLICATION_DEPENDENCY_PUBLICATION_SCHEMA
    &&id(manifest.id)&&version(manifest.version),PUBLICATION_INVALID,'A complete closed versioned dependency manifest is required.');
  need(Buffer.byteLength(JSON.stringify(manifest))+1<=L.manifestBytes,PUBLICATION_INVALID,'The dependency manifest exceeds its byte bound.');
  need(Array.isArray(manifest.files)&&manifest.files.length>0&&manifest.files.length<=L.files,PUBLICATION_INVALID,'A dependency needs a bounded nonempty file closure.');
  const names=manifest.files.map(item=>item?.path);paths(names,PUBLICATION_INVALID);
  need(names.every(name=>name.length<=128),PUBLICATION_INVALID,'Dependency members must fit their complete bounded vendor mount.');
  const entries=new Set(['manifest.json','files']);for(const name of names){const parts=('files/'+name).split('/');for(let count=1;count<=parts.length;count++)entries.add(parts.slice(0,count).join('/'));}
  need(entries.size<=L.entries,PUBLICATION_INVALID,'Dependency directory entries exceed their bound.');
  need(equal(names,sorted(names)),PUBLICATION_INVALID,'Dependency member records must be in deterministic path order.');
  let total=0;
  for(const file of manifest.files) {
    need(closed(file,['path','role','sha256','bytes'])&&Object.hasOwn(roles,file.role)&&roles[file.role].test(file.path)&&hash(file.sha256)
      &&Number.isSafeInteger(file.bytes)&&file.bytes>0&&file.bytes<=limit(file.role),PUBLICATION_INVALID,'Each dependency member needs an admitted role, exact hash and bounded byte length.');
    const content=contents.get(file.path);need(Buffer.isBuffer(content)&&content.length===file.bytes&&sha(content)===file.sha256,PUBLICATION_INVALID,'Dependency member bytes do not match the publication.');
    total+=file.bytes;need(total<=L.totalBytes,PUBLICATION_INVALID,'The dependency publication exceeds its total byte bound.');
    if(['module','data','license'].includes(file.role)||file.path.endsWith('.css'))need(!content.includes(0)&&Buffer.from(content.toString('utf8')).equals(content),PUBLICATION_INVALID,'Text dependency members must contain exact valid UTF-8 without NUL bytes.');
  }
  const byName=new Map(manifest.files.map(file=>[file.path,file]));
  need(contents.size===names.length&&Array.isArray(manifest.entryPoints)&&manifest.entryPoints.length>0&&manifest.entryPoints.length<=32
    &&unique(manifest.entryPoints)&&manifest.entryPoints.every(name=>byName.has(name)&&byName.get(name).role!=='license'),PUBLICATION_INVALID,'Declare bounded exact non-license publication entry points.');
  need(Array.isArray(manifest.builtins)&&manifest.builtins.length<=32&&unique(manifest.builtins)&&equal(manifest.builtins,sorted(manifest.builtins))
    &&manifest.builtins.every(name=>typeof name==='string'&&name.startsWith('node:')&&isBuiltin(name)&&!['node:module','node:vm'].includes(name)),PUBLICATION_INVALID,'Declare the exact supported Node builtin imports.');
  need(Array.isArray(manifest.licenses)&&manifest.licenses.length>0&&manifest.licenses.length<=32,PUBLICATION_INVALID,'Dependency license/notice coverage must be explicit.');
  const coverage=new Set(),licensePaths=[];
  for(const license of manifest.licenses){need(closed(license,['path','appliesTo'])&&byName.get(license.path)?.role==='license'&&Array.isArray(license.appliesTo)&&license.appliesTo.length>0
    &&unique(license.appliesTo)&&equal(license.appliesTo,sorted(license.appliesTo))&&license.appliesTo.every(name=>byName.has(name)&&byName.get(name).role!=='license'),PUBLICATION_INVALID,'A license/notice must pin an exact file and its covered members.');licensePaths.push(license.path);license.appliesTo.forEach(name=>coverage.add(name));}
  need(unique(licensePaths)&&equal(licensePaths,sorted(licensePaths))&&manifest.files.every(file=>file.role==='license'?licensePaths.includes(file.path):coverage.has(file.path)),PUBLICATION_INVALID,'Every member needs complete explicit license/notice coverage.');
  need(Array.isArray(manifest.dataReferences)&&manifest.dataReferences.length<=512,PUBLICATION_INVALID,'Declare bounded exact data/asset references.');
  const declaredRefs=[];
  for(const item of manifest.dataReferences){need(closed(item,['from','path'])&&byName.has(item.from)&&byName.has(item.path)&&byName.get(item.path).role!=='license'
    &&(byName.get(item.from).role==='module'||item.from.endsWith('.css')),PUBLICATION_INVALID,'A data reference must identify exact source and target members.');declaredRefs.push(item.from+'\0'+item.path);}
  need(unique(declaredRefs)&&equal(declaredRefs,sorted(declaredRefs)),PUBLICATION_INVALID,'Data references must be unique and deterministically ordered.');
  const actualRefs=[],actualBuiltins=new Set(),edges=new Map(names.map(name=>[name,[]]));
  for(const file of manifest.files) {
    let data=[];
    if(file.role==='module') {
      const discovered=moduleReferences(file.path,contents.get(file.path).toString('utf8'),byName);data=discovered.data;
      for(const reference of discovered.imports){if(reference.startsWith('node:')){actualBuiltins.add(reference);continue;}const next=target(file.path,reference,byName);
        need(['module','data'].includes(byName.get(next).role),PUBLICATION_INVALID,'ESM imports must identify exact module or JSON data members.');
        need(byName.get(next).role!=='data'||next.endsWith('.json'),PUBLICATION_INVALID,'Only JSON data can be imported as an ESM member.');edges.get(file.path).push(next);}
    }else if(file.path.endsWith('.css'))data=cssReferences(file.path,contents.get(file.path).toString('utf8'),byName);
    for(const name of new Set(data)){actualRefs.push(file.path+'\0'+name);edges.get(file.path).push(name);}
  }
  need(equal(sorted(actualRefs),declaredRefs)&&equal(sorted(actualBuiltins),manifest.builtins),PUBLICATION_INVALID,'Discovered literal data references and builtin imports must exactly match their declarations.');
  const seen=new Set(),pending=[...manifest.entryPoints];while(pending.length){const name=pending.pop();if(seen.has(name))continue;seen.add(name);pending.push(...edges.get(name));}
  need(manifest.files.every(file=>file.role==='license'||seen.has(file.path)),PUBLICATION_INVALID,'Every non-license member must be reachable from an explicit publication entry point.');
  return manifest;
}

/** Trusted server configuration only. Never populate root from adopted JSON. */
export function createApplicationDependencyRegistry({root=APPLICATION_DEPENDENCY_ROOT}={}) {
  need(typeof root==='string'&&path.isAbsolute(root),CATALOG_INVALID,'The server dependency registry needs an absolute fixed root.');
  return Object.freeze({schema:APPLICATION_DEPENDENCY_REGISTRY_SCHEMA,root:path.resolve(root)});
}
function registryRoot(registry) {
  need(closed(registry,['schema','root'])&&registry.schema===APPLICATION_DEPENDENCY_REGISTRY_SCHEMA&&typeof registry.root==='string'&&path.isAbsolute(registry.root),CATALOG_INVALID,'A maintained server dependency registry is required.');return path.resolve(registry.root);
}
export function validateApplicationDependencyPins(pins,{packageFiles=null}={}) {
  need(Array.isArray(pins)&&pins.length<=L.selected,PIN_INVALID,'Select a bounded explicit dependency pin list.');
  const ids=[];
  for(const pin of pins){need(closed(pin,['id','version','manifestHash','mount'])&&id(pin.id)&&version(pin.version)&&hash(pin.manifestHash)&&pin.mount==='vendor/'+pin.id,PIN_INVALID,'Each dependency needs an exact ID, version, manifest hash and its fixed vendor mount.');ids.push(pin.id);}
  need(unique(ids),PIN_INVALID,'An application can select each dependency ID only once.');
  if(packageFiles!==null){need(Array.isArray(packageFiles)&&packageFiles.length<=1024,PIN_INVALID,'An exact bounded adopted package file list is required.');paths(packageFiles,PIN_INVALID);
    need(pins.every(pin=>!packageFiles.some(name=>name.toLowerCase()===pin.mount||pin.mount.startsWith(name.toLowerCase()+'/'))),PIN_INVALID,'A dependency mount cannot collide with an adopted package file.');}
  return structuredClone(pins);
}
/** Pure byte-only builder. Maintenance callers supply reviewed bytes, not paths. */
export function createApplicationDependencyPublication(specification) {
  need(closed(specification,['id','version','entryPoints','builtins','files','licenses','dataReferences'])&&Array.isArray(specification.files)&&specification.files.length<=L.files,PUBLICATION_INVALID,'A complete closed byte publication specification is required.');
  const contents=new Map(),files=[];let total=0;
  for(const file of specification.files){need(closed(file,['path','role','content'])&&typeof file.path==='string'&&file.content instanceof Uint8Array,PUBLICATION_INVALID,'Publication construction accepts only exact reviewed member bytes.');
    need(Object.hasOwn(roles,file.role)&&file.content.byteLength>0&&file.content.byteLength<=limit(file.role)&&(total+=file.content.byteLength)<=L.totalBytes,PUBLICATION_INVALID,'Publication member and total byte limits must be met before copying.');
    const content=Buffer.from(file.content);need(!contents.has(file.path),PUBLICATION_INVALID,'Duplicate publication member paths are forbidden.');contents.set(file.path,content);files.push({path:file.path,role:file.role,sha256:sha(content),bytes:content.length});}
  files.sort((a,b)=>order(a.path,b.path));
  need(Array.isArray(specification.licenses)&&Array.isArray(specification.dataReferences)&&Array.isArray(specification.builtins)&&Array.isArray(specification.entryPoints),PUBLICATION_INVALID,'Complete publication closure declarations are required.');
  const manifest={schema:APPLICATION_DEPENDENCY_PUBLICATION_SCHEMA,id:specification.id,version:specification.version,entryPoints:sorted(specification.entryPoints),builtins:sorted(specification.builtins),files,
    licenses:specification.licenses.map(item=>{need(closed(item,['path','appliesTo'])&&Array.isArray(item.appliesTo),PUBLICATION_INVALID,'License coverage must be closed.');return {path:item.path,appliesTo:sorted(item.appliesTo)};}).sort((a,b)=>order(a.path,b.path)),
    dataReferences:specification.dataReferences.map(item=>{need(closed(item,['from','path'])&&typeof item.from==='string'&&typeof item.path==='string',PUBLICATION_INVALID,'Data references must be closed exact path pairs.');return {from:item.from,path:item.path};}).sort((a,b)=>order(a.from+'\0'+a.path,b.from+'\0'+b.path))};
  validateManifest(manifest,contents);return {manifest,manifestHash:canonicalHash(manifest),files:files.map(file=>({path:file.path,content:contents.get(file.path)}))};
}
function validatePublication(publication) {
  need(closed(publication,['manifest','manifestHash','files'])&&hash(publication.manifestHash)&&Array.isArray(publication.files)&&publication.files.length<=L.files,PUBLICATION_INVALID,'An exact constructed dependency publication is required.');
  const contents=new Map();let total=0;for(const file of publication.files){need(closed(file,['path','content'])&&typeof file.path==='string'&&file.content instanceof Uint8Array&&!contents.has(file.path)&&file.content.byteLength<=L.assetBytes&&(total+=file.content.byteLength)<=L.totalBytes,PUBLICATION_INVALID,'Publication members need unique bounded exact bytes.');contents.set(file.path,Buffer.from(file.content));}
  validateManifest(publication.manifest,contents);need(canonicalHash(publication.manifest)===publication.manifestHash,PUBLICATION_INVALID,'The publication manifest hash changed.');return contents;
}
function catalog(root,{allowMissing=false}={}) {
  const file=path.join(root,'catalog.json');let value;
  if(allowMissing&&!fs.existsSync(file)){noLinks(file,CATALOG_INVALID,{allowMissing:true});value={schema:APPLICATION_DEPENDENCY_CATALOG_SCHEMA,publications:[]};}
  else value=strictJson(regular(file,CATALOG_INVALID,L.catalogBytes),CATALOG_INVALID);
  need(closed(value,['schema','publications'])&&value.schema===APPLICATION_DEPENDENCY_CATALOG_SCHEMA&&Array.isArray(value.publications)&&value.publications.length<=L.publications,CATALOG_INVALID,'The maintained dependency catalog must be closed and bounded.');
  const keys=[];for(const item of value.publications){need(closed(item,['id','version','manifestHash'])&&id(item.id)&&version(item.version)&&hash(item.manifestHash),CATALOG_INVALID,'Catalog entries contain only exact publication identities.');keys.push(item.id+'\0'+item.version);}
  need(unique(keys)&&equal(keys,sorted(keys)),CATALOG_INVALID,'Catalog publication versions must be unique and deterministically ordered.');return value;
}
const releaseRoot=(root,pin)=>path.join(root,'releases',pin.id,pin.version,pin.manifestHash);
function readPublication(root,pin) {
  try{
    const folder=releaseRoot(root,pin),manifest=strictJson(regular(path.join(folder,'manifest.json'),CHANGED,L.manifestBytes),CHANGED);
    need(manifest.id===pin.id&&manifest.version===pin.version&&canonicalHash(manifest)===pin.manifestHash,CHANGED,'The maintained publication identity changed.');
    need(Array.isArray(manifest.files)&&manifest.files.length<=L.files,CHANGED,'The maintained publication file closure is invalid.');
    const names=manifest.files.map(item=>item?.path);paths(names,CHANGED);exactDirectory(folder,['manifest.json',...names.map(name=>'files/'+name)],CHANGED);
    const contents=new Map();for(const file of manifest.files)contents.set(file.path,regular(path.join(folder,'files',...file.path.split('/')),CHANGED,limit(file.role)));
    validateManifest(manifest,contents);return {manifest,contents};
  }catch(error){if(error.code===CHANGED)throw error;throw fault(CHANGED,'The maintained publication bytes or declared closure changed.',{cause:error.code??error.message});}
}
/** Re-read the catalog and all publication bytes on every use; no trust cache. */
export function resolveApplicationDependencies(pins,{registry=createApplicationDependencyRegistry(),packageFiles=null}={}) {
  validateApplicationDependencyPins(pins,{packageFiles});const root=registryRoot(registry),publications=[],files=[];
  const current=pins.length?catalog(root):null;let count=0,total=0;
  for(const pin of pins){need(current.publications.some(item=>item.id===pin.id&&item.version===pin.version&&item.manifestHash===pin.manifestHash),'APPLICATION_DEPENDENCY_UNREGISTERED','The exact selected dependency publication is not in the maintained catalog.');
    const publication=readPublication(root,pin);publications.push({...structuredClone(pin),manifest:publication.manifest});
    const mounted=publication.manifest.files.map(file=>pin.mount+'/'+file.path);
    if(packageFiles!==null)need(equal(sorted(packageFiles.filter(name=>name.toLowerCase().startsWith(pin.mount+'/'))),sorted(mounted)),PIN_INVALID,'A dependency mount must contain exactly all publication members in the adopted package closure.');
    for(const member of publication.manifest.files){need(++count<=1024&&(total+=member.bytes)<=L.totalBytes,PIN_INVALID,'Selected dependency closures exceed package staging limits.');files.push({path:pin.mount+'/'+member.path,id:pin.id,version:pin.version,manifestHash:pin.manifestHash,sourcePath:member.path,role:member.role,sha256:member.sha256,bytes:member.bytes,content:publication.contents.get(member.path)});}
  }
  files.sort((a,b)=>order(a.path,b.path));paths(files.map(file=>file.path),PIN_INVALID);
  const metadata=files.map(({content,...file})=>file);return {schema:APPLICATION_DEPENDENCY_RESOLUTION_SCHEMA,manifestHash:canonicalHash({publications,files:metadata}),publications,files};
}
/** Maintenance-only publication. No HTTP/profile route calls this API. The
 * exclusive catalog lock serializes append-only version registration. */
export function publishApplicationDependency({publication},{registry=createApplicationDependencyRegistry()}={}) {
  const contents=validatePublication(publication),root=registryRoot(registry);noLinks(root,CATALOG_INVALID,{allowMissing:true});fs.mkdirSync(root,{recursive:true});noLinks(root,CATALOG_INVALID);
  const lock=path.join(root,'catalog.lock');let descriptor;
  try{descriptor=fs.openSync(lock,'wx');}catch(error){throw fault('APPLICATION_DEPENDENCY_PUBLICATION_BUSY','The maintained dependency catalog is locked.',{cause:error.code});}
  let temporary=null,catalogTemporary=null;
  try{
    const current=catalog(root,{allowMissing:true}),manifest=publication.manifest,pin={id:manifest.id,version:manifest.version,manifestHash:publication.manifestHash};
    const existing=current.publications.find(item=>item.id===pin.id&&item.version===pin.version);
    need(!existing||existing.manifestHash===pin.manifestHash,'APPLICATION_DEPENDENCY_PUBLICATION_CONFLICT','An immutable dependency version cannot be replaced.');
    const folder=releaseRoot(root,pin);
    if(existing){readPublication(root,pin);return {pin,published:false};}
    need(current.publications.length<L.publications,CATALOG_INVALID,'The maintained catalog publication limit was reached.');
    noLinks(folder,CHANGED,{allowMissing:true});fs.mkdirSync(path.dirname(folder),{recursive:true});noLinks(path.dirname(folder),CHANGED);
    if(fs.existsSync(folder))readPublication(root,pin);
    else {
      temporary=path.join(root,'.publication-'+randomUUID());fs.mkdirSync(temporary);fs.mkdirSync(path.join(temporary,'files'));
      for(const file of manifest.files){const destination=path.join(temporary,'files',...file.path.split('/'));fs.mkdirSync(path.dirname(destination),{recursive:true});fs.writeFileSync(destination,contents.get(file.path),{flag:'wx'});}
      fs.writeFileSync(path.join(temporary,'manifest.json'),JSON.stringify(manifest)+'\n',{flag:'wx'});fs.renameSync(temporary,folder);temporary=null;readPublication(root,pin);
    }
    const next={schema:APPLICATION_DEPENDENCY_CATALOG_SCHEMA,publications:[...current.publications,pin].sort((a,b)=>order(a.id+'\0'+a.version,b.id+'\0'+b.version))};
    need(Buffer.byteLength(JSON.stringify(next))<=L.catalogBytes,CATALOG_INVALID,'The dependency catalog exceeds its byte bound.');
    catalogTemporary=path.join(root,'.catalog-'+randomUUID()+'.json');fs.writeFileSync(catalogTemporary,JSON.stringify(next,null,2)+'\n',{flag:'wx'});fs.renameSync(catalogTemporary,path.join(root,'catalog.json'));catalogTemporary=null;
    return {pin,published:true};
  }finally{
    fs.closeSync(descriptor);
    // These exact paths were created by this call below the verified root.
    if(temporary&&inside(root,temporary)&&path.basename(temporary).startsWith('.publication-'))fs.rmSync(temporary,{recursive:true,force:true});
    if(catalogTemporary&&inside(root,catalogTemporary))fs.rmSync(catalogTemporary,{force:true});
    fs.unlinkSync(lock);
  }
}
