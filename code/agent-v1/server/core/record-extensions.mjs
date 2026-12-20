// A running application and a copied trial both migrate from the exact former
// list declaration. Values come from the reviewed write, never from trial rows.
import {canonicalHash} from '../requirements/identity.mjs';

export const repeatColumns=Object.freeze({retryCount:0,retryReason:'',retryConsent:false});
const same=(a,b)=>canonicalHash(a)===canonicalHash(b);
export function recordExtensions(previous,next){
  const extensions=[];
  if(!previous?.entities||!next?.entities)return extensions;
  for(const entity of next.entities){
    const before=previous.entities.find(e=>e.id===entity.id);
    if(!before)continue;
    for(const field of entity.fields){
      const old=before.fields.find(f=>f.id===field.id),type=field.valueType;
      if(!old||old.valueType?.kind!=='list'||type?.kind!=='list'||type.elementType.kind!=='record'||old.valueType.elementType.kind!=='record')continue;
      const fields=type.elementType.fields,n=old.valueType.elementType.fields.length;
      if(fields.length<=n||!same(old.valueType,{...type,elementType:{...type.elementType,fields:fields.slice(0,n)}}))continue;
      const store=field.id,added=fields.slice(n),constraints=next.constraints.filter(c=>c.condition?.op==='every'&&c.condition.collection?.id===store).map(c=>c.id);
      if(store==='field.collection.rows'&&next.id?.startsWith('space.llm.collection.')){
        const add=next.actions.find(a=>a.id==='action.collection.add');
        const edit=next.actions.find(a=>a.id==='action.collection.edit');
        const introduced=(f,op)=>{
          const input=op?.inputFields.find(i=>i.id===op.id.split('.').at(-1)+'.'+f.id);
          return input&&same(input.valueType,f.valueType)&&input.sourceRefs?.some(id=>/^source\.evolution\.(?:collection-rules|optional-column)-[a-f0-9]{24}$/u.test(id));
        };
        const defaults={};
        for(const f of added){
          if(!introduced(f,add)||(edit&&!introduced(f,edit)))break;
          if(f.valueType.kind==='integer'&&f.nullable)defaults[f.id]=null;
          else if(f.valueType.kind==='bool'&&!f.nullable)defaults[f.id]=false;
          else if(f.valueType.kind==='text'&&!f.nonEmpty&&!f.nullable)defaults[f.id]='';
          else break;
        }
        if(Object.keys(defaults).length===added.length)extensions.push({store,previousKeys:fields.slice(0,n).map(f=>f.id),defaults,constraints});
        continue;
      }
      if(store==='field.interaction.rows'&&next.presentation?.surface?.kind==='worksheet'&&previous.presentation?.surface?.kind==='worksheet'&&
         !previous.presentation.surface.pendingFlag&&next.presentation.surface.pendingFlag?.key===added[0].id&&added.length===1&&added[0].valueType.kind==='integer'){
        const key=added[0].id,flag=next.presentation.surface.inputs.at(-1);
        const introduced=['run','edit'].every(op=>next.actions.find(a=>a.id==='action.interaction.'+op)?.inputFields.some(i=>i.id===op+'.'+key&&i.sourceRefs?.some(id=>id.startsWith('source.evolution.'))));
        if(introduced&&flag?.key===key&&flag.whole&&flag.min===0&&flag.max===1)
          extensions.push({store,previousKeys:fields.slice(0,n).map(f=>f.id),defaults:{[key]:-1000},constraints});
        continue;
      }
      if(store==='field.interaction.rows'&&next.presentation?.surface?.kind==='worksheet'&&previous.presentation?.surface?.kind==='worksheet'&&
         !previous.presentation.surface.rateSchedule&&!previous.presentation.surface.formulaHistory&&(next.presentation.surface.rateSchedule?.length||next.presentation.surface.formulaHistory?.length)&&added.length===1&&added[0].id==='rateEdition'&&added[0].valueType.kind==='integer'){
        const written=next.actions.find(a=>a.id==='action.interaction.run')?.effects.find(e=>e.fieldId===store)?.value?.right?.items?.[0]?.fields?.rateEdition;
        if(written?.op==='literal'&&written.value===(next.presentation.surface.rateSchedule??next.presentation.surface.formulaHistory).length)
          extensions.push({store,previousKeys:fields.slice(0,n).map(f=>f.id),defaults:{rateEdition:0},constraints});
        continue;
      }
      if(store.startsWith('field.work.rows')&&next.id?.startsWith('space.llm.workspace')){
        const idx=store.slice('field.work.rows'.length),add=next.actions.find(a=>a.id===`action.work.add${idx}`);
        const insert=add?.effects.find(e=>e.fieldId===store)?.value?.right?.items?.[0]?.fields;
        if(!insert)continue;
        const defaults={};
        for(const f of added){
          const expr=insert[f.id];
          if(f.id==='author'&&f.valueType.kind==='text'&&expr?.op==='actorId')defaults.author='';
          else if(f.valueType.kind==='bool'&&expr?.op==='literal'&&typeof expr.value==='boolean')defaults[f.id]=expr.value;
          else break;
        }
        if(Object.keys(defaults).length===added.length)extensions.push({store,previousKeys:fields.slice(0,n).map(f=>f.id),defaults,constraints});
        continue;
      }
      if(!same(added.map(f=>f.id),Object.keys(repeatColumns)))continue;
      const effects=next.actions.flatMap(a=>a.effects.filter(e=>e.fieldId===store).map(e=>e.value));
      const inserts=effects.filter(v=>v.op==='concat').flatMap(v=>v.right?.items??[]);
      if(!inserts.length||!next.actions.some(a=>a.id.endsWith('.retry')&&a.effects.some(e=>e.fieldId===store&&e.value?.value?.then?.fields?.retryCount?.operator==='add')))continue;
      if(!added.every(({id,valueType})=>inserts.every(i=>{
        const literal=i.fields?.[id];return literal?.op==='literal'&&literal.value===repeatColumns[id]&&same(literal.valueType,valueType);
      })))continue;
      extensions.push({store,previousKeys:fields.slice(0,n).map(f=>f.id),defaults:{...repeatColumns},constraints});
    }
  }
  return extensions;
}

// Recover display facts from the operative guards. Both the prototype and the
// standalone package consume this projection, without looking up chat history.
export function repeatFacts(model){
  const result=[];
  function terms(n){return n?.op==='all'?n.args.flatMap(terms):[n];}
  for(const retry of model.actions??[]){
    if(!retry.id.endsWith('.retry'))continue;
    const actionId=retry.id.slice(0,-6),approve=model.actions.find(a=>a.id===actionId+'.approveRetry');
    const owner=model.roles.find(r=>approve?.allowedRoles?.length===1&&approve.allowedRoles[0]===r.id);
    const min=terms(approve?.guard).find(t=>t?.op==='compare'&&t.operator==='gte'&&t.left?.fieldId==='retryCount'&&t.right?.op==='literal');
    const margin=terms(retry.guard).find(t=>t?.op==='compare'&&t.operator==='gte'&&t.left?.operator==='subtract'&&t.right?.op==='literal');
    const unit=retry.inputFields.find(f=>f.id===margin?.left.left?.id)?.name.match(/[（(]([^()（）]+)[）)]$/u)?.[1];
    if(!owner||!unit||!min||!Number.isSafeInteger(margin?.right.value)||!Number.isSafeInteger(min.right.value))continue;
    result.push({kind:'repeat',id:retry.id+'.policy',label:retry.name,approver:owner.name,actionId:retry.id,initial:actionId,approval:approve.id,
      limit:min.right.value,reserve:margin.right.value,unit});
  }
  return result;
}
export function withRepeatFacts(model,facts){
  const rules=repeatFacts(model);
  if(!rules.length)return facts;
  return [...facts.filter(f=>f.kind!=='handoff'||!rules.some(r=>[r.actionId,r.approval].includes(f.actionId))),...rules];
}
