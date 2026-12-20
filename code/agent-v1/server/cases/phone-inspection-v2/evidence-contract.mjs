import {COMPONENTS,OBSERVATION_ENUMS} from './standard-contract.mjs';

export const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
export const text=(value,max=4000)=>typeof value==='string'&&value.trim().length>0&&value.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value);
export const safeId=value=>text(value,180)&&/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value)&&!value.split(/[.:-]/u).some(part=>['__proto__','prototype','constructor'].includes(part));
export const fail=(code,message)=>Object.assign(new Error(message),{code});
export function jsonData(value){
 const active=new Set();
 const visit=item=>{
  if(item===null||typeof item==='string'||typeof item==='boolean'||typeof item==='number'&&Number.isFinite(item))return;
  if((!plain(item)&&!Array.isArray(item))||active.has(item)||Object.getOwnPropertySymbols(item).length)throw fail('JSON_DATA_INVALID','Only finite acyclic plain JSON data is supported.');
  active.add(item);
  const descriptors=Object.getOwnPropertyDescriptors(item),keys=Object.keys(descriptors).filter(key=>!Array.isArray(item)||key!=='length');
  if(Array.isArray(item)&&(keys.length!==item.length||keys.some((key,index)=>key!==String(index))))throw fail('JSON_DATA_INVALID','Arrays must be dense plain JSON lists.');
  for(const key of keys){const descriptor=descriptors[key];if(['__proto__','prototype','constructor'].includes(key)||!descriptor.enumerable||!Object.hasOwn(descriptor,'value'))throw fail('JSON_DATA_INVALID','Unsupported JSON property.');visit(descriptor.value);}
  active.delete(item);
 };visit(value);return JSON.parse(JSON.stringify(value));
}
export function validateObservations(component,value){
 const enums=OBSERVATION_ENUMS[component];
 if(!enums||!plain(value)||Object.keys(value).length!==Object.keys(enums).length||Object.entries(enums).some(([key,allowed])=>!Object.hasOwn(value,key)||!allowed.includes(value[key])))throw fail('OBSERVATIONS_INVALID','Supply every declared component observation using its exact supported status.');
 return jsonData(value);
}
const methods={power:'charger_test',lcd:'lcd_visual_test',mechanical:'mechanical_visual_test'};
export function validateAcquisition(value={},context={}){
 const input=jsonData(value);
 if(!context.operator||context.operator.role!=='human'||!text(context.operator.id,180))throw fail('HUMAN_OPERATOR_REQUIRED','An authenticated human acquisition operator is required.');
 if(!COMPONENTS.includes(input.component))throw fail('COMPONENT_INVALID','Choose power, lcd or mechanical.');
 const observations=validateObservations(input.component,input.observations),provenance=input.provenance;
 const keys=['method','observedAt','sessionId','toolId','toolKind'];
 if(!plain(provenance)||Object.keys(provenance).some(key=>!keys.includes(key))||!safeId(provenance.sessionId)||!text(provenance.observedAt,40)||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/u.test(provenance.observedAt)||!Number.isFinite(Date.parse(provenance.observedAt))||Date.parse(provenance.observedAt)>Date.now()+300000)throw fail('PROVENANCE_INVALID','Supply the actual UTC acquisition time and a shared acquisition session; operator identity is established by the server.');
 if(provenance.method!==methods[input.component])throw fail('EVIDENCE_METHOD_INVALID','Component acquisition requires its declared physical test method.');
 for(const key of ['toolId','toolKind'])if(provenance[key]!==undefined&&(typeof provenance[key]!=='string'||provenance[key].length>180))throw fail('PROVENANCE_INVALID','Tool identifiers must be bounded text.');
 if(input.component==='power'&&observations.charger_status==='connected'&&!text(provenance.toolId,180))throw fail('PHYSICAL_TOOL_REQUIRED','Identify the actual charger used for the connected charging test.');
 if(input.component==='lcd'&&observations.visual_test_status==='completed_with_reference'&&['smaller','equal','larger'].includes(observations.largest_defect_relation)&&(provenance.toolKind!=='pinky_tool'||!text(provenance.toolId,180)))throw fail('PHYSICAL_TOOL_REQUIRED','Size-classed LCD defects require the actual physical Pinky Tool and its identifier.');
 if(input.component==='mechanical'&&['secure','separated_sim_tool_fits'].includes(observations.housing)&&(provenance.toolKind!=='sim_tool'||!text(provenance.toolId,180)))throw fail('PHYSICAL_TOOL_REQUIRED','This housing fit observation requires the actual SIM tool and its identifier.');
 const imageIds=input.imageIds??[];
 if(!Array.isArray(imageIds)||imageIds.length>20||!imageIds.every(safeId)||new Set(imageIds).size!==imageIds.length)throw fail('IMAGE_REFERENCES_INVALID','Image references must be unique saved image identifiers.');
 const note=input.note??'';if(typeof note!=='string'||note.length>4000||note.includes('\0'))throw fail('NOTE_INVALID','The original note must be text of at most 4000 characters.');
 return {component:input.component,observations,provenance:{...provenance,observedAt:new Date(provenance.observedAt).toISOString(),operator:{id:context.operator.id,role:'human',...(text(context.operator.label,180)?{label:context.operator.label}:{})}},imageIds:[...imageIds],note};
}

/** Strict session matching is an operational policy, not an ecoATM timing rule. */
export function assessEvidenceCompatibility(records){
 const reasons=[];
 if(!Array.isArray(records)||records.length!==3||COMPONENTS.some(component=>records.filter(record=>record.component===component).length!==1))return {ok:false,policy:'same-acquisition-session/1',reasons:['missing_component_evidence']};
 if(new Set(records.map(record=>record.provenance?.sessionId)).size!==1||!records.every(record=>safeId(record.provenance?.sessionId)))reasons.push('different_acquisition_sessions');
 const identities=records.map(record=>record.inspectionId).filter(Boolean),devices=records.map(record=>record.deviceId).filter(Boolean);
 if(new Set(identities).size>1||new Set(devices).size>1)reasons.push('different_device_or_inspection');
 const by=Object.fromEntries(records.map(record=>[record.component,record.observations])),p=by.power,l=by.lcd,m=by.mechanical;
 if(p.lcd_illumination_status==='absent'&&l.lcd_illumination_status==='illuminated'||p.lcd_illumination_status==='present'&&l.lcd_illumination_status==='not_illuminated')reasons.push('incompatible_lcd_illumination');
 if(m.lcd_illuminates==='yes'&&l.lcd_illumination_status==='not_illuminated'||m.lcd_illuminates==='no'&&l.lcd_illumination_status==='illuminated')reasons.push('incompatible_mechanical_lcd_illumination');
 if(p.full_boot_status==='completed'&&m.powers_on==='no')reasons.push('incompatible_actual_power_on');
 if(p.charger_status==='connected'&&['vibration_status','sound_status','lights_status','lcd_illumination_status','computer_detection_status'].every(key=>p[key]==='absent')&&(l.lcd_illumination_status==='illuminated'||m.powers_on==='yes'||p.full_boot_status==='completed'))reasons.push('incompatible_power_test');
 return {ok:reasons.length===0,policy:'same-acquisition-session/1',sessionId:records[0].provenance?.sessionId??null,reasons};
}
