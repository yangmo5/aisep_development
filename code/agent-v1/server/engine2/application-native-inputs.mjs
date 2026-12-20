// Protected executable input derived only from a verified, adopted Space release.
// Independent scenarios and their initial/expected values are never runtime seeds.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {canonicalHash,buildSpecIdentity,computeSpecificationHashesForImplementation} from '../requirements/identity-core.mjs';
import {verifyRequirementsRelease} from '../requirements/space/requirements-release.mjs';
import {candidateDefaults} from '../requirements/space/materialize.mjs';
import {validateRequirementSpecification} from '../requirements/specification.mjs';
import {requirementSymbols} from '../requirements/model.mjs';
import {evaluateExpressionV2} from '../requirements/value-language-v2.mjs';
import {createExecutionBudget} from '../requirements/execution-budget.mjs';

export const APPLICATION_NATIVE_INPUTS_SCHEMA = 'aisep-application-native-inputs/1';
export const APPLICATION_NATIVE_PACKAGE_PATHS = Object.freeze(['native/specification.json','native/initial-world.json','native/manifest.json']);
const HASH = /^[a-f0-9]{64}$/u;
const hash = value => typeof value === 'string' && HASH.test(value);
const fail = (code,message,diagnostics=[]) => {throw Object.assign(new Error(message),{code,diagnostics});};
const requireThat = (value,code,message,diagnostics) => {if(!value)fail(code,message,diagnostics);};
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const ids = value => Array.isArray(value) && value.every(id => typeof id === 'string') && new Set(value).size === value.length;
const algorithmHash = () => createHash('sha256').update(fs.readFileSync(new URL(import.meta.url))).digest('hex');

export function projectReleaseExecutableSemanticInput({bundle,expectedHash,expectedBaselineId,runtime}={}) {
  requireThat(plain(runtime) && Object.keys(runtime).length === 4 && runtime.id === 'native-runtime'
    && typeof runtime.version === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/u.test(runtime.version)
    && hash(runtime.manifestHash) && runtime.mount === 'vendor/native-runtime',
  'APPLICATION_NATIVE_RUNTIME_INVALID','Select the exact maintained native-runtime publication and its fixed mount.');
  requireThat(hash(expectedHash) && typeof expectedBaselineId === 'string','APPLICATION_NATIVE_RELEASE_INVALID',
    'Executable native inputs require independently pinned release and baseline identities.');
  const verified = verifyRequirementsRelease(bundle,{expectedHash,expectedBaselineId});
  requireThat(verified.valid && bundle.confirmation.acceptedBy === 'user','APPLICATION_NATIVE_RELEASE_INVALID',
    'Executable native inputs require the exact verified human-confirmed release.',verified.blockers);
  const original = bundle.packageV4.specification, scope = bundle.scope;
  const implementationHash = bundle.packageV4.pins.implementationHash;
  requireThat(hash(implementationHash) && ids(scope.objectIds) && ids(scope.operationIds) && scope.operationIds.length,
    'APPLICATION_NATIVE_SCOPE_INVALID','The release must provide a finite executable scope and implementation pin.');
  const included = new Set(scope.objectIds), operations = new Set(scope.operationIds);
  const knownOperations = new Set([...original.model.actions,...(original.queryModule?.queries??[])].map(item=>item.id));
  requireThat([...operations].every(id=>included.has(id)&&knownOperations.has(id)),
    'APPLICATION_NATIVE_SCOPE_INVALID','Every selected native operation must belong to the verified release scope.');
  const model = {...structuredClone(original.model),presentation:{}};
  for(const key of ['goals','terms','roles','entities','constraints']) model[key] = model[key].filter(item=>included.has(item.id));
  model.actions = model.actions.filter(item=>operations.has(item.id));
  // Acceptance and engineering measurements remain in the separately governed
  // implementation context. They carry no executable command/query authority.
  for(const key of ['qualities','questions','acceptance','scenarios'])model[key]=[];
  for(const entity of model.entities)requireThat(entity.fields.every(field=>included.has(field.id)),
    'APPLICATION_NATIVE_SCOPE_INCOMPLETE','A selected entity requires all of its scoped state fields.');
  const entities = new Set(model.entities.map(item=>item.id));
  requireThat(original.model.constraints.filter(item=>entities.has(item.entityId)).every(item=>included.has(item.id)),
    'APPLICATION_NATIVE_SCOPE_INCOMPLETE','All invariants on selected entities must remain in the executable scope.');
  const queryModule = original.queryModule ? {...structuredClone(original.queryModule),
    queries:structuredClone(original.queryModule.queries.filter(item=>operations.has(item.id)))} : null;
  const sourceIds = new Set();
  const collect = value => {
    if(!value||typeof value!=='object')return;
    if(value.op==='literal')return;
    for(const [key,item]of Object.entries(value)) {
      if(key==='sourceRefs')for(const id of item)sourceIds.add(id);
      else collect(item);
    }
  };
  for(const key of ['goals','terms','roles','entities','actions','constraints'])collect(model[key]);
  collect(queryModule);
  model.sources = model.sources.filter(item=>sourceIds.has(item.id));
  const specification = {schema:original.schema,model,queryModule:queryModule?.queries.length?queryModule:null,
    semanticPlans:[],scenarios:[],presentationBindings:[],qualityMeasurements:[],
    provenance:{schema:'aisep-rdl-provenance/1',obligations:null,interpretations:[],sourceRelations:[]}};
  const checked = validateRequirementSpecification(specification);
  requireThat(checked.valid,'APPLICATION_NATIVE_SCOPE_INCOMPLETE',
    'The exact scoped executable closure must pass native model and query validation.',checked.diagnostics);
  const defaults = candidateDefaults(bundle.space,{assignment:bundle.candidate.assignment,model:original.model});
  const fields = model.entities.flatMap(entity=>entity.fields);
  requireThat(fields.every(field=>Object.hasOwn(defaults,field.id)),'APPLICATION_NATIVE_SEED_REQUIRED',
    'Every runtime field needs an explicit adopted default; acceptance fixtures cannot supply missing initial values.');
  const initialWorld = Object.fromEntries(fields.map(field=>[field.id,structuredClone(defaults[field.id])]));
  const budget = createExecutionBudget();
  const symbols = requirementSymbols(model), values = Object.fromEntries(Object.entries(initialWorld)
    .map(([id,value])=>[id,value===null?{kind:'null'}:{kind:'known',value}]));
  for(const field of fields) {
    const result=evaluateExpressionV2({op:'field',id:field.id},{symbols,values,budget});
    requireThat(result.kind!=='blocked'&&(result.value?.kind==='known'||(result.value?.kind==='null'&&field.nullable)),'APPLICATION_NATIVE_SEED_INVALID',
      'An adopted default does not satisfy its declared native state type.',result.diagnostics);
  }
  for(const constraint of model.constraints) {
    const result=evaluateExpressionV2(constraint.condition,{symbols,values,budget});
    requireThat(result.kind!=='blocked'&&result.value?.kind==='known'&&result.value.value===true,
      'APPLICATION_NATIVE_SEED_INVALID','Adopted defaults must satisfy every scoped invariant within the shared execution budget.',result.diagnostics);
  }
  const specIdentity = buildSpecIdentity(computeSpecificationHashesForImplementation(specification,implementationHash));
  const manifest = {schema:APPLICATION_NATIVE_INPUTS_SCHEMA,
    derivation:{id:'release-scoped-native-inputs',version:'1',algorithmHash:algorithmHash()},
    source:{releaseHash:expectedHash,baselineId:expectedBaselineId,specHash:bundle.packageV4.pins.specHash,
      implementationHash,scopeHash:canonicalHash(scope),defaultsHash:canonicalHash(defaults)},
    runtime:structuredClone(runtime),specIdentity,
    specificationHash:canonicalHash(specification),initialWorldHash:canonicalHash(initialWorld)};
  return {schema:APPLICATION_NATIVE_INPUTS_SCHEMA,specification,initialWorld,specIdentity,manifest,manifestHash:canonicalHash(manifest)};
}

/** Called only after the server resolves the adopted dependency publications. */
export function applicationNativeInputPackage({bundle,profile,dependencies}={}) {
  const pin = profile?.contract?.dependencies?.find(item=>item.id==='native-runtime');
  if(!pin)return null;
  const publication=dependencies?.publications?.find(item=>item.id===pin.id&&item.version===pin.version
    &&item.manifestHash===pin.manifestHash&&item.mount===pin.mount);
  const nativeEntries=['requirements/simulator.mjs','requirements/query-executor.mjs','requirements/execution-budget.mjs'];
  requireThat(publication&&nativeEntries.every(name=>publication.manifest?.entryPoints?.includes(name)
    &&publication.manifest?.files?.some(file=>file.path===name&&file.role==='module')),
  'APPLICATION_NATIVE_RUNTIME_INVALID','The selected native runtime needs trusted publication resolution.');
  requireThat(APPLICATION_NATIVE_PACKAGE_PATHS.every(name=>profile.contract.package.files.includes(name)),
    'APPLICATION_NATIVE_PACKAGE_REQUIRED','Adopt all three fixed native specification, initial-world and manifest package paths.');
  const native = projectReleaseExecutableSemanticInput({bundle,expectedHash:profile.source.releaseHash,
    expectedBaselineId:profile.source.baselineId,runtime:pin});
  const files = [native.specification,native.initialWorld,native.manifest].map((value,index)=>{
    const content=Buffer.from(JSON.stringify(value)+'\n');
    requireThat(content.length<=2*1024*1024,'APPLICATION_NATIVE_INPUT_TOO_LARGE',
      'Protected native JSON must fit the existing two MiB workspace file limit.');
    return {path:APPLICATION_NATIVE_PACKAGE_PATHS[index],sha256:createHash('sha256').update(content).digest('hex'),bytes:content.length,content};
  });
  return {manifestHash:native.manifestHash,manifest:native.manifest,files};
}
