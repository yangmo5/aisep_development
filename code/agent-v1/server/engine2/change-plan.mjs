import {canonicalHash} from '../requirements/identity.mjs';
import {developmentTaskImpact,validateDevelopmentTaskPlan} from './development-task-plan.mjs';

// Compare storage contracts separately from labels and source attribution. A
// record type change inside a list still changes the persisted data shape.
function describe({plan,developmentInput,specification}) {
  if (!validateDevelopmentTaskPlan(plan,{developmentInput,specification}).valid) {
    throw Object.assign(new Error('The change comparison needs two verified release plans.'),{code:'CHANGE_PLAN_UNVERIFIED'});
  }
  const fields = new Map();
  const {model,provenance,...rest} = specification;
  for (const entity of model.entities) for (const {id,name,sourceRefs,...shape} of entity.fields) {
    fields.set(`${entity.id}/${id}`,canonicalHash(shape));
  }
  const {title,...rules} = model;
  const contract = developmentInput.applicationProfile?.contract;
  const {database,...platform} = contract ?? {};
  // The derived dependency index includes the model title. Compare the
  // complete underlying specification and actual scope membership instead.
  const {dependencyIndexHash,...scope} = developmentInput.authority?.scope ?? {};
  return {fields,database:canonicalHash(database ?? null),display:canonicalHash(title ?? null),
    behavior:canonicalHash({rules,...rest,platform,scope})};
}

export function planDevelopmentChange(before,after) {
  const previous = describe(before), current = describe(after);
  const fields = {added:[],removed:[],changed:[]};
  for (const [id,hash] of current.fields) {
    if (!previous.fields.has(id)) fields.added.push(id);
    else if (previous.fields.get(id)!==hash) fields.changed.push(id);
  }
  for (const id of previous.fields.keys()) if (!current.fields.has(id)) fields.removed.push(id);
  const databaseChanged = previous.database!==current.database;
  const storage = databaseChanged || Object.values(fields).some(ids=>ids.length);
  const display = previous.display!==current.display && previous.behavior===current.behavior;
  const kind = storage?'storage':display?'display':'behavior';
  const added = storage?['mapping','migration','restart']:display?['display']:['rules'];
  const retained = ['assembly','scenarios','publication'];
  const omitted = storage?[]:['migration','restart'];
  const impact = developmentTaskImpact({previousPlan:before.plan,nextPlan:after.plan});
  return {schema:'aisep-development-change-plan/1',kind,added,retained,omitted,fields,databaseChanged,impact,
    instructions:storage
      ? 'Check old records against the new storage shape. Specify field mappings and defaults, exercise the upgrade on a copy, then compare old rows and permissions after restart.'
      :display?'Check the changed title in the running application and verify the existing workflows. No storage migration was identified.'
      :'Check affected business rules and rerun their positive and negative scenarios. No storage migration was identified.'};
}
