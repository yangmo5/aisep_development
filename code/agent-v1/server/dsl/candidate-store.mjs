import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hashBytes} from './hash.mjs';
import {diagnostic} from './provenance.mjs';
import {deriveContracts} from './contracts.mjs';
import {consumeCandidateTemplates} from './template-projection.mjs';

const base=projectDir=>path.join(projectDir,'dsl','candidates');
function directory(projectDir,revision){if(!/^candidate-[a-f0-9-]{36}$/.test(revision))throw new Error('INPUT_INVALID: candidate revision');return path.join(base(projectDir),revision);}
const write=(file,data)=>fs.writeFileSync(file,JSON.stringify(data,null,2)+'\n',{flag:'wx'});
export async function saveDomainCandidate(projectDir,raw,context={}){
 if(typeof raw!=='string')throw new TypeError('content must contain original JSON text');
 const revision='candidate-'+randomUUID();const dir=directory(projectDir,revision);fs.mkdirSync(dir,{recursive:true});
 fs.writeFileSync(path.join(dir,'raw.json'),raw,{flag:'wx'});
 const record={schema:'aisep-domain-candidate/1',revision,rawHash:hashBytes(raw),saved:true,readiness:'blocked',diagnostics:[],commandContracts:[],execution:'not_run',freeze:null};
 let candidate;
 try{
  if(Buffer.byteLength(raw)>1024*1024)record.diagnostics.push(diagnostic('RESOURCE_LIMIT','','Candidate exceeds 1 MiB','resource'));
  else candidate=JSON.parse(raw);
 }catch(error){record.diagnostics.push(diagnostic('SCHEMA_INVALID','',error.message));}
 if(candidate!==undefined){
  try{
   if(candidate?.domain?.schema==='aisep-domain-ir/1')record.templateConsumption=consumeCandidateTemplates(candidate.domain,{root:context.templateRoot,baseline:context.baseline,runRef:context.runRef,profileConfig:context.profileConfig});
   const {compileRequirements}=await import('./compile.mjs');
   const domain=candidate?.domain;
   const scope=context.scope??{id:'scope.authoring.shadow',revision:1,mode:'shadow',rootNodeIds:(domain?.nodes??[]).map(x=>x.id),commandIds:(domain?.symbols??[]).filter(x=>x.kind==='command').map(x=>x.id),exclusions:[],claims:[]};
   const compiled=compileRequirements(candidate,{...context,scope,baseline:context.baseline??null,decisionStore:context.decisionStore??new Map(),capabilities:context.capabilities??new Map(),versions:context.versions??{}});
   record.compilation=compiled;
   record.diagnostics=[...(compiled.documentDiagnostics??[]),...(compiled.slices??[]).flatMap(x=>x.diagnostics??[])];
   if(!context.baseline)record.diagnostics.push(diagnostic('ADOPTION_REQUIRED',domain?.id??'','Candidate is preserved; trusted adoption is separate','unresolved'));
   const sliceBlocked=!(compiled.slices?.length)||compiled.slices.some(slice=>slice.readiness!=='ready');
   let loadingDiagnostics=[];
   if(!sliceBlocked&&context.baseline){
    const contracts=deriveContracts(domain,candidate.bindings,{...context,bundle:candidate.bundle});record.diagnostics.push(...contracts.diagnostics);record.commandContracts=contracts.commandContracts;
    loadingDiagnostics=contracts.diagnostics;
   }
   record.readiness=sliceBlocked||!context.baseline||loadingDiagnostics.some(x=>x.severity==='error')?'blocked':'ready';
  }catch(error){record.diagnostics.push(diagnostic('SCHEMA_INVALID','','Candidate compilation failed: '+error.message));}
 }
 // Optional provenance (requirement IR hash / projection profile / source artifact) is
 // recorded beside the raw bytes, never injected into them. Absent context leaves it unset.
 if(context.provenance!==undefined)record.provenance=context.provenance;
 write(path.join(dir,'record.json'),record);
 const root=base(projectDir);const tmp=path.join(root,'latest-'+randomUUID()+'.tmp');fs.writeFileSync(tmp,JSON.stringify({revision}));fs.renameSync(tmp,path.join(root,'latest.json'));
 return record;
}
export function readDomainCandidate(projectDir,revision){
 if(!revision){const latest=path.join(base(projectDir),'latest.json');if(!fs.existsSync(latest))return null;revision=JSON.parse(fs.readFileSync(latest,'utf8')).revision;}
 const dir=directory(projectDir,revision);const record=JSON.parse(fs.readFileSync(path.join(dir,'record.json'),'utf8'));const raw=fs.readFileSync(path.join(dir,'raw.json'),'utf8');
 if(hashBytes(raw)!==record.rawHash)throw new Error('CONTRACT_STALE: preserved candidate bytes changed');
 return {...record,raw,frozen:fs.existsSync(path.join(dir,'freeze.json'))};
}
export function freezeDomainCandidate(projectDir,revision){
 const record=readDomainCandidate(projectDir,revision);const dir=directory(projectDir,record.revision);const freeze={revision:record.revision,rawHash:record.rawHash,adoptionChanged:false};
 if(!fs.existsSync(path.join(dir,'freeze.json')))write(path.join(dir,'freeze.json'),freeze);return freeze;
}
