export {projectViewContract} from '../../ui/shared/project-view.js';
import {displayColumns} from '../../ui/shared/collection-view.js';
import {canonicalHash} from '../requirements/identity.mjs';
import {generateViewFragment} from '../requirements/space/agents/workflow/view-fragment.mjs';

export function collectionViewContract({projectId,basis,plan,request}){
  const columns=displayColumns(plan);
  const fields=columns.map(({id,label,kind,scale,options})=>({id,label,kind,
    ...(options?{values:options}:{}),...(kind==='money'?{unit:'yuan',precision:2}:kind==='decimal'?{precision:scale}:{}),
    type:['integer','money','decimal'].includes(kind)?'number':'string'}));
  const shape=Object.fromEntries(fields.map(f=>[f.id,f.type]));
  const declaration={version:canonicalHash({basis,projectId,request,fields}),scope:{projectId,roleId:plan.roleId??'role.owner'},
    queries:{rows:{input:{},output:[shape]}},commands:{},effects:{}};
  const samples={rows:[1,2].map(n=>Object.fromEntries(fields.map(f=>[f.id,f.type==='number'?n*10:f.values?.[n-1]??(f.kind==='date'?`2026-01-0${n}`:`${f.label} ${n}`)])))};
  const semantics={fields,rows:`Each result is one ${plan.record}. Call await view.query("rows", {}) for the filtered rows. Values are already in display units; use the label and the request for units. Never divide by 100 again. Do not substitute examples for empty data. The native form and table handle all writes, search and storage. Create the requested visual or transient interaction. Buttons, changing selections, paging and local display state are fine. Never maintain a second collection, persist rows, or simulate writes. Use proportional geometry, zero baseline for bars and signed values when applicable. Allow space for labels outside the measured length. Use the latest explicit display request. Never invent extra statistics or rules.`};
  if(plan.compareLimit){
    semantics.rows+=` The native comparison picker has ALREADY selected at most ${plan.compareLimit} items. The host also provides the live edit form, list and all controls. Render every returned row immediately with no extra toggles, inputs, buttons, checkboxes or duplicate list. Draw the requested chart and a color legend with recognizable labels. Re-rendering happens on each draft update. Use the same scale across the series. Use a compact white canvas with labels fully inside the view, including long names. Native host handles the empty state.`;
  }
  if(plan.roleId)semantics.rows+=' Render only the requested extra interaction above the existing list. Do not repeat the native list, header or controls. Use flexible widths to fit desktop panes between 440 and 900 pixels wide.';
  return {declaration,samples,semantics};
}

export async function makeCollectionView({projectId,basis,plan,request,modelClient,signal,assertCurrent}){
  const contract=collectionViewContract({projectId,basis,plan,request});
  const result=await generateViewFragment({...contract,request,signal,timeoutMs:240000,
    generate:({messages,signal})=>modelClient.chat(messages,[],{temperature:0,responseFormat:'json_object',requestTimeoutMs:240000,signal})});
  signal?.throwIfAborted();assertCurrent?.();
  return {...result,declaration:contract.declaration,request};
}

export function mergeViewUsage(extraction,view){
  if(!extraction||!view)return null;
  const keys=['prompt_tokens','completion_tokens','total_tokens'];
  return Object.fromEntries(keys.filter(k=>Number.isSafeInteger(extraction[k])&&Number.isSafeInteger(view[k])).map(k=>[k,extraction[k]+view[k]]));
}
