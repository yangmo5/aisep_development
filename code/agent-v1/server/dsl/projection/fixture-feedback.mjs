// A replayable synthetic interpretation source, never a user statement or adoption decision.
import {hash,hashBytes} from '../hash.mjs';
export const FIXTURE_FEEDBACK_SCHEMA='aisep-synthetic-fixture-feedback/1';
export function fixtureFeedbackSource({id,version,text}){
 if(typeof id!=='string'||!/^source\.fixture-feedback\.[A-Za-z0-9._:-]{1,80}$/.test(id)||typeof version!=='string'||!version.trim()||version.length>80||typeof text!=='string'||!text.trim()||text.length>4096)throw new TypeError('PATCH_VALUE_INVALID: bounded synthetic feedback identity, version and text required');
 const content={schema:FIXTURE_FEEDBACK_SCHEMA,version,text,authority:'fixture_only',formalPolicyAdopted:false};
 const bytes=Buffer.from(JSON.stringify(content),'utf8');
 return {id,kind:'model_inferred',artifactRef:`candidate:fixture-feedback/${id}/${version}`,contentHash:hashBytes(bytes),span:{startByte:0,endByte:bytes.length},annotations:{syntheticFixtureFeedback:content}};
}
export function isFixtureFeedbackSource(source){
 try{
  const content=source.annotations?.syntheticFixtureFeedback;
  return content?.schema===FIXTURE_FEEDBACK_SCHEMA&&hash(source)===hash(fixtureFeedbackSource({id:source.id,version:content.version,text:content.text}));
 }catch{return false;}
}
