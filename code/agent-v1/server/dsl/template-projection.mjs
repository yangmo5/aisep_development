import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createTemplateStore} from './template-store.mjs';
import {selectTemplatePacks,instantiateTemplatePacks} from './templates.mjs';
import {hash} from './hash.mjs';
const defaultRoot=fileURLToPath(new URL('../../../software_engineering_templates/',import.meta.url));
export function consumeCandidateTemplates(domain,{root=defaultRoot,baseline=null,runRef=null,profileConfig}={}){
 const config=profileConfig?structuredClone(profileConfig):JSON.parse(fs.readFileSync(path.join(root,'profiles','quotation-fixture-v1.json'),'utf8'));
 const registry=createTemplateStore({root}).loadRegistry();
 const parameters={...config.parameters,...(runRef?{releaseEvidence:[runRef]}:{})};
 const selected=selectTemplatePacks(config.profile,registry,config.lock);
 const consumed=instantiateTemplatePacks(selected.selected,{profile:config.profile,domain,parameters,baseline});
 return {domainHash:hash(domain),profile:config.profile,lock:config.lock,selected:selected.selected.map(({id,version,bundleHash,reason})=>({id,version,bundleHash,reason})),excluded:selected.excluded,...consumed,diagnostics:[...registry.diagnostics,...selected.diagnostics,...consumed.diagnostics]};
}
