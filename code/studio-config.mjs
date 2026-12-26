import {createHash} from 'node:crypto';
import path from 'node:path';
import {loadEnvFile} from './agent-v1/server/model.mjs';

const LOOP_DEFAULTS = Object.freeze({maxModelCalls: 400, maxToolCalls: 1200, tokenSoftLimit: 60_000_000});
const PROMPT_PROFILES = Object.freeze(['full', 'concise']);
const DEFAULT_PROMPT_PROFILE = 'concise';
const NARRATIVE_GATE_MODES = Object.freeze(['strict', 'advisory']);
const WORKFLOW_MAX_CALLS = Object.freeze({classic: 12, 'coordinator-v2': 24, 'workflow-v3': 120});
const DEFAULT_ORCHESTRATION_LIMITS = Object.freeze({
  maxDepth: 8, maxChildTurns: 16, maxParallel: 5, softContextChars: 64_000, hardContextChars: 96_000,
});

function codedError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function normalizeNarrativeGate(value, fallback = 'strict') {
  const fallbackMode = NARRATIVE_GATE_MODES.includes(fallback) ? fallback : 'strict';
  if (value === undefined || value === null || value === '') return fallbackMode;
  const mode = typeof value === 'string' ? value.trim().toLowerCase() : value;
  if (NARRATIVE_GATE_MODES.includes(mode)) return mode;
  const error = codedError('WORKFLOW_CONFIG_INVALID', `narrativeGate must be one of ${NARRATIVE_GATE_MODES.join(', ')}; received ${JSON.stringify(value)}.`);
  error.value = value ?? null;
  throw error;
}

function orchestrationContextLimitsFromEnv(env) {
  const limits = {};
  for (const [key, name] of Object.entries({
    softContextChars: 'AISEP_ORCHESTRATION_SOFT_CONTEXT_CHARS',
    hardContextChars: 'AISEP_ORCHESTRATION_HARD_CONTEXT_CHARS',
  })) {
    if (env[name] !== undefined) limits[key] = /^\d+$/.test(env[name]) ? Number(env[name]) : NaN;
  }
  const resolved = {...DEFAULT_ORCHESTRATION_LIMITS, ...limits};
  const {maxDepth, maxChildTurns, maxParallel, softContextChars, hardContextChars} = resolved;
  const inRange = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
  if (!inRange(maxDepth, 0, 12) || !inRange(maxChildTurns, 1, 32) || !inRange(maxParallel, 1, 10)
    || !inRange(softContextChars, 1_000, 400_000) || !inRange(hardContextChars, 2_000, 600_000)
    || hardContextChars < softContextChars) {
    throw codedError('WORKFLOW_LIMITS_INVALID', 'Use delegation and context limits within their allowed ranges.');
  }
  return resolved;
}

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
    maxModelCalls:integer('AISEP_MAX_MODEL_CALLS',LOOP_DEFAULTS.maxModelCalls),
    maxToolCalls:integer('AISEP_MAX_TOOL_CALLS',LOOP_DEFAULTS.maxToolCalls),
    tokenSoftLimit:integer('AISEP_TOKEN_SOFT_LIMIT',LOOP_DEFAULTS.tokenSoftLimit),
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
