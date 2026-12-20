// Trusted preload for the isolated, single-file generated Mechanical CLI.
// This import boundary complements Node's file/process permissions; it is not a
// substitute for reviewing generated code or an operating-system sandbox.
import {registerHooks} from 'node:module';

const allowed=new Set(['fs','fs/promises','path','path/posix','path/win32','url','crypto','util','util/types','assert','assert/strict','buffer','process','string_decoder']);
const entry=process.env.AISEP_GENERATED_ENTRY_URL;
registerHooks({resolve(specifier,context,nextResolve){
 const name=specifier.startsWith('node:')?specifier.slice(5):specifier;
 if(allowed.has(name)||specifier===entry)return nextResolve(specifier,context);
 throw Object.assign(new Error('The generated Mechanical CLI must be self-contained and use only approved Node builtins.'),{code:'GENERATED_IMPORT_REJECTED'});
}});
