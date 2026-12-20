import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {canonicalHash} from '../../requirements/identity.mjs';

const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
const ledger=JSON.parse(readFileSync(new URL('./ecoatm-source-ledger.json',import.meta.url),'utf8'));
export const ECOATM_STANDARD=freeze(ledger.standard);
export const ECOATM_SOURCE_DESCRIPTORS=freeze(ledger.sources);
export const ECOATM_POLICIES=freeze(ledger.policies);
export const COMPONENTS=freeze(['power','lcd','mechanical']);
export const CHECK_IDS=freeze(COMPONENTS.map(component=>'ecoatm.'+component));
// This table validates a generated assembly result; the platform does not
// substitute it for the required generated classifier adapter.
export const ALPHA_SOURCE_TABLE=freeze({YYY:'A',YYN:'E',YNY:'C',YNN:'G',NYY:'B',NNY:'D',NYN:'F',NNN:'H'});
const statuses=['present','absent','unknown','contradictory'];
export const OBSERVATION_ENUMS=freeze({
 power:{charger_status:['connected','not_connected','unknown','contradictory'],vibration_status:statuses,sound_status:statuses,lights_status:statuses,lcd_illumination_status:statuses,computer_detection_status:statuses,full_boot_status:['completed','not_completed','unknown','contradictory']},
 lcd:{lcd_illumination_status:['illuminated','not_illuminated','unknown','contradictory'],visual_test_status:['completed_with_reference','not_completed','reference_unverified','unknown','contradictory'],largest_defect_relation:['none','smaller','equal','larger','unknown','contradictory'],moderate_defect_count:['zero','one','two','three','four_or_more','unknown','contradictory'],pink_hue_status:statuses,burn_in_status:statuses,yellowing_edges_status:statuses,available_screen_status:['normal','boot_logo','recovery','unknown','contradictory']},
 mechanical:{front_glass:['intact','edge_chips','cracked','unknown','contradictory'],back_glass:['intact','edge_chips','cracked_fixed','cracked_removable','not_applicable','unknown','contradictory'],camera_lens:['intact','cracked','unknown','contradictory'],visible_bend:statuses,housing:['secure','paint_delamination_only','separated_sim_tool_fits','gap_unmeasured','unknown','contradictory'],button_missing:statuses,powers_on:['yes','no','unknown','contradictory'],lcd_illuminates:['yes','no','unknown','contradictory'],lcd_category:['Y','N','unknown','contradictory']}
});
export const COMPONENT_SOURCE_PAGES=freeze({power:[4],lcd:[5,6,7],mechanical:[8,9],alpha:[3]});
export function sourceRefsFor(component){return ECOATM_SOURCE_DESCRIPTORS.filter(source=>COMPONENT_SOURCE_PAGES[component]?.includes(source.pdfPage)).map(source=>`${source.id}@sha256:${source.fileSha256}#pdf-page=${source.pdfPage}`);}
export function validateSourceLedger(sources=ECOATM_SOURCE_DESCRIPTORS){
 const bad=()=>{throw Object.assign(new Error('Source clauses must match the exact hashed original page text and document identity.'),{code:'SOURCE_LEDGER_INVALID'});};
 if(!Array.isArray(sources)||sources.length!==7)bad();
 for(let index=0;index<sources.length;index++){
  const source=sources[index];
  if(source.standardId!=='ecoatm'||source.fileSha256!==ECOATM_STANDARD.fileSha256||source.pdfPage!==index+3||typeof source.text!=='string'||source.textSha256!==createHash('sha256').update(source.text).digest('hex')||!Array.isArray(source.clauses)||!source.clauses.length)bad();
  for(const clause of source.clauses)if(!Number.isSafeInteger(clause.start)||!Number.isSafeInteger(clause.end)||clause.start<0||clause.end<=clause.start||source.text.slice(clause.start,clause.end)!==clause.text||!clause.objectRefs?.length)bad();
 }
 return {ok:true,sourceHash:canonicalHash(sources)};
}
validateSourceLedger();
