import {createHash} from 'node:crypto';
import path from 'node:path';
import {loadEnvFile} from './agent-v1/server/model.mjs';
import {V2_LOOP_CONFIG} from './agent-v1/server/loop.mjs';
import {DEFAULT_PROMPT_PROFILE, PROMPT_PROFILES} from './agent-v1/server/engine2/prompt.mjs';
import {normalizeNarrativeGate} from './agent-v1/server/requirements/space/drafting/draft-language.mjs';
import {WORKFLOW_MAX_CALLS} from './agent-v1/server/requirements/space/agents/workflow/workers.mjs';
import {orchestrationContextLimitsFromEnv} from './agent-v1/server/requirements/space/agents/workflow/v2/orchestration.mjs';

// Both launchers feed this resolver. Only the allow-listed summary is printable.
export function readStudioConfig({root=import.meta.dirname,env=process.env,overrides={},frontend}={}) {
  const react=frontend==='react';
  const vars=loadEnvFile(path.join(root,'.env'),{...env,...(react && {AISEP_STUDIO_TRIAL_BACKEND:'kernel'})});
  function choice(name,choices,fallback,value=vars[name]) {
    const selected=value?.trim().toLowerCase() || fallback;
    if(!choices.includes(selected))throw new Error(`${name} must be one of ${choices.join(', ')}.`);
    return selected;
  }
  function integer(name,fallback,value=vars[name],min=1,max=Number.MAX_SAFE_INTEGER) {
    if(value===undefined || value==='')return fallback;
    const number=Number(value);
    if(!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number<min || number>max)
      throw new Error(`${name} must be an integer ${min===0?'from 0 to '+max:'greater than zero'}.`);
    return number;
  }
  const port=integer('AISEP_STUDIO_PORT',4318,overrides.port,0,65535);
  const dataRoot=path.resolve(root,overrides.dataDir || vars.AISEP_STUDIO_DATA_DIR || 'data/studio');
  const mode=choice('AISEP_REQUIREMENTS_WORKFLOW',Object.keys(WORKFLOW_MAX_CALLS),'workflow-v3',overrides.workflow);
  const narrativeGate=normalizeNarrativeGate(vars.AISEP_NARRATIVE_GATE,'advisory');
  const titleMode=choice('AISEP_TITLE_MODE',['local','first-prompt','all-prompts'],'local');
  const maxCalls=integer('AISEP_REQUIREMENTS_MAX_CALLS',WORKFLOW_MAX_CALLS[mode]);
  const requirementsWorkflow={mode,limits:{maxCalls}};
  if(mode==='workflow-v3')requirementsWorkflow.orchestrationLimits=orchestrationContextLimitsFromEnv(vars);
  const loopConfig={
    promptProfile:choice('AISEP_PROMPT_PROFILE',PROMPT_PROFILES,DEFAULT_PROMPT_PROFILE),
    maxModelCalls:integer('AISEP_MAX_MODEL_CALLS',V2_LOOP_CONFIG.maxModelCalls),
    maxToolCalls:integer('AISEP_MAX_TOOL_CALLS',V2_LOOP_CONFIG.maxToolCalls),
    tokenSoftLimit:integer('AISEP_TOKEN_SOFT_LIMIT',V2_LOOP_CONFIG.tokenSoftLimit),
  };
  const executor=choice('AISEP_GENERATION_EXECUTOR',['internal','deepseek'],'internal');
  const intake=choice('AISEP_STUDIO_INTAKE',['unified','classic','open','intent'],'unified');
  const newTrialBackend=choice('AISEP_STUDIO_TRIAL_BACKEND',['legacy','rdl-v2','kernel'],'legacy');
  const kernelAuthoring=choice('AISEP_KERNEL_AUTHORING',['rdl','thin'],'rdl');
  const summary={intake,newTrialBackend,kernelAuthoring,host:'127.0.0.1',port,dataRoot,workflow:mode,narrativeGate,titleMode,
    requirementsMaxCalls:maxCalls,orchestration:requirementsWorkflow.orchestrationLimits,
    generation:loopConfig,executor,...(react && {frontend})};
  // The launcher can reuse a matching local instance without serving paths or credentials over HTTP.
  // The health request already identifies the listening port, including a port assigned by the OS.
  const identity={...summary,port:undefined,root:path.resolve(root),
    provider:vars.AISEP_V1_PROVIDER || 'deepseek-official',model:vars.AISEP_V1_MODEL || 'deepseek-flash'};
  const studioInstanceId=createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  const options={host:summary.host,newTrialBackend,kernelAuthoring,port,dataRoot,engine:'v2',loadEnv:false,env:{...vars,AISEP_TITLE_MODE:titleMode,AISEP_GENERATION_EXECUTOR:executor},
    unifiedIntake:intake!=='classic',openDecisions:intake==='open',intentFirst:intake==='intent',canonicalNarrative:true,narrativeGate,requirementsWorkflow,loopConfig,studioInstanceId};
  return {summary,options};
}
