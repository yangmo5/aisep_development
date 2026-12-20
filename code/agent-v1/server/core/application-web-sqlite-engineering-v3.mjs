// Versioned metadata is an explicit contract, not passing IO/business evidence.
import {APPLICATION_PROFILE_SCHEMA_V3} from '../engine2/application-profile.mjs';
import {runApplicationVerification as run,verifyApplicationVerificationEvidence as verify} from './application-web-sqlite-engineering.mjs';

const profileError=()=>Object.assign(new Error('This engineering suite requires the explicitly adopted version 3 application contract.'),{code:'APPLICATION_ENGINEERING_PROFILE_REQUIRED'});
export async function runApplicationVerification(options){
  if(options?.profile?.schema!==APPLICATION_PROFILE_SCHEMA_V3)throw profileError();
  return run(options);
}
export async function verifyApplicationVerificationEvidence(options){
  if(options?.profile?.schema!==APPLICATION_PROFILE_SCHEMA_V3){const error=profileError();return {ok:false,reasons:[{code:error.code,message:error.message}]};}
  return verify(options);
}
