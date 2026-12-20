import {canonicalHash} from '../../../identity-core.mjs';
import {jsonClone, parseStrictWorkflowJson, workflowError} from './contracts.mjs';
import {assignDraftSourceIds, splitInputClauses, validateDraft} from '../../drafting/draft-schema.mjs';
import {trustedSourceMap} from '../../hci/conversation-sources.mjs';
import {preflightModelingDeclarations} from '../modeling-declarations-preflight.mjs';
import {checkModelingRepairScope} from './modeling-repair-scope.mjs';
import {parseModelingDeclarations, parseModelingUnit,
  assembleModelingFlatDraft} from '../modeling-flat-draft.mjs';
import {buildModelingStageMessages, validateModelingContext} from './modeling-prompts.mjs';

export {INITIAL_MODELING_PROMPT_VERSION} from './modeling-prompts.mjs';
const ownedCollections = {actions:'actionIds',queries:'queryIds',scenarios:'scenarioIds',invariants:'invariantIds'};
const retryable = error => error?.code === 'WORKFLOW_JSON_INVALID'
  || error?.code === 'WORKFLOW_MODELING_FLAT_INVALID' || /^MODELING_[A-Z0-9_]+$/.test(error?.code ?? '');

function diagnosticsOf(messages) {
  for (const message of [...messages].reverse()) {
    let value; try {value=JSON.parse(message.content);} catch {continue;}
    if (Array.isArray(value.nativeDiagnostics) && value.nativeDiagnostics.length) return value.nativeDiagnostics;
    if (Array.isArray(value.repair?.diagnostics)) return value.repair.diagnostics;
  }
  return [];
}

function recoveryOf(messages) {
  for(const message of [...messages].reverse()) {
    let value;try{value=JSON.parse(message.content);}catch{continue;}
    if(value.nativeRecovery && typeof value.nativeRecovery==='object')return jsonClone(value.nativeRecovery);
  }
  return null;
}

function unitDeclarationIds(unit) {
  return Object.keys(ownedCollections).flatMap(section=>(unit[section]??[]).flatMap(item=>[item.id,
    ...(section==='actions'?(item.inputFields??[]).map(field=>field.id):[]),
    ...(section==='scenarios'?(item.steps??[]).map(step=>step.id):[])]));
}

// Reserve native global declarations before any unit is accepted. List-record
// columns and expression-node IDs have local namespaces and are not claimed here.
function reservedDeclarationOwners(declarations, completed, sourceIds) {
  const owners=new Map(), remember=(id,path,kind='shared',unitId=null)=>{
    if(typeof id==='string' && !owners.has(id))owners.set(id,{kind,path,unitId});
  };
  const draft=declarations.draft,list=value=>Array.isArray(value)?value:[];
  for(const [index,source] of assignDraftSourceIds(draft.sources).entries())remember(source.id,`/draft/sources/${index}/id`);
  for(const section of ['entities','roles','capabilities','qualities','configConditions','holes'])
    for(const [index,item] of list(draft[section]).entries()) {
      const path=`/draft/${section}/${index}`;
      remember(item?.id,`${path}/id`);
      if(section==='entities')for(const [at,field] of list(item?.fields).entries())remember(field?.id,`${path}/fields/${at}/id`);
      if(section==='holes')for(const [at,option] of list(item?.options).entries())remember(option?.id,`${path}/options/${at}/id`);
    }
  for(const [index,item] of list(draft.policyFacts).entries())remember(item?.name,`/draft/policyFacts/${index}/name`);
  for(const [category,entries] of Object.entries(draft.presentation?.odoo??{}))
    if(Array.isArray(entries))for(const [index,item] of entries.entries())remember(item?.id,`/draft/presentation/odoo/${category}/${index}/id`);
  if(draft.trajectory) {
    remember(draft.trajectory.id??'trajectory.main','/draft/trajectory/id');
    for(const [index,step] of list(draft.trajectory.steps).entries())remember(step?.id,`/draft/trajectory/steps/${index}/id`);
  }
  for(const [index,id] of (sourceIds??[]).entries())remember(id,`/sourceIds/${index}`,'source');
  for(const [index,plan] of declarations.units.entries())for(const key of Object.values(ownedCollections))
    for(const [at,id] of plan[key].entries())remember(id,`/units/${index}/${key}/${at}`,'planned',plan.id);
  for(const unit of completed.values()) {
    for(const [index,action] of unit.actions.entries())for(const [at,input] of action.inputFields.entries())
      remember(input.id,`/actions/${index}/inputFields/${at}/id`,'input',unit.unitId);
    for(const [index,scenario] of unit.scenarios.entries())for(const [at,step] of scenario.steps.entries())
      remember(step.id,`/scenarios/${index}/steps/${at}/id`,'step',unit.unitId);
  }
  return owners;
}

function checkOwnedDeclarationIds(unit, declarations, completed, sourceIds) {
  const owners=reservedDeclarationOwners(declarations,completed,sourceIds);
  const claim=(item,path,kind)=>{
    if(!item || typeof item.id!=='string')return; // The owning codec diagnoses malformed IDs.
    const conflict=owners.get(item.id);
    if(conflict)throw workflowError('WORKFLOW_MODELING_FLAT_INVALID',
      'An owned input or step ID conflicts with a reserved native declaration.',
      [{code:'WORKFLOW_MODELING_FLAT_INVALID',path,
        message:`ID ${item.id} is reserved at ${conflict.path}${conflict.unitId?` by ${conflict.unitId}`:''}; choose a distinct owned ID and update only its references.`,
        context:{id:item.id,conflict}}]);
    owners.set(item.id,{kind,path,unitId:unit.unitId});
  };
  if(Array.isArray(unit.actions))for(const [index,action] of unit.actions.entries())
    if(Array.isArray(action?.inputFields))for(const [at,input] of action.inputFields.entries())claim(input,`/actions/${index}/inputFields/${at}/id`,'input');
  if(Array.isArray(unit.scenarios))for(const [index,scenario] of unit.scenarios.entries())
    if(Array.isArray(scenario?.steps))for(const [at,step] of scenario.steps.entries())claim(step,`/scenarios/${index}/steps/${at}/id`,'step');
}

function requireScenarioPreservation(actual, expected, path) {
  if(canonicalHash(actual)!==canonicalHash(expected))throw workflowError('MODELING_EXPECTATION_PRESERVATION_REQUIRED',
    'A failed executable expectation cannot be repaired by changing its scenario fixture.',
    [{code:'MODELING_EXPECTATION_PRESERVATION_REQUIRED',path,message:'Preserve the exact previous scenario IDs, inputs, actors, initial state and expected outcomes. Correct the failing operation instead.'}]);
}

// Native gates may report only compiled trajectory positions and an exact step
// objectId. Resolve against the same scenario precedence as the native compiler.
function expectationStep(diagnostic, draft) {
  if(!/TRAJECTORY_EXPECTATION_FAILED$/.test(diagnostic.code??''))return null;
  const scenarios=draft.scenarios?.length?draft.scenarios:draft.trajectory?[draft.trajectory]:[];
  const path=/^\/trajectories\/(0|[1-9]\d*)\/steps\/(0|[1-9]\d*)\/expect(?:\/|$)/.exec(diagnostic.path??'');
  let matches;
  if(path) {
    const scenario=scenarios[Number(path[1])],step=scenario?.steps?.[Number(path[2])];
    matches=step?[{scenario,step}]:[];
  } else matches=scenarios.flatMap(scenario=>(scenario.steps??[]).map(step=>({scenario,step})))
    .filter(({scenario,step})=>
      (diagnostic.trajectoryId===undefined || diagnostic.trajectoryId===scenario.id)
      && (diagnostic.stepId??diagnostic.objectId)===step.id);
  if(matches.length!==1)return null;
  const result=matches[0];
  if(diagnostic.trajectoryId!==undefined && diagnostic.trajectoryId!==result.scenario.id
    || diagnostic.stepId!==undefined && diagnostic.stepId!==result.step.id
    || diagnostic.objectId!==undefined && diagnostic.objectId!==result.step.id)return null;
  return result;
}

/** Multiple actual calls remain under the existing workers transport and return one native draft. */
export function createInitialModelingTransport({workers, context={}, assertCurrent, sourceIds, modelingRound=0,nativeOptions}={}) {
  if (!workers || typeof workers.transport!=='function' || typeof workers.snapshot!=='function')
    throw workflowError('WORKFLOW_MODELING_INVALID','Initial modeling requires the shared workflow transport.');
  const frozenContext=validateModelingContext(context);
  const preflightOptions=nativeOptions===undefined?null:jsonClone(nativeOptions);
  const modelNativeOptions={profileId:preflightOptions?.profileId??null,
    canonicalNarrative:preflightOptions?.canonicalNarrative===true,
    requireProposedAssignment:preflightOptions?.requireProposedAssignment===true};
  const clauseSources=[...frozenContext.evidence.sources.map(source=>({...source,kind:'evidence'})),
    ...frozenContext.knowledge.records.map(source=>({...source,kind:'knowledge'})),
    ...frozenContext.evidence.interactionContext.map(source=>({...source,kind:'interaction'}))];
  const clauseOrder=splitInputClauses(preflightOptions?.inputText??frozenContext.evidence.sources.map(source=>source.text).join('\n'))
    .map(({text,start,end})=>{
      const matches=[];
      for(const source of clauseSources) {
        let offset=source.text.indexOf(text);
        while(offset>=0){matches.push({kind:source.kind,sourceId:source.id,start:offset,end:offset+text.length});offset=source.text.indexOf(text,offset+1);}
      }
      if(!matches.length)throw workflowError('WORKFLOW_MODELING_PACKET_INVALID','A native clause has no exact supplied source or context match.',
        [{code:'WORKFLOW_MODELING_PACKET_INVALID',path:'/clauseOrder',message:'Every native clause must resolve through exact supplied evidence, Knowledge or interaction spans without promoting reference context into user authority.'}]);
      return {text,start,end,matches};
    });
  let declarations=null, completed=new Map(), assembled=null, logicalAttempt=0, terminal=null, fatal=null, scenarioBaseline=null;
  const check=()=>assertCurrent?.();
  function enough(required) {
    check();
    if (workers.snapshot().remainingCalls < required+1)
      throw workflowError('WORKFLOW_CALL_BUDGET_EXCEEDED','Modeling cannot finish all mandatory units while preserving the independent review reserve.');
  }
  async function request(stage, packet, parser, options, remainingMandatory, repairBase=null) {
    let diagnostics=[], previousUnit=null;
    for(let localAttempt=0;localAttempt<2;localAttempt++) {
      enough(1+remainingMandatory);
      const role=stage==='declarations'?'modeling.declarations':`modeling.unit.${packet.unitPlan.id}`;
      const actualDiagnostics=diagnostics.length?diagnostics:[...frozenContext.repairFindings,...(packet.nativeDiagnostics??[])];
      const repair=actualDiagnostics.length?{baseline:previousUnit??repairBase,diagnostics:actualDiagnostics,
        allowedPaths:[...new Set(actualDiagnostics.map(item=>item.path).filter(path=>typeof path==='string'&&(path===''||path.startsWith('/'))))],
        preservation:{sourceBundleHash:frozenContext.sourceBundleHash,scenarioBaseline,
          ...(stage==='unit'?{declarationsHash:packet.declarationsHash}:{}),
          baselineKind:previousUnit!==null?'rejected-stage-result':'native-or-accepted-base'}}:null;
      const {nativeDiagnostics,...stagePacket}=packet;
      const payload={evidence:frozenContext.evidence,analysis:frozenContext.analysis,knowledge:frozenContext.knowledge,
        ...(stage==='declarations'?{clauseOrder,nativeOptions:modelNativeOptions}:{}),...stagePacket,scenarioBaseline,repair};
      const requestMessages=buildModelingStageMessages(stage,payload);
      const response=await workers.transport(role+(localAttempt?'.repair':''),
        {reserveCalls:1+remainingMandatory,assertCurrent,
          modelingAttempt:{modelingRound,logicalAttempt,localAttempt:localAttempt+1,
            nativeRepair:Array.isArray(nativeDiagnostics)&&nativeDiagnostics.length>0}}).chat(requestMessages,[],options);
      check();
      try {
        if(response.finishReason==='length')throw workflowError('MODELING_OUTPUT_INVALID','The modeling stage output was truncated.');
        const parsed=parser(response.content);
        if(stage==='declarations' && previousUnit!==null) {
          const scope=checkModelingRepairScope({previousContent:previousUnit,repaired:parsed,diagnostics});
          if(!scope.valid)throw workflowError('MODELING_REPAIR_SCOPE_VIOLATION',
            'The declaration repair changed unrelated rejected content.',scope.diagnostics);
        }
        return parsed;
      } catch(error) {
        if(!retryable(error))throw error;
        if(localAttempt===1)throw error;
        diagnostics=jsonClone(error.diagnostics??[{code:error.code,message:'The modeling envelope violates its closed contract.'}]);
        previousUnit=response.content;
      }
    }
  }
  return {
    failureDiagnostics(content){return terminal?.content===content?jsonClone(terminal.diagnostics):null;},
    async chat(messages, tools=[], options={}) {
      check();
      if(fatal)throw fatal;
      if(terminal)return {content:terminal.content};
      if(!Array.isArray(tools)||tools.length)throw workflowError('WORKFLOW_MODELING_INVALID','Modeling does not authorize tool calls.');
      logicalAttempt++;
      const nativeDiagnostics=diagnosticsOf(messages);
      const nativeRecovery=recoveryOf(messages),previousDraft=assembled??nativeRecovery;
      if(!scenarioBaseline && nativeDiagnostics.some(diagnostic=>/TRAJECTORY_EXPECTATION_FAILED$/.test(diagnostic.code??''))) {
        const recoveryValid=nativeRecovery && validateDraft(nativeRecovery,{
          inputText:preflightOptions?.inputText??null,
          requireProposedAssignment:preflightOptions?.requireProposedAssignment===true,
          trustedSources:preflightOptions?.sourceBundle?trustedSourceMap(preflightOptions.sourceBundle):null}).valid;
        const baselineDraft=assembled??(recoveryValid?nativeRecovery:null);
        if(baselineDraft)scenarioBaseline=jsonClone({scenarios:baselineDraft.scenarios??[],trajectory:baselineDraft.trajectory??null});
      }
      const preserveScenarios=scenarioBaseline!==null;
      let affected=null;
      if(assembled && nativeDiagnostics.length) {
        affected=new Set();
        for(const diagnostic of nativeDiagnostics) {
          const expectation=preserveScenarios?expectationStep(diagnostic,assembled):null;
          if(expectation) {
            const {scenario,step}=expectation;
            const producer=step?declarations.units.find(unit=>unit.actionIds.includes(step.actionId)):null;
            if(producer) {
              affected.add(producer.id);
              const consumer=declarations.units.find(unit=>unit.scenarioIds.includes(scenario.id));
              if(consumer)affected.add(consumer.id);
              continue;
            }
          }
          const match=/^\/(actions|queries|scenarios|invariants)\/(\d+)(?:\/|$)/.exec(diagnostic.path??'');
          const object=match?assembled[match[1]]?.[Number(match[2])]:null;
          const owner=object?declarations.units.find(unit=>unit[ownedCollections[match[1]]].includes(object.id)):null;
          if(!owner){affected=null;break;}affected.add(owner.id);
        }
        if(affected) {
          let changed=true;
          while(changed) {
            changed=false;
            const actions=new Set(declarations.units.filter(unit=>affected.has(unit.id)).flatMap(unit=>unit.actionIds));
            for(const [id,unit] of completed)if(!affected.has(id)&&unit.scenarios.some(scenario=>
              scenario.steps.some(step=>actions.has(step.actionId)))) {affected.add(id);changed=true;}
          }
        }
      }
      if(logicalAttempt>1 && !affected){declarations=null;completed=new Map();assembled=null;}
      try {
        if(!declarations) {
          enough(2);
          declarations=await request('declarations',{nativeDiagnostics},
            content=>{
              const parsed=parseModelingDeclarations(content,{sourceIds});
              if(scenarioBaseline) {
                requireScenarioPreservation(parsed.draft.trajectory??null,scenarioBaseline.trajectory,'/draft/trajectory');
                requireScenarioPreservation(parsed.units.flatMap(unit=>unit.scenarioIds).sort(),
                  scenarioBaseline.scenarios.map(scenario=>scenario.id).sort(),'/units');
              }
              if(preflightOptions!==null) {
                const preflight=preflightModelingDeclarations(parsed,preflightOptions);
                if(!preflight.valid)throw workflowError('MODELING_DECLARATIONS_PREFLIGHT_FAILED',
                  'Shared source and narrative declarations must pass before behavior generation.',preflight.diagnostics);
              }
              return parsed;
            },options,1,previousDraft);
        }
        const pending=declarations.units.filter(unit=>!completed.has(unit.id)||affected?.has(unit.id));
        const previousUnits=new Map(completed);
        for(const unit of pending)completed.delete(unit.id);
        enough(pending.length);
        for(let index=0;index<pending.length;index++) {
          const unitPlan=pending[index];
          const position=declarations.units.findIndex(unit=>unit.id===unitPlan.id);
          const acceptedDependencies=declarations.units.slice(0,position).map(unit=>completed.get(unit.id)).filter(Boolean).map(unit=>({unitId:unit.unitId,
            actions:unit.actions.map(action=>({id:action.id,entityId:action.entityId,inputFields:action.inputFields,
              allowedRoles:action.allowedRoles??[]})),claimedIds:unitDeclarationIds(unit)}));
          const unit=await request('unit',{declarations,declarationsHash:canonicalHash(declarations),unitPlan,
            nativeDiagnostics,acceptedDependencies,previousAcceptedUnit:previousUnits.get(unitPlan.id)??null},
          content=>{
            const candidate=parseStrictWorkflowJson(content);
            checkOwnedDeclarationIds(candidate,declarations,completed,sourceIds);
            const parsed=parseModelingUnit(candidate,{declarations,sourceIds});
            if(parsed.unitId!==unitPlan.id)throw workflowError('WORKFLOW_MODELING_FLAT_INVALID',
              'The behavior response must name exactly the assigned unit.',
              [{code:'WORKFLOW_MODELING_FLAT_INVALID',path:'/unitId',message:'Return the assigned unit ID without substituting another planned unit.'}]);
            if(scenarioBaseline)for(const scenario of parsed.scenarios)
              requireScenarioPreservation(scenario,scenarioBaseline.scenarios.find(previous=>previous.id===scenario.id),'/scenarios');
            const availableActions=new Map([...acceptedDependencies.flatMap(unit=>unit.actions),...parsed.actions].map(action=>[action.id,action]));
            const signatureDiagnostics=[];
            parsed.scenarios.forEach((scenario,scenarioIndex)=>scenario.steps.forEach((step,stepIndex)=>{
              const path=`/scenarios/${scenarioIndex}/steps/${stepIndex}`,action=availableActions.get(step.actionId);
              const issue=(at,message)=>signatureDiagnostics.push({code:'WORKFLOW_MODELING_FLAT_INVALID',path:at,message});
              if(!action){issue(`${path}/actionId`,'Scenario calls may use only owned actions or earlier accepted action signatures.');return;}
              const overlayInputs=(declarations.draft.holes??[]).flatMap(hole=>(hole.options??[]).flatMap(option=>
                (option.overlay?.actions??[]).filter(update=>update.id===action.id).flatMap(update=>update.inputFields??[])));
              const fields=new Map([...action.inputFields,...overlayInputs].map(field=>[field.id,field]));
              for(const [id,value] of Object.entries(step.input)) {
                const field=fields.get(id),at=`${path}/input/${id.replaceAll('~','~0').replaceAll('/','~1')}`;
                if(!field)issue(at,'Use the exact declared input IDs from the owned or accepted producer signature.');
                else if(!(field.type==='integer'?Number.isSafeInteger(value):field.type==='bool'?typeof value==='boolean':field.type==='text'&&typeof value==='string'))
                  issue(at,'Scenario inputs must match the exact native producer input type.');
              }
              for(const field of action.inputFields)if(!Object.hasOwn(step.input,field.id))
                issue(`${path}/input`,'Supply every required input from the owned or accepted producer signature.');
            }));
            if(signatureDiagnostics.length)throw workflowError('WORKFLOW_MODELING_FLAT_INVALID',
              'Scenario calls must match available native producer signatures.',signatureDiagnostics);
            return parsed;
          },options,pending.length-index-1,previousUnits.get(unitPlan.id)??previousDraft);
          completed.set(unitPlan.id,unit);
        }
        const result=assembleModelingFlatDraft({declarations,units:declarations.units.map(unit=>completed.get(unit.id)),sourceIds});
        assembled=result.draft;check();
        return {content:JSON.stringify(assembled),finishReason:'stop'};
      } catch(error) {
        if(!retryable(error)){fatal=error;throw error;}
        const diagnostics=jsonClone(error.diagnostics??[{code:error.code,message:'The closed modeling contract rejected the output.'}]);
        terminal={diagnostics,content:JSON.stringify({schema:'aisep-requirements-modeling-rejected/1',diagnostics})};
        return {content:terminal.content,finishReason:'stop'};
      }
    },
  };
}
