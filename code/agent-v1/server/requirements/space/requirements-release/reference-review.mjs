// Release-scoped, source-only reference interpretation. Exact anchoring and
// finite checks do not prove natural-language fidelity: the interpretation,
// including context, domains and declared completeness, still needs review.
// Candidate expressions and execution results never supply source expectations.
import {ID_PATTERN, inspectJSON, inspectNativeDocumentJSON, validateStructure} from '../../../dsl/schema.mjs';
import {canonicalHash} from '../../identity.mjs';
import {normalizeSpan, sourceHash, sourceSetHash} from '../../source-obligations.mjs';
import {resolveRelativePointer} from '../../semantic-plan.mjs';
import {scenarioV2Schema} from '../../scenario-v2.mjs';
import {splitInputClauses} from '../drafting/draft-schema.mjs';
import {isSafeSpaceId} from '../schema.mjs';

export const REFERENCE_INTERPRETATION_SCHEMA='aisep-reference-interpretation/1';
export const MAX_REFERENCE_ROWS=128;
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
const list=value=>Array.isArray(value)?value:[];
const text=value=>typeof value==='string'&&value.trim().length>0;
const compare=(a,b)=>a<b?-1:a>b?1:0;
const same=(a,b)=>canonicalHash(a)===canonicalHash(b);
const closed=(value,required,optional=[])=>plain(value)&&required.every(key=>Object.hasOwn(value,key))&&Object.keys(value).every(key=>required.includes(key)||optional.includes(key));
const safeId=value=>typeof value==='string'&&new RegExp(ID_PATTERN).test(value)&&isSafeSpaceId(value);
const escape=value=>String(value).replaceAll('~','~0').replaceAll('/','~1');
const fault=(code,message,details={})=>{const error=new Error(message);error.code=code;error.details=details;throw error;};
const demand=(condition,code,message,details)=>{if(!condition)fault(code,message,details);};
const identity=(kind,value)=>`reference.${kind}.${canonicalHash(value).slice(0,32)}`;
const diagnostic=error=>({code:error.code??'REFERENCE_INVALID',message:error.message,...error.details});
const MAX_QUOTE_DIAGNOSTICS=32,MAX_QUOTE_OCCURRENCES=8,MAX_SOURCE_EXCERPT=200;

function inspect(value,inspector=inspectJSON) {
  const diagnostics=inspector(value);
  demand(diagnostics.length===0,'REFERENCE_JSON_INVALID','Reference data must be bounded plain JSON.',{diagnostics});
}

function representedInLedger(space,source) {
  const ledger=space?.sourceLedger;
  if(ledger?.inputTextHash!==sourceHash(source)||!Array.isArray(ledger.clauses))return false;
  const expected=splitInputClauses(source.text);
  return expected.length===ledger.clauses.length&&expected.every((part,index)=>{
    const clause=ledger.clauses[index];
    return clause?.text===part.text&&clause.start===part.start&&clause.end===part.end&&list(clause.sourceIds).includes(source.id);
  });
}

/** Authority comes from original Space source kinds, never materialized kinds. */
export function referenceSourceInputs(space) {
  const selected=new Set(list(space?.scope?.sourceIds));
  return list(space?.sources).filter(source=>source?.kind==='imported'&&typeof source.text==='string'&&selected.has(source.id)&&!representedInLedger(space,source))
    .map(({id,kind,text:sourceText})=>({id,kind,text:sourceText}));
}

function quoteFacts(source,raw,path,container=null) {
  const exactOccurrences=[];let exactOccurrenceCount=0;
  if(typeof raw.text==='string'&&raw.text.length) {
    for(let start=source.text.indexOf(raw.text);start>=0;start=source.text.indexOf(raw.text,start+1)) {
      exactOccurrenceCount++;
      if(exactOccurrences.length<MAX_QUOTE_OCCURRENCES)exactOccurrences.push({start,end:start+raw.text.length});
    }
  }
  const tolerant=tolerantQuoteOccurrences(source.text,raw.text);
  const hasStart=Object.hasOwn(raw,'start'),hasEnd=Object.hasOwn(raw,'end');
  const suppliedCoordinatesMatch=hasStart||hasEnd ? hasStart&&hasEnd&&Number.isSafeInteger(raw.start)&&Number.isSafeInteger(raw.end)
    &&raw.start>=0&&raw.end>raw.start&&raw.end<=source.text.length&&source.text.slice(raw.start,raw.end)===raw.text : null;
  const excerptStart=container?.start??exactOccurrences[0]?.start??tolerant.occurrences[0]?.start??(Number.isSafeInteger(raw.start)&&raw.start>=0&&raw.start<source.text.length?raw.start:0);
  const excerptEnd=Math.min(source.text.length,excerptStart+MAX_SOURCE_EXCERPT);
  return {sourceId:source.id,path,quoteLength:typeof raw.text==='string'?raw.text.length:null,exactOccurrenceCount,exactOccurrences,
    normalizedOccurrenceCount:tolerant.count,normalizedOccurrences:tolerant.occurrences,
    ...(hasStart||hasEnd?{suppliedCoordinates:{...(hasStart?{start:raw.start}:{}),...(hasEnd?{end:raw.end}:{})}}:{}),suppliedCoordinatesMatch,
    sourceExcerpt:{label:'Original source excerpt',start:excerptStart,end:excerptEnd,text:source.text.slice(excerptStart,excerptEnd)}};
}

// Quotes travel through model output, where typographic quotes and line breaks are
// commonly rewritten as ASCII punctuation and single spaces. The locator resolves a
// unique source occurrence under those presentation-only substitutions and always
// stores the exact original source slice, never the model's rewrite.
const quoteVariants=new Map([['\u2018',"'"],['\u2019',"'"],['\u201c','"'],['\u201d','"'],['\u2013','-'],['\u2014','-']]);
function normalizedQuoteIndex(text) {
  const characters=[],positions=[];let pendingSpace=false;
  for(let index=0;index<text.length;index++) {
    const character=text[index];
    if(/\s/u.test(character)){pendingSpace=true;continue;}
    if(pendingSpace&&characters.length){characters.push(' ');positions.push(index);pendingSpace=false;}
    characters.push(quoteVariants.get(character)??character);positions.push(index);
  }
  return {text:characters.join(''),positions};
}
function tolerantQuoteOccurrences(sourceText,rawText) {
  if(typeof rawText!=='string'||!rawText.trim())return {count:0,occurrences:[]};
  const source=normalizedQuoteIndex(sourceText);
  const needle=[...rawText].map(character=>quoteVariants.get(character)??character).join('').replace(/\s+/gu,' ').trim();
  if(!needle)return {count:0,occurrences:[]};
  const occurrences=[];let count=0;
  for(let at=source.text.indexOf(needle);at>=0;at=source.text.indexOf(needle,at+1)) {
    count++;
    if(occurrences.length<MAX_QUOTE_OCCURRENCES)occurrences.push({start:source.positions[at],end:source.positions[at+needle.length-1]+1});
  }
  return {count,occurrences};
}

function exactSpan(model,source,raw,container=null,path='') {
  const details=quoteFacts(source,raw,path,container);
  demand(text(raw.text),'REFERENCE_SPAN_INVALID','Reference quotes must be nonempty exact source strings.',details);
  const hasStart=Object.hasOwn(raw,'start'),hasEnd=Object.hasOwn(raw,'end');
  demand(hasStart===hasEnd,'REFERENCE_SPAN_INVALID','Both UTF-16 coordinates must be supplied together.',details);
  let {start,end}=raw;
  if(!hasStart) {
    const exact=details.exactOccurrenceCount,normalized=details.normalizedOccurrenceCount;
    demand(exact>0||normalized>0,'REFERENCE_QUOTE_MISSING','Reference quote is absent from its original source.',details);
    demand((exact===1)||(exact===0&&normalized===1),'REFERENCE_QUOTE_AMBIGUOUS','Repeated quotes require explicit exact UTF-16 coordinates.',details);
    const occurrence=exact>0?details.exactOccurrences[0]:details.normalizedOccurrences[0];
    start=occurrence.start;
    end=occurrence.end;
  }
  let span;
  try{span=normalizeSpan(model,source.id,start,end,details.exactOccurrenceCount>0?raw.text:undefined);}
  catch(error){error.details={...error.details,...details};throw error;}
  demand(!container||(span.start>=container.start&&span.end<=container.end),'REFERENCE_SPAN_OUTSIDE_TABLE','A row must lie inside its original table span.',details);
  return {start:span.start,end:span.end,text:span.text};
}

function exactHeader(source,raw,column,path,span=null) {
  demand(raw.text.includes(column.label),'REFERENCE_COLUMN_ANCHOR_MISSING','Every source column header must occur exactly in the original table text.',
    {...quoteFacts(source,{text:column.label},`${path}/label`,span),columnId:column.id,...(span?{tableSpan:{start:span.start,end:span.end}}:{})});
}

// Inspect independent copying faults before semantic normalization. Both passes
// use the same strict matcher; a failed explicit range is never relocated.
function quotePreflight(model,entries) {
  const diagnostics=[];let omittedDiagnosticCount=0;
  const check=operation=>{try{return operation();}catch(error){
    if(diagnostics.length<MAX_QUOTE_DIAGNOSTICS)diagnostics.push(diagnostic(error));else omittedDiagnosticCount++;
    return null;
  }};
  for(const {raw,source,path} of entries) {
    raw.segments.forEach((segment,index)=>{
      if(closed(segment,['kind','text','rationale'],['start','end']))check(()=>exactSpan(model,source,segment,null,`${path}/segments/${index}`));
    });
    raw.tables.forEach((table,index)=>{
      if(!closed(table,['text','complete','columns','rows'],['start','end']))return;
      const tablePath=`${path}/tables/${index}`,span=check(()=>exactSpan(model,source,table,null,tablePath));
      // An exact occurrence establishes the quoted table text for independent
      // header checks even when its supplied coordinates are invalid.
      if(typeof table.text==='string'&&(()=>{const facts=quoteFacts(source,table,tablePath);return facts.exactOccurrenceCount>0||facts.normalizedOccurrenceCount>0;})()) {
        list(table.columns).forEach((column,columnIndex)=>{
          if(closed(column,['id','label','role','values'])&&safeId(column.id)&&text(column.label))check(()=>exactHeader(source,table,column,`${tablePath}/columns/${columnIndex}`,span));
        });
      }
      list(table.rows).forEach((row,rowIndex)=>{
        if(closed(row,['text','values'],['start','end']))check(()=>exactSpan(model,source,row,span,`${tablePath}/rows/${rowIndex}`));
      });
    });
  }
  if(omittedDiagnosticCount)diagnostics.at(-1).omittedDiagnosticCount=omittedDiagnosticCount;
  if(diagnostics.length){const error=new Error('Original source quote preflight failed.');error.diagnostics=diagnostics;throw error;}
}

function normalizeTable(model,source,raw,path) {
  const details={sourceId:source.id,path};
  demand(closed(raw,['text','complete','columns','rows'],['start','end']),'REFERENCE_TABLE_SHAPE_INVALID','Reference table shape is closed.',details);
  const span=exactSpan(model,source,raw,null,path);
  demand(typeof raw.complete==='boolean','REFERENCE_TABLE_SHAPE_INVALID','Table completeness must be an explicit boolean.',details);
  demand(Array.isArray(raw.columns)&&raw.columns.length>=2&&raw.columns.length<=32,'REFERENCE_COLUMN_INVALID','A finite table requires between two and 32 columns.',{...details,path:`${path}/columns`});
  const columns=[],columnIds=new Set();
  for(const [columnIndex,column] of raw.columns.entries()) {
    const columnPath=`${path}/columns/${columnIndex}`,columnDetails={...details,path:columnPath,columnId:column?.id};
    demand(closed(column,['id','label','role','values'])&&safeId(column.id)&&text(column.label)&&['input','output'].includes(column.role),'REFERENCE_COLUMN_SHAPE_INVALID','Each source column requires a safe id, exact header label, role and domain.',columnDetails);
    demand(!columnIds.has(column.id),'REFERENCE_COLUMN_DUPLICATE','Source column ids must be distinct.',columnDetails);columnIds.add(column.id);
    exactHeader(source,raw,column,columnPath,span);
    demand(Array.isArray(column.values)&&column.values.length>0&&column.values.length<=MAX_REFERENCE_ROWS&&column.values.every(text)&&new Set(column.values).size===column.values.length,'REFERENCE_DOMAIN_INVALID','Source column domains must be nonempty, unique, bounded exact strings.',{...columnDetails,path:`${columnPath}/values`});
    columns.push({id:column.id,label:column.label,role:column.role,values:[...column.values].sort(compare)});
  }
  columns.sort((a,b)=>compare(a.id,b.id));
  const inputs=columns.filter(column=>column.role==='input');
  demand(inputs.length>0&&columns.some(column=>column.role==='output'),'REFERENCE_COLUMN_ROLES_INVALID','A finite decision table requires at least one input and one output.',details);
  let product=1;
  for(const column of inputs) {
    demand(product<=MAX_REFERENCE_ROWS/column.values.length,'REFERENCE_TABLE_PRODUCT_LIMIT',`The declared input product must not exceed ${MAX_REFERENCE_ROWS} rows.`,details);
    product*=column.values.length;
  }
  demand(Array.isArray(raw.rows)&&raw.rows.length>0&&raw.rows.length<=MAX_REFERENCE_ROWS,'REFERENCE_ROWS_INVALID','Every finite table requires a bounded nonempty row list.',{...details,path:`${path}/rows`});
  const rows=[],tuples=new Set(),rowPaths=new Map();
  for(const [rowIndex,rawRow] of raw.rows.entries()) {
    const rowPath=`${path}/rows/${rowIndex}`,rowDetails={...details,path:rowPath};
    demand(closed(rawRow,['text','values'],['start','end'])&&closed(rawRow.values,[...columnIds]),'REFERENCE_ROW_SHAPE_INVALID','A source row has exact column keys and no extra fields.',rowDetails);
    const rowSpan=exactSpan(model,source,rawRow,span,rowPath),values={};
    for(const column of columns) {
      const value=rawRow.values[column.id];
      demand(text(value)&&column.values.includes(value)&&rowSpan.text.includes(value),'REFERENCE_ROW_VALUE_INVALID','Every source cell must be an exact string in its row and declared column domain.',{...rowDetails,path:`${rowPath}/values/${escape(column.id)}`,columnId:column.id});
      values[column.id]=value;
    }
    const tuple=canonicalHash(inputs.map(column=>values[column.id]));
    demand(!tuples.has(tuple),'REFERENCE_ROW_DUPLICATE','Decision-table input tuples must be distinct.',rowDetails);tuples.add(tuple);
    const row={...rowSpan,values};rowPaths.set(row,rowPath);rows.push(row);
  }
  rows.sort((a,b)=>a.start-b.start||a.end-b.end);
  for(let index=1;index<rows.length;index++)demand(rows[index].start>=rows[index-1].end,'REFERENCE_ROW_SPAN_DUPLICATE','Table rows must have distinct nonoverlapping exact source spans.',{...details,path:rowPaths.get(rows[index])});
  for(const column of columns)demand(column.values.every(value=>rows.some(row=>row.values[column.id]===value)),'REFERENCE_DOMAIN_UNANCHORED','Every declared domain value must appear as a source cell.',{...details,path:`${path}/columns/${raw.columns.findIndex(item=>item.id===column.id)}/values`,columnId:column.id});
  // Unique in-domain tuples and matching product size prove finite Cartesian
  // coverage without allocating the product. The product was bounded above.
  demand(!raw.complete||rows.length===product,'REFERENCE_TABLE_INCOMPLETE','A declared complete table must cover every Cartesian input tuple.',details);
  const core={...span,complete:raw.complete,columns,rows};
  const id=identity('table',{sourceId:source.id,sourceHash:sourceHash(source),...core});
  return {id,...core,rows:rows.map(row=>({id:identity('row',{tableId:id,...row}),...row}))};
}

function normalizeInterpretation(space,proposed) {
  inspect(proposed);
  demand(closed(proposed,['sources'])&&Array.isArray(proposed.sources),'REFERENCE_SHAPE_INVALID','A source-only proposal contains only a sources array.');
  const inputs=referenceSourceInputs(space).sort((a,b)=>compare(a.id,b.id)),model={sources:inputs};
  const sourceIds=new Set(inputs.map(source=>source.id));
  demand(sourceIds.size===inputs.length&&inputs.every(source=>safeId(source.id)),'REFERENCE_SOURCE_ID_INVALID','Eligible original sources require unique safe identities.');
  demand(proposed.sources.length===inputs.length,'REFERENCE_SOURCE_COVERAGE_INVALID','Every eligible original source must occur exactly once.');
  const seen=new Set(),entries=[],sources=[];
  for(const [sourceIndex,raw] of proposed.sources.entries()) {
    const path=`/sources/${sourceIndex}`;
    demand(closed(raw,['sourceId','segments','tables'])&&sourceIds.has(raw.sourceId)&&!seen.has(raw.sourceId),'REFERENCE_SOURCE_INVALID','Reference source ids must be eligible, distinct and original.',{path,sourceId:raw?.sourceId});seen.add(raw.sourceId);
    const source=inputs.find(item=>item.id===raw.sourceId);
    demand(Array.isArray(raw.segments)&&Array.isArray(raw.tables),'REFERENCE_SOURCE_SHAPE_INVALID','Source segments and tables must be explicit arrays.',{sourceId:source.id,path});
    entries.push({raw,source,path});
  }
  quotePreflight(model,entries);
  for(const {raw,source,path} of entries) {
    const segmentPaths=new Map();
    const segments=raw.segments.map((segment,index)=>{
      const segmentPath=`${path}/segments/${index}`;
      demand(closed(segment,['kind','text','rationale'],['start','end'])&&['rule','context','unresolved'].includes(segment.kind)&&text(segment.rationale),'REFERENCE_SEGMENT_INVALID','Segments require a rule/context/unresolved classification and a review rationale.',{sourceId:source.id,path:segmentPath});
      const span=exactSpan(model,source,segment,null,segmentPath);
      const normalized={id:identity('segment',{sourceId:source.id,sourceHash:sourceHash(source),kind:segment.kind,...span}),kind:segment.kind,...span,rationale:segment.rationale};
      segmentPaths.set(normalized,segmentPath);return normalized;
    }).sort((a,b)=>a.start-b.start||a.end-b.end);
    let cursor=0;
    for(const segment of segments) {
      const segmentPath=segmentPaths.get(segment);
      demand(segment.start>=cursor,'REFERENCE_SEGMENT_OVERLAP','Reference segments cannot overlap.',{sourceId:source.id,path:segmentPath});
      demand(/^\s*$/.test(source.text.slice(cursor,segment.start)),'REFERENCE_SOURCE_UNCOVERED','Every meaningful original source character needs an explicit segment.',{sourceId:source.id,path:segmentPath,start:cursor,end:segment.start});
      cursor=segment.end;
    }
    demand(/^\s*$/.test(source.text.slice(cursor)),'REFERENCE_SOURCE_UNCOVERED','Meaningful original source text cannot be omitted.',{sourceId:source.id,path:`${path}/segments`,start:cursor,end:source.text.length});
    const tablePaths=new Map();
    const tables=raw.tables.map((table,index)=>{
      const tablePath=`${path}/tables/${index}`,normalized=normalizeTable(model,source,table,tablePath);
      tablePaths.set(normalized,tablePath);return normalized;
    }).sort((a,b)=>a.start-b.start||a.end-b.end||compare(a.id,b.id));
    for(let index=1;index<tables.length;index++)demand(tables[index].start>=tables[index-1].end,'REFERENCE_TABLE_OVERLAP','Declared source tables cannot overlap or duplicate.',{sourceId:source.id,path:tablePaths.get(tables[index])});
    sources.push({sourceId:source.id,sourceHash:sourceHash(source),segments,tables});
  }
  sources.sort((a,b)=>compare(a.sourceId,b.sourceId));
  const core={schema:REFERENCE_INTERPRETATION_SCHEMA,sourceSetHash:sourceSetHash(model),sources};
  return {...core,hash:canonicalHash(core)};
}

export function prepareReferenceInterpretation({space,proposed}={}) {
  try{return {ok:true,diagnostics:[],interpretation:normalizeInterpretation(space,proposed)};}
  catch(error){return {ok:false,diagnostics:error.diagnostics??[diagnostic(error)],interpretation:null};}
}

function proposalFromManifest(interpretation) {
  demand(closed(interpretation,['schema','sourceSetHash','sources','hash'])&&interpretation.schema===REFERENCE_INTERPRETATION_SCHEMA&&Array.isArray(interpretation.sources),'REFERENCE_MANIFEST_INVALID','Reference manifest shape and schema are closed.');
  return {sources:interpretation.sources.map(source=>{
    demand(closed(source,['sourceId','sourceHash','segments','tables'])&&Array.isArray(source.segments)&&Array.isArray(source.tables),'REFERENCE_MANIFEST_INVALID','Normalized source shape is closed.');
    return {sourceId:source.sourceId,segments:source.segments.map(segment=>{
      demand(closed(segment,['id','kind','start','end','text','rationale']),'REFERENCE_MANIFEST_INVALID','Normalized segment shape is closed.');
      const {id,...rest}=segment;return rest;
    }),tables:source.tables.map(table=>{
      demand(closed(table,['id','start','end','text','complete','columns','rows'])&&Array.isArray(table.rows),'REFERENCE_MANIFEST_INVALID','Normalized table shape is closed.');
      const {id,...rest}=table;
      return {...rest,rows:table.rows.map(row=>{
        demand(closed(row,['id','start','end','text','values']),'REFERENCE_MANIFEST_INVALID','Normalized row shape is closed.');
        const {id:rowId,...rowRest}=row;return rowRest;
      })};
    })};
  })};
}

export function validateReferenceInterpretation({space,interpretation}={}) {
  try {
    inspect(interpretation);
    const normalized=normalizeInterpretation(space,proposalFromManifest(interpretation));
    demand(same(normalized,interpretation),'REFERENCE_IDENTITY_MISMATCH','Reference hashes, spans, values and generated identities must exactly match current original sources.');
    return {ok:true,diagnostics:[],interpretation:normalized};
  } catch(error){return {ok:false,diagnostics:error.diagnostics??[diagnostic(error)],interpretation:null};}
}

export function referenceReviewLedger({space,referenceReview}={}) {
  const empty={clauses:[],obligations:[],sourceIds:[],interpretation:null};
  if(referenceReview===undefined&&referenceSourceInputs(space).length===0)return {ok:true,diagnostics:[],...empty};
  if(!closed(referenceReview,['interpretation','bindings'])||!Array.isArray(referenceReview.bindings))return {ok:false,diagnostics:[{code:'REFERENCE_REVIEW_REQUIRED',message:'Eligible original imports require a closed referenceReview interpretation and bindings.'}],...empty};
  const validated=validateReferenceInterpretation({space,interpretation:referenceReview.interpretation});
  if(!validated.ok)return {...validated,...empty};
  const {interpretation}=validated,clauses=[],obligations=[],diagnostics=[];
  for(const source of interpretation.sources) {
    for(const item of [...source.segments,...source.tables]) {
      const table=Object.hasOwn(item,'columns'),clauseId=identity('clause',{sourceId:source.sourceId,itemId:item.id});
      const obligationId=identity('obligation',{sourceId:source.sourceId,itemId:item.id});
      clauses.push({id:clauseId,text:item.text,start:item.start,end:item.end,sourceIds:[source.sourceId],obligationIds:[obligationId]});
      obligations.push({id:obligationId,clauseId,kind:table?'behavior':item.kind==='rule'?'policy':'interaction_request',basis:[source.sourceId],
        status:'pending_review',reviewer:null,reviewedAt:null,reference:true,...(table?{referenceTableId:item.id}:{rationale:item.rationale}),...(item.kind==='context'?{referenceContext:true}:{}),
        ...(item.kind==='unresolved'?{unresolved:true}:{})});
      // Unresolved material does not disappear and does not become a rule. It stays
      // an explicit pending obligation that a human must review and confirm with a
      // retained-source note before the release is confirmed.
      if(table&&!item.complete)diagnostics.push({code:'REFERENCE_TABLE_INCOMPLETE',message:'An incomplete original decision table cannot establish release coverage.',sourceId:source.sourceId,tableId:item.id});
    }
  }
  return {ok:diagnostics.length===0,diagnostics,clauses,obligations,sourceIds:interpretation.sources.map(source=>source.sourceId),interpretation};
}

export function referenceObligationIds(args) {return referenceReviewLedger(args).obligations.map(item=>item.id);}

function uniqueIndex(entries,key,code,message) {
  const index=new Map();
  for(const entry of entries) {
    demand(!index.has(entry[key]),code,message,{objectId:entry[key]});index.set(entry[key],entry);
  }
  return index;
}

const pointerPattern=/^(?:\/(?:[^~]|~[01])*)+$/;
const normalizePointer=pointer=>pointer.split('/').slice(1).map(part=>escape(part.replaceAll('~1','/').replaceAll('~0','~'))).map(part=>`/${part}`).join('');
const firstPointerKey=pointer=>pointer.split('/')[1].replaceAll('~1','/').replaceAll('~0','~');

// Preserve all unbound input structure, including container types. Bound values
// receive an out-of-band tagged shape so an ordinary JSON value cannot collide.
function cohortInput(value,pointers,path='') {
  if(pointers.has(path))return ['bound'];
  if(Array.isArray(value))return ['array',value.map((item,index)=>cohortInput(item,pointers,`${path}/${index}`))];
  if(plain(value))return ['object',Object.keys(value).sort(compare).map(key=>[key,cohortInput(value[key],pointers,`${path}/${escape(key)}`)])];
  return ['value',value];
}

function validateTables({space,specification,referenceReview,scoped},ledger) {
  inspect(referenceReview.bindings);
  const tables=ledger.interpretation.sources.flatMap(source=>source.tables.map(table=>({...table,sourceId:source.sourceId,sourceHash:source.sourceHash})));
  demand(referenceReview.bindings.length===tables.length,'REFERENCE_TABLE_BINDING_MISSING','Every original table requires exactly one binding.');
  const bindings=uniqueIndex(referenceReview.bindings,'tableId','REFERENCE_TABLE_BINDING_DUPLICATE','Table bindings must be distinct.');
  const tableIds=new Set(tables.map(table=>table.id));
  for(const binding of referenceReview.bindings)demand(closed(binding,['tableId','columns','rows'])&&tableIds.has(binding.tableId)&&Array.isArray(binding.columns)&&Array.isArray(binding.rows),'REFERENCE_TABLE_BINDING_INVALID','Table bindings must have closed shapes and current original table ids.');
  if(tables.length===0)return;
  inspect(specification,specification?.model?.schema==='aisep-requirements-model/2'?inspectNativeDocumentJSON:inspectJSON);
  const actions=list(specification?.model?.actions),queries=list(specification?.queryModule?.queries);
  const operations=uniqueIndex([...actions,...queries],'id','REFERENCE_OPERATION_DUPLICATE','Operation identities must be unique.');
  const acceptance=uniqueIndex(list(specification?.model?.acceptance),'id','REFERENCE_ACCEPTANCE_DUPLICATE','Acceptance identities must be unique.');
  const scenarios=uniqueIndex(list(specification?.scenarios),'id','REFERENCE_SCENARIO_DUPLICATE','Scenario identities must be unique.');
  for(const table of tables) {
    const binding=bindings.get(table.id);
    demand(binding,'REFERENCE_TABLE_BINDING_MISSING','Every original table requires a current binding.');
    demand(binding.columns.length===table.columns.length,'REFERENCE_COLUMN_BINDING_MISSING','Every source column requires exactly one projection.');
    const columns=uniqueIndex(binding.columns,'columnId','REFERENCE_COLUMN_BINDING_DUPLICATE','Column bindings must be distinct.');
    const translated=new Map();
    for(const column of table.columns) {
      const projection=columns.get(column.id);
      demand(closed(projection,['columnId','operationId','location','pointer','valueMap']),'REFERENCE_COLUMN_BINDING_SHAPE_INVALID','Column bindings require exact operation, location, pointer and complete valueMap fields.',{columnId:column.id});
      demand(operations.has(projection.operationId),'REFERENCE_OPERATION_UNKNOWN','Column operation must be a current command or query.',{columnId:column.id});
      demand(!scoped||scoped.objects instanceof Set&&scoped.objects.has(projection.operationId),'REFERENCE_OPERATION_OUTSIDE_SCOPE','Column operation must belong to the current release scope.',{columnId:column.id});
      demand(column.role==='input'?projection.location==='input':['state','rows'].includes(projection.location),'REFERENCE_LOCATION_INVALID','Source inputs project to input; source outputs project to explicit expected state or rows.',{columnId:column.id});
      demand(typeof projection.pointer==='string'&&pointerPattern.test(projection.pointer),'REFERENCE_POINTER_INVALID','Column pointers must use native JSON Pointer syntax.',{columnId:column.id});
      demand(Array.isArray(projection.valueMap)&&projection.valueMap.length===column.values.length,'REFERENCE_VALUE_MAP_INCOMPLETE','Value maps must cover the entire original column domain exactly once.',{columnId:column.id});
      const values=new Map(),targets=new Set();
      for(const entry of projection.valueMap) {
        demand(closed(entry,['sourceValue','value'])&&column.values.includes(entry.sourceValue)&&!values.has(entry.sourceValue),'REFERENCE_VALUE_MAP_INVALID','Value maps require distinct current source values and closed entries.',{columnId:column.id});
        demand(column.role!=='output'||typeof entry.value!=='string'||entry.value===entry.sourceValue,'REFERENCE_VALUE_TRANSLATION_INVALID','Output strings must preserve the original source string; enum substitutions cannot rewrite source expectations.',{columnId:column.id});
        const target=canonicalHash(entry.value);
        demand(!targets.has(target),'REFERENCE_VALUE_MAP_NOT_INJECTIVE','Source values require an injective native value translation.',{columnId:column.id});targets.add(target);values.set(entry.sourceValue,entry.value);
      }
      translated.set(column.id,values);
    }
    demand([...columns.keys()].every(id=>table.columns.some(column=>column.id===id)),'REFERENCE_COLUMN_UNKNOWN','Bindings cannot introduce unknown source columns.');
    const boundRows=uniqueIndex(binding.rows,'rowId','REFERENCE_ROW_BINDING_DUPLICATE','Source row bindings must be distinct.');
    demand(binding.rows.length===table.rows.length,'REFERENCE_ROW_BINDING_MISSING','Every source row requires exactly one scenario binding.');
    demand([...boundRows.keys()].every(id=>table.rows.some(row=>row.id===id)),'REFERENCE_ROW_UNKNOWN','Bindings cannot introduce unknown source rows.');
    const usedScenarios=new Set();let sharedAcceptance=null,cohort=null,columnPositions=null;
    for(const row of table.rows) {
      const rowBinding=boundRows.get(row.id);
      demand(closed(rowBinding,['rowId','scenarioId','stepIds'])&&closed(rowBinding.stepIds,table.columns.map(column=>column.id)),'REFERENCE_ROW_STEP_SHAPE_INVALID','Every row has an exact column-to-step map and a scenario.');
      demand(!usedScenarios.has(rowBinding.scenarioId),'REFERENCE_ROW_SCENARIO_DUPLICATE','Each original row requires a separate scenario.');usedScenarios.add(rowBinding.scenarioId);
      const scenario=scenarios.get(rowBinding.scenarioId);
      demand(scenario,'REFERENCE_SCENARIO_UNKNOWN','Row scenario must exist in the current specification.');
      const shape=validateStructure(scenario,scenarioV2Schema);
      demand(shape.length===0&&scenario.steps.length>0,'REFERENCE_SCENARIO_SHAPE_INVALID','Bound rows require a valid native scenario with explicit independent expectations.',{diagnostics:shape});
      demand(scenario.sourceRefs.includes(table.sourceId),'REFERENCE_SCENARIO_SOURCE_MISSING','Every row scenario must cite its original imported source.');
      const originalSource=list(specification.model?.sources).find(source=>source.id===table.sourceId);
      demand(originalSource&&sourceHash(originalSource)===table.sourceHash,'REFERENCE_SCENARIO_SOURCE_STALE','The scenario model must retain the exact original source.');
      demand(scenario.acceptanceIds.length>0&&new Set(scenario.acceptanceIds).size===scenario.acceptanceIds.length&&scenario.acceptanceIds.every(id=>acceptance.has(id)),'REFERENCE_ACCEPTANCE_MISSING','Every row must cite existing independent acceptance.');
      sharedAcceptance=sharedAcceptance===null?new Set(scenario.acceptanceIds):new Set([...sharedAcceptance].filter(id=>scenario.acceptanceIds.includes(id)));
      demand(sharedAcceptance.size>0,'REFERENCE_ACCEPTANCE_UNSHARED','All original table rows require a shared independent acceptance criterion.');
      const steps=uniqueIndex(scenario.steps,'id','REFERENCE_STEP_DUPLICATE','Scenario step identities must be unique.');
      const positions={},inputPointers=new Map(),inputIndices=[],outputIndices=[];
      const projections=new Set(),resolvedColumns=table.columns.map(column=>{
        const projection=columns.get(column.id),step=steps.get(rowBinding.stepIds[column.id]);
        demand(step&&(step.actionId??step.queryId)===projection.operationId,'REFERENCE_STEP_OPERATION_INVALID','Every source column must point to its exact fixed operation step.',{columnId:column.id});
        const position=scenario.steps.indexOf(step);
        const projectionKey=canonicalHash([position,projection.location,normalizePointer(projection.pointer)]);
        demand(!projections.has(projectionKey),'REFERENCE_PROJECTION_DUPLICATE','Distinct columns require distinct projections at each fixed step position.',{columnId:column.id});projections.add(projectionKey);
        positions[column.id]=position;
        return {column,projection,step,position};
      });
      for(const {column,projection,step,position} of resolvedColumns) {
        demand(step.expect.status==='allowed','REFERENCE_STEP_NOT_ALLOWED','Reference table cells require an exact allowed operation step.',{columnId:column.id});
        if(column.role==='input') {
          inputIndices.push(position);
          const pointers=inputPointers.get(position)??new Set(),pointer=normalizePointer(projection.pointer);
          demand(![...pointers].some(existing=>existing.startsWith(`${pointer}/`)||pointer.startsWith(`${existing}/`)),'REFERENCE_INPUT_PROJECTION_OVERLAP','Bound input projections must not overlap.');
          pointers.add(pointer);inputPointers.set(position,pointers);
        } else {
          outputIndices.push(position);
          demand(projection.location==='state'?step.kind==='command':step.kind==='query','REFERENCE_LOCATION_OPERATION_INVALID','Expected state belongs to commands and expected rows belong to queries.');
          if(projection.location==='state') {
            // Only write-target metadata is inspected. No source expectation is
            // obtained from an action expression or a simulation result.
            const writtenField=firstPointerKey(projection.pointer);
            demand(list(operations.get(projection.operationId).effects).some(effect=>effect.fieldId===writtenField),'REFERENCE_OUTPUT_NOT_PRODUCED','A projected state output must be written by its mapped command.',{columnId:column.id});
          }
        }
        const root=projection.location==='input'?step.input:step.expect[projection.location];
        const resolved=resolveRelativePointer(root,projection.pointer);
        demand(resolved.found,'REFERENCE_POINTER_UNRESOLVED','Source column pointer must resolve in its declared input or independent expectation.',{columnId:column.id});
        demand(same(resolved.value,translated.get(column.id).get(row.values[column.id])),'REFERENCE_ROW_VALUE_MISMATCH','Scenario inputs and independent expected outputs must match the fixed original source value translation.',{rowId:row.id,columnId:column.id});
      }
      demand(Math.max(...inputIndices)<=Math.min(...outputIndices),'REFERENCE_INPUT_AFTER_OUTPUT','All bound inputs must precede their projected outputs (or be the same command invocation).');
      const rowCohort={initialWorld:scenario.initialWorld,steps:scenario.steps.map((step,index)=>({kind:step.kind,operationId:step.actionId??step.queryId,
        actorRoles:step.actorRoles,...(step.kind==='query'||Object.hasOwn(step,'actorId')?{actorId:step.actorId}:{}),input:cohortInput(step.input,inputPointers.get(index)??new Set())}))};
      demand(cohort===null||same(cohort,rowCohort),'REFERENCE_ROW_COHORT_MISMATCH','Original table rows require identical initial worlds, operation order, actors and unbound inputs.');
      demand(columnPositions===null||same(columnPositions,positions),'REFERENCE_ROW_COHORT_MISMATCH','Each column must project the same operation position in every row.');
      cohort=rowCohort;columnPositions=positions;
    }
  }
}

export function checkReferenceDecisionTables(args={}) {
  const {add}=args,ledger=referenceReviewLedger(args);
  let diagnostics=ledger.diagnostics;
  if(ledger.ok&&ledger.interpretation) {
    try{validateTables(args,ledger);}
    catch(error){diagnostics=[...diagnostics,diagnostic(error)];}
  }
  for(const {code,message,...details} of diagnostics)if(typeof add==='function')add(code,message,details);
  return {ok:diagnostics.length===0,diagnostics};
}

