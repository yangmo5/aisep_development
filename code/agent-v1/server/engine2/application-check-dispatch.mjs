import {completeReadback} from './business-release.mjs';
import {validateDevelopmentTaskPlan} from './development-task-plan.mjs';
import {checkPresentationEffects} from './presentation-effect-evidence.mjs';

const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const one = (rows,key,value) => {
  const matches = rows.filter(row=>row[key]===value);
  return matches.length===1 ? matches[0] : null;
};

// A single controller verifies the adopted suite set together. Admission is an
// execution decision only. It cannot issue a certificate or accept a delivery.
export async function dispatchApplicationChecks({plan,binding,files,currentFiles,registered=[],gates,policy,resources,checkAdapter,verify,save,
  effectCheckers=[],businessChecker,busyResources=[],schedule}) {
  const reasons = [];
  const reject = (kind,message)=>reasons.push({code:`APPLICATION_DISPATCH_${kind}`,message});
  const tasks = plan.nodes.filter(item=>item.kind==='application-check');
  const effectTasks = plan.nodes.filter(item=>item.kind==='presentation-effect-check');
  const assembly = plan.nodes.find(item=>item.id==='application.assembly');
  const outputs = assembly?.outputs ?? [];
  const suites = tasks.map(task=>task.sourcePins.find(pin=>pin.kind==='registered-independent-suite'));
  const complete = tasks.length && outputs.length && tasks.every(task=> task.executionKind==='checker' &&
    task.inputs.length===outputs.length+1 && task.inputs.some(input=>input.sourceNodeId==='development.input' &&
      input.artifactId==='artifact.application-profile' && input.contractHash===binding.profileHash) &&
    outputs.every(output=>output.path && task.inputs.some(input=>input.sourceNodeId===assembly.id && input.artifactId===output.id)));
  if (!complete || !plan.current || !validateDevelopmentTaskPlan(plan).valid || plan.planHash!==binding.planHash ||
      plan.source.inputHash!==binding.inputHash || !digest(binding.developmentInputSha256) ||
      !binding.projectId || !binding.runId || !Number.isSafeInteger(binding.attempt) || binding.attempt<1) {
    reject('PLAN','The application verification tasks must belong to the current adopted plan and attempt.');
  }
  const capable = suites.length>0 && suites.every(suite=>suite && one(registered,'id',suite.id)?.sha256===suite.contentHash);
  if (!capable) reject('CAPABILITY','A required application checker is absent or its registered version changed.');
  if (policy!==true) reject('POLICY','Only the active run can start application verification.');
  const available = resources===true && typeof verify==='function';
  if (!available) reject('RESOURCES','The application workspace or verification controller is unavailable.');
  if (gates!==true) reject('GATES','The exact adopted requirements must pass their independent checks first.');
  const predecessors = outputs.map(output=>{
    const sha256 = one(files,'path',output.path)?.sha256 ?? null;
    const currentSha256 = one(currentFiles,'path',output.path)?.sha256 ?? null;
    const accepted = digest(sha256) && sha256===currentSha256;
    if (!accepted) reject('INPUT',`Missing, duplicated or changed application assembly output: ${output.path}`);
    return {artifactId:output.id,path:output.path,sha256,currentSha256,accepted};
  });
  // The same controller executes effects, business examples and registered
  // suites exactly once. Standalone checker tests can exercise admission alone.
  async function execute(guard){
    let adapter;
    if (!reasons.length && checkAdapter) {
      try {
        adapter = checkAdapter();
        if (adapter) {
          const failed = adapter.rows.filter(item=>!item.ok);
          if (failed.length) reject('VALIDATION',`Input validation rejected or changed admissible text. Check trimmed Unicode code-point counts and preserve original input. ${failed.slice(0,8).map(item=>`${item.field} (${item.sample}, ${item.result})`).join(', ')}`);
        }
      } catch { reject('VALIDATION','The text adapter check could not be completed.'); }
    }
    const effectChecks = !reasons.length && effectTasks.length ? await checkPresentationEffects({tasks:effectTasks,binding,
      files:predecessors,checkers:effectCheckers,busyResources,reject}) : [];
    guard?.();
    let business;
    if(!reasons.length&&plan.source.businessReadback){
      if(businessChecker?.id!=='aisep.desktop.publication'||!digest(businessChecker.sha256)||typeof businessChecker.run!=='function')
        reject('BUSINESS_REQUIRED','The approved visibility policy needs a matching desktop application and browser.');
      else try{
        business=await businessChecker.run({binding,files:predecessors});
        if(business?.checkerHash!==businessChecker.sha256||!completeReadback(plan.source,binding,predecessors,business))
          reject('BUSINESS_MISMATCH','Another user did not see the expected entries before and after approval.');
      }catch{reject('BUSINESS_FAILED','Could not verify the adopted publication rules with independent accounts.');}
    }
    guard?.();
    const row = {schema:'aisep-application-check-dispatch/1',...(business?{business}:{}),...binding,at:new Date().toISOString(),
      ...(effectTasks.length?{effectChecks}:{}),
      taskIds:tasks.map(task=>task.id),capable:capable && !reasons.some(r=>['APPLICATION_DISPATCH_EFFECT_CHECK_REQUIRED','APPLICATION_DISPATCH_BUSINESS_REQUIRED'].includes(r.code)),
      policy:policy===true,gates:gates===true,resources:available && !reasons.some(r=>r.code==='APPLICATION_DISPATCH_EFFECT_RESOURCE_BUSY'),
      files:predecessors,...(adapter?{adapter}:{}),allowed:!reasons.length,reasons};
    save(row);
    if (reasons.length) throw Object.assign(new Error(reasons[0].message),{code:reasons[0].code});
    return verify();
  }
  if(!reasons.length&&schedule)return schedule({plan,binding,files:predecessors,execute,
    context:[businessChecker?.sha256??null,...effectCheckers.map(c=>c.sha256??null)]});
  return execute();
}
