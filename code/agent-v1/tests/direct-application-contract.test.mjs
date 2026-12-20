// Direct (0-LLM) application contract compiler test.
//
// The synthetic authoring input below mirrors the shape returned by
// `readApplicationEnvironmentAuthoringContext()`: a native requirement model, a
// query module, presentation bindings and the semantic identity closure derived
// exactly like `nativeBindings()`. Nothing here reads repository data or
// experiments, and no test asserts a business acceptance result.
import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../server/requirements/identity.mjs';
import {completeContract,fieldsSchema,trustedDefaults} from '../server/requirements/space/hci/application-environment-authoring.mjs';
import {compileApplicationContractDraft} from '../server/requirements/space/hci/application-contract-compiler.mjs';
import {validateApplicationSourceContract} from '../server/engine2/application-profile.mjs';
import {expectedApplicationSchema} from '../server/core/application-web-sqlite-schema.mjs';

const SOURCE='source.topic-brief';
const MANAGEMENT_CLI='node manage.mjs user add --username <name> --password <password> --roles <roleId>[,<roleId>]';
const FILE_EXTENSION=/\.(?:mjs|js|json|html|css|svg|png|jpe?g|webp|woff2?|sql|md|txt)$/u;

const identifiers=values=>values.map(value=>value.id);
const sameSet=(left,right)=>left.length===right.length&&new Set(left).size===left.length&&left.every(value=>right.includes(value));
const textField=(id,name,{nonEmpty=false,nullable=false}={})=>({id,name,valueType:{kind:'text'},nonEmpty,nullable,sourceRefs:[SOURCE]});

// Native expressions below are illustrative review data: the compiler consumes
// only declarations (ids, types, roles), never expressions.
function buildInput(){
  const roles=[{id:'role.operator',name:'Operator',sourceRefs:[SOURCE]},{id:'role.reviewer',name:'Reviewer',sourceRefs:[SOURCE]}];
  const terms=[{id:'term.topic-status',text:'Topic status',members:['draft','submitted','approved'],sourceRefs:[SOURCE]}];
  const noteRecord={kind:'record',fields:[
    {id:'note.author',valueType:{kind:'text'},nullable:false,nonEmpty:true},
    {id:'note.body',valueType:{kind:'text'},nullable:false,nonEmpty:true},
  ]};
  const decisionRecord={kind:'record',fields:[
    {id:'decision.outcome',valueType:{kind:'text'},nullable:false,nonEmpty:true},
    {id:'decision.accepted',valueType:{kind:'bool'},nullable:false,nonEmpty:false},
  ]};
  const entity={id:'entity.topic',name:'Topic',sourceRefs:[SOURCE],fields:[
    textField('field.topic.title','Title',{nonEmpty:true}),
    {id:'field.topic.status',name:'Status',valueType:{kind:'enum',enumId:'term.topic-status'},nonEmpty:false,nullable:false,sourceRefs:[SOURCE]},
    {id:'field.topic.deadline',name:'Deadline',valueType:{kind:'integer',unit:'1'},nonEmpty:false,nullable:true,sourceRefs:[SOURCE]},
    // Two list-of-record collections exercise the documented JSON column rule.
    {id:'field.topic.notes',name:'Notes',valueType:{kind:'list',elementType:noteRecord},nonEmpty:false,nullable:false,sourceRefs:[SOURCE]},
    {id:'field.topic.decisions',name:'Decisions',valueType:{kind:'list',elementType:decisionRecord},nonEmpty:false,nullable:false,sourceRefs:[SOURCE]},
    {id:'field.topic.owner',name:'Owner',valueType:{kind:'entityRef',entityId:'entity.topic'},nonEmpty:false,nullable:true,sourceRefs:[SOURCE]},
  ]};
  const actions=[
    {id:'action.topic.create',name:'Create topic',entityId:'entity.topic',sourceRefs:[SOURCE],
      inputFields:[{id:'input.create.title',name:'Title',valueType:{kind:'text'},nonEmpty:true,nullable:false,sourceRefs:[SOURCE]}],
      allowedRoles:['role.operator'],guard:{op:'hasRole',roleId:'role.operator'},
      effects:[{fieldId:'field.topic.title',value:{op:'field',id:'input.create.title'}}],notices:[]},
    {id:'action.topic.approve',name:'Approve topic',entityId:'entity.topic',sourceRefs:[SOURCE],
      inputFields:[{id:'input.approve.outcome',name:'Outcome',valueType:{kind:'text'},nonEmpty:true,nullable:false,sourceRefs:[SOURCE]}],
      allowedRoles:['role.reviewer'],guard:{op:'hasRole',roleId:'role.reviewer'},
      effects:[{fieldId:'field.topic.status',value:{op:'literal',valueType:{kind:'enum',enumId:'term.topic-status'},value:'approved'}}],
      notices:[{status:'denied',condition:null,message:{op:'literal',valueType:{kind:'text'},value:'Only reviewers can approve a topic.'}}]},
  ];
  const rowType={kind:'record',fields:[
    {id:'topic.title',valueType:{kind:'text'},nullable:false,nonEmpty:true},
    {id:'topic.status',valueType:{kind:'enum',enumId:'term.topic-status'},nullable:false,nonEmpty:false},
  ]};
  const queries=[
    {id:'query.topic.by-owner',name:'Topics by owner',sourceRefs:[SOURCE],
      inputFields:[
        {id:'input.by-owner.rows',name:'Rows',valueType:{kind:'list',elementType:rowType},nullable:false,nonEmpty:false,sourceRefs:[SOURCE]},
        {id:'input.by-owner.owner',name:'Owner',valueType:{kind:'entityRef',entityId:'entity.topic'},nullable:false,nonEmpty:false,sourceRefs:[SOURCE]},
        {id:'input.by-owner.status',name:'Status',valueType:{kind:'enum',enumId:'term.topic-status'},nullable:true,nonEmpty:false,sourceRefs:[SOURCE]},
      ],
      allowedRoles:['role.operator'],source:{op:'field',id:'input.by-owner.rows'},rowVariable:'row',
      visibility:{op:'literal',valueType:{kind:'bool'},value:true},
      predicate:{op:'literal',valueType:{kind:'bool'},value:true},
      projection:{op:'variable',name:'row'},resultType:{kind:'list',elementType:rowType},
      orderBy:[],window:{offsetInputId:null,limitInputId:null}},
    {id:'query.topic.recent',name:'Recent topics',sourceRefs:[SOURCE],
      inputFields:[
        {id:'input.recent.rows',name:'Rows',valueType:{kind:'list',elementType:rowType},nullable:false,nonEmpty:false,sourceRefs:[SOURCE]},
        {id:'input.recent.limit',name:'Limit',valueType:{kind:'integer',unit:'1'},nullable:false,nonEmpty:false,sourceRefs:[SOURCE]},
      ],
      allowedRoles:['role.reviewer'],source:{op:'field',id:'input.recent.rows'},rowVariable:'row',
      visibility:{op:'literal',valueType:{kind:'bool'},value:true},
      predicate:{op:'literal',valueType:{kind:'bool'},value:true},
      projection:{op:'variable',name:'row'},resultType:{kind:'list',elementType:rowType},
      orderBy:[{fieldId:'topic.title',direction:'asc',nulls:'last'}],
      window:{offsetInputId:null,limitInputId:'input.recent.limit'}},
  ];
  const bindings=[
    {schema:'aisep-rdl-presentation-binding/1',id:'binding.topic-create',kind:'command-form',controlId:'control.topic-create',label:'Create topic',
      targetObjectId:'action.topic.create',queryId:null,actionId:'action.topic.create',
      inputFields:[{controlId:'control.create.title',inputFieldId:'input.create.title',control:'text'}],
      resultFields:[],columnFieldIds:[],messageEntries:[]},
    {schema:'aisep-rdl-presentation-binding/1',id:'binding.topic-approve',kind:'command-form',controlId:'control.topic-approve',label:'Approve topic',
      targetObjectId:'action.topic.approve',queryId:null,actionId:'action.topic.approve',
      inputFields:[{controlId:'control.approve.outcome',inputFieldId:'input.approve.outcome',control:'text'}],
      resultFields:[],columnFieldIds:[],
      messageEntries:[{controlId:'control.approve-message',status:'denied',noticeIndex:0,messageEntryId:'message.approve.denied'}]},
    {schema:'aisep-rdl-presentation-binding/1',id:'binding.topic-by-owner',kind:'query-list',controlId:'control.topic-by-owner',label:'Topics by owner',
      targetObjectId:'query.topic.by-owner',queryId:'query.topic.by-owner',actionId:null,
      inputFields:[{controlId:'control.by-owner.owner',inputFieldId:'input.by-owner.owner',control:'reference'}],
      resultFields:[{controlId:'control.column.title',fieldId:'topic.title',control:'text'},{controlId:'control.column.status',fieldId:'topic.status',control:'select'}],
      columnFieldIds:['topic.title','topic.status'],messageEntries:[]},
    {schema:'aisep-rdl-presentation-binding/1',id:'binding.topic-recent',kind:'query-list',controlId:'control.topic-recent',label:'Recent topics',
      targetObjectId:'query.topic.recent',queryId:'query.topic.recent',actionId:null,
      inputFields:[{controlId:'control.recent.limit',inputFieldId:'input.recent.limit',control:'number'}],
      resultFields:[{controlId:'control.recent.title',fieldId:'topic.title',control:'text'}],
      columnFieldIds:['topic.title'],messageEntries:[]},
  ];
  const model={
    schema:'aisep-requirements-model/2',id:'model.topic-review',title:'Topic Review',
    sources:[{id:SOURCE,text:'Operators record topics; reviewers approve them.',kind:'user_stated'}],
    goals:[{id:'goal.track-topics',text:'Track topic proposals with their notes and decisions.',sourceRefs:[SOURCE]}],
    terms,roles,entities:[entity],actions,constraints:[],qualities:[],questions:[],
    acceptance:[{id:'acceptance.topic-lifecycle',text:'An operator records a topic and a reviewer approves it.',scenarioIds:[],sourceRefs:[SOURCE]}],
    scenarios:[],presentation:{queryLabels:{}},
  };
  const queryModule={schema:'aisep-rdl-query-module/1',id:'query-module.topic-review',imports:{modelId:model.id,schema:model.schema},queries};
  const specification={model,queryModule,semanticPlans:[{id:'plan.topic-create',operationId:'action.topic.create'}],
    scenarios:[],presentationBindings:bindings,qualityMeasurements:[],provenance:{}};
  const identities=values=>values.map(value=>({id:value.id,objectHash:canonicalHash(value)}));
  const semantics={
    operations:[...identities(actions).map(identity=>({...identity,kind:'command'})),
      ...identities(queries).map(identity=>({...identity,kind:'query'}))],
    entities:identities(model.entities),
    presentationBindings:bindings.map(binding=>({id:binding.id,objectHash:canonicalHash(binding),targetObjectId:binding.targetObjectId})),
  };
  const input={working:{revision:1,hash:'1'.repeat(64)},specification,semantics,
    sources:model.sources,sourceLedger:{sources:[],clauses:[],obligations:[]},inputHash:'2'.repeat(64)};
  return {input,model,actions,queries,bindings};
}

function rejects(input,pattern){
  assert.throws(()=>compileApplicationContractDraft(input,trustedDefaults({})),error=>{
    assert.equal(error.code,'APPLICATION_ENVIRONMENT_AUTHORING_INVALID');
    assert.match(error.message,pattern);
    return true;
  });
}

test('compiles a validator-clean complete Web+SQLite application contract',()=>{
  const {input,model,queries}=buildInput(),defaults=trustedDefaults({});
  const draft=compileApplicationContractDraft(input,defaults);
  assert.deepEqual(Object.keys(draft).sort(),['contract','ioBasis','rationale']);
  assert.deepEqual(draft.ioBasis,[]);
  assert.ok(draft.rationale.trim().length>0&&draft.rationale.length<=1200);
  assert.ok(draft.rationale.includes(MANAGEMENT_CLI),'the README management CLI contract must be carried verbatim in the draft');
  assert.ok(Buffer.byteLength(JSON.stringify(draft))<=600*1024);

  const contract=completeContract(draft,input,defaults).contract;
  assert.equal(contract.schema,'aisep-application-profile-source/3');
  assert.equal(contract.profile,'aisep-generated-web-sqlite/3');
  assert.deepEqual(Object.keys(contract).sort(),
    ['database','dependencies','http','ioBindings','launch','libraries','native','package','profile','schema','screens','verification']);
  assert.ok(Buffer.byteLength(JSON.stringify(contract))<=512*1024);
  const checked=validateApplicationSourceContract(contract,input.semantics);
  assert.equal(checked.valid,true,JSON.stringify(checked.issues));

  // Package file set: portable, unique, allowed extensions and exact entries.
  const files=contract.package.files;
  assert.equal(new Set(files.map(file=>file.toLowerCase())).size,files.length);
  for(const file of files){
    assert.match(file,FILE_EXTENSION);
    assert.ok(!file.includes('\\')&&!file.split('/').some(part=>part==='.'||part==='..'||part.endsWith('.')||part==='data'));
  }
  for(const required of ['server.mjs','manage.mjs','README.md','package.json','public/index.html','public/app.js','public/styles.css',
    'lib/db.mjs','lib/http.mjs','lib/auth.mjs','lib/validation.mjs','lib/repository.mjs','public/auth.js',
    'migrations/001-schema.sql','migrations/002-indexes.sql','migrations/000-auth.sql']){
    assert.ok(files.includes(required),`package files must include ${required}`);
  }
  for(const migration of contract.database.migrations)assert.ok(files.includes(migration.path));

  // Launch protocol and server-owned placeholders.
  assert.equal(contract.launch.protocol,'aisep-generated-application-process/1');
  assert.equal(contract.launch.runtime,'node');
  assert.equal(contract.launch.entryPoint,'server.mjs');
  assert.equal(contract.launch.managementEntryPoint,'manage.mjs');
  assert.deepEqual(contract.dependencies,[]);
  assert.deepEqual(contract.native,{internalOperations:[],internalPresentationBindingIds:[]});
  assert.equal(canonicalHash(contract.libraries),canonicalHash(defaults.libraries));
  assert.equal(canonicalHash(contract.verification),canonicalHash(defaults.verification));

  // Server-owned authentication: exactly the injected binding and three routes.
  assert.equal(contract.ioBindings.length,1);
  assert.equal(contract.ioBindings[0].id,'io.aisep.identity-session');
  assert.equal(contract.ioBindings[0].kind,'identity-session');
  assert.deepEqual(contract.http.transportRoutes.map(route=>route.path).sort(),['/auth/login','/auth/logout','/auth/session']);

  // Every adopted operation exactly once, with an honest method, a distinct route
  // and explicit non-empty schemas. Known native requests keep the server projection.
  const kindOf=id=>input.semantics.operations.find(operation=>operation.id===id).kind;
  const operationIds=contract.http.operations.map(operation=>operation.operationId);
  assert.ok(sameSet(operationIds,input.semantics.operations.map(operation=>operation.id)));
  assert.equal(new Set(operationIds).size,operationIds.length);
  assert.equal(new Set(contract.http.operations.map(operation=>`${operation.method} ${operation.path}`)).size,operationIds.length);
  for(const operation of contract.http.operations){
    assert.equal(operation.method,kindOf(operation.operationId)==='command'?'POST':'GET');
    assert.match(operation.path,operation.method==='POST'?/^\/api\/commands\/[a-z0-9-]+$/u:/^\/api\/queries\/[a-z0-9-]+$/u);
    assert.notEqual(operation.path,contract.http.healthPath);
    assert.ok(Object.keys(operation.requestSchema).length>0);
    assert.ok(Object.keys(operation.responseSchema).length>0);
    const native=[...model.actions,...queries].find(item=>item.id===operation.operationId);
    assert.equal(canonicalHash(operation.requestSchema),canonicalHash(fieldsSchema(native.inputFields??[],model)),
      `request schema for ${operation.operationId} must stay the native projection`);
  }
  assert.equal(contract.http.healthPath,'/health');
  assert.equal(contract.http.publicWeb.path,'/');
  assert.equal(contract.http.publicWeb.statusCode,200);
  assert.equal(contract.http.publicWeb.contentType,'text/html; charset=utf-8');
  assert.equal(contract.http.publicWeb.bodyIncludes,model.title);

  // Screens: an entity screen for the entity's commands and bound query, and one
  // screen for the query that is not bound to an entity. Every binding exactly once.
  const bindingIds=input.semantics.presentationBindings.map(binding=>binding.id);
  const screened=contract.screens.flatMap(screen=>screen.presentationBindingIds);
  assert.ok(sameSet(screened,bindingIds));
  assert.equal(new Set(screened).size,screened.length);
  for(const screen of contract.screens){
    assert.ok(screen.presentationBindingIds.length>0);
    assert.ok(screen.title.trim().length>0&&screen.responsibility.trim().length>0);
  }
  const entityScreen=contract.screens.find(screen=>screen.id==='screen.entity.entity-topic');
  assert.ok(entityScreen,'one screen per entity that owns presentation bindings');
  assert.ok(sameSet(entityScreen.presentationBindingIds,['binding.topic-create','binding.topic-approve','binding.topic-by-owner']));
  const queryScreen=contract.screens.find(screen=>screen.id==='screen.query.query-topic-recent');
  assert.ok(queryScreen,'one screen per query that is not bound to an entity');
  assert.deepEqual(queryScreen.presentationBindingIds,['binding.topic-recent']);

  // Ordered migrations: the auth migration is server-owned and prepended, and the
  // ordered migration SQL concatenates to exactly the declared complete schema.
  assert.deepEqual(contract.database.migrations.map(migration=>migration.path),
    ['migrations/000-auth.sql','migrations/001-schema.sql','migrations/002-indexes.sql']);
  assert.ok(!contract.database.migrations.slice(1).some(migration=>/aisep_auth_/u.test(migration.sql)));
  assert.equal(contract.database.engine,'sqlite');
  assert.match(contract.database.file,/^application\.sqlite$/u);
  const schema=expectedApplicationSchema(contract.database.schemaSql);
  const migrated=expectedApplicationSchema(contract.database.migrations.map(migration=>migration.sql).join('\n'));
  assert.equal(canonicalHash(migrated),canonicalHash(schema),'ordered migrations must produce exactly the declared schema');
  const tables=schema.filter(row=>row.type==='table').map(row=>row.name).sort();
  assert.deepEqual(tables,['aisep_auth_sessions','aisep_auth_users','entity_topic'],'one table per projected entity plus the server auth tables');
  assert.match(contract.database.schemaSql,/CREATE TABLE entity_topic \(row_id INTEGER PRIMARY KEY,/u);
  assert.match(contract.database.schemaSql,/field_topic_notes TEXT NOT NULL CHECK \(json_valid\(field_topic_notes\) AND json_type\(field_topic_notes\) = 'array'\)/u);
  assert.match(contract.database.schemaSql,/field_topic_decisions TEXT NOT NULL CHECK \(json_valid\(field_topic_decisions\) AND json_type\(field_topic_decisions\) = 'array'\)/u);
  assert.match(contract.database.schemaSql,/field_topic_status TEXT NOT NULL CHECK \(field_topic_status IN \('draft', 'submitted', 'approved'\)\)/u);
  assert.match(contract.database.schemaSql,/field_topic_deadline INTEGER CHECK \(field_topic_deadline IS NULL OR/u);
  assert.match(contract.database.schemaSql,/CREATE INDEX idx_entity_topic_field_topic_owner ON entity_topic \(field_topic_owner\);/u);
});

test('compiles deterministically from the same input',()=>{
  const first=buildInput(),second=buildInput(),defaults=trustedDefaults({});
  const draftA=compileApplicationContractDraft(first.input,defaults);
  const draftB=compileApplicationContractDraft(second.input,trustedDefaults({}));
  assert.equal(canonicalHash(draftA),canonicalHash(draftB));
  const contractA=completeContract(draftA,first.input,defaults).contract;
  const contractB=completeContract(draftB,second.input,trustedDefaults({})).contract;
  assert.equal(canonicalHash(contractA),canonicalHash(contractB));
});

test('rejects an unsupported adopted entity field value type',()=>{
  const broken=buildInput();
  broken.model.entities[0].fields.push({id:'field.topic.rating',name:'Rating',valueType:{kind:'decimal'},nonEmpty:false,nullable:false,sourceRefs:[SOURCE]});
  rejects(broken.input,/uses unsupported value type "decimal"/u);
});

test('rejects an unprojectable adopted closure',()=>{
  const noOperations=buildInput();
  noOperations.input.semantics.operations=[];
  rejects(noOperations.input,/exposes no command or query operation/u);

  const noBindings=buildInput();
  noBindings.input.semantics.presentationBindings=[];
  rejects(noBindings.input,/declares no presentation binding/u);

  const badProjection=buildInput();
  badProjection.queries[0].resultType={kind:'list',elementType:{kind:'text'}};
  rejects(badProjection.input,/no list-of-record resultType/u);

  const unknownTarget=buildInput();
  unknownTarget.input.semantics.presentationBindings[0]={
    ...unknownTarget.input.semantics.presentationBindings[0],targetObjectId:'action.unknown'};
  rejects(unknownTarget.input,/is not an adopted operation/u);
});
