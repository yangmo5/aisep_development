import {createHash} from 'node:crypto';
import {diagnostic,identifyLegacyIR,inspectJSON,LIMITS} from './schema.mjs';
const digest=value=>createHash('sha256').update(value).digest('hex');
const stable=(source,key)=>`m.${digest(`${source}\0${key}`).slice(0,32)}`;
const escape=s=>String(s).replaceAll('~','~0').replaceAll('/','~1');

/** Retains original bytes separately; migration never grants adoption or parses prose as code. */
export function migrateLegacyIR(raw,{sourceRef='source.legacy',migrationVersion='legacy-preservation/1'}={}){
  const bytes=Buffer.isBuffer(raw)?Buffer.from(raw):Buffer.from(typeof raw==='string'?raw:JSON.stringify(raw),'utf8');
  const preservation={schema:'aisep-legacy-preservation/1',rawBytes:bytes.toString('base64'),encoding:'base64',contentHash:digest(bytes),byteLength:bytes.length,migrationVersion,sourceRef,identification:null,idMappings:[],fieldMappings:[],raw:null};
  if(bytes.length>LIMITS.jsonBytes)return{candidate:null,preservation,diagnostics:[diagnostic('RESOURCE_LIMIT','','','Original JSON bytes exceed 1 MiB','resource')]};
  let parsed;try{parsed=JSON.parse(bytes.toString('utf8'));preservation.raw=parsed;}catch{return{candidate:null,preservation,diagnostics:[diagnostic('SCHEMA_INVALID','','','Original input is not parseable JSON')]};}
  const identification=identifyLegacyIR(parsed);preservation.identification=identification;
  const limits=inspectJSON(parsed);if(limits.length)return{candidate:null,preservation,diagnostics:limits};
  if(!['core','engine2'].includes(identification.kind))return{candidate:null,preservation,diagnostics:[diagnostic(identification.kind==='ambiguous'?'LEGACY_AMBIGUOUS':'SCHEMA_INVALID','','','Legacy dialect cannot be identified unambiguously')]};
  const malformed=[];
  if(!Array.isArray(parsed.requirements))malformed.push(diagnostic('SCHEMA_INVALID','','/requirements','Legacy requirements must be an array'));
  else for(const [i,item]of parsed.requirements.entries()){
    const path=`/requirements/${i}`;
    if(!item||typeof item!=='object'||Array.isArray(item)){malformed.push(diagnostic('SCHEMA_INVALID','',path,'Legacy requirement row must be an object'));continue;}
    for(const key of ['id','title','statement'])if(Object.hasOwn(item,key)&&typeof item[key]!=='string')malformed.push(diagnostic('SCHEMA_INVALID','',`${path}/${key}`,'Legacy identity and statement fields must be text'));
    for(const key of ['rules','sourceRefs'])if(Object.hasOwn(item,key)&&!Array.isArray(item[key]))malformed.push(diagnostic('SCHEMA_INVALID','',`${path}/${key}`,'Legacy requirement collection must be an array'));
  }
  if(malformed.length)return{candidate:null,preservation,diagnostics:malformed};
  const sourceId=typeof sourceRef==='string'?sourceRef:sourceRef.id;
  const mapId=(old,path)=>{const key=old?`id:${old}`:`pointer:${path}`;const id=stable(sourceId,key);preservation.idMappings.push({sourceId:old||null,sourcePath:path,objectId:id});return id;};
  const map=(sourcePath,targetPath)=>preservation.fieldMappings.push({sourcePath,targetPath});
  const domainId=stable(sourceId,'domain'),acceptanceId=stable(sourceId,'acceptance'),bindingId=stable(sourceId,'bindings');
  const source={id:sourceId,kind:'model_inferred',artifactRef:typeof sourceRef==='object'?sourceRef.artifactRef||`legacy:${sourceId}`:`legacy:${sourceId}`,contentHash:preservation.contentHash,span:{startByte:0,endByte:bytes.length},originalContextRef:{dialect:identification.kind,sourceRounds:parsed.sourceRounds||null},annotations:{migrationVersion,adoption:'proposed'}};
  const domain={schema:'aisep-domain-ir/1',semanticVersion:'aisep-finite-strict/1',id:domainId,revision:0,sources:[source],decisions:[],symbols:[],nodes:[],rules:[],qualityRequirements:[],uncompiled:[],preservationRef:stable(sourceId,'preservation'),annotations:{legacyDialect:identification.kind}};
  const append=(rawText,path,ownerId,reasonCode='LEGACY_UNCOMPILED')=>{const id=mapId(null,path);const index=domain.uncompiled.push({id,ownerId,rawText:typeof rawText==='string'?rawText:JSON.stringify(rawText),sourceRefs:[sourceId],reasonCode})-1;map(path,`/domain/uncompiled/${index}/rawText`);};
  for(const [i,item]of(parsed.requirements||[]).entries()){
    const path=`/requirements/${i}`,id=mapId(item.id,path);domain.nodes.push({id,revision:0,statement:item.statement||item.title||'',sourceRefs:[sourceId],childIds:[],dependencyIds:[],ruleIds:[],scenarioIds:[],qualityRequirementIds:[],annotations:{legacyId:item.id||null,originalSourceRefs:item.sourceRefs||[]}});map(`${path}/${item.statement?'statement':'title'}`,`/domain/nodes/${i}/statement`);
    for(const [j,text]of(item.rules||[]).entries())append(text,`${path}/rules/${j}`,id);
    if(item.acceptance!==undefined)append(item.acceptance,`${path}/acceptance`,id);
  }
  for(const key of ['rules','roles','entities','states','transitions','permissions','nfr','assumptions','qualityBaseline','outOfScope','dataFacts'])if(Object.hasOwn(parsed,key))append(parsed[key],`/${escape(key)}`,domainId);
  // Every leaf has a recovery mapping, including fields with no canonical projection.
  const leaves=[{value:parsed,path:''}];while(leaves.length){const {value,path}=leaves.pop();if(value&&typeof value==='object'&&Object.keys(value).length){for(const [k,v]of Object.entries(value))leaves.push({value:v,path:`${path}/${escape(k)}`});}else if(!preservation.fieldMappings.some(x=>x.sourcePath===path))map(path,`/preservation/raw${path}`);}
  const acceptance={schema:'aisep-acceptance-ir/1',id:acceptanceId,revision:0,domainRef:{documentId:domainId},scenarios:[],specs:[],annotations:{migrationVersion}};
  const bindings={schema:'aisep-design-binding/1',id:bindingId,revision:0,domainRef:{documentId:domainId},interfaces:[],outputTypes:[],implementations:[],observers:[],annotations:{migrationVersion}};
  const bundle={schema:'aisep-compilation-bundle/1',id:stable(sourceId,'bundle'),documents:[],scopeRef:stable(sourceId,'scope'),baselineRef:stable(sourceId,'baseline'),templateLockRef:null};
  return{candidate:{domain,acceptance,bindings,bundle},preservation,diagnostics:domain.uncompiled.map(x=>diagnostic('LEGACY_UNCOMPILED',x.ownerId,'/uncompiled','Legacy prose preserved without executable interpretation','unsupported',[sourceId],[x.id]))};
}
