// Separate from the input itself: no hash can include itself. The source
// release, approval, acceptance and application contract stay immutable.
import fs from 'node:fs';
import path from 'node:path';
import {canonicalHash} from '../requirements/identity.mjs';
import {writeJsonAtomic} from '../store.mjs';
const digest=value=>/^[a-f0-9]{64}$/u.test(value);
// Only these explicit decisions can be tested through the workspace reader.
// Do not manufacture an approval requirement from a field or an operation name.
export function applicationReadback(input){
  const publication=input?.authority?.publication;
  if(!input?.businessVersion||!publication||!input.applicationProfile)return null;
  const requiredCases=['empty','pending',...(publication.approve?['approved']:[]),...(publication.reviewerPost?['reviewer-post']:[]),
    ...(publication.removal?['peer-cannot-remove','author-removed']:[]),'restart'];
  return {businessVersion:input.businessVersion,requiredCases,oracleHash:canonicalHash([input.acceptanceBindings,publication,requiredCases])};
}
export function buildReleaseBasis(input,sha256){
  if(!input?.businessVersion)return null;
  const {businessVersion,packageIdentity:p,inputHash,applicationProfile:profile}=input;
  if(p.source!=='confirmed-space-release'||![sha256,inputHash,p.releaseHash,p.specHash,businessVersion.digest,businessVersion.behavior].every(digest))
    throw Object.assign(Error('Incomplete adopted business input'),{code:'BUSINESS_RELEASE_INVALID'});
  return {schema:'aisep-business-release/1',businessVersion,inputHash,developmentInputSha256:sha256,baselineId:p.baselineId,
    releaseHash:p.releaseHash,specHash:p.specHash,oracleHash:canonicalHash(input.acceptanceBindings),
    ...applicationReadback(input),
    capabilitiesHash:canonicalHash(input.authority.scope),constraintsHash:canonicalHash(input.qualityContracts),
    profileHash:profile?.profileHash??null,suites:profile?.contract.verification.suites??[]};
}
const file=(dir,hash)=>path.join(dir,'development','business-releases',hash+'.json');
export function persistBusinessBasis(directory,input,sha256){
  const basis=buildReleaseBasis(input,sha256),target=file(directory,basis.inputHash);
  if(!fs.existsSync(target))writeJsonAtomic(target,basis);
  if(!readReleaseBasis(directory,input,sha256))throw Object.assign(Error('Release basis changed'),{code:'BUSINESS_RELEASE_CHANGED'});
}
export function readReleaseBasis(directory,input,sha256){
  const basis=buildReleaseBasis(input,sha256);if(!basis)return null;
  try{const saved=JSON.parse(fs.readFileSync(file(directory,basis.inputHash),'utf8'));
    return canonicalHash(saved)===canonicalHash(basis)?saved:null;
  }catch{return null;}
}
export function applicationSubject(basis,projectId,files){
  if(!basis||!projectId||!files.length||new Set(files.map(f=>f.path)).size!==files.length||files.some(f=>!f.path||!digest(f.sha256)))return null;
  const buildHash=canonicalHash(files.map(({path,sha256})=>[path,sha256]).sort(([a],[b])=>a<b?-1:a>b?1:0));
  return {projectId,inputHash:basis.inputHash,businessVersion:basis.businessVersion,buildHash,oracleHash:basis.oracleHash};
}
export function matchesApplicationCase(subject,caseId,receipt){
  return Boolean(subject&&caseId&&receipt?.phase==='app'&&receipt.status==='passed'&&receipt.caseId===caseId&&
    ['projectId','inputHash','buildHash','oracleHash'].every(k=>subject[k]&&subject[k]===receipt[k])&&
    subject.businessVersion?.digest&&subject.businessVersion.digest===receipt.businessVersion?.digest&&subject.businessVersion.id===receipt.businessVersion?.id);
}

export function completeReadback(source,binding,files,evidence){
  const expected=source.businessReadback;
  if(!expected)return true;
  if(evidence?.checkerId!=='aisep.desktop.publication'||!digest(evidence.checkerHash)||!digest(evidence.serviceHash)||
     evidence.developmentInputSha256!==binding.developmentInputSha256||!Array.isArray(evidence.checks))return false;
  const subject=applicationSubject({...expected,inputHash:source.inputHash},binding.projectId,
    [...files,{path:'rdl/generated/business-service.mjs',sha256:evidence.serviceHash}]);
  return evidence.checks.length===expected.requiredCases.length&&expected.requiredCases.every(id=>{
    const row=evidence.checks.find(c=>c.caseId===id);
    return matchesApplicationCase(subject,id,row)&&Array.isArray(row.expected)&&row.expected.length>0&&Array.isArray(row.actual)&&
      canonicalHash(row.expected)===canonicalHash(row.actual);
  });
}
