import {directTextLimits} from '../requirements/text-limits.mjs';
import {parseOptionalColumn} from '../../ui/shared/optional-column.js';

export const columnPrefix='optional-column-';
export const rowsId='field.collection.rows',queryId='query.collection.list';
const textField=f=>f?.valueType?.kind==='text' && f.nullable===false && f.nonEmpty===false;

// Both a proposed copy and a committed version carry the source on the exact
// new input. Only these columns can use the collection's empty-string default.
export function optionalColumnInputs(space,candidate){
  const inputs=new Map();
  if(space.id!=='space.llm.collection')return inputs;
  const actions=candidate.model.actions;
  const add=actions.find(a=>a.id==='action.collection.add');
  const edit=actions.find(a=>a.id==='action.collection.edit');
  const addLimits=directTextLimits(add),editLimits=directTextLimits(edit);
  const query=candidate.queryModule?.queries.find(q=>q.id===queryId);
  for(const input of add?.inputFields??[]){
    const sourceId=input.sourceRefs?.find(id=>/^source\.evolution\.optional-column-[a-f0-9]{24}$/u.test(id));
    if(!sourceId||!/^add\.f[1-8]$/u.test(input.id)||!textField(input))continue;
    const id=input.id.slice(4);
    // Optional collection text is represented by an empty string. A nonBlank
    // guard can require a value even when nonEmpty on the type is false.
    if(addLimits[input.id]?.min>0||editLimits[`edit.${id}`]?.min>0)continue;
    if(!space.sources.some(s=>s.kind==='feedback'&&s.id===sourceId)||space.presentation?.queryLabels?.[queryId]?.[id]!==input.name||
      !textField(query?.resultType.elementType.fields.find(f=>f.id===id)))continue;
    if(edit&&!edit.inputFields.some(f=>f.id===`edit.${id}`&&f.name===input.name&&textField(f)&&f.sourceRefs?.includes(sourceId)))continue;
    inputs.set(id,{label:input.name,sourceId});
  }
  return inputs;
}

// Call on the cloned intake plan, after checking its original draft hash. A
// prepared proposal alone must never introduce a field in the compact form.
export function restoreOptionalColumns(plan,space,candidate){
  const events=space.events.filter(e=>e.kind==='space-evolution-adopted'&&/^(optional-column|collection-rules)-/u.test(e.candidateId));
  if(!events.length)return true;
  const inputs=optionalColumnInputs(space,candidate);
  if(inputs.size!==events.filter(e=>e.candidateId.startsWith(columnPrefix)).length)return false;
  const fields=[...plan.fields];
  for(const event of events){
    const sourceId=`source.evolution.${event.candidateId}`;
    const source=space.sources.find(s=>s.id===sourceId&&s.kind==='feedback');
    if(event.candidateId.startsWith('collection-rules-')){
      const add=candidate.model.actions.find(a=>a.id==='action.collection.add');
      const form=space.presentation.collectionForm;
      if(!source||!form||event.acceptedBy!=='user'||!event.changes?.some(c=>c.objectId===rowsId&&c.provenance?.sourceId===sourceId&&event.reviewedChanges?.includes(c.id)))return false;
      for(const input of add?.inputFields??[]){
        const id=input.id.slice(4),kind=input.valueType.kind;
        if(!input.sourceRefs.includes(sourceId)||!form.added.includes(id))continue;
        if(id!=='f'+(fields.length+1)||!['integer','text','bool'].includes(kind))return false;
        fields.push({id,label:input.name,kind,required:kind==='integer'});
      }
      continue;
    }
    const column=parseOptionalColumn(source?.text,{...plan,fields});
    const input=column&&inputs.get(column.id);
    if(event.evolutionType!=='structural'||event.acceptedBy!=='user'||!input||input.sourceId!==sourceId||input.label!==column.label||
      !event.changes?.some(c=>c.objectId===rowsId&&c.provenance?.sourceId===sourceId&&event.reviewedChanges?.includes(c.id)))return false;
    fields.push(column);
  }
  const form=space.presentation?.collectionForm;
  if(form){
    if(!form.added.every(id=>fields.some(f=>f.id===id)))return false;
    for(const field of fields)Object.assign(field,form.rules[field.id]);
    if(form.hideWhen)plan.hideWhen=form.hideWhen;
  }
  plan.fields=fields;
  return true;
}
