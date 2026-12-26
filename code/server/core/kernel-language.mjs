import { label, legacyActions, term, validCaption } from '../../shared/kernel-vocabulary.js';
import { relationCaption } from '../../shared/studio/relation-presentation.js';

// Only presentation names bound to public identifiers can leave Studio.
// Never walk examples, stored values, source sentences, markup or drafts.
export function kernelTerms({contract,labels}) {
  const terms=[];
  function add(group,key,id=key) {
    const fallback=group==='commands' && !Object.hasOwn(legacyActions,id) ? label(id,false) : label(id,true);
    const text=term(labels,group,key,true,fallback);
    if (/[a-z]{2}/iu.test(text) && !/\p{Script=Han}/u.test(text)) terms.push({group,key,text});
  }
  for (const id of contract.roles) add('roles',id);
  for (const {id,fields} of contract.entities) {
    add('entities',id);
    for (const field of fields) {
      add('fields',`${id}.${field.id}`,field.id);
      // Enum literals are business data. Only explicitly authored captions qualify.
      for (const value of field.values ?? []) {
        const key=`${id}.${field.id}.${value}`;
        const caption=term(labels,'values',key,true,'');
        if (caption && caption!==value) add('values',key,'');
      }
    }
  }
  for (const {id,input} of contract.commands) {
    add('commands',id);
    for (const field of input) {
      const key=`${id}.${field.id}`;
      // A missing input caption can already inherit a scoped entity field.
      if (labels?.inputs?.[key] || !contract.entities.some(e=>e.fields.some(f=>f.id===field.id))) add('inputs',key,field.id);
    }
  }
  for (const {id} of contract.queries) add('queries',id);
  return terms;
}

// A read-only rendering layer. Original labels continue to drive editing,
// exported artifacts and the immutable version history.
export function localizedKernelLabels(spec,translator) {
  let labels;
  for (const {group,key,text} of kernelTerms(spec)) {
    const localized=relationCaption(text,translator,{exact:true});
    if (localized===text || !/\p{Script=Han}/u.test(localized) || !validCaption(localized)) continue;
    labels ??= structuredClone(spec.labels ?? {});
    // Only retain authored originals for labels actually replaced in this view.
    if (spec.labels?.[group]?.[key]) (labels.originals ??= {})[group+'.'+key]=text;
    (labels[group] ??= {})[key]=localized;
  }
  return labels ?? spec.labels;
}
