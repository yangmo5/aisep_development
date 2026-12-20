// Literal engineering expectations. No rule evaluator constructs expected values.
export const FULLCASE_REASONS = Object.freeze({
 power:{positive:'Y: charger connected and at least one listed sign present',negative:'N: charger connected and all five listed signs explicitly absent',unknown:'unknown: insufficient evidence',contradiction:'unknown: contradictory observation status'},
 lcd:{positive:'Y: no defects, or moderate defects smaller than the Pinky Tool within the allowance of three.',negative:'N: a severe defect larger than the Pinky Tool or four or more moderate defects (explicit source threshold).',dark:'N: the LCD does not illuminate (explicit source criterion).',contradiction:'Unknown: at least one observation is contradictory (conservative policy).',inventory:'Unknown: focal defect inventory is incompatible (none with a positive moderate count, or smaller with zero).',prerequisite:'Unknown: requires an illuminated screen and a completed visual test with the prescribed physical reference.',unknown:'Unknown: remaining combination, including equality without a decisive N criterion.'},
 mechanical:{positive:'Front and back glass acceptable, housing secure or paint delamination only, button present, and bend criterion passed.',negative:'A decisive mechanical defect is present: front-glass crack, applicable fixed-back-glass crack, SIM-tool housing separation, or missing button.',bend:'Visible bend is present and an explicit power, LCD illumination, or LCD category N proves the source bend exemption unavailable.',contradiction:'A contradictory status was supplied; conservative contradiction policy defers to unknown.',unknown:'Evidence is incomplete or the bend exemption is not established; experimental deferral to unknown.'},
});
const controls={
 power:{charger_status:'connected',vibration_status:'present',sound_status:'absent',lights_status:'absent',lcd_illumination_status:'absent',computer_detection_status:'absent',full_boot_status:'not_completed'},
 lcd:{lcd_illumination_status:'illuminated',visual_test_status:'completed_with_reference',largest_defect_relation:'none',moderate_defect_count:'zero',pink_hue_status:'absent',burn_in_status:'absent',yellowing_edges_status:'absent',available_screen_status:'normal'},
 mechanical:{front_glass:'intact',back_glass:'intact',camera_lens:'intact',visible_bend:'absent',housing:'secure',button_missing:'absent',powers_on:'yes',lcd_illuminates:'yes',lcd_category:'Y'},
 alpha:{power:'Y',lcd:'Y',mechanical:'Y'},
};
export function independentFullcaseVectors(){
 const records=[];
 const add=(component,id,overrides,result,reason)=>records.push({component,id,input:{...controls[component],...overrides},result,reason});
 add('power','any-sign-with-incomplete-boot',{},'Y',FULLCASE_REASONS.power.positive);
 add('power','all-five-explicitly-absent',{vibration_status:'absent'},'N',FULLCASE_REASONS.power.negative);
 add('power','charger-not-connected',{charger_status:'not_connected'},'unknown',FULLCASE_REASONS.power.unknown);
 add('power','contradictory-sign',{sound_status:'contradictory'},'unknown',FULLCASE_REASONS.power.contradiction);
 add('lcd','no-focal-defects',{},'Y',FULLCASE_REASONS.lcd.positive);
 add('lcd','three-smaller',{largest_defect_relation:'smaller',moderate_defect_count:'three'},'Y',FULLCASE_REASONS.lcd.positive);
 add('lcd','four-moderate',{largest_defect_relation:'smaller',moderate_defect_count:'four_or_more'},'N',FULLCASE_REASONS.lcd.negative);
 add('lcd','larger-focal-defect',{largest_defect_relation:'larger',moderate_defect_count:'one'},'N',FULLCASE_REASONS.lcd.negative);
 add('lcd','equality-unresolved',{largest_defect_relation:'equal',moderate_defect_count:'one'},'unknown',FULLCASE_REASONS.lcd.unknown);
 add('lcd','reference-unverified',{visual_test_status:'reference_unverified'},'unknown',FULLCASE_REASONS.lcd.prerequisite);
 add('lcd','inventory-conflict',{largest_defect_relation:'none',moderate_defect_count:'one'},'unknown',FULLCASE_REASONS.lcd.inventory);
 add('lcd','explicit-nonillumination',{lcd_illumination_status:'not_illuminated',visual_test_status:'not_completed'},'N',FULLCASE_REASONS.lcd.dark);
 add('lcd','accepted-page-six-context',{pink_hue_status:'present',burn_in_status:'present',yellowing_edges_status:'present',available_screen_status:'recovery'},'Y',FULLCASE_REASONS.lcd.positive);
 add('lcd','contradiction-priority',{lcd_illumination_status:'not_illuminated',pink_hue_status:'contradictory'},'unknown',FULLCASE_REASONS.lcd.contradiction);
 add('mechanical','ordinary-pass',{},'Y',FULLCASE_REASONS.mechanical.positive);
 add('mechanical','front-crack',{front_glass:'cracked'},'N',FULLCASE_REASONS.mechanical.negative);
 add('mechanical','removable-back-camera-crack',{back_glass:'cracked_removable',camera_lens:'cracked'},'Y',FULLCASE_REASONS.mechanical.positive);
 add('mechanical','bend-no-actual-power',{visible_bend:'present',powers_on:'no'},'N',FULLCASE_REASONS.mechanical.bend);
 add('mechanical','bend-unresolved',{visible_bend:'present',lcd_category:'unknown'},'unknown',FULLCASE_REASONS.mechanical.unknown);
 add('mechanical','contradiction-priority',{front_glass:'cracked',camera_lens:'contradictory'},'unknown',FULLCASE_REASONS.mechanical.contradiction);
 for(const [key,result]of Object.entries({YYY:'A',YYN:'E',YNY:'C',YNN:'G',NYY:'B',NNY:'D',NYN:'F',NNN:'H'}))add('alpha','lookup-'+key,{power:key[0],lcd:key[1],mechanical:key[2]},result,'Applied source lookup '+key+'='+result+'.');
 add('alpha','unknown-component',{lcd:'unknown'},'unknown','Unresolved: lcd is unknown; conservative policy yields alpha=unknown.');
 add('alpha','contradictory-component',{mechanical:'contradictory'},'unknown','Unresolved: mechanical is contradictory; conservative policy yields alpha=unknown.');
 return records;
}

export function independentFullcaseScenarios({space,contract}){
 const scenarios=[];
 for(const vector of independentFullcaseVectors()){
  const descriptor=contract.components[vector.component], name=vector.component+'.'+vector.id;
  const deviceId='GAL-TEST-'+name, evidenceRef='evidence:'+name;
  const input=Object.fromEntries(Object.entries({deviceId,evidenceRef,...vector.input}).map(([key,value])=>[descriptor.inputMap['assess.'+key],value]));
  const row={deviceId,evidenceRef,[vector.component]:vector.result,reason:vector.reason};
  if(vector.component==='power')row.fullBootStatus=vector.input.full_boot_status;
  const initialWorld=structuredClone(space.base.defaults), expected={...structuredClone(initialWorld),[descriptor.field]:[row]};
  scenarios.push({schema:'aisep-rdl-scenario/2',id:'scenario.fullcase.'+name,name:'Independent '+name,
   sourceRefs:descriptor.sourceIds,acceptanceIds:[descriptor.acceptance],initialWorld,steps:[
    {id:'step.'+name+'.assess',kind:'command',actionId:descriptor.action,actorRoles:['role.inspector'],input,expect:{status:'allowed',state:expected,reasonCodes:[]}},
    {id:'step.'+name+'.read',kind:'query',queryId:descriptor.query,actorRoles:['role.viewer'],actorId:null,input:{},expect:{status:'allowed',rows:[row],reasonCodes:[],worldUnchanged:true}},
    {id:'step.'+name+'.duplicate',kind:'command',actionId:descriptor.action,actorRoles:['role.inspector'],input,expect:{status:'denied',state:expected,reasonCodes:['GUARD_DENIED']}},
    {id:'step.'+name+'.query-denied',kind:'query',queryId:descriptor.query,actorRoles:[],actorId:null,input:{},expect:{status:'denied',rows:null,reasonCodes:['ROLE_DENIED'],worldUnchanged:true}},
   ]});
 }
 for(const [component,descriptor]of Object.entries(contract.components)){
  for(const [suffix,roles,overrides,reason]of [['viewer-command',['role.viewer'],{},'ROLE_DENIED'],['empty-device',['role.inspector'],{deviceId:''},'GUARD_DENIED'],['empty-evidence',['role.inspector'],{evidenceRef:''},'GUARD_DENIED']]){
   const name=component+'.'+suffix,input=Object.fromEntries(Object.entries({deviceId:'GAL-TEST-'+name,evidenceRef:'evidence:'+name,...controls[component],...overrides}).map(([key,value])=>[descriptor.inputMap['assess.'+key],value]));
   scenarios.push({schema:'aisep-rdl-scenario/2',id:'scenario.fullcase.'+name,name:'Independent '+name,sourceRefs:descriptor.sourceIds,acceptanceIds:[descriptor.acceptance],initialWorld:structuredClone(space.base.defaults),steps:[
    {id:'step.'+name,kind:'command',actionId:descriptor.action,actorRoles:roles,input,expect:{status:'denied',state:structuredClone(space.base.defaults),reasonCodes:[reason]}}
   ]});
  }
 }
 // Reproduce each imported smoke input exactly so native observation obligations
 // have a source-bound independent expectation, including cross-query observers.
 const smoke={schema:'aisep-rdl-scenario/2',id:'scenario.fullcase.imported-smoke-readback',name:'Imported smoke paths with independently declared positive outcomes',
  sourceRefs:[...new Set(Object.values(contract.components).flatMap(component=>component.sourceIds))],
  acceptanceIds:Object.values(contract.components).map(component=>component.acceptance),initialWorld:structuredClone(space.base.defaults),steps:[]};
 const expected=structuredClone(space.base.defaults);
 for(const [component,descriptor]of Object.entries(contract.components)){
  const trajectory=space.trajectories.find(trajectory=>trajectory.steps.some(step=>step.actionId===descriptor.action));
  const sourceStep=trajectory.steps.find(step=>step.actionId===descriptor.action),input=structuredClone(sourceStep.input);
  const row={deviceId:input[descriptor.inputMap['assess.deviceId']],evidenceRef:input[descriptor.inputMap['assess.evidenceRef']],
   [component]:component==='alpha'?'A':'Y',reason:component==='alpha'?'Applied source lookup YYY=A.':FULLCASE_REASONS[component].positive};
  if(component==='power')row.fullBootStatus=input[descriptor.inputMap['assess.full_boot_status']];
  expected[descriptor.field]=[row];
  smoke.steps.push({id:'step.fullcase.smoke.'+component,kind:'command',actionId:descriptor.action,actorRoles:['role.inspector'],input,
   expect:{status:'allowed',state:structuredClone(expected),reasonCodes:[]}});
 }
 for(const [component,descriptor]of Object.entries(contract.components))for(const role of ['inspector','viewer'])smoke.steps.push({
  id:'step.fullcase.smoke.'+component+'.'+role,kind:'query',queryId:descriptor.query,actorRoles:['role.'+role],actorId:null,input:{},
  expect:{status:'allowed',rows:expected[descriptor.field],reasonCodes:[],worldUnchanged:true}});
 scenarios.push(smoke);
 return scenarios;
}
