import {canonicalHash} from '../../../identity-core.mjs';
import {parseStrictWorkflowJson} from './contracts.mjs';

const escape = key => String(key).replaceAll('~','~0').replaceAll('/','~1');
const object = value => value !== null && typeof value === 'object';

/** Compare the exact rejected JSON; never patch, salvage or rebind model output. */
export function checkModelingRepairScope({previousContent, repaired, diagnostics=[]}={}) {
  let before;
  try {before=parseStrictWorkflowJson(previousContent);} catch {
    // Ambiguous/truncated output cannot be a trustworthy preservation baseline.
    // The complete replacement still has to pass its parser and native gates.
    return {valid:true,baseline:'unavailable',diagnostics:[]};
  }
  const allowed=diagnostics.map(item=>item.path).filter(path=>typeof path==='string' && (path===''||path.startsWith('/')));
  const changes=[];
  function visit(left,right,path) {
    if(canonicalHash(left)===canonicalHash(right))return;
    if(object(left)&&object(right)&&Array.isArray(left)===Array.isArray(right)) {
      const keys=new Set([...Object.keys(left),...Object.keys(right)]);
      for(const key of keys) {
        const at=`${path}/${escape(key)}`;
        if(!Object.hasOwn(left,key)||!Object.hasOwn(right,key))changes.push(at);
        else visit(left[key],right[key],at);
      }
    } else changes.push(path);
  }
  visit(before,repaired,'');
  const invalid=changes.filter(path=>!allowed.some(base=>base===''||path===base||path.startsWith(base+'/')));
  return {valid:invalid.length===0,baseline:'strict-json',diagnostics:invalid.slice(0,16).map(path=>({
    code:'MODELING_REPAIR_SCOPE_VIOLATION',path,
    message:'A local repair changed content outside the diagnosed JSON paths. Preserve all unrelated rejected content exactly.',
  }))};
}
