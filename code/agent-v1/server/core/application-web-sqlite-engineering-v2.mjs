// Distinct maintained entry: config-free observations are available only for
// the explicitly adopted v2 contract. Legacy sources require trusted config.
import {APPLICATION_PROFILE_SCHEMA_V2} from '../engine2/application-profile.mjs';
import {runApplicationVerification as run,verifyApplicationVerificationEvidence as verify} from './application-web-sqlite-engineering.mjs';

const profileError=()=>Object.assign(new Error('The default engineering suite requires the explicitly adopted version 2 application contract.'),{code:'APPLICATION_ENGINEERING_PROFILE_REQUIRED'});
export async function runApplicationVerification(options){
  if(options?.profile?.schema!==APPLICATION_PROFILE_SCHEMA_V2)throw profileError();
  return run(options);
}
export async function verifyApplicationVerificationEvidence(options){
  if(options?.profile?.schema!==APPLICATION_PROFILE_SCHEMA_V2){const error=profileError();return {ok:false,reasons:[{code:error.code,message:error.message}]};}
  return verify(options);
}
