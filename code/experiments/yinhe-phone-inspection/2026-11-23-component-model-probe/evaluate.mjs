// Independent synthetic verification. This module is never imported by the model adapter.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {compileDraft} from '../../../agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {validateCompiledSpace} from '../../../agent-v1/server/requirements/space/drafting/draft-gate.mjs';
import {trustedSourceMap} from '../../../agent-v1/server/requirements/space/hci/conversation-sources.mjs';
import {buildCandidates} from '../../../agent-v1/server/requirements/space/materialize.mjs';
import {chooseWorkingCandidate} from '../../../agent-v1/server/requirements/space/hci/projection.mjs';
import {buildInitialState,candidateSpecification} from '../../../agent-v1/server/requirements/space/projectors.mjs';
import {executeRequirementAction} from '../../../agent-v1/server/requirements/simulator.mjs';
import {executeQuery} from '../../../agent-v1/server/requirements/query-executor.mjs';
import {createSpaceRecord} from '../../../agent-v1/server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../../../agent-v1/server/requirements/space/hci/prototype-trials.mjs';

const HERE=path.dirname(fileURLToPath(import.meta.url));
const hash=x=>createHash('sha256').update(typeof x==='string'||Buffer.isBuffer(x)?x:JSON.stringify(x)).digest('hex');
const json=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const list=x=>Array.isArray(x)?x:[];
const sameSet=(a,b)=>JSON.stringify([...a].sort())===JSON.stringify([...b].sort());

export function compareRows(contract,expected,rows) {
  const diagnostics=[];
  if(!Array.isArray(rows)) return {ok:false,diagnostics:[{code:'REPORT_ROWS_MISSING'}],cases:[]};
  if(rows.length!==expected.length||rows.some(row=>!expected.some(x=>x.deviceId===row.deviceId))) diagnostics.push({code:'REPORT_IDENTITY_MISMATCH'});
  const cases=expected.map(entry=>{
    const matches=rows.filter(row=>row.deviceId===entry.deviceId),row=matches[0],errors=[];
    if(matches.length!==1) errors.push({code:'REPORT_IDENTITY_MISMATCH',deviceId:entry.deviceId,count:matches.length});
    if(row&&row[contract.resultColumn]!==entry.expectedResult) errors.push({code:'RESULT_MISMATCH',caseId:entry.caseId,expected:entry.expectedResult,actual:row[contract.resultColumn]});
    if(row&&row.evidenceRef!==entry.evidenceRef) errors.push({code:'EVIDENCE_REFERENCE_MISMATCH',caseId:entry.caseId});
    if(row&&(typeof row.reason!=='string'||!/[a-z]/i.test(row.reason)||[...row.reason].some(ch=>/\p{Letter}/u.test(ch)&&!/\p{Script=Latin}/u.test(ch)))) errors.push({code:'REASON_MISSING_OR_NON_ENGLISH',caseId:entry.caseId});
    diagnostics.push(...errors);
    return {...entry,actualResult:row?.[contract.resultColumn]??null,passed:errors.length===0};
  });
  return {ok:diagnostics.length===0,diagnostics,cases};
}

export function requireProbeContract(draft,c) {
  const diagnostics=[];
  const check=(ok,code)=>{if(!ok)diagnostics.push({code});};
  const entity=list(draft.entities)[0],field=list(entity?.fields)[0],action=list(draft.actions)[0],query=list(draft.queries)[0];
  check(list(draft.entities).length===1&&entity?.id===c.entityId&&list(entity.fields).length===1,'EXACT_ENTITY_CONTRACT');
  check(field?.id===c.rowsId&&field.type==='list'&&JSON.stringify(field.default)==='[]'
    &&sameSet(list(field.element?.fields).map(x=>x.id),c.requiredColumns)&&list(field.element?.fields).every(x=>x.type==='text'),'EXACT_REPORT_CONTRACT');
  check(sameSet(list(draft.roles).map(x=>x.id),c.readerRoles),'EXACT_ROLE_CONTRACT');
  check(list(draft.actions).length===1&&action?.id===c.actionId&&action.entityId===c.entityId,'EXACT_ACTION_CONTRACT');
  check(sameSet(list(action?.allowedRoles),[c.writerRole]),'EXACT_WRITE_PERMISSIONS');
  check(sameSet(list(action?.inputFields).map(x=>x.id),c.inputNames.map(x=>c.inputPrefix+x))&&list(action?.inputFields).every(x=>x.type==='text'),'EXACT_INPUT_CONTRACT');
  check(list(action?.effects).length===1&&action.effects[0].fieldId===c.rowsId,'EXACT_EFFECT_CONTRACT');
  check(list(draft.queries).length===1&&query?.id===c.queryId&&query.sourceFieldId===c.rowsId,'EXACT_QUERY_CONTRACT');
  check(sameSet(list(query?.allowedRoles),c.readerRoles),'EXACT_READ_PERMISSIONS');
  return {ok:diagnostics.length===0,diagnostics};
}

function makeInput(c,oracle,entry,index) {
  const deviceId=entry.deviceId??`GAL-${c.component.toUpperCase()}-${String(index+1).padStart(3,'0')}`;
  const facts={...oracle.inputDefaults,...entry.input};
  const evidenceRef=entry.evidenceRef??hash({deviceId,facts,origin:'synthetic-structured-observation'});
  const raw={deviceId,evidenceRef,...facts};
  if(!sameSet(Object.keys(raw),c.inputNames)||Object.values(raw).some(x=>typeof x!=='string')) throw Object.assign(new Error('Oracle input keys/types differ from the fixed interface.'),{code:'ORACLE_INPUT_INVALID'});
  return Object.fromEntries(Object.entries(raw).map(([id,value])=>[c.inputPrefix+id,value]));
}

export function buildGuardPair(c,oracle,entry,index) {
  const control=makeInput(c,oracle,{input:oracle.controlInput},index+1000);
  const invalid={...control};
  for(const [name,value] of Object.entries(entry.input??{})) {
    if(!c.inputNames.includes(name)) throw new Error(`Unknown guard input: ${name}`);
    invalid[c.inputPrefix+name]=value;
  }
  for(const key of ['deviceId','evidenceRef']) if(Object.hasOwn(entry,key)) invalid[c.inputPrefix+key]=entry[key];
  return {control,invalid};
}

export function acceptGuardRejection(c,input,actorRoles,receipt) {
  const invalidType=c.inputNames.some(name=>!Object.hasOwn(input,c.inputPrefix+name)||typeof input[c.inputPrefix+name]!=='string');
  const reason=invalidType?'INPUT_INVALID':actorRoles.includes(c.writerRole)?'GUARD_DENIED':'ROLE_DENIED';
  return receipt.status===(invalidType?'blocked':'denied')&&sameSet(list(receipt.reasonCodes),[reason]);
}

export function summarizeProviderUsage(calls) {
  const totals={promptTokens:0,completionTokens:0,totalTokens:0,knownCalls:0,unknownCalls:0};
  for(const call of calls) {
    const usage=call.modelResponseUsage??call.usage;
    const values=['prompt','completion','total'].map(key=>usage?.[`${key}_tokens`]??usage?.[`${key}Tokens`]);
    if(values.every(x=>Number.isFinite(x)&&x>=0)) {totals.knownCalls++;['promptTokens','completionTokens','totalTokens'].forEach((key,i)=>totals[key]+=values[i]);}
    else totals.unknownCalls++;
  }
  return totals;
}

export async function evaluateSavedRun(runDirectory,fixtureDirectory=null) {
  const runDir=path.resolve(runDirectory),record=json(path.join(runDir,'run-record.json'));
  if(!['lcd','mechanical'].includes(record.component)) throw new Error('Unknown archived component.');
  const fixtureDir=path.resolve(fixtureDirectory??path.join(HERE,record.component));
  const c=json(path.join(fixtureDir,'contract.json')),oracle=json(path.join(fixtureDir,'oracle.json'));
  const drafting=json(path.join(runDir,'drafting-result.json')),bundle=json(path.join(runDir,'source-bundle.json'));
  const report={schema:'galaxy-component-model-evaluation/1',component:c.component,generatedAt:new Date().toISOString(),
    artifactRole:'Synthetic structured-observation feasibility evidence; not vision accuracy, generated production service, standard adoption or Galaxy acceptance.',
    runDirectory:runDir,evaluatorSha256:hash(fs.readFileSync(fileURLToPath(import.meta.url))),oracleSha256:hash(fs.readFileSync(path.join(fixtureDir,'oracle.json'))),
    sourceBundleHash:bundle.hash,nativeModelMetadata:drafting.meta??null,recordedProviderUsage:summarizeProviderUsage(list(record.calls)),
    transformationFailures:list(record.calls).filter(x=>x.error?.code?.startsWith('COMPACT_')).map(x=>({call:x.n,code:x.error.code})),
    status:'blocked',diagnostics:[],cases:[],checks:[],totals:{plannedSemanticCases:oracle.cases.length,semanticPassed:0,semanticFailed:0,plannedGuardCases:oracle.guardCases.length,guardsPassed:0,guardsFailed:0}};
  const check=(id,passed,details={})=>report.checks.push({id,passed,...details});
  try {
    const {verifySavedRunProvenance}=await import('./provenance.mjs');
    report.provenance=await verifySavedRunProvenance(runDir,fixtureDir);
    fs.writeFileSync(path.join(runDir,'provenance.json'),JSON.stringify(report.provenance,null,2)+'\n');
    if(!report.provenance.ok){report.diagnostics.push(...report.provenance.diagnostics);throw Object.assign(new Error('Archive provenance was rejected.'),{code:'PROVENANCE_REJECTED'});}
    check('provider-to-compact-to-native-offline-replay',report.provenance.generatedDslAuthentic===true&&report.provenance.replay?.ok===true);
    if(!drafting.ok) throw Object.assign(new Error('The native drafting pipeline did not produce a valid DSL.'),{code:'DRAFTING_FAILED'});
    const contractCheck=requireProbeContract(drafting.draft,c);
    if(!contractCheck.ok){report.diagnostics.push(...contractCheck.diagnostics);throw Object.assign(new Error('The fixed component interface was not implemented.'),{code:'CONTRACT_FAILED'});}
    if(new Set(oracle.cases.map(x=>x.id)).size!==oracle.cases.length||oracle.cases.some(x=>!['Y','N','unknown'].includes(x.expectedResult))) throw new Error('Invalid frozen case identities or expectations.');
    const compiled=compileDraft(drafting.draft,{trustedSources:trustedSourceMap(bundle),now:'2026-11-23T00:00:00.000Z'});
    if(!compiled.space||!validateCompiledSpace(compiled.space).ok) throw Object.assign(new Error('Saved DSL failed native recompilation or gate.'),{code:'RECOMPILE_FAILED'});
    const candidate=chooseWorkingCandidate(buildCandidates(compiled.space),compiled.space);
    if(!candidate) throw new Error('No executable candidate.');
    const {specification,specIdentity}=candidateSpecification(candidate);
    let world=buildInitialState(compiled.space,candidate);
    const command=(state,input,actorRoles=[c.writerRole])=>executeRequirementAction(candidate.model,{entityId:c.entityId,actionId:c.actionId,state,input,actorRoles});
    const query=actorRoles=>executeQuery(c.queryId,{specification,specIdentity,world,input:{},actorRoles});
    const expected=[],commands=[];
    for(const [index,entry] of oracle.cases.entries()) {
      const input=makeInput(c,oracle,entry,index),receipt=command(world,input);
      expected.push({caseId:entry.id,basis:entry.basis,deviceId:input[c.inputPrefix+'deviceId'],evidenceRef:input[c.inputPrefix+'evidenceRef'],expectedResult:entry.expectedResult});
      commands.push(input);check(`execute.${entry.id}`,receipt.status==='allowed',{status:receipt.status});
      if(receipt.status==='allowed')world=receipt.state;
    }
    const beforeRead=hash(world);
    for(const role of c.readerRoles) {
      const result=query([role]),comparison=compareRows(c,expected,result.rows);
      check(`query.${role}.allowed-pure-exact`,result.status==='allowed'&&hash(world)===beforeRead&&comparison.ok,{status:result.status});
      if(role==='role.viewer'){report.cases=comparison.cases;report.diagnostics.push(...comparison.diagnostics);}
    }
    report.totals.semanticPassed=report.cases.filter(x=>x.passed).length;
    report.totals.semanticFailed=oracle.cases.length-report.totals.semanticPassed;
    for(const [index,entry] of oracle.guardCases.entries()) {
      const baseline=buildInitialState(compiled.space,candidate),before=hash(baseline),pair=buildGuardPair(c,oracle,entry,index);
      const actorRoles=entry.actorRoles??[c.writerRole];
      const control=command(structuredClone(baseline),pair.control),receipt=command(baseline,pair.invalid,actorRoles);
      const passed=control.status==='allowed'&&acceptGuardRejection(c,pair.invalid,actorRoles,receipt)&&hash(receipt.state)===before&&hash(baseline)===before;
      check(`guard.${entry.id}`,passed,{controlStatus:control.status,status:receipt.status,reasonCodes:receipt.reasonCodes});
      report.totals[passed?'guardsPassed':'guardsFailed']++;
    }
    // Fixed-interface conformance checks complement the frozen domain-specific oracle.
    for(const [index,name] of c.inputNames.entries()) {
      const baseline=buildInitialState(compiled.space,candidate),before=hash(baseline);
      const pair=buildGuardPair(c,oracle,{input:{}},index+2000),input={...pair.control};
      delete input[c.inputPrefix+name];
      const control=command(structuredClone(baseline),pair.control),receipt=command(baseline,input);
      check(`required-input.${name}.missing-rejected`,control.status==='allowed'&&acceptGuardRejection(c,input,[c.writerRole],receipt)&&hash(receipt.state)===before&&hash(baseline)===before,
        {controlStatus:control.status,status:receipt.status,reasonCodes:receipt.reasonCodes});
    }
    const beforeDuplicate=hash(world),duplicate=command(world,commands[0]);
    const newKey=command(structuredClone(world),{...commands[0],[c.inputPrefix+'deviceId']:`GAL-${c.component.toUpperCase()}-NEW-CONTROL`});
    check('duplicate-denied-with-legal-new-key-control',newKey.status==='allowed'&&duplicate.status==='denied'&&hash(duplicate.state)===beforeDuplicate&&hash(world)===beforeDuplicate,{controlStatus:newKey.status,status:duplicate.status});
    const anonymous=query([]);
    check('anonymous-query-denied-and-pure',anonymous.status==='denied'&&hash(world)===beforeDuplicate,{status:anonymous.status});

    const trialDir=fs.mkdtempSync(path.join(runDir,'trial-'));
    createSpaceRecord(trialDir,compiled.space);
    let view=readPrototypeTrial(trialDir),persistedAllowed=true;
    const update=body=>{view=updatePrototypeTrial(trialDir,undefined,{requestId:`${c.component}.${view.revision}.${body.kind}`,version:view.version,expectedRevision:view.revision,...body});};
    update({kind:'role',roleId:c.writerRole});
    for(const input of commands){update({kind:'command',actionId:c.actionId,input});if(view.last?.status!=='allowed')persistedAllowed=false;}
    update({kind:'role',roleId:'role.viewer'});update({kind:'query',queryId:c.queryId,input:{}});
    const moduleUrl=new URL('../../../agent-v1/server/requirements/space/hci/prototype-trials.mjs',import.meta.url).href;
    const child=spawnSync(process.execPath,['--input-type=module','-e',`import {readPrototypeTrial,updatePrototypeTrial} from ${JSON.stringify(moduleUrl)};const b=readPrototypeTrial(process.argv[1]);const v=updatePrototypeTrial(process.argv[1],undefined,{kind:'query',requestId:'component.fresh-process-query',version:b.version,expectedRevision:b.revision,queryId:${JSON.stringify(c.queryId)},input:{}});process.stdout.write(JSON.stringify({beforeWorldHash:b.worldHash,worldHash:v.worldHash,revision:v.revision,status:v.last?.status,rows:v.last?.rows,history:v.history}));`,trialDir],{encoding:'utf8',timeout:30000});
    const reopened=child.status===0?JSON.parse(child.stdout):null;
    check('fresh-process-persisted-query',persistedAllowed&&child.status===0&&reopened?.status==='allowed'&&reopened?.beforeWorldHash===view.worldHash&&reopened?.worldHash===view.worldHash&&reopened?.revision===view.revision+1&&hash(reopened?.history?.slice(0,-1))===hash(view.history)&&compareRows(c,expected,reopened?.rows).ok,
      {trialDirectory:trialDir,exitCode:child.status,reportCount:reopened?.rows?.length??0});
    report.compiledIdentity=compiled.identity;
    report.status=report.diagnostics.length===0&&report.checks.every(x=>x.passed)&&report.totals.semanticPassed===oracle.cases.length&&report.totals.guardsPassed===oracle.guardCases.length?'passed':'failed';
  } catch(e){report.diagnostics.push({code:e.code??'EVALUATION_ERROR',message:String(e.message??e)});}
  fs.writeFileSync(path.join(runDir,'evaluation.json'),JSON.stringify(report,null,2)+'\n');
  return report;
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const run=process.argv[2];
  if(!run) throw new Error('Usage: node evaluate.mjs <saved-run-directory>');
  const report=await evaluateSavedRun(run,process.argv[3]);
  process.stdout.write(JSON.stringify({status:report.status,totals:report.totals,diagnostics:report.diagnostics,failedChecks:report.checks.filter(x=>!x.passed)},null,2)+'\n');
  if(report.status!=='passed')process.exitCode=1;
}
