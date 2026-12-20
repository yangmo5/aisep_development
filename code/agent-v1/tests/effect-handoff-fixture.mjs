import {compileCollection, normalizeCollection} from '../server/core/collection-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {materializeCandidate} from '../server/requirements/space/materialize.mjs';
import {retainNumberFormats} from '../server/requirements/space/presentation-effects.mjs';
import {directPresentationBinding} from '../server/requirements/space/hci/direct-release-compiler.mjs';
import {appendSource} from '../server/requirements/space/hci/structural-evolution.mjs';
import {splitInputClauses} from '../server/requirements/space/drafting/draft-schema.mjs';
import {canonicalHash,computeSpecificationHashes} from '../server/requirements/identity.mjs';
import {compileApplicationContractDraft} from '../server/requirements/space/hci/application-contract-compiler.mjs';
import {trustedDefaults,completeContract} from '../server/requirements/space/hci/application-environment-authoring.mjs';
import {applicationLibraryManifest,applicationMigrationManifest,applicationDependencyManifest} from '../server/engine2/application-profile.mjs';
import {buildDevelopmentInput,developmentInputHash,projectReleaseDevelopmentSpecification} from '../server/engine2/requirements-package-adapter.mjs';

const text = '作品目录，登记标题、价格、距离和网址，导出 CSV，点击标题打开网址。';
export const queryId = 'query.collection.list';
export const csv = {id:'effect.download.csv',kind:'download.csv',sourceId:'source.user.1',quote:'导出 CSV',queryId,
  fieldIds:['f1','f2','f3'],version:1,formats:[{fieldId:'f2',kind:'money',scale:2},{fieldId:'f3',kind:'decimal',scale:2}]};
export const link = {id:'effect.navigate.url',kind:'navigate.url',sourceId:'source.user.1',quote:'点击标题打开网址',queryId,
  fieldIds:['f1','f4'],version:1};
export const memberPrice = {fieldId:'f2',label:'会员价',percent:90,rounding:'exact',exported:true};
export function collection(rate,{scale=2,withCsv=true,roundingChange=false}={}){
  const request=withCsv?text:'作品目录，登记标题、价格、距离和网址。';
  const plan = {title:'作品目录',record:'作品',states:[],edit:false,remove:false,
    fields:[{label:'标题',kind:'text'},{label:'价格',kind:'money'},{label:'距离',kind:'decimal',scale},{label:'网址',kind:'text'}]};
  const normalized=normalizeCollection(plan,request);
  retainNumberFormats(request,normalized);
  const {space} = compileDraft(compileCollection(request,normalized));
  // Explicitly omit the URL from the export while keeping it visible on screen.
  if(withCsv)space.presentation.effects=structuredClone([{...csv,formats:[csv.formats[0],{...csv.formats[1],scale}]},link]);
  if(rate){
    const rounding={exact:'',nearest:'，四舍五入到分',truncate:'，截断到分'}[rate.rounding];
    const quote='再加一列会员价，按原价九折'+rounding+(rate.exported?'，导出也带上':'');
    const candidateId='rate-column-'+'b'.repeat(24),sourceId='source.evolution.'+candidateId;
    appendSource(space,{text:quote,interpretations:splitInputClauses(quote).map(()=>({kind:'behavior',objectRefs:[queryId],text:quote}))},candidateId);
    space.base.model.queries.find(q=>q.id===queryId).sourceRefs.push(sourceId);
    space.presentation.effects.push({id:'effect.derive.rate',kind:'derive.rate',version:1,sourceId,quote,
      fieldIds:['f2'],queryId,rate:structuredClone(rate)});
  }
  if(roundingChange){
    const text='会员价四舍五入到分',candidateId='rate-column-'+'a'.repeat(24),sourceId='source.evolution.'+candidateId;
    appendSource(space,{text,interpretations:[{kind:'behavior',objectRefs:[queryId],text}]},candidateId);
    space.base.model.queries.find(q=>q.id===queryId).sourceRefs.push(sourceId);
    // A correction replaces the current declaration, retaining both ledger entries.
    Object.assign(space.presentation.effects.at(-1),{sourceId,quote:text,rate:{...rate,rounding:'nearest'}});
  }
  const {specification:spec} = materializeCandidate(space,{});
  const commands = spec.model.actions, queries = spec.queryModule.queries;
  spec.presentationBindings = [...commands.map(operation=>directPresentationBinding({kind:'command',operation})),
    ...queries.map(operation=>directPresentationBinding({kind:'query',operation}))];
  const scope = {operationIds:[...commands,...queries].map(item=>item.id),objectIds:spec.model.entities.map(item=>item.id)};
  return {space,spec,scope};
}

// Synthetic identities for isolated engineering tests. No review, adoption or publication action.
export function engineeringFixture(spec=collection().spec){
  const ref=item=>({id:item.id,objectHash:canonicalHash(item)});
  const semantics={entities:spec.model.entities.map(ref),
    operations:[...spec.model.actions.map(a=>({...ref(a),kind:'command'})),...spec.queryModule.queries.map(q=>({...ref(q),kind:'query'}))],
    presentationBindings:spec.presentationBindings.map(b=>({...ref(b),targetObjectId:b.targetObjectId}))};
  const context={specification:spec,semantics},defaults=trustedDefaults(context);
  const {contract}=completeContract(compileApplicationContractDraft(context,defaults),context,defaults);
  const implementationHash='a'.repeat(64),{specHash}=computeSpecificationHashes(spec,{implementationHash});
  const source={sourceId:'source.test',baselineId:'test.synthetic',specHash,releaseHash:'b'.repeat(64),
    workingHash:'c'.repeat(64),scopeHash:'d'.repeat(64),sourceSha256:'e'.repeat(64)};
  const profile={schema:contract.profile,contract,source,semantics,contractHash:canonicalHash(contract)};
  profile.libraryManifestHash=canonicalHash(applicationLibraryManifest(profile));
  profile.migrationManifestHash=canonicalHash(applicationMigrationManifest(profile));
  profile.dependencyManifestHash=canonicalHash(applicationDependencyManifest(profile));
  profile.profileHash=canonicalHash(profile);
  return {profile,specification:spec,implementationHash};
}

export function taskFixture(spec=collection().spec){
  const {profile,specification,implementationHash}=engineeringFixture(spec);
  const {specHash,releaseHash,baselineId,workingHash}=profile.source;
  const scope={objectIds:spec.model.entities.map(i=>i.id),operationIds:profile.semantics.operations.map(i=>i.id)};
  const {presentationEffects}=projectReleaseDevelopmentSpecification(spec,scope);
  const input=buildDevelopmentInput({consumedPackage:{schema:'aisep-requirements-consumer-view/2',ok:true,code:'PACKAGE_READY',
    readiness:{valid:true,snapshotReady:true,currentReady:true,requirementsReady:true,ready:true},
    handoff:{allowed:true,readOnly:true,implementationVerification:'pending',businessAcceptance:false},
    package:{schema:'aisep-requirements-package/4',specHash},verifiedPins:{specHash,implementationHash,workingHash},
    entities:spec.model.entities,actions:spec.model.actions,queries:spec.queryModule.queries}});
  Object.assign(input.packageIdentity,{releaseHash,baselineId});
  input.applicationProfile=profile;
  input.authority.applicationSourceSha256=profile.source.sourceSha256;
  input.presentationEffects=presentationEffects;
  input.authority.presentationEffectsHash=canonicalHash(presentationEffects);
  input.tasks.find(t=>t.kind==='queries').presentationEffectIds=presentationEffects.map(e=>e.id);
  input.inputHash=developmentInputHash(input);
  return {developmentInput:input,specification,profile};
}
