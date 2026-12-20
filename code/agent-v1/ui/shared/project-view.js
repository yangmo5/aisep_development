// Build grants from the loaded, authorized trial. Model output carries layout
// hints, never the set of handlers, the principal or a raw service endpoint.
export function projectViewContract({projectId,basis,bindings,roleId}){
 const {working,roleId:current,participant=1,mode,surface,commands=[],queries=[]}=bindings;
 const actorId=bindings.actorId??`${roleId}.${participant}`;
 const declaration={version:basis,scope:{projectId,roleId,actorId},queries:{},commands:{},effects:{}};
 const result={declaration,samples:{},semantics:{}};
 const allowed=(items,id)=>items.find(op=>op.id===id&&op.allowedRoles?.includes(roleId));
 const p=surface?.plan;
 if(!basis||basis!==working?.hash||mode!=='role'||roleId!==current||p?.kind!=='pulse')return result;
 const rows=allowed(queries,'query.interaction.rows');
 if(!rows||!Array.isArray(surface.rows))return result;
 const settings={mask:'number',bpm:'number'};
 declaration.effects={play:{input:settings,output:null},stop:{input:{},output:null}};
 result.semantics.play={...p,local:true};
 if(p.save){
   const shape={id:'string',name:'string',...settings};
   if(Object.keys(shape).every(key=>rows.columns.some(c=>c.id===key)))declaration.queries.rows={input:{},output:[shape]};
   const save=allowed(commands,'action.interaction.save');
   if(declaration.queries.rows&&save&&save.inputs.length===4&&Object.keys(shape).every(key=>save.inputs.some(i=>i.id==='save.'+key)))
     declaration.commands.save={input:shape,output:null};
 }
 return result;
}
