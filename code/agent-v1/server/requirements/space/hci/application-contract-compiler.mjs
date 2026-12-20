import {clientInputs} from '../../calendar.mjs';
// Deterministic 0-LLM compiler for the generated Web+SQLite application contract.
//
// The compiler is a pure function of the reviewed authoring context: it calls no
// model, reads no clock or random source and returns the same draft for the same
// input (the only inputs are `input` and `defaults`). It proposes engineering
// only. The adopted native model, operation identities, presentation bindings and
// source closure stay fixed review data, and the fixed identity-session binding,
// the `/auth/*` transport routes, `migrations/000-auth.sql`, the maintained guide
// pin and the independent verification suite pins remain server-owned:
// `completeContract()` injects them and re-runs the authoritative validator.
//
// Projection rules:
//   * one SQLite `STRICT` table per projected entity, one column per entity field
//     plus a surrogate `row_id INTEGER PRIMARY KEY` (a stable row identity that
//     never depends on business values);
//   * scalar fields use native `STRICT` type affinity with bounded pure `CHECK`
//     predicates only (`length`, `IN`, `BETWEEN`); declared enum members become
//     an `IN` list and `entityRef` stores the referenced row's business key;
//   * `record` and `list` fields are collections the application reads and writes
//     as one document, so each is a single validated JSON `TEXT` column
//     (`json_valid` + `json_type`) rather than a second table with a different
//     shape. The exact same JSON shape is used by every generated request and
//     response schema, so browser, HTTP, repository and database code share one
//     representation;
//   * one HTTP operation per adopted command or query on a deterministic slug of
//     the operation id (POST for commands, GET for queries);
//   * one screen per projected entity that owns presentation bindings plus one
//     screen per query that is not bound to an entity; every adopted presentation
//     binding appears in exactly one screen;
//   * a Node-builtin local web application package (server, management CLI,
//     browser assets, ordered migrations, README) with no runtime dependencies.
import {APPLICATION_PROCESS_PROTOCOL} from '../../../engine2/application-profile.mjs';
import {assertEvolution,closed,plain} from './evolution-candidate-store.mjs';

const INVALID='APPLICATION_ENVIRONMENT_AUTHORING_INVALID';
const PROFILE_SOURCE_SCHEMA='aisep-application-profile-source/3';
const PROFILE_SCHEMA='aisep-generated-web-sqlite/3';
// The profile validates screen, migration and presentation-target identities with
// a narrower portable identifier class than the native RDL identifier pattern.
const PROFILE_ID=/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const HEALTH_PATH='/health';
const PUBLIC_WEB_PATH='/';
const COMMAND_ROUTE_PREFIX='/api/commands';
const QUERY_ROUTE_PREFIX='/api/queries';
const DATABASE_FILE='application.sqlite';
const CONTENT_TYPE='text/html; charset=utf-8';
const MAX_OPERATIONS=256;
const MAX_SCREENS=128;
const SCREEN_BINDING_LIMIT=256;
const MAX_PACKAGE_FILES=1024;
const MAX_MIGRATIONS=128;
const MAX_TEXT_LENGTH=20000;
const MAX_REFERENCE_LENGTH=200;
const MAX_TITLE_LENGTH=300;
const MAX_ROUTE_SEGMENT=80;
const MAX_RATIONALE_LENGTH=1200;
const MAX_DRAFT_BYTES=600*1024;
const MAX_TYPE_DEPTH=8;
const SUPPORTED_KINDS=Object.freeze(['text','bool','integer','enum','entityRef','record','list']);
// Server-owned authentication schema/tables that a proposal never declares.
const RESERVED_TABLES=Object.freeze(['aisep_auth_users','aisep_auth_sessions']);
// The generated application ships these files. `completeContract()` appends
// `migrations/000-auth.sql`, so the compiler never declares it.
const DEFAULT_FILES=Object.freeze([
  'package.json','README.md','server.mjs','manage.mjs',
  'lib/auth.mjs','lib/db.mjs','lib/http.mjs','lib/repository.mjs','lib/validation.mjs','lib/extensions.mjs',
  'public/index.html','public/app.js','public/auth.js','public/styles.css','public/theme.css',
]);
// The operator account-provisioning command the generated README documents
// verbatim; the black-box acceptance adapter discovers it from that README.
// Accounts are created only by an explicit operator command, never shipped.
const MANAGEMENT_CLI='node manage.mjs user add --username <name> --password <password> --roles <roleId>[,<roleId>]';

// `assertEvolution` needs an explicit error code; every failure in this module
// reports the same deterministic authoring-invalid contract.
const must=(condition,message)=>assertEvolution(condition,INVALID,message);
const list=value=>(Array.isArray(value)?value:[]);
const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const deny=message=>must(false,message);

// Deterministic, dependency-free SQL identifier normalization.
function sqlToken(value,fallback){
  const base=(typeof value==='string'?value:'').toLowerCase().replace(/[^a-z0-9]+/gu,'_').replace(/^_+|_+$/gu,'').slice(0,96);
  if(!base)return fallback;
  return /^[0-9]/u.test(base)?'t_'+base:base;
}
// Deterministic route/screen segment normalization (hyphenated, bounded).
function routeSegment(value,fallback){
  const base=(typeof value==='string'?value:'').toLowerCase().replace(/[^a-z0-9]+/gu,'-').replace(/^-+|-+$/gu,'').slice(0,MAX_ROUTE_SEGMENT);
  return base||fallback;
}
function nameSequencer(separator,reserved=[]){
  const taken=new Set(reserved);
  return preferred=>{
    let name=preferred,index=1;
    while(taken.has(name))name=`${preferred}${separator}${++index}`;
    taken.add(name);
    return name;
  };
}
function labelOf(item,fallback){
  const name=typeof item?.name==='string'?item.name.trim():'';
  return name||fallback;
}
function sqlLiteral(value){return "'"+String(value).replaceAll("'","''")+"'";}

function enumMembers(model,enumId){
  const term=list(model?.terms).find(entry=>plain(entry)&&entry.id===enumId);
  return list(term?.members).filter(member=>typeof member==='string');
}

// JSON transport projection. This mirrors `valueSchema`/`fieldsSchema` in
// application-environment-authoring.mjs, because `completeContract()` overwrites
// every known native request schema with exactly that projection; keeping one
// local definition avoids a module cycle when this compiler replaces the
// model-backed author.
function valueJsonSchema(type,model,owner){
  must(plain(type),`${owner} declares no JSON value type object.`);
  if(type.kind==='text'||type.kind==='entityRef')return {type:'string'};
  if(type.kind==='bool')return {type:'boolean'};
  if(type.kind==='integer')return {type:'integer',minimum:Number.MIN_SAFE_INTEGER,maximum:Number.MAX_SAFE_INTEGER};
  if(type.kind==='enum')return {type:'string',enum:enumMembers(model,type.enumId)};
  if(type.kind==='list')return {type:'array',items:valueJsonSchema(type.elementType,model,`${owner} list element`)};
  if(type.kind==='record')return fieldsJsonSchema(type.fields,model,`${owner} record`);
  return deny(`${owner} declares unsupported value type ${JSON.stringify(typeof type.kind==='string'?type.kind:null)}; this compiler projects only ${SUPPORTED_KINDS.join(', ')}.`);
}
function fieldsJsonSchema(fields,model,owner){
  must(Array.isArray(fields),`${owner} declares no typed field list.`);
  const seen=new Set();
  for(const field of fields){
    must(plain(field)&&typeof field.id==='string'&&field.id.length>0,`${owner} declares a field without a stable identifier.`);
    must(!seen.has(field.id),`${owner} declares field ${field.id} more than once.`);
    seen.add(field.id);
  }
  return object(Object.fromEntries(fields.map(field=>{
    let schema=valueJsonSchema(field.valueType,model,`${owner} field ${field.id}`);
    if(field.nonEmpty===true&&schema.type==='string')schema={...schema,minLength:1};
    if(field.nonEmpty===true&&schema.type==='array')schema={...schema,minItems:1};
    if(field.nullable===true)schema={anyOf:[schema,{type:'null'}]};
    return [field.id,schema];
  })));
}

// Reject an adopted field whose declared type this profile cannot persist. A
// silent substitution would fabricate business semantics, so the projection is
// refused instead.
function assertSupportedType(type,model,owner,depth){
  must(plain(type)&&typeof type.kind==='string'&&SUPPORTED_KINDS.includes(type.kind),
    `${owner} uses unsupported value type ${JSON.stringify(typeof type?.kind==='string'?type.kind:null)}; this compiler projects only ${SUPPORTED_KINDS.join(', ')}.`);
  must(depth<=MAX_TYPE_DEPTH,`${owner} nests value types deeper than the finite projection limit ${MAX_TYPE_DEPTH}.`);
  if(type.kind==='enum')must(enumMembers(model,type.enumId).length>0,
    `${owner} declares enum ${String(type.enumId)} without a non-empty declared member set; its storage domain cannot be represented.`);
  if(type.kind==='list')assertSupportedType(type.elementType,model,`${owner} list element`,depth+1);
  if(type.kind==='record'){
    must(Array.isArray(type.fields),`${owner} declares a record without a typed field list.`);
    const seen=new Set();
    for(const field of type.fields){
      must(plain(field)&&typeof field.id==='string'&&field.id.length>0&&!seen.has(field.id),
        `${owner} declares a record field without a unique stable identifier.`);
      seen.add(field.id);
      assertSupportedType(field.valueType,model,`${owner} record field ${field.id}`,depth+1);
    }
  }
}
function assertField(field,model,owner){
  must(plain(field)&&typeof field.id==='string'&&field.id.trim().length>0,`${owner} declares a field without a stable identifier.`);
  assertSupportedType(field.valueType,model,`${owner} field ${field.id}`,1);
}

// ---------------------------------------------------------------------------
// Authoring context.
// ---------------------------------------------------------------------------
function readContext(input,defaults){
  must(plain(input),'The deterministic contract compiler needs the reviewed application authoring context.');
  must(plain(defaults)&&Array.isArray(defaults.libraries)&&plain(defaults.verification),
    'The deterministic contract compiler must receive the trusted application defaults (libraries and verification).');
  const specification=plain(input.specification)?input.specification:null;
  must(specification&&plain(specification.model),'The authoring context carries no adopted native requirement model to project.');
  const semantics=plain(input.semantics)?input.semantics:null;
  must(semantics&&Array.isArray(semantics.operations)&&Array.isArray(semantics.entities)&&Array.isArray(semantics.presentationBindings),
    'The authoring context carries no adopted operation, entity and presentation identity closure.');
  const model=specification.model;
  must(plain(model)&&Array.isArray(model.entities),'The adopted native model declares no entity collection.');
  const queryModule=plain(specification.queryModule)?specification.queryModule:null;
  must(queryModule===null||Array.isArray(queryModule.queries),'The adopted query module declares no bounded query collection.');
  // The compiler never invents native scope: an empty closure is unprojectable.
  must(semantics.operations.length>0,'The adopted closure exposes no command or query operation; a generated application needs at least one operation.');
  must(semantics.operations.length<=MAX_OPERATIONS,`The adopted closure exposes ${semantics.operations.length} operations, above the profile limit ${MAX_OPERATIONS}.`);
  must(semantics.presentationBindings.length>0,'The adopted closure declares no presentation binding; the profile requires at least one explicit screen control binding.');
  const adoptedEntities=new Set();
  for(const entry of semantics.entities){
    must(plain(entry)&&typeof entry.id==='string'&&entry.id.length>0,'Every adopted entity needs a stable identifier.');
    must(!adoptedEntities.has(entry.id),`Adopted entity ${entry.id} is declared more than once.`);
    adoptedEntities.add(entry.id);
  }
  return {specification,model,semantics,queryModule,adoptedEntities};
}

// Query to entity binding for screen placement: a query belongs to an entity
// screen when exactly one adopted entity appears in its declared input types as
// an `entityRef`; otherwise the query owns its own screen.
function queryEntityId(query,projectedEntityIds){
  const referenced=new Set();
  const visit=(type,depth)=>{
    if(depth>MAX_TYPE_DEPTH||!plain(type))return;
    if(type.kind==='entityRef'&&projectedEntityIds.has(type.entityId))referenced.add(type.entityId);
    else if(type.kind==='list')visit(type.elementType,depth+1);
    else if(type.kind==='record'&&Array.isArray(type.fields))for(const field of type.fields)visit(field?.valueType,depth+1);
  };
  for(const field of list(query.inputFields))visit(field?.valueType,1);
  return referenced.size===1?[...referenced][0]:null;
}

// ---------------------------------------------------------------------------
// Entity, operation, HTTP, screen and schema projection.
// ---------------------------------------------------------------------------
function writtenEntityIds(model,semantics){
  const actions=new Map(list(model.actions).filter(action=>plain(action)&&typeof action.id==='string').map(action=>[action.id,action]));
  const written=new Set();
  for(const entry of semantics.operations)if(entry.kind==='command'){
    const entityId=actions.get(entry.id)?.entityId;
    if(typeof entityId==='string')written.add(entityId);
  }
  return written;
}

function projectEntities(model,adoptedEntities,written){
  const entityById=new Map(list(model.entities).filter(entity=>plain(entity)&&typeof entity.id==='string').map(entity=>[entity.id,entity]));
  for(const entityId of adoptedEntities)must(entityById.has(entityId),
    `Adopted entity ${entityId} has no declaration in the reviewed native model; its fields cannot be persisted.`);
  // An adopted command writes one entity. When that entity is outside the adopted
  // entity scope its state still needs persistence, so it is projected too; the
  // native model remains the only source of its field shapes.
  const projected=list(model.entities).filter(entity=>plain(entity)&&typeof entity.id==='string'
    &&(adoptedEntities.has(entity.id)||written.has(entity.id)));
  must(projected.length>0,'The adopted closure declares no entity that the generated SQLite profile can persist.');
  return projected.map(entity=>{
    const fields=list(entity.fields);
    for(const field of fields)assertField(field,model,`Entity ${entity.id}`);
    return {id:entity.id,entity,fields};
  });
}

function projectOperations(model,queryModule,semantics,projectedEntityIds){
  const actions=new Map(list(model.actions).map(action=>[action.id,action]));
  const queries=new Map(list(queryModule?.queries).map(query=>[query.id,query]));
  const entityById=new Map(list(model.entities).filter(entity=>plain(entity)&&typeof entity.id==='string').map(entity=>[entity.id,entity]));
  const seen=new Set();
  return semantics.operations.map(entry=>{
    must(plain(entry)&&typeof entry.id==='string'&&entry.id.length>0,'Every adopted operation needs a stable identifier.');
    must(!seen.has(entry.id),`Adopted operation ${entry.id} is declared more than once.`);
    seen.add(entry.id);
    must(entry.kind==='command'||entry.kind==='query',
      `Adopted operation ${entry.id} declares unsupported kind ${JSON.stringify(entry.kind)}; only command and query operations are exposed.`);
    if(entry.kind==='command'){
      const action=actions.get(entry.id);
      must(action,`Adopted command ${entry.id} has no command declaration in the reviewed native model.`);
      must(typeof action.entityId==='string'&&entityById.has(action.entityId)&&projectedEntityIds.has(action.entityId),
        `Adopted command ${entry.id} targets entity ${String(action.entityId)} that the reviewed native model does not declare as a persistable entity.`);
      const entity=entityById.get(action.entityId),inputFields=clientInputs(action);
      inputFields.forEach((field,index)=>assertField(field,model,`Command ${entry.id} input ${index+1}`));
      return {
        id:entry.id,kind:'command',entityId:action.entityId,inputFields,
        requestSchema:fieldsJsonSchema(inputFields,model,`Command ${entry.id} input`),
        responseSchema:object({
          ok:{const:true},
          row:{anyOf:[fieldsJsonSchema(list(entity.fields),model,`Entity ${entity.id}`),{type:'null'}]},
        }),
      };
    }
    const query=queries.get(entry.id);
    must(query,`Adopted query ${entry.id} has no query declaration in the reviewed native query module.`);
    const inputFields=list(query.inputFields);
    inputFields.forEach((field,index)=>assertField(field,model,`Query ${entry.id} input ${index+1}`));
    const resultType=query.resultType;
    must(plain(resultType)&&resultType.kind==='list'&&plain(resultType.elementType)&&resultType.elementType.kind==='record'
      &&Array.isArray(resultType.elementType.fields),
    `Query ${entry.id} declares no list-of-record resultType; its projection cannot be represented as an application row contract.`);
    const resultFields=resultType.elementType.fields;
    resultFields.forEach((field,index)=>assertField(field,model,`Query ${entry.id} result ${index+1}`));
    const entityId=queryEntityId(query,projectedEntityIds);
    return {
      id:entry.id,kind:'query',entityId,inputFields,resultFields,
      requestSchema:fieldsJsonSchema(inputFields,model,`Query ${entry.id} input`),
      responseSchema:object({rows:{type:'array',items:fieldsJsonSchema(resultFields,model,`Query ${entry.id} result`)}}),
    };
  });
}

function projectHttp(operations,model){
  const title=typeof model.title==='string'?model.title.replaceAll('\0','').trim().slice(0,MAX_TITLE_LENGTH):'';
  must(title.length>0,'The adopted native model declares no title; the public web response must return the actual application title.');
  const usedPaths=new Set([HEALTH_PATH,PUBLIC_WEB_PATH]);
  const httpOperations=operations.map(operation=>{
    const prefix=operation.kind==='command'?COMMAND_ROUTE_PREFIX:QUERY_ROUTE_PREFIX;
    const segment=routeSegment(operation.id,'operation');
    let path=`${prefix}/${segment}`,index=1;
    while(usedPaths.has(path))path=`${prefix}/${segment}-${++index}`;
    usedPaths.add(path);
    return {
      operationId:operation.id,
      method:operation.kind==='command'?'POST':'GET',
      path,
      requestSchema:operation.requestSchema,
      responseSchema:operation.responseSchema,
    };
  });
  return {operations:httpOperations,publicWeb:{path:PUBLIC_WEB_PATH,statusCode:200,contentType:CONTENT_TYPE,bodyIncludes:title}};
}

function projectScreens(operations,projectedEntities,semantics){
  const seenBindings=new Set();
  for(const binding of semantics.presentationBindings){
    must(plain(binding)&&typeof binding.id==='string'&&binding.id.length>0,'Every adopted presentation binding needs a stable identifier.');
    must(!seenBindings.has(binding.id),`Adopted presentation binding ${binding.id} is declared more than once.`);
    seenBindings.add(binding.id);
    const target=operations.find(operation=>operation.id===binding.targetObjectId);
    must(target,`Presentation binding ${binding.id} targets ${String(binding.targetObjectId)}, which is not an adopted operation; adopted scope cannot be hidden or invented.`);
    must(PROFILE_ID.test(binding.targetObjectId),
      `Presentation binding ${binding.id} targets operation ${binding.targetObjectId}, whose identifier is outside the profile's portable operation identifier class; the binding cannot be projected.`);
  }
  const bindingsFor=ownedIds=>{
    const ids=[];
    for(const binding of semantics.presentationBindings)if(ownedIds.has(binding.targetObjectId))ids.push(binding.id);
    return ids;
  };
  const screens=[],screenIds=nameSequencer('-');
  const push=(id,title,responsibility,presentationBindingIds)=>{
    must(presentationBindingIds.length>0,`Screen ${id} would reference no adopted presentation binding.`);
    must(presentationBindingIds.length<=SCREEN_BINDING_LIMIT,
      `Screen ${id} would reference ${presentationBindingIds.length} presentation bindings, above the profile limit ${SCREEN_BINDING_LIMIT}.`);
    screens.push({id:screenIds(id),title,responsibility,presentationBindingIds});
  };
  // One screen per projected entity that owns at least one adopted binding: the
  // record list plus the entity's command forms.
  for(const projected of projectedEntities){
    const owned=new Set(operations.filter(operation=>operation.entityId===projected.id).map(operation=>operation.id));
    const presentationBindingIds=bindingsFor(owned);
    if(!presentationBindingIds.length)continue;
    const label=labelOf(projected.entity,projected.id);
    const commandLabels=operations.filter(operation=>operation.entityId===projected.id&&operation.kind==='command')
      .slice(0,6).map(operation=>labelOf(operation.action,operation.id));
    const forms=commandLabels.length
      ?`open the ${commandLabels.join(', ')} form${commandLabels.length>1?'s':''} for this entity`
      :'render its declared fields as read-only detail';
    push(`screen.entity.${routeSegment(projected.id,'entity')}`,`${label} records`,
      `List every recorded ${label} row with its declared scalar and collection values, ${forms}, and render loading, empty, denied, unknown, pending and failure states without inventing business data; the native guards, allowed roles and effects remain the only authorization authority.`,
      presentationBindingIds);
  }
  // One screen per query that is not bound to a projected entity.
  for(const operation of operations){
    if(operation.kind!=='query'||operation.entityId!==null)continue;
    const presentationBindingIds=bindingsFor(new Set([operation.id]));
    if(!presentationBindingIds.length)continue;
    const label=labelOf(operation.query,operation.id);
    push(`screen.query.${routeSegment(operation.id,'query')}`,`${label} results`,
      `Run the ${label} query with its declared input fields, render the projected columns as a result list, and show loading, empty, denied, unknown, pending and failure states without inventing business data; the native query visibility, predicate and allowed roles remain authoritative.`,
      presentationBindingIds);
  }
  const covered=screens.flatMap(screen=>screen.presentationBindingIds),uniqueCovered=new Set(covered);
  must(uniqueCovered.size===covered.length,'Each adopted presentation binding must belong to exactly one screen.');
  const missing=semantics.presentationBindings.filter(binding=>!uniqueCovered.has(binding.id));
  must(missing.length===0,`Presentation binding ${missing[0]?.id} targets no screen; every adopted binding needs one explicit screen responsibility.`);
  must(screens.length>0,'The adopted closure produced no screen; the profile requires explicit screen responsibilities.');
  must(screens.length<=MAX_SCREENS,`The adopted closure produced ${screens.length} screens, above the profile limit ${MAX_SCREENS}.`);
  return screens;
}

function columnDefinition(field,column,model){
  const type=field.valueType,nullable=field.nullable===true;
  let sqlType='TEXT',predicate;
  if(type.kind==='text')predicate=`length(${column}) BETWEEN ${field.nonEmpty===true?1:0} AND ${MAX_TEXT_LENGTH}`;
  else if(type.kind==='bool'){sqlType='INTEGER';predicate=`${column} IN (0, 1)`;}
  else if(type.kind==='integer'){sqlType='INTEGER';predicate=`${column} BETWEEN ${Number.MIN_SAFE_INTEGER} AND ${Number.MAX_SAFE_INTEGER}`;}
  else if(type.kind==='enum')predicate=`${column} IN (${enumMembers(model,type.enumId).map(sqlLiteral).join(', ')})`;
  else if(type.kind==='entityRef')predicate=`length(${column}) BETWEEN 1 AND ${MAX_REFERENCE_LENGTH}`;
  else if(type.kind==='record')predicate=`json_valid(${column}) AND json_type(${column}) = 'object'`;
  else if(type.kind==='list')predicate=`json_valid(${column}) AND json_type(${column}) = 'array'`;
  else return deny(`Column ${column} declares unsupported value type ${JSON.stringify(type.kind)}.`);
  return [
    sqlType,
    ...(nullable?[]:['NOT NULL']),
    `CHECK (${nullable?`${column} IS NULL OR (${predicate})`:predicate})`,
  ].join(' ');
}

function projectDatabase(projectedEntities,model){
  const tableNames=nameSequencer('_',RESERVED_TABLES),indexNames=nameSequencer('_');
  const tables=[],indexes=[];
  for(const projected of projectedEntities){
    const table=tableNames(sqlToken(projected.id,'entity'));
    const columns=nameSequencer('_',['row_id']);
    const mapped=projected.fields.map(field=>({field,column:columns(sqlToken(field.id,'field'))}));
    const definitions=['row_id INTEGER PRIMARY KEY',...mapped.map(({field,column})=>`${column} ${columnDefinition(field,column,model)}`)];
    // A confirmed interval has its own clock. A later measurement must not
    // reset it. Declare its anchor in the proposed database before approval.
    if(projected.id==='entity.activity'&&model.presentation?.activity?.reminder&&mapped.some(({field})=>field.id==='field.activity.enabled')){
      definitions.push('interval_started_at INTEGER CHECK (interval_started_at IS NULL OR interval_started_at >= 0)');
    }
    tables.push(`CREATE TABLE ${table} (${definitions.join(', ')}) STRICT;`);
    // Reference columns are the only lookup key the storage contract can infer.
    for(const {field,column} of mapped)if(field.valueType.kind==='entityRef')
      indexes.push(`CREATE INDEX ${indexNames(`idx_${table}_${column}`)} ON ${table} (${column});`);
  }
  must(tables.length>0,'The generated SQLite profile requires at least one application table.');
  // Ordered migrations: one logical change per file, and `schemaSql` is exactly
  // their concatenation. `completeContract()` prepends the server-owned auth
  // migration, so no authentication object appears here.
  const migrations=[{id:'app-schema',path:'migrations/001-schema.sql',sql:tables.join('\n')}];
  if(indexes.length)migrations.push({id:'app-indexes',path:'migrations/002-indexes.sql',sql:indexes.join('\n')});
  must(migrations.length<=MAX_MIGRATIONS,`The generated schema needs ${migrations.length} migrations, above the profile limit ${MAX_MIGRATIONS}.`);
  return {migrations,schemaSql:migrations.map(migration=>migration.sql).join('\n')};
}

/**
 * Deterministically compile a complete `aisep-application-profile-source/3`
 * contract for the `aisep-generated-web-sqlite/3` profile from the reviewed
 * application authoring context. The function is pure: no model call, no clock,
 * no randomness, no filesystem or network access, and identical inputs always
 * return an identical draft.
 *
 * The returned draft is exactly the closed shape `completeContract()` accepts:
 * `{contract, rationale, ioBasis: []}`. `contract` declares the package file set,
 * one HTTP operation per adopted command/query, one screen per presentation
 * scope, ordered SQLite migrations whose concatenation is `database.schemaSql`,
 * the Node start/management entries and empty `ioBindings`/`dependencies`/internal
 * scopes; the caller completes it with the server-owned authentication binding,
 * `/auth/*` routes, `migrations/000-auth.sql` and the trusted guide/suite pins.
 * Nothing here grants acceptance, verification or human approval.
 *
 * @param {object} input Exactly the object returned by
 *   `readApplicationEnvironmentAuthoringContext(projectDir, expectedWorking, replaces)`:
 *   `{specification: {model, queryModule, semanticPlans, scenarios, presentationBindings, ...},
 *   semantics: {operations, entities, presentationBindings}, ...}`.
 * @param {object} defaults The value returned by `trustedDefaults(context)`:
 *   `{libraries, verification, authentication, connector, registry}`. It is used
 *   as given; its libraries and verification pins become the contract's declared
 *   obligations, and its authentication/connector ownership is never redeclared.
 * @returns {{contract: object, rationale: string, ioBasis: []}} The closed draft.
 * @throws {Error} `APPLICATION_ENVIRONMENT_AUTHORING_INVALID` when the adopted
 *   closure cannot be projected (no operation or binding, an unsupported entity
 *   field value type, an unknown entity/operation reference, or a query without a
 *   list-of-record result projection).
 */
export function compileApplicationContractDraft(input,defaults){
  const {model,semantics,queryModule,adoptedEntities}=readContext(input,defaults);
  const projectedEntities=projectEntities(model,adoptedEntities,writtenEntityIds(model,semantics));
  const projectedEntityIds=new Set(projectedEntities.map(projected=>projected.id));
  const operations=projectOperations(model,queryModule,semantics,projectedEntityIds);
  const http=projectHttp(operations,model);
  const screens=projectScreens(operations,projectedEntities,semantics);
  const database=projectDatabase(projectedEntities,model);
  const files=[...DEFAULT_FILES,...database.migrations.map(migration=>migration.path)];
  must(files.length<=MAX_PACKAGE_FILES,`The generated package declares ${files.length} files, above the profile limit ${MAX_PACKAGE_FILES}.`);
  const contract={
    schema:PROFILE_SOURCE_SCHEMA,
    profile:PROFILE_SCHEMA,
    package:{root:'application',files},
    http:{healthPath:HEALTH_PATH,operations:http.operations,publicWeb:http.publicWeb,transportRoutes:[]},
    screens,
    database:{engine:'sqlite',file:DATABASE_FILE,schemaSql:database.schemaSql,migrations:database.migrations},
    launch:{runtime:'node',entryPoint:'server.mjs',managementEntryPoint:'manage.mjs',protocol:APPLICATION_PROCESS_PROTOCOL},
    libraries:structuredClone(defaults.libraries),
    verification:structuredClone(defaults.verification),
    native:{internalOperations:[],internalPresentationBindingIds:[]},
    ioBindings:[],
    dependencies:[],
  };
  const rationale=[
    'Deterministic 0-LLM projection of the adopted native closure: one SQLite STRICT table per projected entity with a surrogate row_id primary key,',
    'collection and record fields persisted as bounded validated JSON TEXT, one POST or GET route per adopted command or query under /api,',
    'one screen per entity that owns presentation bindings plus one per unbound query covering every adopted binding exactly once,',
    'and a Node-builtin local web package (server.mjs, manage.mjs, browser assets, ordered migrations, README.md).',
    `README.md documents the operator-only management CLI verbatim: ${MANAGEMENT_CLI}; node manage.mjs migrate and node manage.mjs backup --out <file> also exist, and no account ships by default.`,
    'The identity-session binding, /auth/* routes and migrations/000-auth.sql stay server-owned; guide and suite pins are the trusted defaults.',
    'No acceptance, verification result or human approval is claimed.',
  ].join(' ');
  must(rationale.length<=MAX_RATIONALE_LENGTH,`The compiled engineering rationale exceeds ${MAX_RATIONALE_LENGTH} characters.`);
  must(rationale.trim().length>0,'The compiled engineering rationale must describe the projection.');
  const draft={contract,rationale,ioBasis:[]};
  must(closed(draft,['contract','rationale'],['ioBasis']),'The compiled draft must be the closed contract/rationale/ioBasis shape.');
  must(Buffer.byteLength(JSON.stringify(draft))<=MAX_DRAFT_BYTES,`The compiled engineering draft exceeds ${MAX_DRAFT_BYTES} bytes.`);
  return draft;
}
