import {hashBytes,hash} from '../hash.mjs';
import {hashArtifactContent} from './schema.mjs';

/** Synthetic arithmetic fixtures demonstrate engineering checks, never business-policy adoption. */
export function createProcessFixture(kind='quotation'){
  if(!['quotation','inventory'].includes(kind))throw new TypeError('Unknown process fixture profile');
  const calls=[],sourceType=`${kind}.source/1`,normalizedType=`${kind}.normalized/1`,checkedType=`${kind}.checked/1`;
  const content=kind==='quotation'?{quoteId:'Q-fixture',lineItems:[{sku:'SKU-A',quantity:2,unitPriceCents:1500}]}:{sku:'SKU-A',opening:10,movements:[{delta:3},{delta:-2}]};
  const inputArtifact={id:'source',type:sourceType,contentHash:hashArtifactContent(content),content};
  const normalize=async({inputs})=>{
    calls.push({checker:'normalize',inputHash:inputs.source.contentHash});const source=inputs.source.content;
    const normalized=kind==='quotation'?{...source,totalCents:source.lineItems.reduce((n,line)=>n+line.quantity*line.unitPriceCents,0)}:{...source,quantity:source.opening+source.movements.reduce((n,movement)=>n+movement.delta,0)};
    return{status:'completed',outputs:{normalized:{type:normalizedType,content:normalized,contentHash:hashArtifactContent(normalized)}},observation:{kind,sourceHash:inputs.source.contentHash,calculation:'actual integer arithmetic'}};
  };
  const verify=async({inputs})=>{
    calls.push({checker:'verify',inputHash:inputs.document.contentHash});const value=inputs.document.content;
    const valid=kind==='quotation'?Number.isSafeInteger(value.totalCents)&&value.totalCents===value.lineItems.reduce((n,line)=>n+line.quantity*line.unitPriceCents,0):Number.isSafeInteger(value.quantity)&&value.quantity===value.opening+value.movements.reduce((n,movement)=>n+movement.delta,0);
    const checked={kind,valid,observedHash:inputs.document.contentHash};return{status:valid?'completed':'failed',outputs:valid?{checked:{type:checkedType,content:checked,contentHash:hashArtifactContent(checked)}}:{},observation:{kind,valid,observedHash:inputs.document.contentHash}};
  };
  const capabilityRef={id:`cap.${kind}.fixture-check`,version:'1'},record=(run,inputs,outputs)=>({version:'1',implementationHash:hash({content:{kind,source:run.toString()}}),inputs,outputs,capabilityRef,run});
  const checkers=new Map([[`checker.${kind}.normalize`,record(normalize,{source:sourceType},{normalized:normalizedType})],[`checker.${kind}.verify`,record(verify,{document:normalizedType},{checked:checkedType})]]);
  const sourcePin={id:`source.${kind}.fixture`,revision:1,contentHash:inputArtifact.contentHash,artifactRef:`fixture:process/${kind}/source`};
  const clauseText='Synthetic technical fixture: calculate declared integer summary, then independently check its arithmetic.';
  const clause={id:`clause.${kind}.arithmetic`,templateId:`template.${kind}.fixture`,version:'1',releaseHash:hashBytes(`fixture process template ${kind}/1`),clauseId:'arithmetic',clauseHash:hashBytes(clauseText),artifactRef:`fixture:process/${kind}/template#arithmetic`};
  const task=(suffix,inputs,outputs,dependsOn=[])=>{const id=`checker.${kind}.${suffix}`,registered=checkers.get(id);return{id:`task.${kind}.${suffix}`,label:`Fixture ${kind} ${suffix}`,automation:'automatic',dependsOn,inputs,outputs,checkerRef:{id,version:registered.version,implementationHash:registered.implementationHash},capabilityRef:structuredClone(capabilityRef),templateClauseRefs:[clause.id],sourceRefs:[sourcePin.id]};};
  const process={schema:'aisep-process-ir/1',id:`process.${kind}.fixture`,revision:1,executionPolicy:'fixture_only',projectProfile:{id:`profile.${kind}.fixture`,kind,parameters:{synthetic:true,adoption:'none'},sourcePins:[sourcePin]},templateClauseRefs:[clause],inputs:[{id:'source',type:sourceType}],tasks:[task('normalize',[{name:'source',type:sourceType,source:{kind:'external',artifactId:'source'}}],[{id:'normalized',type:normalizedType}]),task('verify',[{name:'document',type:normalizedType,source:{kind:'task',taskId:`task.${kind}.normalize`,outputId:'normalized'}}],[{id:'checked',type:checkedType}],[`task.${kind}.normalize`])]};
  const inputArtifacts=new Map([['source',inputArtifact]]);return{process,checkers,capabilities:new Map([[capabilityRef.id,{version:'1'}]]),inputArtifacts,availableInputs:inputArtifacts,calls};
}
