// Generic SQLite structure observations. No business rows are read or inferred.
import {DatabaseSync,constants} from 'node:sqlite';
import {canonicalHash} from '../requirements/identity.mjs';

const fault=(code,message)=>Object.assign(new Error(message),{code});
const requireThat=(value,code,message)=>{if(!value)throw fault(code,message);};
const equal=(left,right)=>canonicalHash(left)===canonicalHash(right);
// These are SQLite-owned bookkeeping tables, not an open sqlite_* exclusion.
// Automatic constraint indexes remain part of the compared schema.
const internals=new Map([
  ['sqlite_sequence','CREATE TABLE sqlite_sequence(name,seq)'],
  ['sqlite_stat1','CREATE TABLE sqlite_stat1(tbl,idx,stat)'],
  ['sqlite_stat4','CREATE TABLE sqlite_stat4(tbl,idx,neq,nlt,ndlt,sample)'],
]);
function readSchema(db){
  const rows=db.prepare('SELECT type,name,tbl_name,sql FROM main.sqlite_schema ORDER BY type,name').all().map(row=>({...row}));
  requireThat(rows.length<=2048&&Buffer.byteLength(JSON.stringify(rows))<=1024*1024,'APPLICATION_ENGINEERING_CHECK_FAILED','The SQLite schema exceeds the engineering observation bound.');
  return rows.filter(row=>{
    if(!internals.has(row.name))return true;
    requireThat(row.type==='table'&&row.tbl_name===row.name&&row.sql===internals.get(row.name),'APPLICATION_ENGINEERING_CHECK_FAILED','SQLite-owned bookkeeping has an unexpected definition.');
    return false;
  });
}

/** Build the complete adopted structure in an independent, empty memory DB.
 * Native authorization denies every action outside schema DDL/read bookkeeping.
 * SELECT/CTAS, arbitrary functions, attachment, PRAGMA, temp/virtual schemas and
 * business DML are never executed while deriving expected engineering schema. */
export function expectedApplicationSchema(schemaSql){
  requireThat(typeof schemaSql==='string'&&schemaSql.trim().length>0&&Buffer.byteLength(schemaSql)<=512*1024,
    'APPLICATION_ENGINEERING_SCHEMA_INVALID','A bounded complete adopted SQLite schema is required.');
  let db;
  try{
    db=new DatabaseSync(':memory:',{allowExtension:false});
    requireThat(typeof db.setAuthorizer==='function','APPLICATION_ENGINEERING_SCHEMA_INVALID','Native SQLite schema authorizer support is required.');
    let actions=0;
    const ddl=new Set([constants.SQLITE_CREATE_TABLE,constants.SQLITE_CREATE_INDEX,constants.SQLITE_CREATE_TRIGGER,constants.SQLITE_CREATE_VIEW,constants.SQLITE_READ,constants.SQLITE_REINDEX]);
    // SQLite asks about CHECK/generated-column functions while compiling DDL;
    // those requests have no database name. Only these bounded pure builtins
    // are needed by admitted JSON/hash constraints. SELECT and row DML remain
    // denied independently, and no trigger body is invoked to derive a schema.
    const schemaFunctions=new Set(['length','json_valid','json_type','json_extract']);
    db.setAuthorizer((action,arg1,arg2,dbName)=>{
      if(++actions>100000)return constants.SQLITE_DENY;
      if([constants.SQLITE_TRANSACTION,constants.SQLITE_SAVEPOINT].includes(action))return constants.SQLITE_OK;
      if(action===constants.SQLITE_FUNCTION)return arg1===null&&dbName===null&&typeof arg2==='string'&&schemaFunctions.has(arg2.toLowerCase())?constants.SQLITE_OK:constants.SQLITE_DENY;
      if(dbName!=='main')return constants.SQLITE_DENY;
      if(ddl.has(action))return constants.SQLITE_OK;
      if([constants.SQLITE_INSERT,constants.SQLITE_UPDATE].includes(action)&&arg1==='sqlite_master')return constants.SQLITE_OK;
      return constants.SQLITE_DENY;
    });
    db.exec(schemaSql);db.setAuthorizer(null);
    const schema=readSchema(db);
    requireThat(schema.some(row=>row.type==='table'&&!row.name.startsWith('sqlite_')),'APPLICATION_ENGINEERING_SCHEMA_INVALID','The adopted complete schema must declare an application table.');
    return schema;
  }catch(error){throw fault('APPLICATION_ENGINEERING_SCHEMA_INVALID','The adopted schema must use supported main-database schema DDL only: '+error.message);}
  finally{if(db)db.close();}
}

/** Caller owns bounded immutable-file validation; this handle never writes. */
export function observeApplicationSchemaDatabase(file,expectedSchema){
  const db=new DatabaseSync(file,{readOnly:true,allowExtension:false});
  try{
    db.exec('PRAGMA query_only = ON');
    const integrity=db.prepare('PRAGMA integrity_check').all().map(row=>({...row})),schema=readSchema(db);
    requireThat(equal(integrity,[{integrity_check:'ok'}]),'APPLICATION_ENGINEERING_CHECK_FAILED','SQLite integrity did not pass.');
    requireThat(equal(schema,expectedSchema),'APPLICATION_ENGINEERING_CHECK_FAILED','The complete application-owned SQLite schema differs from its adopted contract.');
    return {integrity,schema};
  }finally{db.close();}
}
