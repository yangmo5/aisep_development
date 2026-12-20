// Runtime observation transport; historical source and experiment archives remain unchanged.
// The historical transport is private, so this additive adapter retains its bounded
// call/archive lifecycle while sharing the public prompt and validation authority.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createTransportBudget,loadEnvFile} from '../../model.mjs';
import {createModelRouter,loadModelProviders,modelSupportsImages,resolveSelection} from '../../model-providers.mjs';
import {normalizeConversationImages} from '../../requirements/space/hci/image-evidence.mjs';

// Keep historical validation, prompt and image-only restrictions byte-pinned.
import {EXPERIMENT_ROOT,validateObservationResponse} from '../../../../experiments/yinhe-phone-inspection/2026-11-23-image-observation-probe/observer.mjs';
import {ADAPTER_VERSION,OBSERVER_SYSTEM_PROMPT_V2 as OBSERVER_SYSTEM_PROMPT} from '../../../../experiments/yinhe-phone-inspection/2026-11-23-image-observation-probe/observer-v2.mjs';
export {ADAPTER_VERSION,OBSERVER_SYSTEM_PROMPT};
export {EXPERIMENT_ROOT,validateObservationResponse,MECHANICAL_FIELDS,MECHANICAL_ENUMS,RESPONSE_SCHEMA,toMechanicalInput} from '../../../../experiments/yinhe-phone-inspection/2026-11-23-image-observation-probe/observer.mjs';
const repoRoot = path.resolve(EXPERIMENT_ROOT,'../../..');
const contractPath = path.resolve(EXPERIMENT_ROOT,'../2026-11-23-component-model-probe/mechanical/contract.json');
const contractBytes = fs.readFileSync(contractPath);
const contract = JSON.parse(contractBytes);
const RECORD_SCHEMA = 'galaxy-mechanical-observation-record/1';
const clientCaptures = new WeakMap();
const validBudgets = new WeakSet();
const sha256 = value => createHash('sha256').update(value).digest('hex');
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value,keys) => plain(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value,key));
const fail = (code,message) => Object.assign(new Error(message),{code});
const raise = (code,message) => { throw fail(code,message); };
const validId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(value) && !value.includes('://');

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (plain(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

function freezeDeep(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freezeDeep);
    Object.freeze(value);
  }
  return value;
}

function parseUniqueJson(text) {
  const parsed = JSON.parse(text);
  const stack = [];
  for (const token of text.match(/"(?:[^"\\]|\\[\s\S])*"|[{}\[\],:]/g) ?? []) {
    if (token === '{') stack.push({object:true,expectKey:true,keys:new Set()});
    else if (token === '[') stack.push({object:false});
    else if (token === '}' || token === ']') stack.pop();
    else {
      const frame = stack.at(-1);
      if (token === ',' && frame?.object) frame.expectKey=true;
      else if (token.startsWith('"') && frame?.object && frame.expectKey) {
        const key = JSON.parse(token);
        if (frame.keys.has(key)) throw new Error('Duplicate JSON object key.');
        frame.keys.add(key);
        frame.expectKey=false;
      }
    }
  }
  return parsed;
}

/** Share one instance across a bounded image batch, including failures. */
export function createObservationBudget({maxCalls=4,timeoutMs=60000} = {}) {
  if (!Number.isSafeInteger(maxCalls) || maxCalls < 1 || maxCalls > 4 || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) {
    raise('OBSERVATION_BUDGET_INVALID','Use at most four logical calls and a per-call deadline of at most 120 seconds.');
  }
  let callsUsed = 0;
  const budget = Object.freeze({
    maxCalls,timeoutMs,
    get callsUsed() { return callsUsed; },
    reserve() {
      if (callsUsed >= maxCalls) raise('OBSERVATION_CALL_BUDGET_EXHAUSTED','The shared observation call budget is exhausted.');
      callsUsed++;
      return callsUsed;
    },
  });
  validBudgets.add(budget);
  return budget;
}

const defaultBudget = createObservationBudget();

function recordingClient({registry,fetchImpl,maxRetries=0,timeoutMs=60000}) {
  const capture = {requestBody:null,response:null,inUse:false,generation:0};
  const router = createModelRouter(registry,{
    maxRetries,timeoutMs,sleep:async () => {},
    fetchImpl:async (url,options) => {
      const generation = capture.generation;
      capture.requestBody = typeof options.body === 'string' ? options.body : null;
      const response = await fetchImpl(url,options);
      const body = await response.clone().text();
      if (capture.generation === generation) capture.response = {status:response.status,body};
      return response;
    },
  });
  clientCaptures.set(router,capture);
  return router;
}

/** The returned real ModelRouter uses an injected transport and is always labeled test_injected. */
export function createInjectedModelClient({registry,fetchImpl,maxRetries=0,timeoutMs=60000} = {}) {
  if (!plain(registry) || typeof fetchImpl !== 'function') raise('OBSERVATION_CLIENT_INVALID','An injected client requires an explicit registry and injected fetch implementation.');
  return recordingClient({registry,fetchImpl,maxRetries,timeoutMs});
}

function createLiveClient(timeoutMs) {
  const env = {...process.env};
  loadEnvFile(path.join(repoRoot,'agent-v1','.env'),env);
  const registry = loadModelProviders(env);
  return recordingClient({registry,fetchImpl:globalThis.fetch,maxRetries:0,timeoutMs});
}

function selectClientModel(client,selection,executionMode) {
  if (!client || typeof client.chat !== 'function' || !plain(client.registry) || !Array.isArray(client.registry.providers)) {
    raise('OBSERVATION_CLIENT_INVALID','The client must expose chat, a provider registry and an image-capable model selection.');
  }
  let requested = selection ?? client.defaultSelection ?? resolveSelection(null,client.registry);
  const provider = client.registry.providers.find(item => item.id === requested?.provider);
  const model = provider?.models?.find(item => item.id === requested?.model);
  // The bounded image task needs a completed structured answer within its token
  // budget. Match the historical probe while retaining explicit caller choices.
  if (selection === undefined && model?.reasoning?.efforts?.some(item => item.id === 'off')) requested = {...requested,reasoningEffort:'off'};
  if (!provider || !model || !validId(provider.id) || !validId(model.id) || !provider.configured ||
      (selection !== undefined && !exact(selection,['provider','model']) && !exact(selection,['provider','model','reasoningEffort']))) {
    raise('OBSERVATION_MODEL_SELECTION_INVALID','The requested configured provider and model must exist; selection fallback is not permitted.');
  }
  if (requested.reasoningEffort && !model.reasoning?.efforts?.some(item => item.id === requested.reasoningEffort)) {
    raise('OBSERVATION_MODEL_SELECTION_INVALID','The requested reasoning effort must be supported by the selected model.');
  }
  const resolved = resolveSelection(requested,client.registry);
  if (!modelSupportsImages(resolved,client.registry)) raise('OBSERVATION_MODEL_IMAGES_UNSUPPORTED','The selected model is not declared image-capable.');
  return {provider:resolved.provider,model:resolved.model,reasoningEffort:resolved.reasoningEffort,executionMode};
}

function privacyFilter(registry) {
  const sensitive = [];
  for (const provider of registry.providers) {
    for (const value of [provider.apiKey,provider.baseUrl]) if (typeof value === 'string' && value) sensitive.push(value);
    try {
      const parsed = new URL(provider.baseUrl);
      sensitive.push(parsed.origin,parsed.hostname);
    } catch { /* Unusable endpoints are never archived. */ }
  }
  sensitive.sort((a,b) => b.length-a.length);
  const scrubText = text => {
    let clean = text;
    for (const value of sensitive) clean = clean.split(value).join('[REDACTED]');
    return clean.replace(/https?:\/\/[^\s"'<>\\]+/gi,'[REDACTED_ENDPOINT]');
  };
  const scrub = value => {
    if (typeof value === 'string') return scrubText(value);
    if (Array.isArray(value)) return value.map(scrub);
    if (plain(value)) return Object.fromEntries(Object.entries(value).map(([key,item]) => [key,scrub(item)]));
    return value;
  };
  return {scrub,scrubText};
}

function readImage(imagePath,imageId) {
  if (!validId(imageId) || typeof imagePath !== 'string') raise('OBSERVATION_IMAGE_INVALID','Supply an image path and a valid image ID.');
  const extension = path.extname(imagePath).toLowerCase();
  const type = {'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif'}[extension];
  if (!type) raise('OBSERVATION_IMAGE_INVALID','Use PNG, JPEG, WebP or GIF input.');
  let bytes;
  try {
    const info = fs.statSync(imagePath);
    if (!info.isFile() || info.size > 5*1024*1024) throw new Error('Invalid file.');
    bytes = fs.readFileSync(imagePath);
  } catch { raise('OBSERVATION_IMAGE_INVALID','The source image is missing or exceeds the evidence limits.'); }
  try {
    const [image] = normalizeConversationImages([{id:imageId,name:path.basename(imagePath),type,dataUrl:`data:${type};base64,${bytes.toString('base64')}`,annotations:[],note:''}]);
    return {image,sha256:sha256(bytes)};
  } catch { raise('OBSERVATION_IMAGE_INVALID','The source bytes do not match a supported image header and valid dimensions.'); }
}

function outputPath(outDir,archiveRoot) {
  const invalid = () => raise('OBSERVATION_OUTPUT_INVALID','Use a new absolute output directory inside an existing absolute archive root without links.');
  if (typeof archiveRoot !== 'string' || !path.isAbsolute(archiveRoot) || typeof outDir !== 'string' || !path.isAbsolute(outDir)) invalid();
  const root = path.resolve(archiveRoot),target = path.resolve(outDir),relative = path.relative(root,target);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) invalid();
  // Reject links and junctions in the root and every existing target ancestor.
  const prefix = path.parse(target).root;
  let current = prefix;
  for (const part of target.slice(prefix.length).split(path.sep).filter(Boolean)) {
    current = path.join(current,part);
    let info;
    try { info = fs.lstatSync(current,{throwIfNoEntry:false}); } catch { invalid(); }
    if (!info) { if (current === root || !fs.existsSync(root)) invalid(); break; }
    if (info.isSymbolicLink()) invalid();
    if (current === target) raise('OBSERVATION_OUTPUT_EXISTS','The output directory already exists; observation evidence is never overwritten.');
    if (!info.isDirectory()) invalid();
  }
  let rootInfo;
  try { rootInfo = fs.lstatSync(root); } catch { invalid(); }
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) invalid();
  return target;
}

/** One image, one logical call, one transport attempt; this function does not execute the DSL. */
export async function inspectImage({imagePath,imageId,outDir,archiveRoot=EXPERIMENT_ROOT,modelClient,selection,budget=defaultBudget} = {}) {
  if (!validBudgets.has(budget)) raise('OBSERVATION_BUDGET_INVALID','Use a shared budget created by createObservationBudget.');
  const {image,sha256:imageSha256} = readImage(imagePath,imageId);
  const target = outputPath(outDir,archiveRoot);
  const executionMode = modelClient === undefined ? 'live_provider' : 'test_injected';
  const client = modelClient ?? createLiveClient(budget.timeoutMs);
  const model = selectClientModel(client,selection,executionMode);
  const capture = clientCaptures.get(client);
  if (capture?.inUse) raise('OBSERVATION_CLIENT_BUSY','A recording client may serve only one observation at a time.');
  const privacy = privacyFilter(client.registry);
  const callNumber = budget.reserve();
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.mkdirSync(target);
  if (capture) { capture.inUse=true; capture.generation++; capture.requestBody=null; capture.response=null; }
  const artifactHashes = {};
  const write = (name,value) => {
    const data = `${JSON.stringify(value,null,2)}\n`;
    fs.writeFileSync(path.join(target,name),data,{flag:'wx'});
    artifactHashes[name] = sha256(data);
    return artifactHashes[name];
  };
  const messages = [
    {role:'system',content:OBSERVER_SYSTEM_PROMPT},
    {role:'user',content:[
      {type:'text',text:`Observe imageId=${imageId}. Return every field explicitly. No trusted construction metadata or physical-test evidence is supplied.`},
      {type:'image_url',image_url:{url:image.dataUrl,detail:'high'}},
    ]},
  ];
  const request = {schema:'galaxy-image-observation-request/1',adapterVersion:ADAPTER_VERSION,model,messages,options:{responseFormat:'json_object',maxTokens:3000}};
  const requestHash = write('request.json',request);
  const controller = new AbortController();
  const deadlineAt = Date.now()+budget.timeoutMs;
  const transportBudget = createTransportBudget({maxAttempts:1,deadlineAt,minRemainingMs:1});
  let timer;
  let clientResponse;
  let result;
  let failure;
  const archiveTransport = () => {
    if (capture?.requestBody !== null && capture?.requestBody !== undefined) {
      const body = privacy.scrubText(capture.requestBody);
      write('transport-request.json',{provenance:executionMode,body,sourceSha256:sha256(capture.requestBody),redacted:body !== capture.requestBody});
    }
    if (capture?.response) {
      const original = capture.response.body;
      const body = privacy.scrubText(original);
      return write('raw-provider-response.json',{
        provenance:executionMode === 'live_provider' ? 'provider_http_response' : 'injected_http_response',
        rawHttpAvailable:true,status:capture.response.status,body,sourceSha256:sha256(original),redacted:body !== original,
      });
    }
    if (clientResponse !== undefined) {
      const original = JSON.stringify(clientResponse);
      const response = privacy.scrub(clientResponse);
      return write('raw-provider-response.json',{
        provenance:'injected_client_response',rawHttpAvailable:false,status:null,
        response,sourceSha256:sha256(original),redacted:JSON.stringify(response) !== original,
      });
    }
    return write('raw-provider-response.json',{
      provenance:executionMode === 'live_provider' ? 'provider_transport_error' : 'injected_client_error',
      rawHttpAvailable:false,status:null,body:null,sourceSha256:null,redacted:false,
    });
  };
  try {
    const deadline = new Promise((_,reject) => {
      timer = setTimeout(() => { controller.abort(); reject(fail('OBSERVATION_DEADLINE_EXCEEDED','The observation deadline elapsed.')); },budget.timeoutMs);
    });
    clientResponse = await Promise.race([
      client.chat(messages,[],{
        ...request.options,provider:model.provider,model:model.model,reasoningEffort:model.reasoningEffort,
        signal:controller.signal,transportBudget,logicalCallId:requestHash,
      }),deadline,
    ]);
    if (Date.now() >= deadlineAt || controller.signal.aborted) raise('OBSERVATION_DEADLINE_EXCEEDED','The observation deadline elapsed.');
    const rawHash = archiveTransport();
    write('model-response.json',privacy.scrub(clientResponse));
    if (!plain(clientResponse) || typeof clientResponse.content !== 'string' || clientResponse.content.length > 100000 ||
        !Array.isArray(clientResponse.toolCalls) || clientResponse.toolCalls.length || clientResponse.finishReason !== 'stop') {
      raise('OBSERVATION_RESPONSE_INVALID','The model must return one completed text response without tool calls.');
    }
    if (privacy.scrubText(clientResponse.content) !== clientResponse.content) {
      raise('OBSERVATION_RESPONSE_PRIVACY_INVALID','The response contained provider credentials or endpoint text and cannot become normalized evidence.');
    }
    let parsed;
    try { parsed=parseUniqueJson(clientResponse.content); }
    catch { raise('OBSERVATION_JSON_INVALID','The model response is not a strict JSON object; no repair was attempted.'); }
    const normalized = validateObservationResponse(parsed,{imageId});
    const normalizedHash = write('normalized-response.json',normalized);
    const core = {
      schema:RECORD_SCHEMA,adapterVersion:ADAPTER_VERSION,origin:'model_inference',humanConfirmed:false,reviewStatus:'required',
      image:{imageId,name:image.name,type:image.type,width:image.width,height:image.height,byteLength:image.byteLength,sha256:imageSha256,evidenceHash:image.evidenceHash},
      model,contract:{schema:contract.schema,component:contract.component,sha256:sha256(contractBytes)},
      promptSha256:sha256(OBSERVER_SYSTEM_PROMPT),requestSha256:requestHash,
      rawResponseSha256:rawHash,normalizedResponseSha256:normalizedHash,observations:normalized.observations,
    };
    const recordHash = sha256(stable(core));
    result = freezeDeep({...core,recordHash,evidenceRef:`sha256:${recordHash}`});
    write('observation.json',result);
  } catch (error) {
    failure = typeof error?.code === 'string' && /^OBSERVATION_[A-Z_]+$/.test(error.code)
      ? fail(error.code,privacy.scrubText(String(error.message)))
      : fail('OBSERVATION_MODEL_FAILED','The model call failed; inspect the preserved response artifact.');
    if (!Object.hasOwn(artifactHashes,'raw-provider-response.json')) archiveTransport();
    write('failure.json',{schema:'galaxy-image-observation-failure/1',origin:'model_inference',humanConfirmed:false,reviewStatus:'required',code:failure.code,message:failure.message});
  } finally {
    clearTimeout(timer);
    if (capture) { capture.inUse=false; capture.generation++; }
    write('manifest.json',{
      schema:'galaxy-image-observation-artifacts/1',adapterVersion:ADAPTER_VERSION,imageId,status:failure ? 'failed' : 'valid_unreviewed',
      origin:'model_inference',humanConfirmed:false,reviewStatus:'required',model,
      callNumber,logicalCallLimit:budget.maxCalls,timeoutMs:budget.timeoutMs,
      transport:privacy.scrub(transportBudget.report()),artifactHashes:{...artifactHashes},
      ...(result ? {evidenceRef:result.evidenceRef} : {failureCode:failure?.code ?? 'OBSERVATION_MODEL_FAILED'}),
    });
  }
  if (failure) throw failure;
  return result;
}

