// Candidate grading only. Final reporting is owned by the mandatory human-review gate.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {canonicalHash} from '../../../agent-v1/server/requirements/identity.mjs';
import {compileDraft} from '../../../agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {validateCompiledSpace} from '../../../agent-v1/server/requirements/space/drafting/draft-gate.mjs';
import {trustedSourceMap} from '../../../agent-v1/server/requirements/space/hci/conversation-sources.mjs';
import {buildCandidates} from '../../../agent-v1/server/requirements/space/materialize.mjs';
import {chooseWorkingCandidate} from '../../../agent-v1/server/requirements/space/hci/projection.mjs';
import {buildInitialState,candidateSpecification} from '../../../agent-v1/server/requirements/space/projectors.mjs';
import {executeRequirementAction} from '../../../agent-v1/server/requirements/simulator.mjs';
import {executeQuery} from '../../../agent-v1/server/requirements/query-executor.mjs';
import {createInspectionReview,recordAgentJudgment,buildFinalReport} from '../../../agent-v1/server/cases/phone-inspection/human-review.mjs';
import {requireProbeContract} from '../2026-11-23-component-model-probe/evaluate.mjs';
import {verifySavedRunProvenance} from '../2026-11-23-component-model-probe/provenance.mjs';
import {toMechanicalInput} from './observer.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const defaultRun=path.resolve(here,'../2026-11-23-component-model-probe/mechanical/runs/live-01');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const fileHash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const fail=(code,message)=>Object.assign(new Error(message),{code});

export async function assessMechanicalCandidate({runDirectory=defaultRun,inspectionId,input,observation}={}) {
  if(typeof inspectionId!=='string'||!inspectionId.trim()) throw fail('INSPECTION_ID_REQUIRED','An explicit inspection identity is required.');
  const runDir=path.resolve(runDirectory),contract=read(path.join(runDir,'contract.json'));
  if(contract.component!=='mechanical')throw fail('COMPONENT_INVALID','Only the pinned Mechanical component is supported.');
  const keys=contract.inputNames.map(name=>contract.inputPrefix+name);
  if(!input||Object.keys(input).length!==keys.length||keys.some(key=>typeof input[key]!=='string')
    ||observation?.origin!=='model_inference'||observation.humanConfirmed!==false
    ||input[contract.inputPrefix+'evidenceRef']!==observation.evidenceRef
    ||contract.inputNames.filter(name=>!['deviceId','evidenceRef'].includes(name)).some(name=>input[contract.inputPrefix+name]!==observation.observations?.[name]?.status)) {
    throw fail('OBSERVATION_BINDING_INVALID','The DSL input must bind the exact unconfirmed model observations and evidence reference.');
  }
  const mappedInput=toMechanicalInput(observation,{deviceId:input[contract.inputPrefix+'deviceId']});
  if(keys.some(key=>mappedInput[key]!==input[key]))throw fail('OBSERVATION_BINDING_INVALID','The inputs differ from the intact observation adapter output.');
  const dslProvenance=await verifySavedRunProvenance(runDir);
  if(!dslProvenance.ok||!dslProvenance.generatedDslAuthentic)throw fail('DSL_PROVENANCE_REJECTED','The saved generated DSL must pass offline provider-to-draft replay.');
  const draft=read(path.join(runDir,'generated-draft.json')),bundle=read(path.join(runDir,'source-bundle.json'));
  if(!requireProbeContract(draft,contract).ok)throw fail('DSL_CONTRACT_REJECTED','The generated draft does not implement the fixed Mechanical interface.');
  const compiled=compileDraft(draft,{trustedSources:trustedSourceMap(bundle),now:'2026-11-23T00:00:00.000Z'});
  if(!compiled.space||!validateCompiledSpace(compiled.space).ok)throw fail('DSL_GATE_REJECTED','The saved draft failed native compilation or validation.');
  const candidate=chooseWorkingCandidate(buildCandidates(compiled.space),compiled.space);
  if(!candidate)throw fail('DSL_CANDIDATE_MISSING','No executable candidate was materialized.');
  const initial=buildInitialState(compiled.space,candidate);
  const receipt=executeRequirementAction(candidate.model,{entityId:contract.entityId,actionId:contract.actionId,state:initial,input,actorRoles:[contract.writerRole]});
  if(receipt.status!=='allowed')throw fail('DSL_ASSESSMENT_REJECTED','The native interpreter rejected the observation input.');
  const {specification,specIdentity}=candidateSpecification(candidate);
  const query=executeQuery(contract.queryId,{specification,specIdentity,world:receipt.state,input:{},actorRoles:['role.viewer']});
  if(query.status!=='allowed'||query.rows?.length!==1)throw fail('DSL_QUERY_REJECTED','The native query must return exactly one candidate judgment.');
  const candidateRow=query.rows[0],deviceId=input[contract.inputPrefix+'deviceId'];
  if(candidateRow.deviceId!==deviceId||candidateRow.evidenceRef!==observation.evidenceRef)throw fail('DSL_RESULT_BINDING_INVALID','The saved judgment lost its device or evidence identity.');
  const sources=read(path.join(runDir,'frozen-source.json')).sources;
  const pins={generatedDraftCanonicalHash:canonicalHash(draft),generatedDraftFileSha256:fileHash(path.join(runDir,'generated-draft.json')),
    observationRecordHash:observation.recordHash,contractSha256:fileHash(path.join(runDir,'contract.json')),
    sourcePdfSha256:sources[0].fileSha256};
  const judgmentId='judgment.'+canonicalHash({inspectionId,deviceId,candidateRow,pins});
  let reviewState=createInspectionReview({inspectionId,deviceId,requiredCheckIds:['ecoatm.mechanical']});
  reviewState=recordAgentJudgment(reviewState,{checkId:'ecoatm.mechanical',judgmentId,standardId:'ecoATM',standardVersion:sources[0].version,
    ruleSetHash:pins.generatedDraftCanonicalHash,evidenceRefs:[observation.evidenceRef],observations:observation.observations,
    observationRefs:[observation.recordHash],sourceRefs:sources.map(source=>`${source.sourceId}@sha256:${source.fileSha256}#pdf-page=${source.pdfPage}`),
    judgment:{result:candidateRow[contract.resultColumn],rationale:candidateRow.reason}});
  return {schema:'galaxy-image-candidate-review/1',inspectionId,deviceId,imageId:observation.image.imageId,
    artifactRole:'Candidate model observations evaluated by saved DSL; not human-approved or final.',pins,dslProvenance,
    candidateRow,reviewState,finalReport:buildFinalReport(reviewState)};
}
