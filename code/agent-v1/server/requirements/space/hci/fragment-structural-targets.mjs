// Fragment members retain their native IDs; the fragment parent disambiguates
// alternative overlays of the same action, field or default.
export const fragmentModelKinds=Object.freeze({
 'fragment-goal':'goals','fragment-term':'terms','fragment-role':'roles','fragment-entity':'entities',
 'fragment-action':'actions','fragment-model-constraint':'constraints','fragment-query':'queries',
});
export const fragmentKinds=new Set([...Object.keys(fragmentModelKinds),'fragment-field','fragment-default','fragment-capability','fragment-policyFact']);
export const isFragmentMember=kind=>fragmentKinds.has(kind);
export const structuralComponentKey=({kind,id,objectId,parentId})=>isFragmentMember(kind)
 ?JSON.stringify([kind,parentId,objectId??id]):`${kind}:${objectId??id}`;
export const structuralTargetIdentity=({kind,id,parentId})=>({kind,id,...(isFragmentMember(kind)?{parentId}: {})});

export function fragmentStructuralEntries(space) {
 const entries=[];
 for(const fragment of space.fragments??[]) {
  const parentId=fragment.id;
  for(const [kind,collection]of Object.entries(fragmentModelKinds))for(const value of fragment.model?.[collection]??[])
   entries.push({kind,id:value.id,parentId,value});
  for(const entity of fragment.model?.entities??[])for(const value of entity.fields??[])
   entries.push({kind:'fragment-field',id:value.id,parentId,ownerId:entity.id,value});
  for(const [id,value]of Object.entries(fragment.defaults??{}))entries.push({kind:'fragment-default',id,parentId,value});
  for(const [kind,collection]of [['fragment-capability','capabilities'],['fragment-policyFact','policyFacts']])
   for(const value of fragment[collection]??[])entries.push({kind,id:value.id,parentId,value});
 }
 return entries;
}

export function replaceFragmentMember(space,change,entry) {
 const fragment=space.fragments.find(item=>item.id===entry.parentId),value=structuredClone(change.value);
 if(change.kind==='fragment-default'){fragment.defaults[entry.id]=value;return;}
 const collection=change.kind==='fragment-field'
  ?fragment.model.entities.find(item=>item.id===entry.ownerId).fields
  :fragmentModelKinds[change.kind]?fragment.model[fragmentModelKinds[change.kind]]
   :fragment[change.kind==='fragment-capability'?'capabilities':'policyFacts'];
 const at=collection.findIndex(item=>item.id===entry.id);
 collection[at]=value;
}
